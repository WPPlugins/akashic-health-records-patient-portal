import { useState, useEffect, useCallback } from 'react';
import { Spinner } from "../../../../../components/ui/spinner";
import { Scrollable } from "../../../../../components/ui/scrollable";
import { InputControl } from "../../../../../components/ui/input-control";
import { useNavigate, useParams } from 'react-router-dom';
import { DismissibleAlert } from '../../../../../components/ui/dismissible-alert';
import { Flex, FlexItem } from '../../../../../components/ui/flex';
import { Text } from '../../../../../components/ui/text';
import { Spacer } from '../../../../../components/ui/spacer';
import { Modal } from '../../../../../components/ui/wp-modal-shim';
import { useForm, FormProvider } from 'react-hook-form';
import { HealthcareService, Organization, Attachment } from 'fhir/r4';
import { Check, FileText, Trash2 } from 'lucide-react';

import {
    useAuthServiceContext,
    useHealthcareServiceServiceContext,
    useValueSetServiceContext
} from '../../../../../services';
import { getServicePriceCents, applyServicePrice } from '../../../../../config/servicePrice';
import { applyServiceDefaultDuration, visitLengthMinutesOf, visitLengthValuesOf } from '../../../../../config/appointmentDuration';
import {
    getServiceFutureAppointmentLimit,
    applyServiceFutureAppointmentLimit,
} from '../../../../../config/serviceFutureAppointmentLimit';
import { preserveHealthcareServiceExtensions } from '../../../../../config/healthcareServiceExtensions';
import { parseDollarsToCents } from '../../../../../utils/money';
import { AppHeader, AppSpinner, HistoryNavigator, ProfileLayoutContainer, FhirHealthcareService } from '../../../../../components';
import { useFhirHealthcareServiceTargetedBroadcast, useRouteAuthorization } from '../../../../../hooks';
import { toast } from 'sonner';
import { describeWriteFailure } from '../../../../../utils/fetchFailureMessage';
import { defaultHoursRows } from '../../../../../utils/defaultHoursRows';

interface EditHealthcareServicePageProps {
    presentation?: 'page' | 'modal';
    healthcareServiceId?: string;
    initialHealthcareService?: HealthcareService | null;
    onRequestClose?: () => void;
    onSaved?: (healthcareService: HealthcareService) => void;
    onDeleted?: (healthcareService: HealthcareService) => void;
}

