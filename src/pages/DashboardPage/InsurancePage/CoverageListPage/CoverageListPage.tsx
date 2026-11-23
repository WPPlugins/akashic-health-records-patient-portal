import { useState, useEffect, useRef } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { DismissibleAlert } from '../../../../components/ui/dismissible-alert';
import { Text } from '../../../../components/ui/text';
import { Spacer } from '../../../../components/ui/spacer';
import { Pencil, Plus, ShieldOff } from 'lucide-react';
import { formatDate } from '../../../../utils/dateUtils';
import type { Coverage, Patient } from 'fhir/r4';
import { AppSpinner } from '../../../../components';
import { EmptyState } from '../../../../components/ui/empty-state';
import { Alert, AlertDescription, AlertTitle } from '../../../../components/ui/alert';
import {
    useAuthServiceContext,
    useCoverageServiceContext,
    usePatientServiceContext,
    isUninsuredCoverage,
    isSelfPayCoverage,
} from '../../../../services';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogHeader,
    DialogTitle,
} from '../../../../components/ui/dialog';
import CoveragePage from '../CoveragePage/CoveragePage';
import {
    AlertDialog,
    AlertDialogContent,
    AlertDialogHeader,
    AlertDialogTitle,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogCancel,
} from '../../../../components/ui/alert-dialog';
import './CoverageListPage.css';
import { describeWriteFailure } from '../../../../utils/fetchFailureMessage';
import { PROXY_REREAD_DEADLINE_MS, useMyProxies } from '../../../../hooks/useMyProxies';
import { describeProxyCannotAddToRecord, type ProxyStanding } from '../../../../utils/proxyFormAuthority';
import { useCapabilityServiceContext } from '../../../../services/CapabilityService';
import { useOptionalBillingContext } from '../../../../services/BillingContext';
import { useOptionalStaffPermissionServiceContext } from '../../../../services/StaffPermissionService';
import { STAFF_WORKSPACES } from '../../../../utils/staffRoleCatalog';
import { FHIR_ID, stediTestFixture } from '../../../../utils/stediTestFixture';
import { isStediPayerId, STEDI_PAYER_ID_SYSTEM } from '../../../../utils/stediPayerId';
import { NPI_SYSTEM } from '../../../../utils/organizationNpi';
import { isValidNpi } from '../../../../utils/npi';
import { StediEligibilityCheck, type EligibilityClearinghouse } from '../StediEligibilityCheck';
import { productEligibilityPath, testEligibilityPath } from '../../../../utils/insuranceRouteAvailability';
import { environment } from '../../../../environments/environment';
import { useHttpService } from '../../../../services/HttpService';
import { readClaimMdPayerId } from '../../../../utils/claimMdPayerId';
import { writeThroughViewer } from '../../../../utils/writeThroughHold';
import { insuranceClearinghousePath } from '../../BillingPage/useInsuranceClearinghouseAccess';

const PRIORITY_LABEL: Record<number, string> = { 1: 'Primary', 2: 'Secondary', 3: 'Tertiary', 4: 'Other' };
const PRIORITY_CLASS: Record<number, string> = {
    1: 'coverage-badge coverage-badge--primary',
    2: 'ak-pill ak-pill--square ak-pill--info',
    3: 'ak-pill ak-pill--square',
};

