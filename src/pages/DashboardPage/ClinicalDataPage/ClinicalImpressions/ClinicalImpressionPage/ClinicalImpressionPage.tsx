import React, { useState, useEffect, useCallback } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { DismissibleAlert } from '../../../../../components/ui/dismissible-alert';
import { Spacer } from '../../../../../components/ui/spacer';
import { useForm, FormProvider } from 'react-hook-form';
import { ClinicalImpression, Practitioner } from 'fhir/r4';
import { Check, FileText } from 'lucide-react';
import {
    useAuthServiceContext,
    useClinicalImpressionServiceContext,
    usePatientServiceContext
} from '../../../../../services';
import { AppHeader, AppSpinner, ProfileLayoutContainer, ScrollableTab, HistoryNavigator } from '../../../../../components';
import FhirClinicalImpression from '../../../../../components/FhirClinicalImpression/FhirClinicalImpression.tsx';
import { FhirClinicalImpressionDisplay } from '../../../../../components';
import { PrintableRegion, PrintRecord } from '../../../../../components/ui/print-record';
import { useFhirClinicalImpressionTargetedBroadcast, useActiveEncounterReference } from '../../../../../hooks';
import { useArchive } from '../../../../../hooks/useArchive';
import ArchiveConfirmModal from '../../../../../components/ArchiveConfirmModal/ArchiveConfirmModal';
import { describeWriteFailure } from '../../../../../utils/fetchFailureMessage';
import { mayEditRecord } from '../../../../../utils/recordEditability';
import { patientCacheGuard } from '../../../../../utils/cacheOwner';