const EditHealthcareServicePage = ({
    presentation = 'page',
    healthcareServiceId: healthcareServiceIdProp,
    initialHealthcareService,
    onRequestClose,
    onSaved,
    onDeleted,
}: EditHealthcareServicePageProps = {}) => {
    const { healthcareServiceId: routeHealthcareServiceId } = useParams<{ healthcareServiceId: string }>();
    const healthcareServiceId = healthcareServiceIdProp ?? routeHealthcareServiceId ?? initialHealthcareService?.id ?? 'new';
    const isModal = presentation === 'modal';
    const navigate = useNavigate();
    const { wpOrganization } = useAuthServiceContext();
    const {
        fetchHealthcareService,
        transformToFhirHealthcareService,
        transformFromFhirHealthcareService,
        createHealthcareService,
        updateHealthcareService,
        deleteHealthcareService,
        checkHealthcareService,
        isDeleteUnconfirmed,
        healthcareServicesList,
        setHealthcareServicesList,
    } = useHealthcareServiceServiceContext();
    const { daysOfWeek } = useValueSetServiceContext();

    const [loading, setLoading] = useState(false);
    const [submitting, setSubmitting] = useState(false);
    const [success, setSuccess] = useState<string | undefined>();
    const [error, setError] = useState<string | undefined>();
    const [photo, setPhoto] = useState<Attachment | undefined>(undefined);
    const [healthcareService, setHealthcareService] = useState<HealthcareService | undefined>(
        initialHealthcareService ?? undefined,
    );
    // Optional per-service price, as dollars text (e.g. "49.99"); blank = unpriced. Kept as local state
    // (like `photo`) since it isn't a react-hook-form field - it round-trips through the service-price
    // extension via getServicePriceCents/applyServicePrice (Task 1), not through `transformTo/FromFhirHealthcareService`.
    const [priceInput, setPriceInput] = useState<string>('');
    // Blank is the DEFAULT and it means no limit, which is the whole of the 2026-09-06 ruling.
    // Held as a string rather than a number so an empty box and a zero stay different things.
    const [futureLimitInput, setFutureLimitInput] = useState<string>('');
    const [showDeleteModal, setShowDeleteModal] = useState(false);
    const [deleteUnconfirmed, setDeleteUnconfirmed] = useState(false);
    const [checkWords, setCheckWords] = useState<string>();

    const isNew = healthcareServiceId === 'new';
    const spacerMargin = '24px';

    // Same section + level as the route (`RequireStaffPermission section="organization" manage`) rather
    // than a fixed workspace list - see LocationPage for why the old [ADMIN, GENERIC] list silently broke
    // delegated `organization: manage` (; Spencer 2026-08-10).
    useRouteAuthorization({
        section: 'organization',
        manage: true
    });

    const methods = useForm({
        defaultValues: {
            active: true,
            name: '',
            comment: '',
            extraDetails: '',
            category: [],
            type: [],
            specialty: [],
            location: [],
            coverageArea: [],
            serviceProvisionCode: [],
            eligibility: [],
            program: [],
            characteristic: [],
            communication: [],
            referralMethod: [],
            appointmentRequired: false,
            availabilityExceptions: '',
            availableTime: defaultHoursRows(daysOfWeek),
            notAvailable: [],
            telecom: [],
            endpoint: [],
            photo: null,
            identifier: [],
            ...visitLengthValuesOf(undefined),
        }
    });

    const { handleSubmit, reset } = methods;

    const init = useCallback((healthcareService: HealthcareService) => {
        const { photo: healthcareServicePhoto, formData } = transformFromFhirHealthcareService(healthcareService);

        reset({ ...formData, ...visitLengthValuesOf(healthcareService) });
        setHealthcareService(healthcareService);
        setPhoto(healthcareServicePhoto);
        const priceCents = getServicePriceCents(healthcareService);
        setPriceInput(priceCents === undefined ? '' : (priceCents / 100).toFixed(2));
        const futureLimit = getServiceFutureAppointmentLimit(healthcareService);
        setFutureLimitInput(futureLimit === undefined ? '' : String(futureLimit));
    }, [transformFromFhirHealthcareService, reset]);

    useEffect(() => {
        if (initialHealthcareService) {
            init(initialHealthcareService);
        }
    }, [initialHealthcareService, init]);

    useFhirHealthcareServiceTargetedBroadcast({
        healthcareService,
        healthcareServiceId,
        onUpdate: init,
        onDelete: () => {
            if (isModal) {
                if (healthcareService) {
                    onDeleted?.(healthcareService);
                }
                onRequestClose?.();
                return;
            }

            navigate('..', { relative: 'path' });
        }
    });

    useEffect(() => {
        const loadHealthcareService = async () => {
            if (isNew || healthcareService) return;

            const foundHealthcareService = healthcareServicesList?.find(hs => hs.id === healthcareServiceId);

            if (foundHealthcareService) {
                init(foundHealthcareService);
                return;
            }

            setLoading(true);

            try {
                const fetchedService = await fetchHealthcareService(healthcareServiceId as string);
                init(fetchedService);
            } catch (err) {
                console.error('Error loading healthcare service:', err);
                setError('We could not load this service. Try again.');
            } finally {
                setLoading(false);
            }
        };

        loadHealthcareService();
    }, [healthcareService, healthcareServicesList, healthcareServiceId, fetchHealthcareService, init]);

    const onSubmit = async (data: any) => {
        if (!wpOrganization.current) {
            setError('We could not find your practice. Try again.');
            return;
        }

        const trimmedPrice = priceInput.trim();
        const priceCents = trimmedPrice === '' ? undefined : parseDollarsToCents(trimmedPrice);
        if (trimmedPrice !== '' && (priceCents === undefined || priceCents < 0)) {
            setError('Enter a valid price (e.g. 49.99), or leave it blank.');
            return;
        }

        // A BLANK BOX IS AN ANSWER: no limit, and it is the default the ruling names. So an empty
        // string is not an error and is not zero - it is the practice saying they do not cap this
        // service. Anything typed has to be a whole number of at least one, because the reader
        // ignores everything else and an editor that stores what no reader honours is two screens
        // disagreeing about the same setting.
        const trimmedFutureLimit = futureLimitInput.trim();
        const futureLimit = trimmedFutureLimit === '' ? undefined : Number(trimmedFutureLimit);
        if (
            futureLimit !== undefined
            && (!Number.isInteger(futureLimit) || futureLimit < 1)
        ) {
            setError('Enter a whole number of one or more, or leave it blank for no limit.');
            return;
        }

        setSubmitting(true);
        setSuccess(undefined);
        setError(undefined);

        try {
            const transformed = isNew
                ? transformToFhirHealthcareService(
                    data,
                    photo,
                    wpOrganization.current as Organization,
                )
                : {
                    id: healthcareService?.id,
                    ...transformToFhirHealthcareService(data, photo),
                };
            // The transform maps form fields only; it emits no `extension`. Carry the existing
            // service's extensions (per-service duration, self-bookable default,...) through the
            // save so editing anything else here doesn't silently wipe them.
            const nextHealthcareService = preserveHealthcareServiceExtensions(
                transformed,
                isNew ? undefined : healthcareService,
            );
            // Applied last so it only strips/replaces its own price extension, leaving the
            // preserved duration/self-bookable extensions untouched.
            const pricedHealthcareService = applyServicePrice(nextHealthcareService, priceCents);
            // Same reasoning as the price above: applied last so it strips and replaces only its
            // own extension and leaves every preserved one alone.
            const cappedHealthcareService = applyServiceFutureAppointmentLimit(
                pricedHealthcareService,
                futureLimit,
            );

            const timedHealthcareService = applyServiceDefaultDuration(cappedHealthcareService, visitLengthMinutesOf(data));

            const savedHealthcareService = isNew
                ? await createHealthcareService(timedHealthcareService)
                : await updateHealthcareService(timedHealthcareService);

            setHealthcareService(savedHealthcareService);
            setHealthcareServicesList((currentServices) => {
                const remainingServices = currentServices.filter(
                    (currentService) => currentService.id !== savedHealthcareService.id,
                );

                return [...remainingServices, savedHealthcareService];
            });

            const successMessage = isNew ? 'Service added.' : 'Service saved.';

            if (isModal) {
                toast.success(successMessage, { position: 'top-right' });
                onSaved?.(savedHealthcareService);
                onRequestClose?.();
                return;
            }

            if (isNew) {
                navigate('..', { relative: 'path' });
            }

            setSuccess(successMessage);
            setTimeout(() => setSuccess(undefined), 3_000);
        } catch (err: any) {
            console.error(`Error ${isNew ? 'creating' : 'updating'} healthcare service:`, err);
            setError(describeWriteFailure(err, `We could not ${isNew ? 'add' : 'save'} this service`));
        } finally {
            setSubmitting(false);
        }
    };

    const handleDeleteHealthcareService = async () => {
        if (!healthcareService) return;

        setSubmitting(true);

        try {
            await deleteHealthcareService(healthcareService);
            setHealthcareServicesList((currentServices) =>
                currentServices.filter(
                    (currentService) => currentService.id !== healthcareService.id,
                ),
            );

            if (isModal) {
                toast.success('Service deleted.', { position: 'top-right' });
                onDeleted?.(healthcareService);
                onRequestClose?.();
            }
        } catch (error) {
            console.error('Failed to delete healthcare service:', error);
            if (isDeleteUnconfirmed?.(healthcareService)) {
                setDeleteUnconfirmed(true);
                setCheckWords(undefined);
            } else {
                setError('We could not delete the service. Try again.');
            }
        } finally {
            setSubmitting(false);
            setShowDeleteModal(false);
        }
    };

    // Check: the exact read. Neither answer ends the earlier request, so the service stays off booking either way.
    const handleCheckDelete = async () => {
        if (!healthcareService?.id || !checkHealthcareService) return;
        setSubmitting(true);
        try {
            const found = await checkHealthcareService(healthcareService.id);
            setCheckWords(found === 'absent'
                ? 'It is no longer listed, but we could not check if your earlier change finished.'
                : 'It is still listed, and the earlier request may still finish. You can delete it again.');
        } catch {
            setCheckWords('We could not check just now. Try again.');
        } finally {
            setSubmitting(false);
        }
    };

    const handlePhotoChange = (newPhoto: Attachment | undefined) => {
        setPhoto(newPhoto);
    };

    const modalTitle = isNew ? 'Add a service' : 'Edit service';

    if (loading) {
        if (isModal) {
            return (
                <Modal
                    title={modalTitle}
                    onRequestClose={() => onRequestClose?.()}
                    size="large"
                >
                    <div className="flex min-h-64 items-center justify-center">
                        <Spinner />
                    </div>
                </Modal>
            );
        }

        return <AppSpinner/>;
    }

    const editorFields = (
        <ProfileLayoutContainer>
            <FhirHealthcareService
                photo={photo}
                onPhotoChange={handlePhotoChange}
                elevated={!isModal}
                disabled={submitting}
            />
            <Spacer margin={spacerMargin}/>
            <InputControl
                label="Price (optional)"
                help="Optional price shown in the invoice editor's service list. Leave blank for an unpriced service."
                placeholder="0.00"
                prefix="$"
                value={priceInput}
                onChange={(value) => setPriceInput(value ?? '')}
                disabled={submitting}
            />
            <Spacer margin={spacerMargin}/>
            <InputControl
                label="Limit on upcoming appointments (optional)"
                help={
                    'Maximum upcoming appointments per patient with this practitioner for this service. '
                    + 'Leave blank for no limit. This does not limit requests at a request-only practice.'
                }
                placeholder="No limit"
                value={futureLimitInput}
                onChange={(value) => setFutureLimitInput(value ?? '')}
                disabled={submitting}
            />
        </ProfileLayoutContainer>
    );

    const editorNotices = (
        <>
            {success && (
                <>
                    <DismissibleAlert status="success" onDismiss={() => setSuccess(undefined)}>
                        {success}
                    </DismissibleAlert>
                    <Spacer margin={spacerMargin}/>
                </>
            )}

            {deleteUnconfirmed && (
                <>
                    <DismissibleAlert status="warning">
                        <span role="status">
                            Deleting “{healthcareService?.name ?? 'this service'}” could not be confirmed. It is not offered for booking until this is settled.
                            {checkWords && <> {checkWords}</>}
                        </span>
                        <span className="mt-2 flex gap-2">
                            <button type="button" className="btn btn-blue-ghost-sm" onClick={() => void handleCheckDelete()} disabled={submitting}>Check again</button>
                            <button type="button" className="btn btn-red-ghost" onClick={() => void handleDeleteHealthcareService()} disabled={submitting}>Delete again</button>
                        </span>
                    </DismissibleAlert>
                    <Spacer margin={spacerMargin}/>
                </>
            )}

            {error && (
                <>
                    <DismissibleAlert status="error" onDismiss={() => setError(undefined)}>
                        <div style={{ whiteSpace: 'pre-line' }}>{error}</div>
                    </DismissibleAlert>
                    <Spacer margin={spacerMargin}/>
                </>
            )}
        </>
    );

    const deleteConfirmation = showDeleteModal ? (
        <Modal
            title="Delete service"
            onRequestClose={() => setShowDeleteModal(false)}
        >
            <Text>
                Delete the service "{healthcareService?.name}"?
                This action cannot be undone.
            </Text>

            <Flex justify="end" gap={2} style={{ marginTop: 32 }}>
                <FlexItem>
                    <button
                        type="button"
                        className={`btn btn-red${submitting ? ' btn-busy' : ''}`}
                        onClick={handleDeleteHealthcareService}
                        disabled={submitting}
                    >
                        <Trash2 />
                        Delete
                    </button>
                </FlexItem>
            </Flex>
        </Modal>
    ) : null;

    return (
        <HistoryNavigator<HealthcareService>
            resourceType="HealthcareService"
            resourceId={healthcareServiceId || ''}
        >
            {(showHistory) => (
                <FormProvider {...methods}>

                    {isModal ? (
                        <Modal
                            title={modalTitle}
                            onRequestClose={() => {
                                if (!submitting) {
                                    onRequestClose?.();
                                }
                            }}
                            size="large"
                            headerActions={
                                <Flex
                                    align="center"
                                    justify="flex-end"
                                    gap={2}
                                    expanded={false}
                                >
                                    {!isNew && (
                                        <FlexItem>
                                            <button
                                                type="button"
                                                className="btn btn-blue"
                                                disabled={submitting}
                                                onClick={showHistory}
                                            >
                                                <FileText />
                                                History
                                            </button>
                                        </FlexItem>
                                    )}
                                    <FlexItem>
                                        <button
                                            type="button"
                                            className={`btn btn-green${submitting ? ' btn-busy' : ''}`}
                                            disabled={submitting}
                                            onClick={() => {
                                                void handleSubmit(onSubmit)();
                                            }}
                                        >
                                            <Check />
                                            Save
                                        </button>
                                    </FlexItem>
                                    
                                    {!isNew && (
                                        <FlexItem>
                                            <button
                                                type="button"
                                                className="btn btn-red"
                                                onClick={() => setShowDeleteModal(true)}
                                                disabled={submitting}
                                            >
                                                <Trash2 />
                                                Delete
                                            </button>
                                        </FlexItem>
                                    )}
                                </Flex>
                            }
                        >
                            
                            <form
                                onSubmit={handleSubmit(onSubmit)}
                                style={{ paddingBottom: 20 }}
                            >
                                {editorNotices}
                                {editorFields}
                            </form>
                            {deleteConfirmation}
                        </Modal>
                    ) : (
                        <form onSubmit={handleSubmit(onSubmit)}>
                            <AppHeader showBackButton={true}>

                                {!isNew && (
                                    <button
                                        type="button"
                                        className="btn btn-blue"
                                        disabled={submitting}
                                        onClick={showHistory}
                                    >
                                        <FileText />
                                        History
                                    </button>
                                )}

                                <button
                                    className={`btn btn-green${submitting ? ' btn-busy' : ''}`}
                                    disabled={submitting}
                                    type="submit"
                                >
                                    <Check />
                                    Save
                                </button>

                                {!isNew && (
                                    <button
                                        type="button"
                                        className="btn btn-red"
                                        onClick={() => setShowDeleteModal(true)}
                                        disabled={submitting}
                                    >
                                        <Trash2 />
                                        Delete
                                    </button>
                                )}
                            </AppHeader>

                            {editorNotices}

                            <Scrollable
                                scrollDirection="y"
                                style={{ height: 'calc(100% - 36px - 32px)', padding: '2px 0' }}
                            >
                                {editorFields}
                            </Scrollable>

                            {deleteConfirmation}
                        </form>
                    )}
                </FormProvider>
            )}
        </HistoryNavigator>
    );

};

export default EditHealthcareServicePage;