// Staff and patients add and edit in the same overlay over the list, embedded or routed.
const CoverageListPage = ({ billingPatient }: { billingPatient?: Patient } = {}) => {
    const navigate = useNavigate();
    const { userRole, USER_ROLES, actingAs, currentOrganization, selectedWorkspace } = useAuthServiceContext();
    const { patientState: chartPatient } = usePatientServiceContext();
    const patientState = billingPatient ?? chartPatient;
    const staffPermissions = useOptionalStaffPermissionServiceContext();
    const workspace = staffPermissions?.activeWorkspace ?? selectedWorkspace ?? userRole;
    const { mayCall, organizationId: capabilityPractice } = useCapabilityServiceContext();
    const { get } = useHttpService();
    const billing = useOptionalBillingContext();
    const organizationId = currentOrganization?.id;
    const staffViewer = userRole && userRole !== USER_ROLES.PATIENT && userRole !== USER_ROLES.RELATED_PERSON;
    const practiceAuthorized = staffViewer && organizationId && !actingAs && capabilityPractice === organizationId;
    const insuranceEnabled = practiceAuthorized
        && billing?.billingOwner?.practiceId === organizationId && !billing.billingOwner.actingAsId
        && !billing.entitlementsUnavailable && billing.entitlements?.insuranceBillingEnabled === true;
    const testFixture = insuranceEnabled ? stediTestFixture(organizationId) : undefined;
    const billingWorkspace = workspace === STAFF_WORKSPACES.ADMIN || workspace === STAFF_WORKSPACES.BILLING;
    const canCheck = practiceAuthorized && patientState?.id;
    const permitsEligibility = (path: string) => mayCall('POST', path + '/*') === true && mayCall('GET', path + '/*') === true;
    const hasProductEligibility = canCheck && permitsEligibility(productEligibilityPath);
    const fixtureEligibility = canCheck && insuranceEnabled && testFixture && permitsEligibility(testEligibilityPath);
    const billingNpis = currentOrganization?.identifier?.filter((identifier) => identifier.system === NPI_SYSTEM) ?? [];
    // Entering coverage is a forms-tier act ("Scheduling & forms ... enter coverage"). Below it a helper is
    // told first, not refused after the press.
    const { proxies, listAnswered, latestUnconfirmed, latestFailed, isLoading: grantLoading, refetch: refetchGrant } = useMyProxies();
    const activeGrant = actingAs && proxies.find(proxy => proxy.relatedPersonId === actingAs.relatedPersonId);
    let proxyTier: ProxyStanding;
    if (actingAs && patientState?.id === actingAs.subjectPatientId && !latestFailed) {
        if (activeGrant) {
            if (activeGrant.subjectPatientId === actingAs.subjectPatientId && !activeGrant.tierUnresolved) {
                proxyTier = activeGrant.careTier;
            }
        } else if (listAnswered && !latestUnconfirmed) {
            proxyTier = 'none';
        }
    }
    const proxyMayChange = proxyTier === 'scheduling-forms' || proxyTier === 'full-proxy';
    const proxyCannotAdd = proxyTier === 'assist-only' || proxyTier === 'none';
    const proxyUnknown = !!actingAs && !proxyMayChange && !proxyCannotAdd;
    const grantRetry = useRef<{ linkId: string }>();
    const [retry, setRetry] = useState<{ linkId: string }>();
    const retryingGrant = retry !== undefined && retry.linkId === actingAs?.relatedPersonId;
    const checkInsuranceAccess = async () => {
        const linkId = actingAs?.relatedPersonId;
        if (!linkId || grantRetry.current?.linkId === linkId) return;
        const attempt = { linkId };
        grantRetry.current = attempt;
        setRetry(attempt);
        try {
            await refetchGrant(undefined, PROXY_REREAD_DEADLINE_MS);
        } finally {
            if (grantRetry.current === attempt) {
                grantRetry.current = undefined;
                setRetry(undefined);
            }
        }
    };
    const {
        coverageList,
        fetchCoveragesWithPolling,
        getCoverageDisplay,
        isCoverageExpired,
        archiveCoverage,
        createCoverage,
    } = useCoverageServiceContext();

    // Adding and editing open over the list. A route id (insurance/new, insurance/:id) opens it on arrival.
    const { coverageId: routeCoverageId } = useParams<{ coverageId?: string }>();
    const [overlayId, setOverlayId] = useState<string | null>(routeCoverageId ?? null);
    const canEditPayer = Boolean(!billingPatient && practiceAuthorized
        && overlayId && patientState?.id && (
        billingWorkspace || workspace === STAFF_WORKSPACES.RECEPTIONIST
    ) && (overlayId === 'new' ? mayCall('POST', '/Coverage') === true
        : mayCall('PUT', '/Coverage/*') === true && coverageList?.some(coverage => coverage.id === overlayId
            && coverage.beneficiary?.reference === `Patient/${patientState.id}`)));
    const lookupPractice = patientState?.id && (canEditPayer || hasProductEligibility || fixtureEligibility)
        && mayCall('GET', insuranceClearinghousePath) === true ? organizationId : undefined;
    const [choiceAttempt, setChoiceAttempt] = useState(0);
    const lookupKey = lookupPractice ? JSON.stringify([writeThroughViewer(), lookupPractice, patientState?.id, choiceAttempt]) : undefined;
    const [choice, setChoice] = useState<{ key: string; clearinghouse: EligibilityClearinghouse | null }>();
    useEffect(() => {
        setChoice(undefined);
        if (!lookupPractice || !lookupKey) return;
        const controller = new AbortController();
        void get<{ clearinghouse?: unknown }>(environment.fhirBaseApi + insuranceClearinghousePath, {
            organizationId: lookupPractice, cache: 'no-store', signal: controller.signal, quietErrorStatus: [403, 404, 503],
        }).then(answer => {
            const clearinghouse = answer?.clearinghouse;
            if (!controller.signal.aborted && (clearinghouse === null || clearinghouse === 'stedi' || clearinghouse === 'claim-md')) {
                setChoice({ key: lookupKey, clearinghouse });
            }
        }).catch(() => undefined);
        return () => controller.abort();
    }, [get, lookupKey, lookupPractice]);
    const currentChoice = choice?.key === lookupKey ? choice : undefined;
    const clearinghouse = currentChoice?.clearinghouse ?? undefined;
    const editClaimMdPayer = canEditPayer && clearinghouse === 'claim-md';
    const editStediPayer = Boolean(canEditPayer && insuranceEnabled);
    const productEligibility = hasProductEligibility
        && (clearinghouse === 'claim-md' || (clearinghouse === 'stedi' && insuranceEnabled && !environment.inSandboxMode));
    const closeOverlay = () => {
        setOverlayId(null);
        if (routeCoverageId) navigate('..', { relative: 'path' });
    };
    // The list stays mounted under the overlay, so a save refreshes it here rather than on remount.
    const afterSave = async (savedId?: string) => {
        closeOverlay();
        if (!patientState) return;
        try {
            await fetchCoveragesWithPolling(patientState, true, savedId);
        } catch (err) {
            setError(describeWriteFailure(err, 'Saved, but the list could not be refreshed'));
        }
    };
    const [loading, setLoading] = useState<boolean>(false);
    /**
 * HAS THE SERVER BEEN ASKED YET? - and it is NOT the same question as `loading`.
 *
 * `loading` starts `false` and the effect that raises it runs after the first paint, so for one frame
 * - and indefinitely while `patientState` is still resolving, since the effect returns early - this
 * screen rendered *"No insurance coverage on file."* about a patient it had never looked up.
 * That is an ASSERTION, not an empty state, and is the same defect on a bill.
 */
    // Keyed by patient: a switch to the next patient is not yet asked for, whatever the last one was.
    const [askedFor, setAskedFor] = useState<string | undefined>();
    const everAsked = !!patientState?.id && askedFor === patientState.id;
    const [error, setError] = useState<string | undefined>();
    const isReadOnly = Boolean(billingPatient) || userRole === USER_ROLES.PRACTITIONER || proxyUnknown || proxyCannotAdd;

    /**
 * WHO IS READING THIS SCREEN, because the same page serves three of them and the copy was written
 * for only one. `DismissibleAlert` said *"Patient is marked as Uninsured"* - correct at a front desk,
 * and a patient reading about themselves in the third person on their own portal.
 * Only the SUBJECT gets "you". A RelatedPerson is acting on somebody else's behalf, so they read the
 * same sentences staff do - the alternative is telling a father that *he* is uninsured when it is his
 * daughter's record. Never branch on `!isReadOnly`: that is a WRITE permission and it is true for
 * staff and caregivers alike.
 */
    // A helper signs in as a Patient and then switches in, so the role alone cannot decide "you": the page
    // speaks to the subject only when nobody is acting for them.
    const viewerIsSubject = userRole === USER_ROLES.PATIENT && !actingAs;
    const subject = viewerIsSubject ? 'you' : 'this patient';
    const possessive = viewerIsSubject ? 'your' : "this patient's";
    // The patient portal's own Insurance page, drawn as the deck: a title row with Add insurance, the
    // sentence under it and Mark as Uninsured on its own line. Staff mounts keep their compact header.
    const ownPage = useLocation().pathname.startsWith('/dashboard/patient/insurance');

    // The pending "Mark as..." choice. `null` = no dialog. One dialog for both, so the two explanations
    // cannot drift apart in tone or in what they promise.
/*
 * COVERAGE HAS TWO ANSWERS, NOT THREE, AND THIS USED TO OFFER THE THIRD.
 *
 * Spencer, 2026-09-04, having ruled it "many many times now": a patient tells the practices in their care
 * either that they have a plan, or that they have none right now. There is no standing "self pay" status.
 *
 * His reasoning, in his words: "If someone is insured but for some reason chooses to self pay, that would
 * be a per visit scenario. Nobody would have insurance and opt to ALWAYS self pay everywhere all the
 * time." Paying out of pocket is a decision about ONE encounter, taken at the desk for that visit. It
 * belongs to billing, never to a patient-level flag that follows somebody to every practice they attend -
 * and a standing flag is WRONG the moment they use their plan anywhere.
 *
 * WHAT IS REMOVED IS THE WAY TO CREATE ONE, not the ability to read one. `isSelfPayCoverage` and its badge
 * stay, so a record that already carries the code still renders honestly instead of going blank.
 *
 * Not to be confused with billing's per-visit handling: a visit a patient pays for directly is legitimate
 * and lives on the charge. What is banned is the persistent status.
 */
    const [pendingMark, setPendingMark] = useState<'uninsured' | null>(null);

    // A failed read is not an empty record: it gets its own notice and retry, never "No insurance on file".
    const [loadFailed, setLoadFailed] = useState(false);
    const [loadAttempt, setLoadAttempt] = useState(0);

    useEffect(() => {
        if (!patientState) return;

        const load = async () => {
            setLoading(true);
            setLoadFailed(false);
            try {
                await fetchCoveragesWithPolling(patientState);
            } catch (err) {
                console.error('Failed to load coverages:', err);
                setLoadFailed(true);
            } finally {
                setLoading(false);
                setAskedFor(patientState.id);
            }
        };

        load();
    }, [patientState, loadAttempt]);

    // The list is shared across patients, so it can still hold the last one's records while this loads.
    const sorted = coverageList
        .filter((c) => !!patientState?.id && c.beneficiary?.reference?.split('/').pop() === patientState.id)
        .sort((a, b) => (a.order ?? 99) - (b.order ?? 99));

    const activeUninsuredCoverage = sorted.find(
        c => c.status === 'active' && isUninsuredCoverage(c) && !isCoverageExpired(c)
    );

    /*
     * COVERAGE HAS TWO ANSWERS - A PLAN, OR NONE RIGHT NOW - AND A LAPSED PLAN IS NEITHER.
     *
     * `status` alone cannot answer "is this current?" and no write can keep it able to: a plan that is
     * in force today lapses tomorrow with nobody touching the record, so only a value DERIVED from
     * `period` stays true as time passes. `status` is the record's lifecycle; currency is derived.
     *
     * Measured 2026-09-05: a plan edited to end two months ago was stored `status: active` and the page
     * said nothing, so the patient was left believing the question had been answered while the practice
     * had no current answer on file.
     */
    const currentAnswer = sorted.find(c => c.status === 'active' && !isCoverageExpired(c));
    const everythingOnFileHasLapsed = sorted.length > 0 && !currentAnswer;
    // The portal page states "uninsured" in its sentence above the plans (deck: "the banner says so, and
    // the plans stay"), so the answer is not also drawn as a plan card there.
    const shown = ownPage ? sorted.filter((c) => !isUninsuredCoverage(c)) : sorted;
    const showClearinghouseHint = currentChoice?.clearinghouse === null && shown.some(coverage =>
        (hasProductEligibility || (fixtureEligibility && coverage.id === testFixture?.coverageId))
        && coverage.id && FHIR_ID.test(coverage.id) && coverage.beneficiary?.reference === `Patient/${patientState?.id}`
        && !isUninsuredCoverage(coverage) && !isSelfPayCoverage(coverage),
    );

    const buildNoPayerFhir = (patient: Patient, code: string, display: string, system: string): Coverage => ({
        resourceType: 'Coverage',
        status: 'active',
        beneficiary: { reference: `Patient/${patient.id}` },
        subscriber: { reference: `Patient/${patient.id}` },
        payor: [{ reference: `Patient/${patient.id}`, display: 'Self' }],
        type: {
            coding: [{ system, code, display }],
            text: display,
        },
    });

    // THIS IS THE DESTRUCTIVE ONE, and it is destructive even when it looks like a label change:
    // marking uninsured ARCHIVES every other active coverage. That is why it is the only branch whose
    // dialog has to state a consequence rather than a definition.
    const coveragesUninsuredWouldArchive = sorted.filter(c => c.status === 'active' && !isUninsuredCoverage(c));

    const handleMarkAsUninsured = async () => {
        if (!patientState || isReadOnly) return;
        // THE `window.confirm` IS GONE, and losing it is the point rather than a side effect. It fired
        // ONLY when there were records to archive, so the first-time case - the patient with nothing on
        // file, which is every new patient - went straight through with no explanation at all. And its
        // one sentence named a count without ever saying what "uninsured" means or who sees it.
        const activeToCancel = coveragesUninsuredWouldArchive;
        setLoading(true);
        setError(undefined);
        try {
            await Promise.all(activeToCancel.map(c => archiveCoverage(c, 'no-longer-applies')));
            const resource = buildNoPayerFhir(patientState, 'UNINSURED', 'Uninsured', 'https://akashichealthrecords.com/fhir/coverage-type');
            const result = await createCoverage(resource);
            await fetchCoveragesWithPolling(patientState, true, result.id);
        } catch (err) {
            // A refusal is relayed in the server's words - "Please try again" is the wrong advice on one;
            // only a gateway's own wording is replaced.
            setError(describeWriteFailure(err, 'Could not mark as uninsured'));
        } finally {
            setLoading(false);
        }
    };

    const getPriorityLabel = (coverage: Coverage): string => {
        const order = coverage.order ?? 1;
        return PRIORITY_LABEL[order] ?? `Priority ${order}`;
    };

    const getPriorityClass = (coverage: Coverage): string => {
        return PRIORITY_CLASS[coverage.order ?? 1] ?? 'ak-pill ak-pill--square';
    };

    return (
        <div>
            {/* A PLAIN FLEX ROW, NOT `<Flex wrap>`. At 390px the WordPress component drew the three
                buttons ON TOP of the sentence beside them - overlapping text, both unreadable. It did
                not wrap despite the `wrap` prop and despite the `min-width` this file already carries
                for exactly that purpose. `.coverage-head` owns the wrapping now, and the buttons wrap
                as a group rather than splitting.
                There were THREE buttons when that was written. The self-pay one has since been removed
                as a standing status, so the crowding described here is easier than it was. */}
            {ownPage ? (
                <div className="coverage-top">
                    <div className="coverage-titlerow">
                        <h1 className="ak-page-title coverage-title">Insurance</h1>
                        {!isReadOnly && (
                            <button type="button" className="btn btn-blue" onClick={() => setOverlayId('new')}>
                                <Plus />
                                Add insurance
                            </button>
                        )}
                    </div>
                    {!isReadOnly && (
                        <p className="ak-page-title__sub coverage-sub">
                            {viewerIsSubject
                                ? 'Add your insurance plans or mark yourself as uninsured. You can update this anytime.'
                                : 'Add their insurance plans or mark them as uninsured. This can be updated anytime.'}
                        </p>
                    )}
                    {!isReadOnly && !activeUninsuredCoverage && (
                        <div className="coverage-markrow">
                            <button type="button" className="btn btn-amber-ghost-sm" onClick={() => setPendingMark('uninsured')}>
                                Mark as Uninsured
                            </button>
                        </div>
                    )}
                </div>
            ) : (
            <>
            {/* Named like the chart's other tabs, for read-only viewers too. */}
            {!billingPatient && <h1 className="ak-page-title">Insurance</h1>}
            <div className="coverage-head">
                {/* THE EXPLANATION HAS TO EXIST BEFORE THE CLICK, not only inside the confirmation.
                    The buttons sat here with nothing saying what they meant, and a patient saying they
                    are uninsured is making a billing-relevant statement about themselves. A dialog
                    reached by pressing the button they are unsure about is not an answer to being
                    unsure. */}
                {!isReadOnly && (
                    <Text variant="muted" className="coverage-intro-text">
                            {viewerIsSubject
                                ? 'Tell the practices involved in your care how your care is paid for — add an insurance plan, or say that you have no insurance right now. You can change this at any time.'
                                : 'Record how this patient pays for their care — add an insurance plan, or mark them as uninsured. This can be changed at any time.'}
                    </Text>
                )}
                <div className="coverage-head__actions">
                {!isReadOnly && !activeUninsuredCoverage && (
                    <button type="button" className="btn btn-amber-ghost-sm" onClick={() => setPendingMark('uninsured')}>
                        Mark as Uninsured
                    </button>
                )}
                {/* ADD INSURANCE STAYS WHILE THE RECORD IS UNINSURED, and that asymmetry was the defect.
                    Going uninsured was one press; coming back was two steps a patient had to work out
                    for themselves, because this button disappeared and the only route was to delete the
                    answer they had deliberately given. The deck settles it - being uninsured is the
                    absence of plans, and the way out of it is the Add insurance button already on the
                    page.

                    It is the commonest good news in this flow. A plan lapses, a job starts, a parent's
                    plan ends at 26, and the direction people travel with good news was the harder one.

                    `Mark as Uninsured` above stays hidden while it is already the answer, which is not
                    the same shape: that one would be a no-op, this one is the only way forward. */}
                {!isReadOnly && (
                    <button
                        type="button"
                        className="btn btn-blue"
                        onClick={() => setOverlayId('new')}
                    >
                        <Plus />
                        Add insurance
                    </button>
                )}
                </div>
            </div>
            </>
            )}
            <div className="ak-page-body">
            {!ownPage && <Spacer margin="8" />}

            {proxyUnknown && (
                <Alert variant={latestFailed ? 'destructive' : 'default'} className="mb-4">
                    <AlertTitle>
                        {grantLoading || retryingGrant
                            ? 'Checking if you can change insurance…'
                            : 'We couldn’t check if you can change insurance.'}
                    </AlertTitle>
                    <AlertDescription className="grid justify-items-start gap-1">
                        <button type="button" className="btn btn-blue-ghost-sm" disabled={retryingGrant}
                                onClick={() => void checkInsuranceAccess()}>
                            Check again
                        </button>
                    </AlertDescription>
                </Alert>
            )}

            {proxyCannotAdd && (
                <>
                    <DismissibleAlert status="info">
                        <span data-testid="proxy-cannot-add">
                            {describeProxyCannotAddToRecord(actingAs?.subjectName)}
                        </span>
                    </DismissibleAlert>
                    <Spacer margin="4" />
                </>
            )}

            {everythingOnFileHasLapsed && !ownPage && (
                <>
                    <DismissibleAlert status="warning">
                        {isReadOnly
                            ? 'Every plan on file has ended.'
                            : viewerIsSubject
                                ? 'All insurance plans on file have ended. Add a current plan, or record that you have no insurance right now.'
                                : 'Every plan on file has ended, so this patient has no current answer on record for how their care is paid for. Add an insurance plan, or mark them as uninsured.'}
                    </DismissibleAlert>
                    <Spacer margin="4" />
                </>
            )}

            {activeUninsuredCoverage && ownPage && (
                <p className="coverage-unsaid">
                    {viewerIsSubject ? 'You’ve indicated you’re uninsured' : 'This patient is marked as uninsured'}
                    {isReadOnly ? '.' : ' — add an insurance plan if this has changed.'}
                </p>
            )}
            {!isReadOnly && activeUninsuredCoverage && !ownPage && (
                <>
                    {/* THE BANNER STAYS AND ITS INSTRUCTION GOES. "Edit or remove that record before
                        adding insurance coverage" described a detour that no longer exists - Add
                        Insurance is on the page now and clears this answer itself. The sentence that
                        remains is the one doing the work: an uninsured record is a deliberate answer
                        and has to keep reading as one, never as data somebody forgot to fill in. */}
                    <DismissibleAlert status="warning">
                        {viewerIsSubject ? 'You are' : 'This patient is'} marked as <strong>Uninsured</strong>.
                        {' '}Adding a plan replaces that answer.
                    </DismissibleAlert>
                    <Spacer margin="4" />
                </>
            )}

            {error && (
                <>
                    <DismissibleAlert status="error" onDismiss={() => setError(undefined)}>
                        {error}
                    </DismissibleAlert>
                    <Spacer margin="4" />
                </>
            )}

            {loading || !everAsked ? (
                <AppSpinner />
            ) : loadFailed ? (
                <Alert variant="destructive">
                    <AlertTitle>We couldn&rsquo;t load {viewerIsSubject ? 'your' : 'this patient’s'} insurance.</AlertTitle>
                    <AlertDescription className="grid justify-items-start gap-1">
                        <p>It is temporarily unavailable. Try again.</p>
                        <button type="button" className="btn btn-blue-ghost-sm" onClick={() => setLoadAttempt((attempt) => attempt + 1)}>
                            Try again
                        </button>
                    </AlertDescription>
                </Alert>
            ) : (
                <>
                    {shown.length === 0 && !(ownPage && activeUninsuredCoverage) ? (
                        // The shared empty state, not a hand-rolled one. NO action prop: the
                        // "Add Insurance" button is already in the header two inches above, and an empty
                        // state that duplicates a control already on screen buys nothing. The description
                        // NAMES that action instead - except for a read-only viewer, who has no such
                        // button and must not be told to press one.
                        // The branch is about which CONTROLS exist, never about who is reading: this
                        // page's own note warns that write permission is not reader identity, so the
                        // read-only sentence names nobody.
                        <EmptyState
                            icon={ownPage ? undefined : ShieldOff}
                            className={ownPage ? 'ak-card' : ''}
                            title="No insurance on file"
                            description={isReadOnly
                                ? 'No coverage has been recorded yet.'
                                : 'Add an insurance plan or mark as uninsured.'}
                        />
                    ) : (
                        <div className="coverage-list ahr-list-stack">
                            {showClearinghouseHint && (
                                <p className="ak-field-help">
                                    {userRole === USER_ROLES.ADMIN && mayCall('PUT', insuranceClearinghousePath) === true
                                        ? 'Choose a clearinghouse in Billing settings to check eligibility.'
                                        : 'Ask a practice administrator to choose an insurance clearinghouse in Billing settings.'}
                                </p>
                            )}
                            {shown.map((coverage: Coverage) => {
                                const displayTitle = getCoverageDisplay(coverage);
                                const expired = isCoverageExpired(coverage);
                                const cancelled = coverage.status === 'cancelled';
                                const uninsured = isUninsuredCoverage(coverage);
                                const selfPay = isSelfPayCoverage(coverage);

                                const content = (
                                    <>
                                        <span className="coverage-card__body">
                                            <span className="coverage-item-title">{displayTitle}</span>
                                            <span className="coverage-card__meta">
                                                {uninsured ? (
                                                    <span className="ak-pill ak-pill--square ak-pill--warn">Uninsured</span>
                                                ) : selfPay ? (
                                                    <span className="ak-pill ak-pill--square ak-pill--ok">Self Pay</span>
                                                ) : (
                                                    <span className={getPriorityClass(coverage)}>{getPriorityLabel(coverage)}</span>
                                                )}
                                                {expired && <span className="ak-pill ak-pill--square ak-pill--bad">Expired</span>}
                                                {cancelled && <span className="ak-pill ak-pill--square">Cancelled</span>}
                                                {coverage.period?.end && (
                                                    <span className="coverage-expires-text">
                                                        {/* formatDate guards the date-only off-by-one. A passed date stands
                                                            beside its Expired badge with no future tense, as the deck draws it. */}
                                                        {expired ? '' : 'Expires: '}
                                                        {formatDate(coverage.period.end)}
                                                    </span>
                                                )}
                                            </span>
                                        </span>
                                        {!isReadOnly && <Pencil className="coverage-card__pencil" aria-hidden="true" />}
                                    </>
                                );

                                // The whole card opens the edit overlay; the pencil only marks that it does.
                                const card = isReadOnly ? (
                                    <div className="coverage-list__item coverage-card ahr-list-card" key={coverage.id}>{content}</div>
                                ) : (
                                    <button
                                        type="button"
                                        className="coverage-list__item coverage-card ahr-list-card"
                                        key={coverage.id}
                                        aria-label={`Edit ${displayTitle}`}
                                        onClick={() => setOverlayId(coverage.id as string)}
                                    >
                                        {content}
                                    </button>
                                );
                                const fixture = !hasProductEligibility && clearinghouse === 'stedi'
                                    && Boolean(fixtureEligibility && coverage.id === testFixture?.coverageId);
                                if ((!productEligibility && !fixture) || !organizationId || !coverage.id || !FHIR_ID.test(coverage.id) || !patientState?.id
                                    || coverage.beneficiary?.reference !== `Patient/${patientState.id}` || uninsured || selfPay) return card;
                                const payers = Array.isArray(coverage.payor)
                                    ? coverage.payor.filter(payor => payor?.identifier?.system === STEDI_PAYER_ID_SYSTEM) : [];
                                const stediPayerId = payers.length === 1 && payers[0] === coverage.payor?.[0] ? payers[0].identifier?.value : undefined;
                                const provider = fixture ? 'stedi' : clearinghouse;
                                const claimMd = provider === 'claim-md';
                                const payerId = claimMd ? readClaimMdPayerId(coverage) : stediPayerId;
                                const ready = claimMd ? Boolean(payerId) : billingNpis.length === 1
                                    && isValidNpi(billingNpis[0].value ?? '') && Boolean(payerId && isStediPayerId(payerId));
                                const coverageVersion = coverage.meta?.versionId;
                                const version = coverageVersion && FHIR_ID.test(coverageVersion) ? coverageVersion : undefined;
                                return (
                                    <div key={coverage.id}>
                                        {card}
                                        <StediEligibilityCheck
                                            organizationId={organizationId}
                                            patientId={patientState.id}
                                            coverageId={coverage.id}
                                            version={version}
                                            payerId={payerId}
                                            clearinghouse={provider}
                                            fixture={fixture}
                                            ready={coverage.status === 'active' && !expired && ready}
                                            onClearinghouseChanged={() => setChoiceAttempt(attempt => attempt + 1)}
                                        />
                                    </div>
                                );
                            })}
                        </div>
                    )}
                    {/* Plans on file, none covering anything: the deck states it under the list. */}
                    {ownPage && everythingOnFileHasLapsed && (
                        <div className="coverage-lapsed">
                            <EmptyState
                                className="ak-card"
                                title="No active insurance on file"
                                description={isReadOnly
                                    ? 'Every plan listed has expired or been cancelled.'
                                    : 'Every plan listed has expired or been cancelled. Add an insurance plan or mark as uninsured.'}
                            />
                        </div>
                    )}
                </>
            )}

            </div>
            {/* WHAT EACH SENTENCE IS FOR, so a later edit does not quietly drop the half that matters:
                what it MEANS · who SEES it · whether it can be UNDONE. The run's finding was all three
                missing, and the third is the one with teeth — self pay is a label you can lift, while
                uninsured takes the insurance already on file with it. */}
            <AlertDialog
                open={pendingMark !== null && !isReadOnly}
                onOpenChange={(open) => { if (!open) setPendingMark(null); }}
            >
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <AlertDialogTitle>
                            {`Mark ${viewerIsSubject ? 'yourself' : 'this patient'} as uninsured?`}
                        </AlertDialogTitle>
                        <AlertDialogDescription>
                            {`Uninsured means ${subject} ${viewerIsSubject ? 'have' : 'has'} no health insurance at the moment. It is recorded on ${possessive} insurance details, so the practices involved in ${possessive} care can see it.`}
                        </AlertDialogDescription>
                    </AlertDialogHeader>

                    {/* A SECOND PARAGRAPH ONLY WHEN THERE IS A CONSEQUENCE TO STATE. Written as its own
                        block rather than appended to the description so it cannot be skimmed past, and
                        counted from the same array the handler archives from — a hand-written "your
                        insurance" here would be a claim the code could contradict. */}
                    {(
                        <p className="text-sm">
                            {coveragesUninsuredWouldArchive.length > 0
                                ? `This also removes the ${coveragesUninsuredWouldArchive.length} insurance record${coveragesUninsuredWouldArchive.length > 1 ? 's' : ''} already on file. Insurance can be added again later, but the details will have to be entered again.`
                                : 'Adding an insurance plan later replaces this answer.'}
                        </p>
                    )}

                    <AlertDialogFooter>
                        <AlertDialogCancel className="btn btn-amber" disabled={loading}>Leave it as it is</AlertDialogCancel>
                        <button
                            type="button"
                            className="btn btn-blue"
                            disabled={loading}
                            onClick={() => {
                                setPendingMark(null);
                                void handleMarkAsUninsured();
                            }}
                        >
                            Mark as Uninsured
                        </button>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>

            <Dialog open={overlayId !== null && !isReadOnly} onOpenChange={(open) => { if (!open) closeOverlay(); }}>
                <DialogContent className="coverage-overlay max-h-[86svh] overflow-y-auto overscroll-contain sm:max-w-[640px]">
                    <DialogHeader className="text-left">
                        <DialogTitle>{overlayId === 'new' ? 'Add insurance' : 'Edit insurance'}</DialogTitle>
                        <DialogDescription className="sr-only">
                            {overlayId === 'new' ? 'Add an insurance plan.' : 'Change this plan, or set its status.'}
                        </DialogDescription>
                    </DialogHeader>
                    {overlayId !== null && (
                        <CoveragePage key={JSON.stringify([organizationId, patientState?.id, overlayId])}
                            coverageId={overlayId} onExit={closeOverlay} onSaved={afterSave} overlay
                            editClaimMdPayer={editClaimMdPayer}
                            editStediPayer={editStediPayer}
                            suggestTestPayer={editStediPayer && !editClaimMdPayer && overlayId === testFixture?.coverageId} />
                    )}
                </DialogContent>
            </Dialog>
        </div>
    );
};

export default CoverageListPage;
