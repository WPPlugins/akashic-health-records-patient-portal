import { Fragment, useEffect, useState } from 'react';
import { AlertCircle, ExternalLink, Loader2 } from 'lucide-react';
import { useAuthServiceContext } from '../../../services/AuthService.tsx';
import { useOrganizationServiceContext } from '../../../services/OrganizationService.tsx';
import { Button } from '../../../components/ui/button.tsx';
import { Input } from '../../../components/ui/input.tsx';
import { Skeleton } from '../../../components/ui/skeleton.tsx';
import { Alert, AlertDescription } from '../../../components/ui/alert.tsx';
import {
    Dialog,
    DialogContent,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '../../../components/ui/dialog.tsx';
import { environment } from '../../../environments/environment';
import { getPatientPortalUrl } from '../../../utils/patientPortalUrl';
import { getStaffPortalUrl } from '../../../utils/staffPortalUrl';
import {
    getPortalPages, savePortalPage, PortalPageState, PortalPageType, type WebsiteSession,
} from '../../../utils/wpAdminApi';
import { getMountContext, isWpAdminMount } from '../../../utils/mountContext';
import { hostedPortalUrl, isHostedMount } from '../../../utils/hostedMount';
import { isPublicPortalAddress } from '../../../utils/publicPortalAddress';
import { portalPagesReadable } from '../../../utils/portalPagesReadable';
import { addressParts } from '../../../utils/addressParts';
import './PatientPortalPageSettings.css';
import { relayServerFailure } from '../../../utils/fetchFailureMessage';

type PortalPagesState = { patient: PortalPageState; staff: PortalPageState };

const LABELS: Record<PortalPageType, string> = {
    patient: 'Patient',
    staff: 'Staff',
};

// What a new page starts as; both stay editable before it is created.
const DEFAULT_TITLES: Record<PortalPageType, string> = {
    patient: 'Patient Portal',
    staff: 'Staff Portal',
};

const slugify = (value: string): string =>
    value
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');

/** The path of a saved page address, as a reader sees it in a link: /patient-portal/. */
const pagePath = (url: string): string => {
    try {
        return new URL(url).pathname;
    } catch {
        return url;
    }
};

// `embedded`: the setup guide's overlay carries the title, so the page header gives way to what the step creates.
// `onPagesChange`: the setup guide counts a page this site owns even when its address is never saved as a link.
const PatientPortalPageSettings = ({ embedded = false, onPagesChange }: {
    embedded?: boolean;
    onPagesChange?: (pages: PortalPagesState) => void;
} = {}) => {
    const { currentOrganization, setWpOrganization, getValidToken } = useAuthServiceContext();
    const { updatePatientPortalUrl, updateStaffPortalUrl, fetchMyPracticeHostname } = useOrganizationServiceContext();

    // wp-admin acts as the WordPress user (nonce); the staff portal on the practice's own site acts as
    // the signed-in Akashic user, whom the Akashic API authorizes for this site. An older plugin build
    // localizes neither, and the practice subdomain has no WordPress at all.
    const wpAdmin = isWpAdminMount();
    const sessionManaged = getMountContext() === 'staff' && !isHostedMount() && Boolean(environment.wpData?.wpAjaxUrl);
    const wpDataAvailable = portalPagesReadable();
    const session: WebsiteSession = { getToken: getValidToken, organizationId: currentOrganization?.id };
    const [reloadCount, setReloadCount] = useState(0);

    const [pages, setPages] = useState<PortalPagesState | null>(null);
    useEffect(() => {
        if (pages) onPagesChange?.(pages);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [pages]);
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState<string>();

    // Guards the one-time patient-URL self-heal so it only runs once per successful load,
    // not on every render (the portal-url write triggers a re-render via setWpOrganization).
    const [selfHealed, setSelfHealed] = useState(false);

    const [modalType, setModalType] = useState<PortalPageType | null>(null);
    const [modalMode, setModalMode] = useState<'create' | 'edit'>('create');
    const [title, setTitle] = useState('');
    const [slug, setSlug] = useState('');
    const [slugTouched, setSlugTouched] = useState(false);
    const [saving, setSaving] = useState(false);
    const [saveError, setSaveError] = useState<string>();
    // The page being edited, and whether the reader has seen that its address will change.
    const [editingPage, setEditingPage] = useState<Extract<PortalPageState, { status: 'owned' }> | null>(null);
    const [confirmingNewAddress, setConfirmingNewAddress] = useState(false);
    // The saved link a manager has asked to replace with this site's page address, pending their confirm.
    const [adopting, setAdopting] = useState<PortalPageType | null>(null);
    const [adoptError, setAdoptError] = useState<string>();
    // The page moved but the saved link did not: the two writes fail apart, so they are said apart.
    const [linkError, setLinkError] = useState<string>();

    // The practice's Akashic-hosted address. On the hosted mount it is this origin; on a WordPress site it
    // is the hostname the practice holds, which only the server knows. Undefined when none is held or the
    // read is refused, and then the rows name the WordPress page alone.
    const [heldOrigin, setHeldOrigin] = useState<string>();
    useEffect(() => {
        setHeldOrigin(undefined);
        if (isHostedMount()) return;
        let active = true;
        fetchMyPracticeHostname()
            .then((mine) => {
                if (active && mine.claimed && mine.hostname) setHeldOrigin(`https://${mine.hostname}`);
            })
            .catch((err) => console.error('Error reading the practice address:', err));
        return () => {
            active = false;
        };
    }, [fetchMyPracticeHostname, currentOrganization?.id]);
    const hostedUrl = (type: PortalPageType): string | undefined =>
        hostedPortalUrl(type) ?? (heldOrigin ? `${heldOrigin}${type === 'staff' ? '/staff-portal' : '/'}` : undefined);
    const storedUrl = (type: PortalPageType): string | undefined =>
        type === 'patient' ? getPatientPortalUrl(currentOrganization) : getStaffPortalUrl(currentOrganization);

    useEffect(() => {
        if (!wpDataAvailable) {
            setLoading(false);
            return;
        }

        let cancelled = false;
        setLoading(true);
        setLoadError(undefined);
        // A new organization view needs its own self-heal check re-run.
        setSelfHealed(false);

        getPortalPages(session)
            .then((result) => {
                if (!cancelled) {
                    setPages(result);
                }
            })
            .catch((err) => {
                if (!cancelled) {
                    console.error('Error fetching portal pages:', err);
                    setLoadError(
                        relayServerFailure(err, 'Failed to load portal pages.'),
                    );
                }
            })
            .finally(() => {
                if (!cancelled) {
                    setLoading(false);
                }
            });

        return () => {
            cancelled = true;
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [wpDataAvailable, currentOrganization?.id, reloadCount]);

    // Once per load, for both pages: when this site owns a page and the org has no stored URL for it,
    // write the page's URL. It never replaces a stored URL - a copy of the site owns pages at its own
    // address - and a stored URL that differs changes only on an explicit confirm. A page nobody outside
    // the office can open (a developer's https://<name>.local) is never written: emails would carry it.
    useEffect(() => {
        if (!pages || selfHealed || !currentOrganization) {
            return;
        }

        setSelfHealed(true);

        const patient = pages.patient;
        const staff = pages.staff;
        const healPatient = patient.status === 'owned' && isPublicPortalAddress(patient.url) && !getPatientPortalUrl(currentOrganization);
        const healStaff = staff.status === 'owned' && isPublicPortalAddress(staff.url) && !getStaffPortalUrl(currentOrganization);
        if (!healPatient && !healStaff) return;

        // THE TWO WRITES ARE SEQUENTIAL, AND THAT IS NOT TIDINESS. Each endpoint does a
        // read-modify-PUT of the WHOLE Organization, because a FHIR PUT replaces the resource. Fired
        // together, the loser reads the org BEFORE the winner saves and then PUTs that stale copy back -
        // so one of the two URLs silently reverts, on a screen running in an effect that nobody watches.
        // Awaiting the first is what makes the second read the org the first one just wrote.
        //
        // item 32 - these went through the generic Organization PUT, which is
        // ADMINS/organization:manage. This screen is PM-gated, so a Platform Manager was DENIED - and
        // because it runs in an effect, the 403 fired on LOAD and vanished into a console.error. The
        // dedicated endpoints write only their own extension with the server's own system token.
        void (async () => {
            if (healPatient && patient.status === 'owned') {
                try {
                    const result = await updatePatientPortalUrl(patient.url);
                    setWpOrganization(result.organization);
                } catch (err) {
                    // Caught per-write rather than around both: a failure on one page must not skip
                    // healing the other, and the two are independent values.
                    console.error('Error self-healing patient portal URL:', err);
                }
            }
            if (healStaff && staff.status === 'owned') {
                try {
                    const result = await updateStaffPortalUrl(staff.url);
                    setWpOrganization(result.organization);
                } catch (err) {
                    console.error('Error self-healing staff portal URL:', err);
                }
            }
        })();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [pages, selfHealed, currentOrganization]);

    const openCreate = (type: PortalPageType) => {
        setModalType(type);
        setModalMode('create');
        setTitle(DEFAULT_TITLES[type]);
        setSlug(slugify(DEFAULT_TITLES[type]));
        setSlugTouched(false);
        setSaveError(undefined);
        setEditingPage(null);
        setConfirmingNewAddress(false);
    };

    const openEdit = (type: PortalPageType, page: Extract<PortalPageState, { status: 'owned' }>) => {
        setModalType(type);
        setModalMode('edit');
        setTitle(page.title);
        setSlug(page.slug);
        setSlugTouched(true);
        setSaveError(undefined);
        setEditingPage(page);
        setConfirmingNewAddress(false);
    };

    const closeModal = () => {
        if (saving) return;
        setModalType(null);
    };

    const handleTitleChange = (value: string) => {
        setTitle(value);
        if (modalMode === 'create' && !slugTouched) {
            setSlug(slugify(value));
        }
    };

    const handleSlugChange = (value: string) => {
        setSlug(value);
        setSlugTouched(true);
        setConfirmingNewAddress(false);
    };

    const handleSave = async () => {
        if (!modalType || !title.trim()) {
            setSaveError('Enter a page title.');
            return;
        }

        // A new address for a live page is reviewed before it is saved: links already sent point at the old one.
        const addressChanges = modalMode === 'edit' && editingPage !== null && slug.trim() !== editingPage.slug;
        if (addressChanges && !confirmingNewAddress) {
            setConfirmingNewAddress(true);
            return;
        }

        setSaving(true);
        setSaveError(undefined);
        setLinkError(undefined);
        const result = await savePortalPage(modalType, modalMode, title.trim(), slug.trim(), session).catch((err) => {
            console.error('Error saving portal page:', err);
            setSaveError(relayServerFailure(err, 'Failed to save the page. Please try again.'));
            return undefined;
        });
        if (!result) {
            setSaving(false);
            return;
        }
        setPages((current) => (current ? { ...current, [modalType]: result } : current));

        // A local preview keeps its page; only an address people outside the office can open becomes the saved link.
        if (result.status === 'owned' && currentOrganization && isPublicPortalAddress(result.url)) {
            // Same reason as the self-heal above - the generic Organization PUT denies a PM, and
            // this is the save path they came here to use. One page is saved at a time here, so
            // there is no second write to sequence against.
            const write = modalType === 'patient' ? updatePatientPortalUrl : updateStaffPortalUrl;
            try {
                const updated = await write(result.url);
                setWpOrganization(updated.organization);
            } catch (err) {
                console.error('Portal page saved, but the saved link was not updated:', err);
                setLinkError(`The page is now at ${result.url}, but the saved ${LABELS[modalType].toLowerCase()} link was not updated. ${relayServerFailure(err, 'Please try again.')}`);
            }
        }

        setModalType(null);
        setSaving(false);
    };

    // The explicit half of the rule above: a manager replaces a saved link with this site's page address
    // only after being shown which link changes, from what, to what.
    const adoptPageAddress = async (type: PortalPageType, url: string) => {
        setSaving(true);
        setAdoptError(undefined);
        try {
            const write = type === 'patient' ? updatePatientPortalUrl : updateStaffPortalUrl;
            const updated = await write(url);
            setWpOrganization(updated.organization);
            setAdopting(null);
            setLinkError(undefined);
        } catch (err) {
            console.error('Error replacing the saved portal link:', err);
            setAdoptError(relayServerFailure(err, 'The saved link was not changed. Please try again.'));
        } finally {
            setSaving(false);
        }
    };

    // Each address with the kind of door it is. On a WordPress site its own page is the main sign-in page
    // and the hosted address works beside it, so the page comes first there.
    const renderAddresses = (links: { source: string; href?: string }[]) => (
        <>
            {links
                .filter((link): link is { source: string; href: string } => Boolean(link.href))
                .map((link) => (
                    <div className="ahr-patient-portal-page__address" key={link.source}>
                        <span className="ak-card__meta">{link.source}</span>
                        <a
                            href={link.href}
                            target="_blank"
                            rel="noreferrer"
                            className="ak-link ahr-patient-portal-page__link"
                        >
                            <ExternalLink className="ahr-patient-portal-page__permalink-icon" />
                            {/* Breaks fall only after a separator, so the address never splits mid-word or strands its slash. */}
                            <span>{addressParts(link.href).map((part, i) => <Fragment key={i}>{i > 0 && <wbr />}<span className="ahr-patient-portal-page__link-part">{part}</span></Fragment>)}</span>
                        </a>
                    </div>
                ))}
        </>
    );
    // A saved link that is not this site's page, or not the practice address: say so, keep it, and offer
    // the change as a reviewed step.
    const renderSavedLinkDiffers = (type: PortalPageType, saved: string, pageUrl: string, target: 'page' | 'practice' = 'page') => {
        const who = LABELS[type].toLowerCase();
        const targetName = target === 'page' ? 'this page' : 'this practice address';
        const effect = type === 'patient'
            ? 'Patient notification emails will link to the new address.'
            : 'Staff invitations and contractor links will use the new address.';
        return (
            <Alert className="ahr-patient-portal-page__alert">
                <AlertCircle />
                <AlertDescription>
                    {adopting === type ? (
                        <>
                            Change the saved {who} link from {saved} to {pageUrl}? {effect}
                            {adoptError && <span role="alert"> {adoptError}</span>}
                            <span className="ahr-patient-portal-page__adopt-actions">
                                <Button variant="link" size="sm" onClick={() => setAdopting(null)} disabled={saving}>
                                    Keep the saved link
                                </Button>
                                <Button className="btn btn-green" onClick={() => void adoptPageAddress(type, pageUrl)} disabled={saving}>
                                    Change the {who} link
                                </Button>
                            </span>
                        </>
                    ) : (
                        <>
                            Your saved {who} link is {saved}, not {targetName}.{' '}
                            {!isPublicPortalAddress(saved) && `Nobody outside the office can open it, so ${type === 'patient' ? 'emails' : 'invitations'} do not use it. `}
                            Nothing changes unless you choose to.{' '}
                            <Button
                                variant="link"
                                size="sm"
                                onClick={() => {
                                    setAdoptError(undefined);
                                    setAdopting(type);
                                }}
                            >
                                {target === 'page' ? "Use this page's address" : 'Use this practice address'}
                            </Button>
                        </>
                    )}
                </AlertDescription>
            </Alert>
        );
    };
    const WORDPRESS = 'WordPress page';
    const SAVED: Record<PortalPageType, string> = { patient: 'Saved link, used in emails', staff: 'Saved link, used in invitations' };
    const savedLabel = (type: PortalPageType, url: string | undefined) =>
        isPublicPortalAddress(url) ? SAVED[type] : 'Saved link, which nobody outside the office can open';
    const emailsUseSavedLink = !getPatientPortalUrl(currentOrganization) || isPublicPortalAddress(getPatientPortalUrl(currentOrganization));
    const HOSTED = isHostedMount() ? 'Akashic-hosted' : 'Akashic-hosted, also live';

    // The wp-admin dashboard URL of the site this mount is running inside, derived from the plugin's
    // own URL rather than from window.location so a WordPress install in a subdirectory still resolves.
    // Undefined when the app is not running inside WordPress at all, which is the practice-subdomain
    // mount - there the pages exist by construction and there is no dashboard to send anybody to.
    const wpAdminUrl = (() => {
        const pluginUrl: string | undefined = environment.wpData?.pluginUrl;
        const marker = pluginUrl?.indexOf('/wp-content/') ?? -1;
        if (!pluginUrl || marker < 0) return undefined;
        return `${pluginUrl.slice(0, marker)}/wp-admin/admin.php?page=akashic-health-records-patient-portal`;
    })();

    // The read-only half of this screen: the practice subdomain (no WordPress), an older plugin build,
    // or a read that did not answer. The resolved URLs live on the Organization, so it can still say
    // which side of the requirement the practice is on. The stored URL is named as the saved link, since
    // that is what emails carry, whatever page it once came from. On the practice address, or when nobody
    // outside the office can open it, the practice address is offered as a reviewed change.
    const renderStoredRow = (type: PortalPageType, restricted = false) => {
        const label = LABELS[type];
        const saved = storedUrl(type);
        const practice = hostedUrl(type);
        const stored = { source: savedLabel(type, saved), href: saved };
        const hosted = { source: HOSTED, href: practice };
        const links = isHostedMount() ? [hosted, stored] : [stored, hosted];
        const offerPractice = Boolean(saved && practice && saved !== practice && isPublicPortalAddress(practice))
            && (isHostedMount() || !isPublicPortalAddress(saved));
        return (
            <div className="ahr-patient-portal-page__row" key={type}>
                <span className="ak-label ahr-patient-portal-page__row-label">{label} Portal Page:</span>

                {links.some((link) => link.href) ? (
                    <div className="ahr-patient-portal-page__row-value">
                        {restricted && <span className="ak-status-line ak-status-line--success ahr-patient-portal-page__state">URL saved</span>}
                        {renderAddresses(links)}
                        {offerPractice ? renderSavedLinkDiffers(type, saved as string, practice as string, 'practice') : null}
                    </div>
                ) : restricted ? (
                    <div className="ahr-patient-portal-page__row-value">
                        <span className="ahr-patient-portal-page__state ahr-patient-portal-page__state--missing">Not configured</span>
                        <span className="ahr-patient-portal-page__copy">Connect the website and verify publishing access to create this page.</span>
                    </div>
                ) : (
                    <span className="ak-card__meta ahr-patient-portal-page__row-missing">
                        {type === 'patient'
                            ? 'Not published yet, so patients have no page to sign in on.'
                            : 'Not published yet, so staff sign in through the WordPress dashboard.'}
                    </span>
                )}
            </div>
        );
    };

    const renderRow = (type: PortalPageType) => {
        const label = LABELS[type];
        const page = pages?.[type];
        const editable = !loading && page?.status === 'owned';

        return (
            <div className={'ahr-patient-portal-page__row' + (editable ? ' ahr-patient-portal-page__row--editable' : '')} key={type}>
                <span className="ak-label ahr-patient-portal-page__row-label">{label} Portal Page:</span>

                {loading ? (
                    <Skeleton className="ahr-patient-portal-page__skeleton" />
                ) : page?.status === 'owned' ? (
                    <>
                    <div className="ahr-patient-portal-page__row-value">
                        {renderAddresses([{ source: WORDPRESS, href: page.url }, { source: HOSTED, href: hostedUrl(type) }])}
                        {storedUrl(type) && storedUrl(type) !== page.url && isPublicPortalAddress(page.url) ? renderSavedLinkDiffers(type, storedUrl(type) as string, page.url) : null}
                    </div>
                    <button
                        type="button"
                        className="btn btn-blue-ghost-sm ahr-patient-portal-page__edit-button"
                        onClick={() => openEdit(type, page)}
                        aria-label={`Edit ${label.toLowerCase()} portal page`}
                    >
                        Edit
                    </button>
                    </>
                ) : (
                    <button
                        type="button"
                        className="ak-link ahr-patient-portal-page__create-prompt"
                        onClick={() => openCreate(type)}
                    >
                        Create the {label.toLowerCase()} portal page
                    </button>
                )}
            </div>
        );
    };

    return (
        <div className="ahr-patient-portal-page ak-page-body">
            {embedded ? (
                <p className="ak-body ahr-patient-portal-page__description">Create the pages patients and staff will use on your website.</p>
            ) : (
                <div className="ahr-patient-portal-page__header">
                    <h1 className="ak-page-title ahr-patient-portal-page__title">Portal Pages</h1>
                    <p className="ak-page-title__sub ahr-patient-portal-page__description">
                        {isHostedMount()
                            ? 'Where patients and staff sign in to this practice.'
                            : 'Manage where patients and staff sign in on your WordPress website.'}
                        {emailsUseSavedLink && ' Patient notification emails use the saved patient portal link.'}
                    </p>
                </div>
            )}

            {linkError && (
                <Alert variant="destructive" className="ahr-patient-portal-page__alert">
                    <AlertCircle />
                    <AlertDescription>{linkError}</AlertDescription>
                </Alert>
            )}

            {!wpAdmin && !sessionManaged ? (
                <>
                    <div className="ak-card ak-card--panel ahr-patient-portal-page__card">
                        {renderStoredRow('patient')}
                        <hr className="ak-rule"/>
                        {renderStoredRow('staff')}
                    </div>
                    <p className="ak-body ahr-patient-portal-page__note">
                        {isHostedMount()
                            ? 'Your portals are always live at this practice address. A page on your own WordPress website is optional, and publishing or renaming one is done by a site administrator in the WordPress dashboard.'
                            : "Portal pages are pages on your practice's own website, so publishing or renaming one is done by a site administrator in the WordPress dashboard."}
                        {wpAdminUrl ? (
                            <>
                                {' '}
                                <a
                                    href={wpAdminUrl}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="ak-link ahr-patient-portal-page__link ahr-patient-portal-page__note-link"
                                >
                                    Open this settings page in wp-admin
                                    <ExternalLink className="ahr-patient-portal-page__permalink-icon" />
                                </a>
                            </>
                        ) : null}
                    </p>
                </>
            ) : !wpDataAvailable ? (
                <Alert variant="destructive" className="ahr-patient-portal-page__alert">
                    <AlertCircle />
                    <AlertDescription>
                        Your plugin build needs to be updated. Reload wp-admin after the plugin has
                        been updated, then come back to this page.
                    </AlertDescription>
                </Alert>
            ) : loadError ? (
                // An unanswered read is not "no page": show what the practice has saved, and retry.
                <>
                    <div className="ak-card ak-card--panel ahr-patient-portal-page__card">
                        {renderStoredRow('patient', true)}
                        <hr className="ak-rule"/>
                        {renderStoredRow('staff', true)}
                    </div>
                    <section className="ak-card ak-card--panel ahr-patient-portal-page__unavailable" aria-labelledby="portal-pages-unavailable">
                        <h2 id="portal-pages-unavailable" className="ak-section-title">Website publishing unavailable</h2>
                        {/* What the read actually said, so a timeout or server fault is not passed off as missing access. */}
                        <p className="ahr-patient-portal-page__copy" role="alert">{loadError} Your saved links are unchanged.</p>
                        <p className="ahr-patient-portal-page__copy">
                            We could not verify publishing access to {window.location.hostname}. Ask the site owner to
                            connect the site or authorize scoped Akashic access, then check again. Full WordPress
                            Administrator access is not required.
                        </p>
                        <button type="button" className="btn btn-blue-ghost-sm" onClick={() => setReloadCount((count) => count + 1)}>
                            Check again
                        </button>
                    </section>
                </>
            ) : (
                <div className="ak-card ak-card--panel ahr-patient-portal-page__card">
                    {renderRow('patient')}
                    <hr className="ak-rule"/>
                    {renderRow('staff')}
                </div>
            )}

            {embedded && <p className="ak-body ahr-patient-portal-page__note">Later, either page can be changed from Portal Pages by someone with the Platform Manager workspace.</p>}
            <Dialog open={modalType !== null} onOpenChange={(open) => !open && closeModal()}>
                <DialogContent className="ahr-patient-portal-page__modal sm:max-w-lg">
                    <DialogHeader>
                        <DialogTitle>
                            {modalMode === 'create' ? 'Create' : 'Edit'} {modalType ? LABELS[modalType].toLowerCase() : ''} portal page
                        </DialogTitle>
                    </DialogHeader>

                    {saveError && (
                        <Alert variant="destructive" className="ahr-patient-portal-page__alert">
                            <AlertCircle />
                            <AlertDescription>{saveError}</AlertDescription>
                        </Alert>
                    )}

                    <div className="ahr-patient-portal-page__field">
                        <label className="ak-label ahr-patient-portal-page__label" htmlFor="portal-page-title">
                            Page title
                        </label>
                        <Input
                            id="portal-page-title"
                            value={title}
                            onChange={(event) => handleTitleChange(event.target.value)}
                            disabled={saving}
                            autoFocus
                        />
                    </div>

                    <div className="ahr-patient-portal-page__field">
                        <label className="ak-label ahr-patient-portal-page__label" htmlFor="portal-page-slug">
                            URL slug
                        </label>
                        <Input
                            id="portal-page-slug"
                            value={slug}
                            onChange={(event) => handleSlugChange(event.target.value)}
                            disabled={saving}
                        />
                    </div>

                    {/* The patient page's address is in every notification email already sent, so its cost is
                        stated before anyone edits it, not only once they try to save a new one. */}
                    {modalMode === 'edit' && modalType === 'patient' && editingPage && (
                        <div className="ak-notice" role="note">
                            <AlertCircle />
                            <span className="ak-notice__description">
                                <b>This address is the login link.</b> Every notification email already sent to a
                                patient points at <b>{pagePath(editingPage.url)}</b>. Change it and those links stop working —
                                only emails sent from now on will carry the new address.
                            </span>
                        </div>
                    )}

                    {confirmingNewAddress && editingPage && (
                        <Alert className="ahr-patient-portal-page__alert">
                            <AlertCircle />
                            <AlertDescription>
                                This changes the page address from {editingPage.url}.
                                {modalType === 'staff' && ' Staff who saved the old address will need the new one.'}
                            </AlertDescription>
                        </Alert>
                    )}

                    <DialogFooter>
                        <Button
                            className="btn btn-green"
                            onClick={handleSave}
                            disabled={saving || !title.trim()}
                        >
                            {saving && <Loader2 className="ahr-patient-portal-page__spinner animate-spin" />}
                            {saving ? 'Saving...' : confirmingNewAddress ? 'Change address' : 'Save'}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
        </div>
    );
};

export default PatientPortalPageSettings;
