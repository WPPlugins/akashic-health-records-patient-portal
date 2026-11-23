import { useCallback, useEffect, useId, useMemo, useState } from 'react';
import { SelectControl } from "../../../components/ui/select-control";
import { TextControl } from "../../../components/ui/text-control";
import { FormTokenField } from "../../../components/ui/form-token-field";
import { Spinner } from "../../../components/ui/spinner";
import { InputControl } from "../../../components/ui/input-control";
import { DismissibleAlert } from '../../../components/ui/dismissible-alert';
import { Flex, FlexItem } from '../../../components/ui/flex';
import { Spacer } from '../../../components/ui/spacer';
import { Modal } from '../../../components/ui/wp-modal-shim';
import { HealthcareService, Location } from 'fhir/r4';
import { toast } from 'sonner';
import {
    IValueSet,
    useAuthServiceContext,
    useHealthcareServiceServiceContext,
} from '../../../services';
import { useFhirLocations } from '../../../hooks';
import type { ServiceCategory } from '../../../config/serviceCategories';
import {
    MIN_SNOMED_SEARCH_CHARS, SNOMED_SYSTEM, usePracticeServiceCategories, useScopedServiceTypeSearch,
} from '../../../components/ServiceTypeSearch/useScopedServiceTypeSearch';
import {
    SERVICE_DEFAULT_DURATION_EXTENSION_URL,
    DURATION_QUICK_PICK_MINUTES,
    getServiceDefaultDurationMinutes,
    isVisitLengthMinutes,
    VISIT_LENGTH_MINUTES_REQUIRED,
} from '../../../config/appointmentDuration';
import {
    SERVICE_PATIENT_SELF_BOOKABLE_EXTENSION_URL,
    getServiceSelfBookableDefault,
} from '../../../config/serviceSelfBookable';
import { getServicePriceCents, applyServicePrice } from '../../../config/servicePrice';
import {
    getServiceFutureAppointmentLimit,
    applyServiceFutureAppointmentLimit,
} from '../../../config/serviceFutureAppointmentLimit';
import {
    getServiceTelehealthEligibleDefault,
    applyServiceTelehealthEligible,
} from '../../../config/serviceTelehealthEligible';
import { applyServicePracticeCategory, replaceStandardCategory, servicePracticeCategoryOf } from '../../../config/servicePracticeCategory';
import { parseDollarsToCents } from '../../../utils/money';
import { onlySites } from '../../../utils/roomLocation';
import { widenerCopy } from '../../../utils/booking/bookabilityCopy';
// - WordPress's ToggleControl, swapped for the ui/* adapter. Same props, same JSX;
// only `__nextHasNoMarginBottom` is dropped, which means nothing outside WordPress.
import { ToggleControl } from '../../../components/ui/toggle-control';
import { VisitLengthField } from '../../../components/VisitLengthField/VisitLengthField';
import { relayServerFailure } from '../../../utils/fetchFailureMessage';

const TYPE_REQUIRED = 'Search and select a service type.';

// The slim "Add a service" editor (design §4). Persists a FHIR HealthcareService whose `type` is a SNOMED
// concept picked via live, category-scoped search (design §3) - the standard code is invisible plumbing. Every
// other HealthcareService field stays unset (still valid FHIR); the full editor remains the advanced/edit path.

interface AddServiceModalProps {
    onRequestClose: () => void;
    onSaved?: (service: HealthcareService) => void;
    // When provided, the modal edits this existing service (same slim convention) instead of creating a new one.
    service?: HealthcareService | null;
    onDeleted?: () => void;
    // Opens with this practice category chosen, as when adding a service under it.
    initialCategoryCode?: string;
}

