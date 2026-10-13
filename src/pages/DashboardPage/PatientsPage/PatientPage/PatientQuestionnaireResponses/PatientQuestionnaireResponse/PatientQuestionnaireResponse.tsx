import { useCallback, useState, useEffect } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { FormProvider, useForm } from 'react-hook-form';
import { DismissibleAlert } from '../../../../../../components/ui/dismissible-alert';
import { Spacer } from '../../../../../../components/ui/spacer';
import { Check, FileText } from 'lucide-react';
import { QuestionnaireResponse } from 'fhir/r4';
import {
    AppHeader,
    AppSpinner,
    HistoryNavigator,
    ProfileLayoutContainer,
    ScrollableTab,
    FhirQuestionnaireResponse,
    FhirQuestionnaireResponseDisplay
} from '../../../../../../components';
import { PrintableRegion, PrintRecord } from '../../../../../../components/ui/print-record';
import { useAuthServiceContext, usePatientServiceContext, useQuestionnaireResponseServiceContext } from '../../../../../../services';
import { useFhirQuestionnaireResponseTargetedBroadcast } from '../../../../../../hooks';
import { useArchive } from '../../../../../../hooks/useArchive';
import ArchiveConfirmModal from '../../../../../../components/ArchiveConfirmModal/ArchiveConfirmModal';
import { describeWriteFailure } from '../../../../../../utils/fetchFailureMessage';
import { patientCacheGuard } from '../../../../../../utils/cacheOwner';