const EditClinicalImpressionPage: React.FC = () => {
    const { clinicalImpressionId } = useParams<{ clinicalImpressionId: string }>();
    const navigate = useNavigate();
    const { currentUser, userRole, USER_ROLES, practitionerRoles } = useAuthServiceContext();
    const { patientState, encounterState } = usePatientServiceContext();
    const {
        cachedForPatientId: clinicalImpressionsOwner,
        fetchClinicalImpression,
        transformToFhirClinicalImpression,
        transformFromFhirClinicalImpression,
        createClinicalImpression,
        updateClinicalImpression,
        archiveClinicalImpression,
        clinicalImpressionsList: rawClinicalImpressionsList
    } = useClinicalImpressionServiceContext();
    // The cache outlives a change of patient: read only the patient on screen.
    const clinicalImpressionsGuard = patientCacheGuard(clinicalImpressionsOwner, patientState?.id);
    const clinicalImpressionsList = clinicalImpressionsGuard.list(rawClinicalImpressionsList);

    const [loading, setLoading] = useState(false);
    const [submitting, setSubmitting] = useState(false);
    const [success, setSuccess] = useState<string | undefined>();
    const [error, setError] = useState<string | undefined>();
    const [clinicalImpression, setClinicalImpression] = useState<ClinicalImpression | undefined>();

    const isNew = clinicalImpressionId === 'new';
    const isPatient = [USER_ROLES.PATIENT, USER_ROLES.RELATED_PERSON].includes(userRole as string);

    /*
     * MAY THIS VIEWER EDIT THIS RECORD - the question the page below is drawn from.
     *
     * It used to ask `isPatient`, which is one case of it. Writing a ClinicalImpression needs a paid clinician seat,
     * resolved per request by the server's `callerMayWrite`, and an unseated practitioner passed every
     * check here: the form opened populated, with Save and Archive, and the write came back refused. A
     * refusal that arrives after the typing has already spent the work.
     *
     * THE LIST IS NOT ENOUGH ON ITS OWN. A control removed only from the list is a client gate with a
     * door beside it - this page is reachable by URL - so the same question is asked again here.
     */
    const seat = mayEditRecord({
        resourceType: 'ClinicalImpression',
        viewerIsStaff: !isPatient,
        practitionerRoles,
    });

    const mayWrite = !isPatient && seat.mayEdit;
    const spacerMargin = '24px';

    // THE FIELD AGREES WITH THE SAVE NOW. The service already applied the active encounter whether or
    // not this field was touched, so the record filed against the visit correctly while the control
    // read "Select...". A clinician reading that is told their record is unattached when it is not, and
    // the natural correction is to open a list of every past visit and pick one - which is how a wrong
    // visit gets attached to a clinical fact.
    //
    // The same hook the eight clinical modals use, so there is one rule rather than a second copy. It
    // returns undefined outside a visit, which is what keeps the plain chart route opening empty.
    const activeEncounter = useActiveEncounterReference();

    const methods = useForm({
        defaultValues: {
            identifier: [],
            status: '',
            statusReason: null,
            code: null,
            description: '',
            encounter: activeEncounter ?? null,
            effective: '',
            date: '',
            assessor: null,
            previous: null,
            problem: [],
            protocol: [],
            summary: '',
            finding: [],
            prognosisCodeableConcept: [],
            prognosisReference: [],
            supportingInfo: [],
            note: [],
            investigation: []
        }
    });

    const { handleSubmit, reset } = methods;

    const init = useCallback((clinicalImpression: ClinicalImpression) => {
        reset(transformFromFhirClinicalImpression(clinicalImpression));
        setClinicalImpression(clinicalImpression);
    }, [transformFromFhirClinicalImpression]);

    useFhirClinicalImpressionTargetedBroadcast({
        clinicalImpression,
        clinicalImpressionId,
        onUpdate: init,
        onDelete: () => navigate('..', { relative: 'path' })
    });

    const archive = useArchive((reason, note) => archiveClinicalImpression(clinicalImpression!, reason, note));

    useEffect(() => {
        const loadClinicalImpression = async () => {
            if (isNew || clinicalImpression) return;

            const foundClinicalImpression = clinicalImpressionsList?.find(ci => ci.id === clinicalImpressionId);

            if (foundClinicalImpression) {
                init(foundClinicalImpression);
                return;
            }

            setLoading(true);

            try {
                const fetchedClinicalImpression = await fetchClinicalImpression(clinicalImpressionId as string);
                init(fetchedClinicalImpression);
            } catch (err) {
                console.error('Error loading clinical impression:', err);
                setError('Could not load clinical impression. Try again.');
            } finally {
                setLoading(false);
            }
        };

        loadClinicalImpression();
    }, [clinicalImpression, clinicalImpressionsList, clinicalImpressionId, fetchClinicalImpression, init]);

    const onSubmit = async (data: any) => {
        if (isPatient) return;

        if (!patientState) {
            setError('Patient information is missing. Please try again.');
            return;
        }

        setSubmitting(true);
        setSuccess(undefined);
        setError(undefined);

        try {
            if (isNew) {
                await createClinicalImpression(transformToFhirClinicalImpression(data, patientState, encounterState, currentUser?.fhir as Practitioner));

                navigate('..', { relative: 'path' });
            } else {
                await updateClinicalImpression({
                    id: clinicalImpression?.id,
                    ...transformToFhirClinicalImpression(data, patientState, encounterState, currentUser?.fhir as Practitioner)
                });
            }

            setSuccess(`Clinical impression ${isNew ? 'created' : 'updated'} successfully.`);
            setTimeout(() => setSuccess(undefined), 3_000);
        } catch (err: any) {
            console.error(`Error ${isNew ? 'creating' : 'updating'} clinical impression:`, err);
            setError(describeWriteFailure(err, `Failed to ${isNew ? 'create' : 'update'} clinical impression`));
        } finally {
            setSubmitting(false);
        }
    };

    if (loading) {
        return (
            <AppSpinner/>
        );
    }

    return (
        <HistoryNavigator<ClinicalImpression> resourceType="ClinicalImpression" resourceId={clinicalImpressionId || ''}>
            {(showHistory) => (
                <FormProvider {...methods}>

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

                            {/* SAID, NOT WITHHELD. A Save that simply disappears reads as a broken screen or as a
                                permission the reader has lost, and both send them to an administrator to check permissions
                                that are already correct. A seat is nameable, and a practice can enable one in a minute. */}
                            {!isPatient && !seat.mayEdit && (
                                <p className="text-sm text-secondary max-w-[22rem]">{seat.reason}</p>
                            )}

                            {mayWrite && (
                                <button
                                    className={`btn btn-green${submitting ? ' btn-busy' : ''}`}
                                    disabled={submitting}
                                    type="submit"
                                >
                                    <Check />
                                    Save
                                </button>
                            )}

                            {!isNew && mayWrite && (
                                <button type="button" className="btn btn-green" onClick={archive.open}>
                                    Archive
                                </button>
                            )}

                            {/* The record has to be able to leave the screen. Without this a
                                patient sending it to somebody not on Akashic photographs a scrolling
                                page or prints the browser window, navigation and all. */}
                            {!mayWrite && clinicalImpression && <PrintRecord/>}
                        </AppHeader>

                        {success && (
                            <>
                                <DismissibleAlert status="success" onDismiss={() => setSuccess(undefined)}>
                                    {success}
                                </DismissibleAlert>

                                <Spacer margin={spacerMargin}/>
                            </>
                        )}

                        {error && (
                            <>
                                <DismissibleAlert status="error" onDismiss={() => setError(undefined)}>
                                    {error}
                                </DismissibleAlert>

                                <Spacer margin={spacerMargin}/>
                            </>
                        )}

                        <ScrollableTab>
                            <ProfileLayoutContainer>
{/* THE READER GETS THE RECORD, NOT THE FORM SWITCHED OFF. `FhirClinicalImpressionDisplay` already
                                    renders this resource for the history viewer, the reference preview and the patient
                                    snapshot, so a patient was the one audience shown the edit form instead of the view
                                    written for reading it. The old shape wrapped the form in `inert`, which is worse
                                    than it looks: the fields stay in the accessibility tree, so a screen reader still
                                    reads them as inputs, and a text range over the subtree returns an EMPTY STRING -
                                    a patient could not select or copy their own record. */}
                                {!mayWrite && clinicalImpression ? (
                                    <PrintableRegion>
                                        <FhirClinicalImpressionDisplay clinicalImpression={clinicalImpression}
                                                                    isOpen={true}
                                                                    onClose={() => undefined}/>
                                    </PrintableRegion>
                                ) : (
                                    <FhirClinicalImpression elevated={true}
                                                            disabled={submitting}/>
                                )}
                            </ProfileLayoutContainer>
                        </ScrollableTab>

                        {mayWrite && (
                            <ArchiveConfirmModal
                                open={archive.isOpen}
                                onOpenChange={(o) => { if (!o) archive.close(); }}
                                resourceLabel="Clinical Impression"
                                submitting={archive.submitting}
                                error={archive.error}
                                onConfirm={async (reason, note) => {
                                    if (await archive.submit(reason, note)) {
                                        navigate('..', { relative: 'path' });
                                    }
                                }}
                            />
                        )}
                    </form>
                </FormProvider>
            )}
        </HistoryNavigator>
    );
};

export default EditClinicalImpressionPage;