const AddServiceModal = ({ onRequestClose, onSaved, service, onDeleted, initialCategoryCode }: AddServiceModalProps) => {
    const { categories, scopedCategories, loading: categoriesLoading, error: categoriesError } = usePracticeServiceCategories();
    const {
        createHealthcareService,
        updateHealthcareService,
        deleteHealthcareService,
        checkHealthcareService,
        isDeleteUnconfirmed,
        healthcareServicesList,
        setHealthcareServicesList,
    } = useHealthcareServiceServiceContext();
    const { wpOrganization } = useAuthServiceContext();
    const { locationsList } = useFhirLocations();

    const isEdit = Boolean(service?.id);

    const [categoryCode, setCategoryCode] = useState(initialCategoryCode ?? servicePracticeCategoryOf(service) ?? '');
    const [query, setQuery] = useState('');
    const [selectedConcept, setSelectedConcept] = useState<IValueSet | undefined>(() => {
        const coding = service?.type?.[0]?.coding?.[0];
        return coding?.code
            ? { system: coding.system ?? '', code: coding.code, display: coding.display ?? service?.name ?? coding.code }
            : undefined;
    });
    const [name, setName] = useState(() => service?.name ?? '');
    const nameInputId = useId();
    const [locationIds, setLocationIds] = useState<string[]>(() =>
        (service?.location ?? [])
            .map((ref) => ref.reference?.split('/').pop())
            .filter((id): id is string => Boolean(id)),
    );
    const [active, setActive] = useState(() => service?.active !== false);
    const [selfBookable, setSelfBookable] = useState(() => getServiceSelfBookableDefault(service));
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<string | undefined>();
    const [confirmingDelete, setConfirmingDelete] = useState(false);
    const [deleteUnconfirmed, setDeleteUnconfirmed] = useState(false);
    const [checkWords, setCheckWords] = useState<string>();

    // Per-service duration override. '' = inherit the org default; a number string = a quick-pick; 'custom' reveals
    // a free minutes input (uncapped - e.g. a multi-day hospital stay).
    const [durationValue, setDurationValue] = useState<string>(() => {
        const existing = getServiceDefaultDurationMinutes(service ?? undefined);
        if (!existing) return '';
        return DURATION_QUICK_PICK_MINUTES.includes(existing) ? String(existing) : 'custom';
    });
    const [customDurationMinutes, setCustomDurationMinutes] = useState<string>(() => {
        const existing = getServiceDefaultDurationMinutes(service ?? undefined);
        return existing && !DURATION_QUICK_PICK_MINUTES.includes(existing) ? String(existing) : '';
    });

    // Optional list price, as dollars text (e.g. "49.99"); blank = unpriced.
    const [priceInput, setPriceInput] = useState<string>(() => {
        const cents = getServicePriceCents(service);
        return cents === undefined ? '' : (cents / 100).toFixed(2);
    });

    // Whether this service may be delivered by video at all. Absent resolves to false, and the default
    // is deliberately OFF - you can do a consultation by video and you cannot perform surgery by video,
    // and nothing about a HealthcareService says which it is.
    const [telehealthEligible, setTelehealthEligible] = useState(() =>
        getServiceTelehealthEligibleDefault(service),
    );

    // Optional cap on how many upcoming appointments a patient may hold for this service; blank = no cap.
    const [futureLimitInput, setFutureLimitInput] = useState<string>(() => {
        const limit = getServiceFutureAppointmentLimit(service);
        return limit === undefined ? '' : String(limit);
    });

    const selectedCategory = useMemo<ServiceCategory | undefined>(
        () => categories.find((category) => category.code === categoryCode),
        [categories, categoryCode],
    );

    // A new service defaults to the first practice type; an edit keeps what it had, even no category.
    useEffect(() => {
        if (!isEdit && !categoryCode && scopedCategories.length > 0) {
            setCategoryCode(scopedCategories[0].code);
        }
    }, [isEdit, scopedCategories, categoryCode]);

    // The same scoped search the full service editor uses; it rests while a concept is chosen.
    const { results, searching, failed: searchFailed, empty: searchEmpty } = useScopedServiceTypeSearch(
        selectedCategory, query, Boolean(selectedConcept),
    );

    /*
     * THE NAME IS SEEDED FROM THE CONCEPT, NOT OWNED BY IT, and the difference is the whole point of the
     * field. Its own help text says "What your practice calls it - patients and staff see this label", so
     * a practice offering a first consultation and a follow-up that share one SNOMED concept has to be
     * able to tell them apart. Overwriting a name they already typed takes that away silently, and it is
     * what happened: picking a type unconditionally assigned the concept's display, so a service saved as
     * "Walk945 Index Check" came back as "Consultation", indistinguishable from an existing row on the
     * list the booking funnel reads from.
     *
     * SO THE SEED ONLY APPLIES TO A NAME THE PRACTICE HAS NOT WRITTEN. An empty field takes the display -
     * which is the convenience this was for - and so does one still holding the PREVIOUS concept's
     * display, because that text was ours rather than theirs and leaving it stale would be worse. Anything
     * else is theirs and is left alone.
     */
    const nameIsOursToReplace = useCallback(
        () => name.trim() === '' || name === selectedConcept?.display,
        [name, selectedConcept],
    );

    const resetTypeSelection = useCallback(() => {
        // Clearing the type must not destroy a name the practice typed either - the usual reason to clear
        // it is to look for a better-fitting concept for the service they have already named.
        if (nameIsOursToReplace()) setName('');
        setSelectedConcept(undefined);
        setQuery('');
    }, [nameIsOursToReplace]);

    const pickConcept = (concept: IValueSet) => {
        if (nameIsOursToReplace()) setName(concept.display);
        setSelectedConcept(concept);
        setError((now) => (now === TYPE_REQUIRED ? undefined : now));
    };

    const locationOptions = useMemo(
        () =>
            onlySites(locationsList)
                .filter((location) => location.id)
                .map((location) => ({ id: location.id as string, label: location.name || (location.id as string) })),
        [locationsList],
    );

    const normalizedName = name.trim().toLowerCase();
    const sameName = normalizedName && healthcareServicesList.find((each) =>
        each.id !== service?.id && each.name?.trim().toLowerCase() === normalizedName,
    );
    const duplicateNameWarning = sameName
        ? `The practice already has a service called "${sameName.name?.trim()}". Edit that one, or use a different name.`
        : undefined;

    const handleSave = async () => {
        const organization = wpOrganization.current;
        if (!organization?.id) {
            setError('We could not find your practice. Try again.');
            return;
        }
        if (searching) return;
        if (!selectedConcept) {
            setError(TYPE_REQUIRED);
            return;
        }
        if (!name.trim()) {
            setError('Enter a service name.');
            return;
        }
        if (sameName) {
            setError(undefined);
            document.getElementById(nameInputId)?.focus();
            return;
        }
        const trimmedPrice = priceInput.trim();
        const priceCents = trimmedPrice === '' ? undefined : parseDollarsToCents(trimmedPrice);
        if (trimmedPrice !== '' && (priceCents === undefined || priceCents < 0)) {
            setError('Enter a valid price (e.g. 49.99), or leave it blank.');
            return;
        }
        // Word for word the other editor's rule, because a value one editor stores and the other refuses
        // is two screens disagreeing about the same setting. Zero is refused rather than coerced: it
        // would be a closure, not a cap, and `getServiceFutureAppointmentLimit` ignores it anyway.
        const trimmedFutureLimit = futureLimitInput.trim();
        const futureLimit = trimmedFutureLimit === '' ? undefined : Number(trimmedFutureLimit);
        if (
            futureLimit !== undefined
            && (!Number.isInteger(futureLimit) || futureLimit < 1)
        ) {
            setError('Enter a whole number of one or more, or leave it blank for no limit.');
            return;
        }
        if (durationValue === 'custom' && !isVisitLengthMinutes(customDurationMinutes)) {
            setError(VISIT_LENGTH_MINUTES_REQUIRED);
            return;
        }

        setSaving(true);
        setError(undefined);
        try {
            // A site the service already names is kept as saved, so a list still loading or failed never drops it.
            const selectedLocations = locationIds
                .map((id) => service?.location?.find((ref) => ref.reference?.split('/').pop() === id)
                    ?? (() => {
                        const location = locationsList.find((candidate: Location) => candidate.id === id);
                        return location ? { reference: `Location/${location.id}`, display: location.name } : undefined;
                    })())
                .filter((ref): ref is NonNullable<typeof ref> => Boolean(ref));

            // The interoperable key: a SNOMED concept. `text` carries the practice's friendly label.
            const typeConcept = {
                coding: [
                    { system: SNOMED_SYSTEM, code: selectedConcept.code, display: selectedConcept.display },
                ],
                text: name.trim(),
            };

            // The first type is the one this form edits; any further types stay as saved, and an unchanged first type
            // keeps its other codings too.
            const editedTypes = (saved: HealthcareService) => {
                const [first, ...rest] = saved.type ?? [];
                const unchanged = first?.coding?.[0]?.code === selectedConcept.code;
                return [unchanged && first ? { ...first, text: name.trim() } : typeConcept, ...rest];
            };

            // Edit preserves every other field on the existing service (photo, category, insurances,...) and only
            // overrides the slim fields; create builds a fresh minimal-but-valid HealthcareService.
            // A changed practice category swaps only the taxonomy standard coding; unrelated codings stay.
            const withCategoryChange = (edited: HealthcareService): HealthcareService =>
                categoryCode === (servicePracticeCategoryOf(service) ?? '')
                    ? edited
                    : replaceStandardCategory(edited, categories, selectedCategory?.standardCategory);
            const healthcareService: HealthcareService = isEdit && service
                ? withCategoryChange({ ...service, active, name: name.trim(), type: editedTypes(service) })
                : {
                    resourceType: 'HealthcareService',
                    active,
                    name: name.trim(),
                    providedBy: {
                        reference: `Organization/${organization.id}`,
                        display: organization.name,
                    },
                    type: [typeConcept],
                    // Persist a STANDARD category coding only when the taxonomy supplies one - never our slug (§5).
                    ...(selectedCategory?.standardCategory
                        ? { category: [{ coding: [selectedCategory.standardCategory] }] }
                        : {}),
                };
            // Location: set the chosen sites, or "all locations" (omit - HealthLake rejects empty arrays).
            if (selectedLocations.length > 0) {
                healthcareService.location = selectedLocations;
            } else {
                delete healthcareService.location;
            }

            // Per-service duration override: set the chosen length, else inherit the org default (drop the ext).
            const durationMinutes =
                durationValue === ''
                    ? undefined
                    : durationValue === 'custom'
                      ? parseInt(customDurationMinutes, 10) || undefined
                      : parseInt(durationValue, 10);
            const baseExtensions = (healthcareService.extension ?? []).filter(
                (e) =>
                    e.url !== SERVICE_DEFAULT_DURATION_EXTENSION_URL &&
                    e.url !== SERVICE_PATIENT_SELF_BOOKABLE_EXTENSION_URL,
            );
            const nextExtensions = [...baseExtensions];
            if (durationMinutes && durationMinutes > 0) {
                nextExtensions.push({ url: SERVICE_DEFAULT_DURATION_EXTENSION_URL, valueInteger: durationMinutes });
            }
            // Always persist the org self-bookable default explicitly (absent defaults to true, but storing it
            // keeps the org's intent unambiguous).
            nextExtensions.push({ url: SERVICE_PATIENT_SELF_BOOKABLE_EXTENSION_URL, valueBoolean: selfBookable });
            if (nextExtensions.length > 0) {
                healthcareService.extension = nextExtensions;
            } else {
                delete healthcareService.extension;
            }

            // Applied last, on the fully-built service, so it only strips/replaces its own
            // extension and preserves the duration/self-bookable extensions set above.
            const pricedHealthcareService = applyServicePrice(healthcareService, priceCents);
            // Same contract as the price above and applied the same way round: it strips and replaces
            // only its own extension, so the duration and self-bookable ones set earlier survive.
            const cappedHealthcareService = applyServiceFutureAppointmentLimit(
                pricedHealthcareService,
                futureLimit,
            );
            // Last again, and for the third time the same reason: it replaces only its own extension, so
            // the duration, self-bookable, price and cap set above all survive.
            const videoHealthcareService = applyServiceTelehealthEligible(
                cappedHealthcareService,
                telehealthEligible,
            );
            const categorisedService = applyServicePracticeCategory(videoHealthcareService, categoryCode || undefined);

            const saved = isEdit
                ? await updateHealthcareService(categorisedService)
                : await createHealthcareService(categorisedService);
            setHealthcareServicesList((current) => [
                ...current.filter((existing) => existing.id !== saved.id),
                saved,
            ]);
            toast.success(isEdit ? 'Service updated.' : 'Service added.', { position: 'top-right' });
            onSaved?.(saved);
            onRequestClose();
        } catch (saveError) {
            setError(relayServerFailure(saveError, 'We could not save the service. Try again.'));
        } finally {
            setSaving(false);
        }
    };

    const handleDelete = async () => {
        if (!service?.id) return;
        setSaving(true);
        setError(undefined);
        try {
            await deleteHealthcareService(service);
            setHealthcareServicesList((current) => current.filter((existing) => existing.id !== service.id));
            toast.success('Service deleted.', { position: 'top-right' });
            onDeleted?.();
            onRequestClose();
        } catch (deleteError) {
            setSaving(false);
            if (isDeleteUnconfirmed?.(service)) {
                setConfirmingDelete(false);
                setDeleteUnconfirmed(true);
                setCheckWords(undefined);
                return;
            }
            setError(relayServerFailure(deleteError, 'We could not delete the service. Try again.'));
        }
    };

    // Check: the exact read. Neither answer ends the earlier request, so the service stays off booking either way.
    const handleCheckDelete = async () => {
        if (!service?.id || !checkHealthcareService) return;
        setSaving(true);
        try {
            const found = await checkHealthcareService(service.id);
            setCheckWords(found === 'absent'
                ? 'It is no longer listed, but we could not check if your earlier change finished.'
                : 'It is still listed, and the earlier request may still finish. You can delete it again.');
        } catch {
            setCheckWords('We could not check just now. Try again.');
        } finally {
            setSaving(false);
        }
    };

    return (
        <Modal title={isEdit ? 'Edit service' : 'Add a service'} onRequestClose={onRequestClose} size="medium">
            {deleteUnconfirmed && (
                <>
                    <DismissibleAlert status="warning">
                        <span role="status">
                            Deleting “{name.trim() || 'this service'}” could not be confirmed. It is not offered for booking until this is settled.
                            {checkWords && <> {checkWords}</>}
                        </span>
                        <span className="mt-2 flex gap-2">
                            <button type="button" className="btn btn-blue-ghost-sm" onClick={() => void handleCheckDelete()} disabled={saving}>Check again</button>
                            <button type="button" className="btn btn-red-ghost" onClick={() => void handleDelete()} disabled={saving}>Delete again</button>
                        </span>
                    </DismissibleAlert>
                    <Spacer margin={4} />
                </>
            )}
            {(error || categoriesError) && (
                <>
                    <DismissibleAlert status="error">
                        {error || categoriesError}
                    </DismissibleAlert>
                    <Spacer margin={4} />
                </>
            )}

            <SelectControl
                label="Category"
                value={categoryCode}
                options={[
                    ...(categoryCode
                        ? []
                        : [{ label: categoriesLoading ? 'Loading…' : 'Select a category…', value: '' }]),
                    ...scopedCategories.map((category) => ({ label: category.display, value: category.code })),
                ]}
                onChange={(value) => {
                    setCategoryCode(value);
                    resetTypeSelection();
                }}
            />
            <p className="ak-field-help">
                Showing categories for your practice types. To add a practice type, open Identity on the
                Practice Dashboard.
            </p>
            <Spacer margin={4} />

            {selectedConcept ? (
                <div className="flex items-center justify-between gap-3 rounded-md border px-3 py-2">
                    <div className="min-w-0">
                        <div className="truncate text-sm font-semibold">{selectedConcept.display}</div>
                    </div>
                    <button
                        type="button"
                        className="btn btn-blue-ghost"
                        onClick={resetTypeSelection}
                        disabled={saving}
                    >
                        Change
                    </button>
                </div>
            ) : (
                <>
                    <TextControl
                        label="Service type"
                        help={
                            selectedCategory
                                ? 'Pick the closest standard kind of visit, such as "consultation" for an office visit. You name the service yourself next, and patients see your name.'
                                : 'Choose a category first.'
                        }
                        value={query}
                        disabled={!selectedCategory}
                        onChange={setQuery}
                    />
                    {selectedCategory &&
                        query.trim().length > 0 &&
                        query.trim().length < MIN_SNOMED_SEARCH_CHARS && (
                            <div className="mt-2 text-sm text-muted-foreground">
                                Type at least {MIN_SNOMED_SEARCH_CHARS} characters to search.
                            </div>
                        )}
                    {searching && (
                        <div className="mt-2 flex items-center gap-2 text-sm text-muted-foreground">
                            <Spinner label="Searching for service types…" />
                            <span aria-hidden="true">Searching for service types…</span>
                        </div>
                    )}
                    {searchFailed && <p role="status" className="ak-field-help">Service types could not be loaded. Try another search.</p>}
                    {searchEmpty && <p role="status" className="ak-field-help">No service types found. Try different words.</p>}
                    {!searching && results.length > 0 && (
                        <ul className="mt-1 max-h-48 overflow-y-auto rounded-md border">
                            {results.map((result) => (
                                <li key={result.code}>
                                    <button
                                        type="button"
                                        className="flex w-full items-center justify-between gap-3 border-b px-3 py-2 text-left text-sm last:border-b-0 hover:bg-muted"
                                        onClick={() => pickConcept(result)}
                                    >
                                        <span className="truncate">{result.display}</span>
                                    </button>
                                </li>
                            ))}
                        </ul>
                    )}
                </>
            )}
            <Spacer margin={4} />

            <TextControl
                id={nameInputId}
                label="Name"
                help={duplicateNameWarning
                    ? <span role="status" className="text-destructive">{duplicateNameWarning}</span>
                    : "What your practice calls it — patients and staff see this label."}
                aria-invalid={Boolean(duplicateNameWarning)}
                value={name}
                onChange={setName}
            />
            <Spacer margin={4} />

            <FormTokenField
                label="Offered at (leave empty for all locations)"
                value={locationIds.map(
                    (id) => locationOptions.find((option) => option.id === id)?.label ?? id,
                )}
                suggestions={locationOptions.map((option) => option.label)}
                onChange={(tokens) => {
                    const ids = (tokens as string[])
                        .map((label) => locationOptions.find((option) => option.label === label)?.id)
                        .filter((id): id is string => Boolean(id));
                    setLocationIds(ids);
                }}
                __experimentalExpandOnFocus
            />
            {/* Informational, NOT a warning — leaving this empty is a normal, valid choice for a single-site
                practice. Only shown when there is more than one location to widen to. */}
            {locationIds.length === 0 && locationOptions.length > 1 && (
                <p className="ak-field-help">
                    {widenerCopy('WIDENED_ALL_LOCATIONS', {
                        orgCatalogSize: 0,
                        orgLocationCount: locationOptions.length,
                    })}
                </p>
            )}
            <Spacer margin={4} />

            <VisitLengthField
                value={durationValue}
                customMinutes={customDurationMinutes}
                onChange={setDurationValue}
                onCustomMinutesChange={setCustomDurationMinutes}
            />
            <Spacer margin={4} />

            <ToggleControl
                label="Active"
                help="Patients can book it only after it is added to a clinician's schedule, under Schedules, then Services offered here. Turn this off to stop new bookings."
                checked={active}
                onChange={setActive}
            />
            <Spacer margin={4} />

            <ToggleControl
                label="Patients can book online"
                help="When on, patients can book this service themselves. When off, only staff can book it. This applies to every clinician who offers it."
                checked={selfBookable}
                onChange={setSelfBookable}
            />
            <Spacer margin={4} />

            <InputControl
                label="Price (optional)"
                help="Offered as this service's price when it is added to an invoice. Leave blank if it has no set price."
                placeholder="0.00"
                prefix="$"
                value={priceInput}
                onChange={(value) => setPriceInput(value ?? '')}
                disabled={saving}
            />
            <Spacer margin={4} />

            {/* THE SETTING EXISTED AND THIS EDITOR DID NOT OFFER IT.
                Two editors write one HealthcareService: this modal, which is the only one an
                administrator can click to, and the healthcare-services route, which has the control but
                nothing links to it. So the cap was a setting nobody could reach, and the wording below is
                the other editor's word for word - one setting described two ways is how two screens come
                to mean different things by the same field. */}
            {/* THE THIRD TIER THE POLICY COPY ALREADY PROMISES, and it had no control anywhere.
                The appointment policy tells the administrator that "each service and schedule still has
                to allow video separately". The practice tier is a real box and the schedule tier is a
                real block, and the service tier was an extension that four call sites read, one writer
                could set only at the practitioner level, and no screen showed.

                It was not merely unsettable. At the practice this was found on it was already SET, on
                one service out of seven, and it is what decides whether a patient sees a location to
                book at - so four services read as Active, self-bookable and correct on every field this
                editor showed, and dead-ended the patient three steps later.

                THE HELP SAYS WHAT IT DOES, not just what it is. "Off" here is not a quiet default: it
                strips the virtual location from this service's options, which is correct behaviour and
                is the reason a video-only schedule leaves such a service bookable nowhere. */}
            <ToggleControl
                label="Can be delivered by video"
                help={
                    'Whether this service can be done as a video visit at all. Off means the video '
                    + 'location is removed from this service, so if a practitioner only offers it on a '
                    + 'video schedule, nobody can book it. Leave it off for anything that has to happen '
                    + 'in person. The practice and the schedule each have to allow video too.'
                }
                checked={telehealthEligible}
                onChange={setTelehealthEligible}
                disabled={saving}
            />
            <Spacer margin={4} />

            <InputControl
                label="Limit on upcoming appointments (optional)"
                help={
                    'Maximum upcoming appointments per patient with this practitioner for this service. '
                    + 'Leave blank for no limit. This does not limit requests at a request-only practice.'
                }
                placeholder="No limit"
                value={futureLimitInput}
                onChange={(value) => setFutureLimitInput(value ?? '')}
                disabled={saving}
            />
            <Spacer margin={6} />

            {confirmingDelete ? (
                <>
                    <DismissibleAlert status="warning">
                        Delete “{name.trim() || 'this service'}”? This can't be undone.
                    </DismissibleAlert>
                    <Spacer margin={4} />
                    <Flex justify="flex-end">
                        <FlexItem>
                            {/* This Cancel STAYS: it exits the inline delete-confirmation
                                state, not the Modal. The Modal's own X calls onRequestClose,
                                which is a different action, so the redundancy rule does not apply. */}
                            <button
                                type="button"
                                className="btn btn-red-ghost"
                                onClick={() => setConfirmingDelete(false)}
                                disabled={saving}
                            >
                                Cancel
                            </button>
                        </FlexItem>
                        <FlexItem>
                            <button
                                type="button"
                                className={`btn btn-red${saving ? ' btn-busy' : ''}`}
                                onClick={handleDelete}
                                disabled={saving}
                            >
                                Delete service
                            </button>
                        </FlexItem>
                    </Flex>
                </>
            ) : (
                <Flex justify={isEdit ? 'space-between' : 'flex-end'}>
                    {isEdit && (
                        <FlexItem>
                            <button
                                type="button"
                                className="btn btn-red-ghost"
                                onClick={() => setConfirmingDelete(true)}
                                disabled={saving}
                            >
                                Delete
                            </button>
                        </FlexItem>
                    )}
                    <FlexItem>
                        <button
                            type="button"
                            className={`btn btn-green${saving ? ' btn-busy' : ''}`}
                            onClick={handleSave}
                            disabled={saving || searching}
                        >
                            Save
                        </button>
                    </FlexItem>
                </Flex>
            )}
        </Modal>
    );
};

export default AddServiceModal;