const PatientQuestionnaireResponse = () => {
    const { questionnaireResponseId } = useParams<{ questionnaireResponseId: string }>();
    const navigate = useNavigate();
    const { patientState } = usePatientServiceContext();
    const { userRole, USER_ROLES } = useAuthServiceContext();

    // A SUBMITTED QUESTIONNAIRE IS THE CASE THIS WHOLE CHANGE WAS FOUND ON. A patient reading
    // back what they answered was shown their own answers as switched-off inputs - the visual
    // language of a form they failed to activate, on the one surface whose entire content is
    // something they wrote themselves.
    const isPatient = [USER_ROLES.PATIENT, USER_ROLES.RELATED_PERSON].includes(userRole as string);
    const {
        cachedForPatientId: questionnaireResponsesOwner,
        fetchQuestionnaireResponse,
        updateQuestionnaireResponse,
        archiveQuestionnaireResponse,
        transformToFhirQuestionnaireResponse,
        transformFromFhirQuestionnaireResponse,
        questionnaireResponsesList: rawQuestionnaireResponsesList
    } = useQuestionnaireResponseServiceContext();
    // The cache outlives a change of patient: read only the patient on screen.
    const questionnaireResponsesGuard = patientCacheGuard(questionnaireResponsesOwner, patientState?.id);
    const questionnaireResponsesList = questionnaireResponsesGuard.list(rawQuestionnaireResponsesList);

    const [loading, setLoading] = useState(false);
    const [submitting, setSubmitting] = useState(false);
    const [success, setSuccess] = useState<string | undefined>();
    const [error, setError] = useState<string | undefined>();
    const [questionnaireResponse, setQuestionnaireResponse] = useState<QuestionnaireResponse | undefined>();

    // The create route, distinguished from a record id. Every action on this page acts on a saved
    // QuestionnaireResponse, so each one has to know which of the two it is looking at.
    const isCreating = questionnaireResponseId === 'new';

    const archive = useArchive((reason, note) => archiveQuestionnaireResponse(questionnaireResponse!, reason, note));

    const spacerMargin = '24px';

    const methods = useForm({ defaultValues: {} });
    const { handleSubmit, reset } = methods;

    const init = useCallback((questionnaireResponse: QuestionnaireResponse) => {
        reset(transformFromFhirQuestionnaireResponse(questionnaireResponse));
        setQuestionnaireResponse(questionnaireResponse);
    }, [transformFromFhirQuestionnaireResponse]);

    useFhirQuestionnaireResponseTargetedBroadcast({
        questionnaireResponse,
        questionnaireResponseId,
        onUpdate: init,
        onDelete: () => navigate('..', { relative: 'path' })
    });

    useEffect(() => {
        const loadQuestionnaireResponse = async () => {
            if (questionnaireResponse) return;

            // `new` IS A ROUTE, NOT AN ID. This page is mounted for
            // `questionnaire-responses/:questionnaireResponseId`, and the list's Add button navigated to
            // the literal segment `new` - which react-router duly bound as the parameter. So arriving to
            // create a record fetched a QuestionnaireResponse actually named "new", missed, and reported
            // the miss as "Failed to load questionnaire response. Please try again." on a screen where
            // nothing had been asked for and retrying could never help.
            //
            // The Add button is gone (see PatientQuestionnaireResponses - this editor cannot create
            // one), but the route still resolves, so a bookmark or a typed URL still lands here. A guard
            // that depends on nobody reaching the path is not a guard.
            if (isCreating) return;

            const foundQuestionnaireResponse = questionnaireResponsesList?.find(qr => qr.id === questionnaireResponseId);

            if (foundQuestionnaireResponse) {
                init(foundQuestionnaireResponse);
                return;
            }

            setLoading(true);

            try {
                const fetchedQuestionnaireResponse = await fetchQuestionnaireResponse(questionnaireResponseId as string);
                init(fetchedQuestionnaireResponse);
            } catch (err) {
                console.error('Error loading questionnaire response:', err);
                setError('Could not load questionnaire response. Try again.');
            } finally {
                setLoading(false);
            }
        };

        loadQuestionnaireResponse();
    }, [questionnaireResponse, questionnaireResponsesList, questionnaireResponseId, isCreating, fetchQuestionnaireResponse, init]);

    const onSubmit = async (data: any) => {
        if (!patientState) {
            setError('Patient information is missing. Please try again.');
            return;
        }

        setSubmitting(true);
        setSuccess(undefined);
        setError(undefined);

        try {
            await updateQuestionnaireResponse({
                ...transformToFhirQuestionnaireResponse(data),
                id: questionnaireResponse?.id,
                item: questionnaireResponse?.item,
                authored: questionnaireResponse?.authored
            });

            setSuccess(`Questionnaire response updated successfully.`);
            setTimeout(() => setSuccess(undefined), 3_000);
        } catch (err: any) {
            console.error(`Error updating questionnaire response:`, err);
            setError(describeWriteFailure(err, `Failed to update questionnaire response`));
        } finally {
            setSubmitting(false);
        }
    };

    if (loading) {
        return (
            <AppSpinner/>
        );
    }

    /**
 * THE CREATE ROUTE CANNOT PRODUCE A QuestionnaireResponse, so it says so instead of presenting an
 * editor that looks capable and is not.
 *
 * The server requires BOTH `questionnaire` and `subject` on create. This editor emits neither -
 * `transformToFhirQuestionnaireResponse` produces no subject, and the questionnaire picker on the form
 * is hard-disabled - and Save called the UPDATE path regardless, so it PUT to
 * `/QuestionnaireResponse/undefined`. Every control on the screen was in the same position: Archive
 * force-unwrapped the record that does not exist, History fetched the history of a record named "new",
 * and View Answers threw outright.
 *
 * Answers are authored by the two paths that actually have a questionnaire in hand: a patient
 * answering an assigned questionnaire, and the conversion of a submitted public form. Recording
 * answers on a patient's behalf at the front desk is a real thing to want and is NOT built; presenting
 * a form that cannot save is not a substitute for it.
 */
    if (isCreating) {
        return (
            <>
                <AppHeader showBackButton={true}/>

                <DismissibleAlert status="info" isDismissible={false}>
                    <span data-testid="questionnaire-response-cannot-be-created-here">
                        Answers cannot be recorded from this screen. A set of answers is created when a
                        patient completes a questionnaire you have assigned to them, or when a form they
                        submitted is converted. Use Back to return to this patient&rsquo;s answers.
                    </span>
                </DismissibleAlert>
            </>
        );
    }

    return (
        <HistoryNavigator<QuestionnaireResponse> resourceType="QuestionnaireResponse" resourceId={questionnaireResponseId || ''} questionnaireResponse={questionnaireResponse}>
            {(showHistory) => (
                <FormProvider {...methods}>
                    <form onSubmit={handleSubmit(onSubmit)}>
                        <AppHeader showBackButton={true}>
                            <button
                                type="button"
                                className="btn btn-blue"
                                disabled={submitting}
                                onClick={showHistory}
                            >
                                <FileText />
                                History
                            </button>

                            {/* SAVE AND ARCHIVE WERE UNGUARDED HERE. Every sibling page wraps its
                                write controls in `!isPatient`; this one did not, so a reader was
                                offered a destructive Archive on their own answers. The server refuses
                                it, which is why nothing was ever destroyed - but a control that
                                offers what the server denies is the failure the denial rule exists
                                to stop. */}
                            {!isPatient && (
                                <>
                                    <button
                                        className={`btn btn-green${submitting ? ' btn-busy' : ''}`}
                                        disabled={submitting}
                                        type="submit"
                                    >
                                        <Check />
                                        Save
                                    </button>

                                    <button type="button"
                                            className="btn btn-green"
                                            onClick={archive.open}>
                                        Archive
                                    </button>
                                </>
                            )}

                            {/* The record has to be able to leave the screen. Without this a patient
                                sending their own answers to somebody not on Akashic photographs a
                                scrolling page or prints the browser window, navigation and all. */}
                            {isPatient && questionnaireResponse && <PrintRecord/>}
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
                                    <div style={{ whiteSpace: 'pre-line' }}>{error}</div>
                                </DismissibleAlert>

                                <Spacer margin={spacerMargin}/>
                            </>
                        )}

                        <ScrollableTab>
                            <ProfileLayoutContainer>
{/* THE READER GETS THE RECORD, NOT THE FORM SWITCHED OFF. `FhirQuestionnaireResponseDisplay` already
                                    renders this resource for the history viewer, the reference preview and the patient
                                    snapshot, so a patient was the one audience shown the edit form instead of the view
                                    written for reading it. The old shape wrapped the form in `inert`, which is worse
                                    than it looks: the fields stay in the accessibility tree, so a screen reader still
                                    reads them as inputs, and a text range over the subtree returns an EMPTY STRING -
                                    a patient could not select or copy their own record. */}
                                {isPatient && questionnaireResponse ? (
                                    <PrintableRegion>
                                        <FhirQuestionnaireResponseDisplay questionnaireResponse={questionnaireResponse}
                                                                       isOpen={true}
                                                                       onClose={() => undefined}/>
                                    </PrintableRegion>
                                ) : (
                                    <FhirQuestionnaireResponse questionnaireResponse={questionnaireResponse}
                                                               elevated={true}
                                                               disabled={submitting}/>
                                )}
                            </ProfileLayoutContainer>
                        </ScrollableTab>

                        <ArchiveConfirmModal
                            open={archive.isOpen}
                            onOpenChange={(o) => { if (!o) archive.close(); }}
                            resourceLabel="Questionnaire Response"
                            submitting={archive.submitting}
                            error={archive.error}
                            onConfirm={async (reason, note) => {
                                if (await archive.submit(reason, note)) {
                                    navigate('..', { relative: 'path' });
                                }
                            }}
                        />
                    </form>
                </FormProvider>
            )}
        </HistoryNavigator>
    );
};

export default PatientQuestionnaireResponse;
