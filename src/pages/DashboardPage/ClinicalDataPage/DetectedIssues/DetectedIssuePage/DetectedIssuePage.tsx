import React, { useState, useEffect, useCallback } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { DismissibleAlert } from '../../../../../components/ui/dismissible-alert';
import { Spacer } from '../../../../../components/ui/spacer';
import { useForm, FormProvider } from 'react-hook-form';
import { DetectedIssue } from 'fhir/r4';
import { Check, FileText } from 'lucide-react';
import {
    useAuthServiceContext,
    useDetectedIssueServiceContext,
    usePatientServiceContext
} from '../../../../../services';
import { AppHeader, AppSpinner, ProfileLayoutContainer, ScrollableTab, HistoryNavigator } from '../../../../../components';
import FhirDetectedIssue from '../../../../../components/FhirDetectedIssue/FhirDetectedIssue.tsx';
import { FhirDetectedIssueDisplay } from '../../../../../components';
import { PrintableRegion, PrintRecord } from '../../../../../components/ui/print-record';
import { useFhirDetectedIssueTargetedBroadcast } from '../../../../../hooks';
import { useArchive } from '../../../../../hooks/useArchive';
import ArchiveConfirmModal from '../../../../../components/ArchiveConfirmModal/ArchiveConfirmModal';
import { mayEditRecord } from '../../../../../utils/recordEditability';
import { useSeatStanding } from '../../../../../utils/seatStanding';
import { patientCacheGuard } from '../../../../../utils/cacheOwner';

const EditDetectedIssuePage: React.FC = () => {
    const { detectedIssueId } = useParams<{ detectedIssueId: string }>();
    const navigate = useNavigate();
    const { userRole, USER_ROLES, selectedPractitionerRole, practitionerRoles } = useAuthServiceContext();
    const seatStanding = useSeatStanding();
    const { patientState } = usePatientServiceContext();
    const {
        cachedForPatientId: detectedIssuesOwner,
        fetchDetectedIssue,
        transformToFhirDetectedIssue,
        transformFromFhirDetectedIssue,
        createDetectedIssue,
        updateDetectedIssue,
        archiveDetectedIssue,
        detectedIssuesList: rawDetectedIssuesList
    } = useDetectedIssueServiceContext();
    // The cache outlives a change of patient: read only the patient on screen.
    const detectedIssuesGuard = patientCacheGuard(detectedIssuesOwner, patientState?.id);
    const detectedIssuesList = detectedIssuesGuard.list(rawDetectedIssuesList);

    const [loading, setLoading] = useState(false);
    const [submitting, setSubmitting] = useState(false);
    const [success, setSuccess] = useState<string | undefined>();
    const [error, setError] = useState<string | undefined>();
    const [detectedIssue, setDetectedIssue] = useState<DetectedIssue | undefined>();

    const isPatient = [USER_ROLES.PATIENT, USER_ROLES.RELATED_PERSON].includes(userRole as string);

    /*
     * MAY THIS VIEWER EDIT THIS RECORD - the question the page below is drawn from.
     *
     * It used to ask `isPatient`, which is one case of it. Writing a DetectedIssue needs a paid clinician seat,
     * resolved per request by the server's `callerMayWrite`, and an unseated practitioner passed every
     * check here: the form opened populated, with Save and Archive, and the write came back refused. A
     * refusal that arrives after the typing has already spent the work.
     *
     * THE LIST IS NOT ENOUGH ON ITS OWN. A control removed only from the list is a client gate with a
     * door beside it - this page is reachable by URL - so the same question is asked again here.
     */
    const seat = mayEditRecord({ seatStanding,
        resourceType: 'DetectedIssue',
        viewerIsStaff: !isPatient,
        practitionerRoles,
    });

    const mayWrite = !isPatient && seat.mayEdit;
    const isNew = detectedIssueId === 'new';
    const spacerMargin = '24px';

    const methods = useForm({
        defaultValues: {
            identifier: [],
            status: '',
            code: null,
            severity: '',
            identifiedDateTime: '',
            author: null,
            implicated: [],
            evidence: [],
            detail: '',
            reference: '',
            mitigation: []
        }
    });

    const { handleSubmit, reset } = methods;

    const init = useCallback((detectedIssue: DetectedIssue) => {
        const formData = transformFromFhirDetectedIssue(detectedIssue);

        reset(formData);
        setDetectedIssue(detectedIssue);
    }, [transformFromFhirDetectedIssue]);

    useFhirDetectedIssueTargetedBroadcast({
        detectedIssue,
        detectedIssueId,
        onUpdate: init,
        onDelete: () => navigate('..', { relative: 'path' })
    });

    const archive = useArchive((reason, note) => archiveDetectedIssue(detectedIssue!, reason, note));

    useEffect(() => {
        const loadDetectedIssue = async () => {
            if (isNew || detectedIssue) return;

            const foundDetectedIssue = detectedIssuesList?.find(di => di.id === detectedIssueId);

            if (foundDetectedIssue) {
                init(foundDetectedIssue);
                return;
            }

            setLoading(true);
            try {
                const fetchedDetectedIssue = await fetchDetectedIssue(detectedIssueId as string);
                init(fetchedDetectedIssue);
            } catch (err) {
                console.error('Error loading detected issue:', err);
                setError('Could not load detected issue. Try again.');
            } finally {
                setLoading(false);
            }
        };

        loadDetectedIssue();
    }, [detectedIssue, detectedIssuesList, detectedIssueId, fetchDetectedIssue, init]);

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
                await createDetectedIssue(transformToFhirDetectedIssue(data, patientState, selectedPractitionerRole));

                navigate('..', { relative: 'path' });
            } else {
                await updateDetectedIssue({
                    id: detectedIssue?.id,
                    ...transformToFhirDetectedIssue(data, patientState)
                });
            }

            setSuccess(`Detected issue ${isNew ? 'created' : 'updated'} successfully.`);
            setTimeout(() => setSuccess(undefined), 3_000);
        } catch (err: any) {
            console.error(`Error ${isNew ? 'creating' : 'updating'} detected issue:`, err);
            setError(`Failed to ${isNew ? 'create' : 'update'} detected issue. Please try again.`);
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
        <HistoryNavigator<DetectedIssue> resourceType="DetectedIssue" resourceId={detectedIssueId || ''}>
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
                            {!mayWrite && detectedIssue && <PrintRecord/>}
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
{/* THE READER GETS THE RECORD, NOT THE FORM SWITCHED OFF. `FhirDetectedIssueDisplay` already
                                    renders this resource for the history viewer, the reference preview and the patient
                                    snapshot, so a patient was the one audience shown the edit form instead of the view
                                    written for reading it. The old shape wrapped the form in `inert`, which is worse
                                    than it looks: the fields stay in the accessibility tree, so a screen reader still
                                    reads them as inputs, and a text range over the subtree returns an EMPTY STRING -
                                    a patient could not select or copy their own record. */}
                                {!mayWrite && detectedIssue ? (
                                    <PrintableRegion>
                                        <FhirDetectedIssueDisplay detectedIssue={detectedIssue}
                                                               isOpen={true}
                                                               onClose={() => undefined}/>
                                    </PrintableRegion>
                                ) : (
                                    <FhirDetectedIssue elevated={true}
                                                       disabled={submitting}/>
                                )}
                            </ProfileLayoutContainer>
                        </ScrollableTab>

                        {mayWrite && (
                            <ArchiveConfirmModal
                                open={archive.isOpen}
                                onOpenChange={(o) => { if (!o) archive.close(); }}
                                resourceLabel="Detected Issue"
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

export default EditDetectedIssuePage;
