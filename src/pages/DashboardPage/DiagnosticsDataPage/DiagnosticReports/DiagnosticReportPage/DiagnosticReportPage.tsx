import React, { useCallback, useEffect, useRef, useState } from 'react';
import { TextareaControl } from "../../../../../components/ui/textarea-control";
import { CustomSelectControl } from "../../../../../components/ui/custom-select-control";
import type { CustomSelectOption } from "../../../../../components/ui/custom-select-control";
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { Card, CardBody, CardDivider, CardHeader } from '../../../../../components/ui/wp-card';
import { InputControl } from '../../../../../components/ui/input-control';
import { Divider } from '../../../../../components/ui/divider';
import { DismissibleAlert } from '../../../../../components/ui/dismissible-alert';
import { Heading } from '../../../../../components/ui/heading';
import { Flex, FlexItem } from '../../../../../components/ui/flex';
import { Text } from '../../../../../components/ui/text';
import { Spacer } from '../../../../../components/ui/spacer';
import { TabPanel } from '../../../../../components/ui/tab-panel';
import { Modal } from '../../../../../components/ui/wp-modal-shim';
import { useForm, FormProvider, useFieldArray, Controller } from 'react-hook-form';
import { DiagnosticReport, Observation } from 'fhir/r4';
import { Check, PlusCircle, Trash2 } from 'lucide-react';
import {
    IValueSet,
    useAuthServiceContext,
    useDiagnosticReportServiceContext, usePatientServiceContext,
    useValueSetServiceContext
} from '../../../../../services';
import { usePhotoUploadService } from '../../../../../services/PhotoUploadService';
import {
    AppHeader,
    AppSpinner,
    FhirCode,
    FhirCodeableConcept,
    FhirPeriod,
    ProfileLayoutContainer
} from '../../../../../components';
import FhirValueSetSearch from '../../../../../components/FhirValueSetSearch/FhirValueSetSearch.tsx';
import LoincCodeSearch from '../../../../../components/LoincCodeSearch/LoincCodeSearch.tsx';
import { Label } from '../../../../../components/ui/label';
import { describeWriteFailure, ownFailureSentence } from '../../../../../utils/fetchFailureMessage';
import { isRecordChanged } from '../../../../../utils/recordChanged';
import { isReportPartlySaved, saveReportOverItsVersion } from '../../../../../utils/reportSave';
import { isSaveRetired, isSaveTimedOut, outcomeUnknown, useSaveScope, TIMED_OUT_MAY_HAVE_SAVED, type SaveOperation, type SaveTransport } from '../../../../../utils/saveOperation';
import { useEditBaseline } from '../../../../../hooks/useEditBaseline';
import { reloadBaseline } from '../../../../../utils/saveOverBaseline';
import { StaleRecordNotice } from '../../../../../components/StaleRecordNotice/StaleRecordNotice';
import { CheckboxControl } from '../../../../../components/ui/checkbox-control';
import { correctionEntry, withoutMisfiledFiles } from '../../../../../utils/reportVersions';
import { signedReportChanges } from '../../../../../utils/reportAddendum';
import { correctedMeasurement, interpretationLabel, INTERPRETATIONS, valueChanges } from '../../../../../utils/correctedMeasurement';
import { useObservationServiceContext } from '../../../../../services/ObservationService';
import { withheldText } from '../../../../../utils/returnedPublication';
import { bloodPressureReading, isBloodPressurePanel } from '../../../../../utils/observationPanelValue';
import { OwnEntryQuestion } from '../../../../../components/ui/own-entry-question';
import { useOwnEntryAnswer } from '../../../../../hooks/useOwnEntryAnswer';
import { OWN_ENTRY_PRODUCERS } from '../../../../../utils/conditionContentClass';
import { toast } from 'sonner';

const EditDiagnosticReportPage: React.FC = () => {
    const { diagnosticsReportId } = useParams<{ diagnosticsReportId: string }>();
    const navigate = useNavigate();
    const { state } = useLocation();
    const { currentUser, getUserType } = useAuthServiceContext();
    const { patientState, encounterState } = usePatientServiceContext();
    const { uploadDocument } = usePhotoUploadService();
    const [formFileError, setFormFileError] = useState<string | null>(null);
    const {
        fetchDiagnosticReport,
        transformToFhirDiagnosticReport,
        transformFromFhirDiagnosticReport,
        createDiagnosticReport,
        updateDiagnosticReport,
        deleteDiagnosticReport,
        setShouldReload,
        setLastUpserted,
        setUnsaved,
        setDiagnosticReportsList
    } = useDiagnosticReportServiceContext();
    const { fetchValueSet, valueSetUrls } = useValueSetServiceContext();

    const [loading, setLoading] = useState(false);
    const [submitting, setSubmitting] = useState(false);
    const [reloading, setReloading] = useState(false);
    // A correction that stopped part way: what was saved and which step did not finish, said in the reload notice.
    const [partlySaved, setPartlySaved] = useState<string>();
    // A create whose answer was lost may have filed the report: it is not offered again from this page.
    const [createUnconfirmed, setCreateUnconfirmed] = useState(false);
    const [success, setSuccess] = useState<string | undefined>();
    const [error, setError] = useState<string | undefined>();
    const [diagnosticReport, setDiagnosticReport] = useState<DiagnosticReport | undefined>();
    const [showDeleteModal, setShowDeleteModal] = useState(false);

    // value sets
    const [diagnosticReportStatus, setDiagnosticReportStatus] = useState<IValueSet[]>([]);
    const [diagnosticServiceSections, setDiagnosticServiceSections] = useState<IValueSet[]>([]);

    const isNew = diagnosticsReportId === 'new';
    const spacerMargin = '24px';

    useEffect(() => {
        const loadValueSets = async () => {
            const [
                diagnosticReportStatusValueSet,
                diagnosticServiceSectionsValueSet,
            ] = await Promise.all([
                fetchValueSet(valueSetUrls.diagnosticReportStatus),
                fetchValueSet(valueSetUrls.diagnosticServiceSections),
            ]);

            setDiagnosticReportStatus(diagnosticReportStatusValueSet);
            setDiagnosticServiceSections(diagnosticServiceSectionsValueSet);
        };

        loadValueSets();
    }, [fetchValueSet, valueSetUrls]);

    const methods = useForm({
        defaultValues: {
            identifier: [],
            basedOn: [],
            status: '',
            category: [],
            code: null,
            encounter: null,
            effectiveType: 'dateTime',
            effectiveDateTime: '',
            issued: '',
            performer: [],
            resultsInterpreter: [],
            result: [],
            imagingStudy: [],
            media: [],
            conclusion: '',
            conclusionCode: [],
            presentedForm: [],
            note: [],
            correctionReason: '',
            misattribution: false
        }
    });

    const { watch, control, handleSubmit, getValues, setValue, reset } = methods;
    // What a new record starts from: the form as first mounted, never the last record it held. The bare reset
    // also empties the inputs, which a reset to values leaves as typed when they have no default.
    const creationDefaults = useRef<Record<string, unknown>>();
    creationDefaults.current ??= structuredClone(methods.getValues() as Record<string, unknown>);
    const startBlank = () => { reset(); reset(creationDefaults.current as never); };


    const identifierFieldArray = useFieldArray({ control, name: 'identifier' });
    const categoryFieldArray = useFieldArray({ control, name: 'category' });
    const basedOnFieldArray = useFieldArray({ control, name: 'basedOn' });
    const performerFieldArray = useFieldArray({ control, name: 'performer' });
    const resultsInterpreterFieldArray = useFieldArray({ control, name: 'resultsInterpreter' });
    const resultFieldArray = useFieldArray({ control, name: 'result' });
    const imagingStudyFieldArray = useFieldArray({ control, name: 'imagingStudy' });
    const mediaFieldArray = useFieldArray({ control, name: 'media' });
    const conclusionCodeFieldArray = useFieldArray({ control, name: 'conclusionCode' });
    const presentedFormFieldArray = useFieldArray({ control, name: 'presentedForm' });
    const noteFieldArray = useFieldArray({ control, name: 'note' });

    const effectiveType = watch('effectiveType');

    // A report moved to corrected or amended says why; one already corrected may be corrected again.
    const status = watch('status');
    const correcting = !isNew && (status === 'corrected' || status === 'amended');
    // Every revision of a signed report says why - the server refuses a correction without its own reason.
    const reasonRequired = correcting;
    // A signed report is not deleted or edited in place here; only a correction may be saved.
    const changes = signedReportChanges(isNew ? undefined : diagnosticReport, status);

    // A correction that changes a number changes the Observation holding it, not only the conclusion.
    const { fetchObservation, updateObservation } = useObservationServiceContext();
    const [measurements, setMeasurements] = useState<Observation[]>([]);
    const [measurementEdits, setMeasurementEdits] = useState<Record<string, string>>({});
    const [interpretationEdits, setInterpretationEdits] = useState<Record<string, string>>({});
    const [measurementLoadError, setMeasurementLoadError] = useState<string>();
    const [measurementsLoading, setMeasurementsLoading] = useState(false);

    // The version the form was opened on, the only one it saves over: a refused, out-of-date or unconfirmed save ends
    // that opening, and only Reload record moves on (see useEditBaseline).
    const formOf = useCallback((record: DiagnosticReport) => transformFromFhirDiagnosticReport(record), [transformFromFhirDiagnosticReport]);
    const read = useCallback(() => getValues() as any, [getValues]);
    const write = useCallback((values: any) => reset(values), [reset]);
    const baseline = useEditBaseline<DiagnosticReport, any>({ formOf, read, write, onFill: setDiagnosticReport });
    const ownEntry = useOwnEntryAnswer(`${patientState?.id ?? ''}:${diagnosticsReportId ?? 'new'}`, baseline.opening, isNew, OWN_ENTRY_PRODUCERS.DiagnosticReport);
    // One read per opening, whatever re-runs the loader while it is out.
    const loadedFor = useRef<string>();
    // A save, read or delete belongs to this report and the person signed in, and a new report to the patient it is
    // filed for: moving to another retires it, and nothing of it is shown, sent or kept as a draft under the next.
    const saveScope = useSaveScope(isNew ? `new:${patientState?.id ?? ''}` : diagnosticsReportId, () => {
        baseline.close();
        startBlank();
        setDiagnosticReport(undefined);
        setPartlySaved(undefined);
        setCreateUnconfirmed(false);
        setSubmitting(false);
        setReloading(false);
        setError(undefined);
        setSuccess(undefined);
        setMeasurementEdits({});
        setInterpretationEdits({});
        loadedFor.current = undefined;
    });
    // A read or answer lands only for the report the page is on when it arrives.
    const shownId = useRef(diagnosticsReportId);
    shownId.current = diagnosticsReportId;

    // Read fresh for each opening: after a reload or a save the list's copy may be the version since replaced, so
    // nothing is corrected until this opening's own measurements have arrived.
    useEffect(() => {
        const ids = (diagnosticReport?.result ?? [])
            .map((ref) => ref.reference?.split('/')[1])
            .filter((id): id is string => Boolean(id) && id !== 'undefined');
        if (!correcting || ids.length === 0) {
            // Kept as is when already empty, so a re-run does not render again.
            setMeasurements((shown) => (shown.length ? [] : shown));
            setMeasurementLoadError(undefined);
            setMeasurementsLoading(false);
            return;
        }
        const operation = saveScope.start();
        setMeasurements([]);
        setMeasurementsLoading(true);
        Promise.allSettled(ids.map((id) => operation.step(() => fetchObservation(id, true, operation.transport)))).then((settled) => {
            if (!operation.belongs()) return;
            setMeasurements(settled.flatMap((read) => (read.status === 'fulfilled' ? [read.value] : [])));
            const failed = settled.filter((read) => read.status === 'rejected').length;
            setMeasurementLoadError(failed
                ? `${failed} of this report's ${settled.length} measurements could not be loaded, so their values cannot be corrected here. Reload the page to try again.`
                : undefined);
            setMeasurementsLoading(false);
        });
        return () => operation.retire();
    }, [correcting, diagnosticReport, fetchObservation, saveScope]);

    useEffect(() => {
        if (isNew) return;
        const requested = diagnosticsReportId as string;
        if (loadedFor.current === requested) return;
        loadedFor.current = requested;

        // The list hands over the report it shows, so it is not read again; only ever the one this page is on.
        const { diagnosticReport: fromList } = (state ?? {}) as { diagnosticReport?: DiagnosticReport };
        if (fromList?.id === requested) {
            try {
                baseline.open(fromList);
            } catch (err) {
                console.error('Error loading diagnostic report:', err);
                setError('Could not load diagnostic report. Try again.');
            }
            return;
        }

        const operation = saveScope.start();
        setLoading(true);
        operation.step(() => fetchDiagnosticReport(requested, false, operation.transport))
            .then((fetched) => {
                if (shownId.current === requested) baseline.open(fetched);
            })
            .catch((err) => {
                if (isSaveRetired(err) || shownId.current !== requested) return;
                console.error('Error loading diagnostic report:', err);
                loadedFor.current = undefined;
                setError('Could not load diagnostic report. Try again.');
            })
            .finally(() => {
                if (shownId.current === requested) setLoading(false);
            });
    }, [isNew, diagnosticsReportId, state, fetchDiagnosticReport, baseline.open, saveScope]);

    const onSubmit = async (data: any) => {
        if (!patientState) {
            setError('We could not tell which patient this is. Open it from the patient’s chart and try again.');
            return;
        }

        // An ended opening saves nothing more; a create that may have landed is not sent again.
        if (isNew ? createUnconfirmed : (!baseline.opening || baseline.stale || (correcting && measurementsLoading))) return;
        // This press, for this report and person only: an answer after the page moved on changes nothing here.
        const operation: SaveOperation = saveScope.start();
        setSubmitting(true);
        setSuccess(undefined);
        setError(undefined);

        try {
            let result: DiagnosticReport;

            if (isNew) {
                result = await operation.step(() => createDiagnosticReport(transformToFhirDiagnosticReport(data, patientState, encounterState), operation.transport, ownEntry.source), true);

                setDiagnosticReportsList(prev => [...prev, result]);
            } else {
                const reason = correcting ? String(data.correctionReason ?? '').trim() : '';
                if (correcting) {
                    const unrestated = measurements.filter((observation) =>
                        valueChanges(observation, measurementEdits[observation.id as string] ?? '')
                        && interpretationEdits[observation.id as string] === undefined);
                    if (unrestated.length > 0) {
                        setError(`Restate the interpretation for ${unrestated.map((o) => o.code?.text ?? o.code?.coding?.[0]?.display ?? 'the changed result').join(', ')}: a new value cannot keep the old reading.`);
                        return;
                    }
                }
                // Written only over the version this form was opened on, checked before any measurement is corrected,
                // as one operation of this report's editor (see reportSave).
                const opened = baseline.opening as DiagnosticReport;
                const token = baseline.beginSave();
                result = await saveReportOverItsVersion({
                    operation,
                    basedOn: baseline.basedOn,
                    readNow: (transport) => fetchDiagnosticReport(opened.id as string, true, transport),
                    corrections: correcting
                        ? measurements.flatMap((observation) => {
                            const id = observation.id as string;
                            const corrected = correctedMeasurement(observation, measurementEdits[id] ?? '', interpretationEdits[id]);
                            const name = observation.code?.text ?? observation.code?.coding?.[0]?.display ?? 'result';
                            return corrected ? [{ name, write: (transport: SaveTransport) => updateObservation(corrected, observation.meta?.versionId, transport) }] : [];
                        })
                        : [],
                    write: (basedOn, transport) => updateDiagnosticReport({
                        id: opened.id,
                        ...withoutMisfiledFiles(transformToFhirDiagnosticReport(data, patientState, encounterState), Boolean(reason && data.misattribution)),
                        ...(reason && { extension: [correctionEntry(data.misattribution ? 'misattribution' : 'correction', reason)] })
                    }, basedOn, transport, correcting ? undefined : ownEntry.source),
                }).catch((saveError: unknown) => {
                    baseline.endSave(token);
                    throw saveError;
                });

                setDiagnosticReportsList(prev => prev.map(p => p.id === result.id ? result : p));
                // The new opening. Recorded once: saving again must not file the same correction twice.
                baseline.endSave(token, result);
                setValue('correctionReason', '');
                setValue('misattribution', false);
                setMeasurementEdits({});
                setInterpretationEdits({});
            }

            // NAME WHAT THE LIST IS WAITING FOR, OR ITS POLLING GUARD WAITS FOR NOTHING.
            //
            // `fetchDiagnosticReportsWithPolling` retries ten times at three seconds - but only while
            // `lastUpserted` names a report it has not seen yet. Without it the guard reads
            // `found = true` on the first pass, exits immediately, and what is left is a single refetch
            // racing HealthLake's search index. The index usually wins, and the author of a report is
            // then the one person in the product who cannot see it - while the patient, whose tab is
            // fed by a subscription, already can.
            //
            // Both setters were already imported into this file and neither was ever called. That is
            // why this read as handled: the helper exists, it is invoked, and it is inert for the one
            // caller that has just written something.
            //
            // Set BEFORE navigating away, so the list's effect sees it on the same commit rather than
            // depending on how updates after an await happen to batch.
            setLastUpserted(result.id);

            ownEntry.clear();
            if (isNew) {
                toast.success('Report saved.');
                navigate('..', { relative: 'path', replace: true });
            } else {
                setSuccess('Report saved.');
            }
        } catch (err: any) {
            console.error(`Error ${isNew ? 'creating' : 'updating'} diagnostic report:`, err);
            // A REFUSAL IS NOT A BLIP, and this line told a clinician to repeat something that can
            // never succeed. Measured: a practitioner without the right to file a report pressed Save,
            // the route answered 403, and the screen said to try again. `describeWriteFailure` tells
            // the two apart - it relays OUR route's own sentence, says plainly that permission is
            // missing when the refusal came from the gateway and carries no readable message, and
            // still says to try again for a genuine fault.
            if (isSaveRetired(err) || !operation.belongs()) return;
            // A correction that stopped part way names what was saved and the step that did not finish; the opening
            // ends, so nothing is repeated before what is saved is reloaded and checked.
            if (isReportPartlySaved(err)) {
                setPartlySaved(err.message);
                baseline.refuse(err.outcome === 'refused' ? 'changed' : 'unconfirmed');
                return;
            }
            // Sent with no answer of ours: it may have landed, so it is not offered again from here.
            if (outcomeUnknown(err)) {
                if (isNew) {
                    setCreateUnconfirmed(true);
                    setError(TIMED_OUT_MAY_HAVE_SAVED);
                } else baseline.refuse('unconfirmed');
                return;
            }
            // Refused (someone else saved first, or the page named no version): the standard notice and Reload record.
            if (!isNew && isRecordChanged(err)) {
                baseline.refuse(err.outOfDate ? 'outOfDate' : 'changed');
                return;
            }
            setError(isSaveTimedOut(err)
                ? ownFailureSentence(err)
                : describeWriteFailure(err, `Failed to ${isNew ? 'create' : 'update'} diagnostic report`));
        } finally {
            if (operation.belongs()) setSubmitting(false);
            // Unconditional, and that is the same shape the sibling pages use. A write that FAILED must
            // still send the list back to the server: what is on screen after a failure is the optimistic
            // state, and leaving it standing would show a row that was never stored. With no
            // `lastUpserted` set - the failure path never reaches it - the reload is a single fetch and
            // waits for nothing, which is correct, because there is nothing to wait for.
            setShouldReload(true);
        }
    };

    const addIdentifier = () => {
        identifierFieldArray.append({
            system: '',
            value: ''
        });
    };

    const removeIdentifier = (index: number) => {
        identifierFieldArray.remove(index);
    };

    const addCategory = () => {
        categoryFieldArray.append(null);
    };

    const removeCategory = (index: number) => {
        categoryFieldArray.remove(index);
    };

    const addBasedOn = () => {
        basedOnFieldArray.append(null);
    };

    const removeBasedOn = (index: number) => {
        basedOnFieldArray.remove(index);
    };

    const addPerformer = () => {
        performerFieldArray.append(null);
    };

    const removePerformer = (index: number) => {
        performerFieldArray.remove(index);
    };

    const addResultsInterpreter = () => {
        resultsInterpreterFieldArray.append(null);
    };

    const removeResultsInterpreter = (index: number) => {
        resultsInterpreterFieldArray.remove(index);
    };

    const addResult = () => {
        resultFieldArray.append(null);
    };

    const removeResult = (index: number) => {
        resultFieldArray.remove(index);
    };

    const addImagingStudy = () => {
        imagingStudyFieldArray.append(null);
    };

    const removeImagingStudy = (index: number) => {
        imagingStudyFieldArray.remove(index);
    };

    const addMedia = () => {
        mediaFieldArray.append({
            comment: '',
            link: null
        });
    };

    const removeMedia = (index: number) => {
        mediaFieldArray.remove(index);
    };

    const addConclusionCode = () => {
        conclusionCodeFieldArray.append(null);
    };

    const removeConclusionCode = (index: number) => {
        conclusionCodeFieldArray.remove(index);
    };

    const addPresentedForm = () => {
        presentedFormFieldArray.append({
            contentType: '',
            language: '',
            url: '',
            size: 0,
            hash: '',
            title: '',
            creation: ''
        });
    };

    const removePresentedForm = (index: number) => {
        presentedFormFieldArray.remove(index);
    };

    // The report's file is uploaded and scanned like any other, then named by key for this patient; its bytes never
    // ride inside the report.
    const handleFileUpload = (index: number) => async (event: React.ChangeEvent<HTMLInputElement>) => {
        const file = event.target.files?.[0];
        if (!file) return;
        setFormFileError(null);
        try {
            // Filed with results: it opens only through this report, released for the patient, never for the desk.
            const { key } = await uploadDocument(file, patientState?.id, { uploadType: 'report-file' });
            setValue(`presentedForm.${index}.contentType`, file.type);
            setValue(`presentedForm.${index}.url`, key);
            setValue(`presentedForm.${index}.data`, undefined);
            setValue(`presentedForm.${index}.size`, file.size);
            setValue(`presentedForm.${index}.title`, file.name);
            setValue(`presentedForm.${index}.creation`, new Date().toISOString());
        } catch (err) {
            console.error('Error uploading report file:', err);
            setFormFileError('Could not upload the file. A PDF or an image can be added to a report.');
        }
    };

    const handleDeleteDiagnosticReport = async () => {
        const held = baseline.opening;
        if (!held || baseline.stale) return;
        // This report's delete only: an answer after the page moved on neither navigates nor changes the list.
        const operation = saveScope.start();

        try {
            await operation.step(() => deleteDiagnosticReport(held, operation.transport), true);

            setDiagnosticReportsList(prev => prev.filter(p => p.id !== held.id));
            navigate(-1);
        } catch (error) {
            if (isSaveRetired(error) || !operation.belongs()) return;
            console.error('Failed to delete diagnostic report:', error);
            // Unanswered, it may have been archived: not offered again before what is saved is reloaded.
            if (outcomeUnknown(error)) baseline.refuse('unconfirmed');
            else if (isRecordChanged(error)) baseline.refuse(error.outOfDate ? 'outOfDate' : 'changed');
            // Deleting is a clinical write too - it archives and writes a Provenance - so a refusal
            // here has to read as one for the same reason the save does.
            else setError(describeWriteFailure(error, 'We could not delete this report'));
        } finally {
            if (operation.belongs()) setShowDeleteModal(false);
        }
    };

    // Reload record: what is saved now, read fresh, becomes the opening; the draft is discarded (the notice says so).
    const reload = async () => {
        const id = baseline.opening?.id;
        if (!id) return;
        const operation = saveScope.start();
        setReloading(true);
        setError(undefined);
        setSuccess(undefined);
        try {
            await reloadBaseline({ baseline, operation, readNow: (transport) => fetchDiagnosticReport(id, true, transport) });
            if (operation.belongs()) ownEntry.clear();
            setPartlySaved(undefined);
            setValue('correctionReason', '');
            setValue('misattribution', false);
            setMeasurementEdits({});
            setInterpretationEdits({});
        } catch (reloadError) {
            if (isSaveRetired(reloadError) || !operation.belongs()) return;
            setError('We could not load this record. Select Reload record to try again.');
        } finally {
            if (operation.belongs()) setReloading(false);
        }
    };

    if (loading) {
        return (
            <AppSpinner/>
        );
    }

    // A returned result held back while its laboratory files it is shown, not the record, so it is not edited.
    const heldBack = withheldText(diagnosticReport);
    if (heldBack) {
        return (
            <>
                <AppHeader showBackButton={true}/>
                <DismissibleAlert status="info">{heldBack}</DismissibleAlert>
            </>
        );
    }

    return (
        <FormProvider {...methods}>
            <form onSubmit={handleSubmit(onSubmit)}>
                <AppHeader showBackButton={true}>
                    <button className={`btn btn-green${submitting ? ' btn-busy' : ''}`}
                            disabled={submitting || !changes.maySave || Boolean(baseline.stale) || (isNew && createUnconfirmed) || (correcting && measurementsLoading)}
                            type="submit">
                        <Check />
                        Save
                    </button>

                    {!isNew && changes.mayDelete && (
                        <button type="button"
                                className="btn btn-red"
                                disabled={Boolean(baseline.stale)}
                                onClick={() => setShowDeleteModal(true)}>
                            <Trash2 />
                            Delete
                        </button>
                    )}
                </AppHeader>

                {changes.why && (
                    <DismissibleAlert status="info">{changes.why}</DismissibleAlert>
                )}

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


                <StaleRecordNotice reason={baseline.stale} message={partlySaved} onReload={() => void reload()} reloading={reloading}/>
                {!correcting && ownEntry.asks && <OwnEntryQuestion name="diagnostic-report-own-entry" value={ownEntry.source}
                    onChange={ownEntry.setSource} editing={ownEntry.editing} disabled={submitting || Boolean(baseline.stale)}/>}
                <ProfileLayoutContainer>
                    <Card>
                        <CardBody>
                            {/* status */}
                            <FhirCode label="Status"
                                      context="status"
                                      options={diagnosticReportStatus}
                                      required={true}/>

                            {correcting && (
                                <>
                                    <Spacer margin={spacerMargin}/>
                                    <Controller
                                        name="correctionReason"
                                        control={control}
                                        rules={{ validate: (value: string) => !reasonRequired || Boolean(String(value ?? '').trim()) }}
                                        render={({ field, fieldState }) => (
                                            <div className="space-y-2">
                                                <TextareaControl
                                                    label={diagnosticReport?.status === 'corrected' || diagnosticReport?.status === 'amended' ? 'Why was it corrected again? *' : 'Why was it corrected? *'}
                                                    value={field.value}
                                                    onChange={field.onChange}
                                                    help="The patient sees this beside the corrected report."
                                                    rows={2}/>
                                                {fieldState.error && (
                                                    <DismissibleAlert status="error">
                                                        Say why the report was corrected
                                                    </DismissibleAlert>
                                                )}
                                            </div>
                                        )}/>
                                    <Spacer margin={spacerMargin}/>
                                    <Controller
                                        name="misattribution"
                                        control={control}
                                        render={({ field }) => (
                                            <CheckboxControl
                                                label="The earlier version held another patient's results"
                                                help={(diagnosticReport?.presentedForm?.length ?? 0) > 0
                                                    ? "The patient never sees that version. They see a general reason instead of these words. Its lab report file is removed with it."
                                                    : "The patient never sees that version. They see a general reason instead of these words."}
                                                checked={Boolean(field.value)}
                                                onChange={field.onChange}/>
                                        )}/>
                                    {measurementLoadError && (
                                        <>
                                            <Spacer margin={spacerMargin}/>
                                            <DismissibleAlert status="error">{measurementLoadError}</DismissibleAlert>
                                        </>
                                    )}
                                    {measurements.map((observation) => {
                                        const id = observation.id as string;
                                        const name = observation.code?.text ?? observation.code?.coding?.[0]?.display ?? 'Result';
                                        // A blood pressure is its halves; a panel-level number beside them is never offered as its value.
                                        if (isBloodPressurePanel(observation)) {
                                            return (
                                                <React.Fragment key={id}>
                                                    <Spacer margin={spacerMargin}/>
                                                    <p className="text-sm">{name}: {bloodPressureReading(observation)}. A blood pressure is corrected on the reading itself, not here.</p>
                                                </React.Fragment>
                                            );
                                        }
                                        const unit = observation.valueQuantity?.unit;
                                        const reading = interpretationLabel(observation) || 'no interpretation';
                                        const changed = valueChanges(observation, measurementEdits[id] ?? '');
                                        return (
                                            <React.Fragment key={id}>
                                                <Spacer margin={spacerMargin}/>
                                                <InputControl
                                                    label={unit ? `${name} (${unit})` : name}
                                                    help={`Read now as: ${reading}. Change the value only if the correction changes it; the patient sees the new value.`}
                                                    value={measurementEdits[id] ?? String(observation.valueQuantity?.value ?? observation.valueString ?? '')}
                                                    onChange={(value) => setMeasurementEdits((prev) => ({ ...prev, [id]: value ?? '' }))}/>
                                                {changed && (
                                                    <>
                                                        <Spacer margin="2"/>
                                                        <CustomSelectControl
                                                            label={`Restate the interpretation for the new ${name} *`}
                                                            options={[
                                                                { key: '__unset', name: 'Choose the reading for the new value' },
                                                                { key: '', name: 'No interpretation' },
                                                                ...INTERPRETATIONS.map((i) => ({ key: i.code, name: i.display })),
                                                            ]}
                                                            value={interpretationEdits[id] ?? '__unset'}
                                                            onChange={(newValue: { selectedItem: CustomSelectOption }) => {
                                                                const key = String(newValue.selectedItem.key);
                                                                setInterpretationEdits((prev) => {
                                                                    const next = { ...prev };
                                                                    if (key === '__unset') delete next[id]; else next[id] = key;
                                                                    return next;
                                                                });
                                                            }}/>
                                                    </>
                                                )}
                                            </React.Fragment>
                                        );
                                    })}
                                </>
                            )}

                            <Spacer margin={spacerMargin}/>

                            {/* code

                                THIS FIELD OFFERED NOTHING AND DID NOT SAY SO, WHICH IS THE WORST SHAPE
                                A REQUIRED FIELD CAN TAKE.

                                It expanded `us-core-diagnosticreport-report-and-note-codes` against our
                                terminology server. That server has LOINC REGISTERED AND EMPTY - the code
                                system is declared `content: "not-present"` - so the expand returns a
                                perfectly valid 200 with zero concepts. Measured: typing "hemoglobin A1c"
                                returned nothing, and so did the deliberately broad control "blood", while
                                the Observation form's own LOINC search four minutes earlier returned six
                                A1c concepts for the same words. A narrow query finding nothing is a query
                                problem; "blood" finding nothing is not.

                                So a clinician met a required field that silently offered no options, on
                                the only other route to recording a result. There was no "no results"
                                message either - nothing distinguished an empty vocabulary from a bad
                                search term.

                                `LoincCodeSearch` goes through our own wrapped `/R4/LOINC?terms=` route,
                                which asks the licensed LOINC source first and keeps NIH behind us as a
                                fallback - the same path the Observation form uses and the one proven live
                                in a browser. It also SAYS "No LOINC codes found for ..." when a search
                                genuinely returns nothing, which the value-set expand never could.

                                Shape is unchanged: `FhirValueSetSearch multiple={false}` called
                                `field.onChange(selectedOption)` with a single IValueSet, and that is
                                exactly what `LoincCodeSearch` hands back, so the FHIR transform below is
                                untouched. */}
                            <Controller
                                name="code"
                                control={control}
                                rules={{ required: true }}
                                render={({ field, fieldState }) => {
                                    // This form's `useForm` carries no generic, so react-hook-form infers
                                    // `never` for a field its defaults do not describe. Narrowed here
                                    // rather than widening the whole form's type, which would move far
                                    // more than this field.
                                    const selected = field.value as IValueSet | null;

                                    return (
                                    <div className="space-y-2">
                                        <Label>Report name or code *</Label>

                                        {selected?.code ? (
                                            <div className="flex items-center justify-between gap-3 rounded-md border px-3 py-2 text-sm">
                                                <span className="truncate">{selected.display}</span>
                                                <span className="flex shrink-0 items-center gap-3">
                                                    <span className="text-xs text-muted-foreground">
                                                        LOINC {selected.code}
                                                    </span>
                                                    {/* Changeable, because a required field somebody
                                                        cannot correct is the defect one row up. */}
                                                    <button
                                                        type="button"
                                                        className="text-xs underline"
                                                        onClick={() => field.onChange(null)}
                                                    >
                                                        Change
                                                    </button>
                                                </span>
                                            </div>
                                        ) : (
                                            <LoincCodeSearch
                                                placeholder="Search for report types..."
                                                onSelect={(coding) => field.onChange(coding)}
                                            />
                                        )}

                                        {fieldState.error && (
                                            <DismissibleAlert status="error">
                                                Enter a report name or code.
                                            </DismissibleAlert>
                                        )}
                                    </div>
                                    );
                                }}
                            />

                            <Spacer margin={spacerMargin}/>

                            {/* category */}
                            <FhirCodeableConcept label="Service category"
                                                 context="category"
                                                 options={diagnosticServiceSections}
                                                 multiple={true}
                                                 disabled={submitting}/>

                            <Spacer margin={spacerMargin}/>
                        </CardBody>
                        <CardDivider/>
                        <CardBody>
                            <TabPanel initialTabName="timing"
                                      tabs={[
                                          { name: 'timing', title: 'Timing' },
                                          // { name: 'results', title: 'Results' },
                                          { name: 'conclusion', title: 'Conclusion' },
                                          // { name: 'attachments', title: 'Attachments' },
                                          // { name: 'details', title: 'Details' }
                                      ]}>
                                {(tab) => {
                                    // Timing tab
                                    if (tab.name === 'timing') {
                                        return (
                                            <div style={{ paddingTop: '16px' }}>
                                                <Spacer margin={spacerMargin}/>
                                                <Heading level={5}>Effective Time</Heading>
                                                <Divider margin="2"/>
                                                <Spacer margin={spacerMargin}/>

                                                {/* effectiveType */}
                                                <Controller name="effectiveType"
                                                            control={control}
                                                            render={({ field }) => (
                                                                <CustomSelectControl
                                                                                     label="Effective Type"
                                                                                     options={[
                                                                                         { name: 'Date Time', key: 'dateTime' },
                                                                                         { name: 'Period', key: 'period' }
                                                                                     ]}
                                                                                     value={field.value}
                                                                                     onChange={(newValue: { selectedItem: CustomSelectOption }) => {
                                                                                         field.onChange(newValue.selectedItem.key);
                                                                                     }}/>
                                                            )}/>

                                                <Spacer margin={spacerMargin}/>

                                                {effectiveType === 'dateTime' && (
                                                    <>
                                                        {/* effectiveDateTime */}
                                                        <Controller key="effectiveDateTime"
                                                                    name="effectiveDateTime"
                                                                    control={control}
                                                                    render={({ field }) => (
                                                                        <InputControl
                                                                                      {...field}
                                                                                      label="Date and time of the results"
                                                                                      type="datetime-local"/>
                                                                    )}/>
                                                        <Spacer margin={spacerMargin}/>
                                                    </>
                                                )}

                                                {effectiveType === 'period' && (
                                                    <>
                                                        {/* effectivePeriod */}
                                                        <FhirPeriod label="Effective Period"
                                                                    context="effectivePeriod"
                                                                    disabled={submitting}/>
                                                        <Spacer margin={spacerMargin}/>
                                                    </>
                                                )}

                                                {/* issued */}
                                                <Controller key="issued"
                                                            name="issued"
                                                            control={control}
                                                            render={({ field }) => (
                                                                <InputControl
                                                                              {...field}
                                                                              label="Issued Date"
                                                                              type="datetime-local"/>
                                                            )}/>

                                                <Spacer margin={spacerMargin}/>

                                                {/* encounter */}
                                                {/*<FhirValueSetSearch label="Encounter"*/}
                                                {/*                    context="encounter"*/}
                                                {/*                    valueSetUrl={valueSetUrls.encounter}*/}
                                                {/*                    placeholder="Search for encounters..."*/}
                                                {/*                    multiple={false}/>*/}
                                            </div>
                                        );
                                    }

                                    // Results tab
                                    if (tab.name === 'results') {
                                        return (
                                            <div style={{ paddingTop: '16px' }}>
                                                <Spacer margin={spacerMargin}/>
                                                <Heading level={5}>Results</Heading>
                                                <Divider margin="2"/>
                                                <Spacer margin={spacerMargin}/>

                                                {resultFieldArray.fields.length === 0 && (
                                                    <>
                                                        <Flex>
                                                            <FlexItem>
                                                                <button type="button"
                                                                        className={`btn btn-blue${submitting ? ' btn-busy' : ''}`}
                                                                        onClick={addResult}
                                                                        disabled={submitting}>
                                                                    <PlusCircle />
                                                                    Add Result
                                                                </button>
                                                            </FlexItem>
                                                        </Flex>
                                                        <Spacer margin="8"/>

                                                        <DismissibleAlert status="info">
                                                            No results added yet.
                                                        </DismissibleAlert>

                                                        <Spacer margin={spacerMargin}/>
                                                    </>
                                                )}

                                                {resultFieldArray.fields.map((field, index) => (
                                                    <React.Fragment key={field.id}>
                                                        <Flex align="center">
                                                            <FlexItem style={{ flexGrow: 1 }}>
                                                                <FhirValueSetSearch label={`Result ${index + 1}`}
                                                                                    context={`result.${index}`}
                                                                                    valueSetUrl={valueSetUrls.observation}
                                                                                    placeholder="Search for observations..."
                                                                                    multiple={false}/>
                                                            </FlexItem>
                                                            <FlexItem style={{ marginLeft: '8px', alignSelf: 'flex-end' }}>
                                                                <button type="button"
                                                                        className="btn btn-red-ghost"
                                                                        title="Remove result"
                                                                        aria-label="Remove result"
                                                                        onClick={() => removeResult(index)}
                                                                        disabled={submitting}>
                                                                    <Trash2 />
                                                                </button>
                                                            </FlexItem>
                                                        </Flex>
                                                        <Spacer margin={spacerMargin}/>
                                                    </React.Fragment>
                                                ))}

                                                {resultFieldArray.fields.length > 0 && (
                                                    <Flex justify="center">
                                                        <FlexItem>
                                                            <button type="button"
                                                                    className={`btn btn-blue${submitting ? ' btn-busy' : ''}`}
                                                                    onClick={addResult}
                                                                    disabled={submitting}>
                                                                <PlusCircle />
                                                                Add Result
                                                            </button>
                                                        </FlexItem>
                                                    </Flex>
                                                )}

                                                <Spacer margin={spacerMargin}/>

                                                <Heading level={5}>Imaging Studies</Heading>
                                                <Divider margin="2"/>
                                                <Spacer margin={spacerMargin}/>

                                                {imagingStudyFieldArray.fields.length === 0 && (
                                                    <>
                                                        <Flex>
                                                            <FlexItem>
                                                                <button type="button"
                                                                        className={`btn btn-blue${submitting ? ' btn-busy' : ''}`}
                                                                        onClick={addImagingStudy}
                                                                        disabled={submitting}>
                                                                    <PlusCircle />
                                                                    Add Imaging Study
                                                                </button>
                                                            </FlexItem>
                                                        </Flex>
                                                        <Spacer margin="8"/>

                                                        <DismissibleAlert status="info">
                                                            No imaging studies added yet.
                                                        </DismissibleAlert>

                                                        <Spacer margin={spacerMargin}/>
                                                    </>
                                                )}

                                                {imagingStudyFieldArray.fields.map((field, index) => (
                                                    <React.Fragment key={field.id}>
                                                        <Flex align="center">
                                                            <FlexItem style={{ flexGrow: 1 }}>
                                                                <FhirValueSetSearch label={`Imaging Study ${index + 1}`}
                                                                                    context={`imagingStudy.${index}`}
                                                                                    valueSetUrl={valueSetUrls.imagingStudy}
                                                                                    placeholder="Search for imaging studies..."
                                                                                    multiple={false}/>
                                                            </FlexItem>
                                                            <FlexItem style={{ marginLeft: '8px', alignSelf: 'flex-end' }}>
                                                                <button type="button"
                                                                        className="btn btn-red-ghost"
                                                                        title="Remove imaging study"
                                                                        aria-label="Remove imaging study"
                                                                        onClick={() => removeImagingStudy(index)}
                                                                        disabled={submitting}>
                                                                    <Trash2 />
                                                                </button>
                                                            </FlexItem>
                                                        </Flex>
                                                        <Spacer margin={spacerMargin}/>
                                                    </React.Fragment>
                                                ))}

                                                {imagingStudyFieldArray.fields.length > 0 && (
                                                    <Flex justify="center">
                                                        <FlexItem>
                                                            <button type="button"
                                                                    className={`btn btn-blue${submitting ? ' btn-busy' : ''}`}
                                                                    onClick={addImagingStudy}
                                                                    disabled={submitting}>
                                                                <PlusCircle />
                                                                Add Imaging Study
                                                            </button>
                                                        </FlexItem>
                                                    </Flex>
                                                )}

                                                <Spacer margin={spacerMargin}/>

                                                <Heading level={5}>Media</Heading>
                                                <Divider margin="2"/>
                                                <Spacer margin={spacerMargin}/>

                                                {mediaFieldArray.fields.length === 0 && (
                                                    <>
                                                        <Flex>
                                                            <FlexItem>
                                                                <button type="button"
                                                                        className={`btn btn-blue${submitting ? ' btn-busy' : ''}`}
                                                                        onClick={addMedia}
                                                                        disabled={submitting}>
                                                                    <PlusCircle />
                                                                    Add Media
                                                                </button>
                                                            </FlexItem>
                                                        </Flex>
                                                        <Spacer margin="8"/>

                                                        <DismissibleAlert status="info">
                                                            No media added yet.
                                                        </DismissibleAlert>

                                                        <Spacer margin={spacerMargin}/>
                                                    </>
                                                )}

                                                {mediaFieldArray.fields.map((field, index) => (
                                                    <React.Fragment key={field.id}>
                                                        <Card>
                                                            <CardHeader>
                                                                <Flex align="center" justify="space-between">
                                                                    <FlexItem>
                                                                        <h4>Media {index + 1}</h4>
                                                                    </FlexItem>
                                                                    <FlexItem>
                                                                        <button type="button"
                                                                                className="btn btn-red-ghost"
                                                                                title="Remove media"
                                                                                aria-label="Remove media"
                                                                                onClick={() => removeMedia(index)}
                                                                                disabled={submitting}>
                                                                            <Trash2 />
                                                                        </button>
                                                                    </FlexItem>
                                                                </Flex>
                                                            </CardHeader>
                                                            <CardBody>
                                                                <Controller key={`media.${index}.comment`}
                                                                            name={`media.${index}.comment`}
                                                                            control={control}
                                                                            render={({ field }) => (
                                                                                <InputControl
                                                                                              {...field}
                                                                                              label="Comment"
                                                                                              placeholder="Comment"/>
                                                                            )}/>

                                                                <Spacer margin={spacerMargin}/>

                                                                <FhirValueSetSearch label="Media Link"
                                                                                    context={`media.${index}.link`}
                                                                                    valueSetUrl={valueSetUrls.media}
                                                                                    placeholder="Search for media..."
                                                                                    multiple={false}/>
                                                            </CardBody>
                                                        </Card>
                                                        <Spacer margin={spacerMargin}/>
                                                    </React.Fragment>
                                                ))}

                                                {mediaFieldArray.fields.length > 0 && (
                                                    <Flex justify="center">
                                                        <FlexItem>
                                                            <button type="button"
                                                                    className={`btn btn-blue${submitting ? ' btn-busy' : ''}`}
                                                                    onClick={addMedia}
                                                                    disabled={submitting}>
                                                                <PlusCircle />
                                                                Add Media
                                                            </button>
                                                        </FlexItem>
                                                    </Flex>
                                                )}
                                            </div>
                                        );
                                    }

                                    // Conclusion tab
                                    if (tab.name === 'conclusion') {
                                        return (
                                            <div style={{ paddingTop: '16px' }}>
                                                {/* conclusion */}
                                                <Controller key="conclusion"
                                                            name="conclusion"
                                                            control={control}
                                                            render={({ field }) => (
                                                                <TextareaControl
                                                                                 label="Conclusion"
                                                                                 value={field.value}
                                                                                 onChange={field.onChange}
                                                                                 placeholder="Conclusion"
                                                                                 rows={4}/>
                                                            )}/>

                                                <Spacer margin={spacerMargin}/>

                                                {/* conclusionCode */}
                                                <FhirValueSetSearch label="Conclusion codes"
                                                                    context="conclusionCode"
                                                                    valueSetUrl={valueSetUrls.clinicalFindings}
                                                                    placeholder="Search for clinical findings..."
                                                                    required={false}
                                                                    multiple={true}/>

                                                <Spacer margin={spacerMargin}/>
                                            </div>
                                        );
                                    }

                                    // Attachments tab
                                    if (tab.name === 'attachments') {
                                        return (
                                            <div style={{ paddingTop: '16px' }}>
                                                <Spacer margin={spacerMargin}/>
                                                <Heading level={5}>Presented Forms</Heading>
                                                <Divider margin="2"/>
                                                <Spacer margin={spacerMargin}/>

                                                {formFileError && (
                                                    <p role="alert" className="text-sm text-destructive">{formFileError}</p>
                                                )}

                                                {presentedFormFieldArray.fields.length === 0 && (
                                                    <>
                                                        <Flex>
                                                            <FlexItem>
                                                                <button type="button"
                                                                        className={`btn btn-blue${submitting ? ' btn-busy' : ''}`}
                                                                        onClick={addPresentedForm}
                                                                        disabled={submitting}>
                                                                    <PlusCircle />
                                                                    Add Attachment
                                                                </button>
                                                            </FlexItem>
                                                        </Flex>
                                                        <Spacer margin="8"/>

                                                        <DismissibleAlert status="info">
                                                            No attachments added yet.
                                                        </DismissibleAlert>

                                                        <Spacer margin={spacerMargin}/>
                                                    </>
                                                )}

                                                {presentedFormFieldArray.fields.map((field, index) => (
                                                    <React.Fragment key={field.id}>
                                                        <Card>
                                                            <CardHeader>
                                                                <Flex align="center" justify="space-between">
                                                                    <FlexItem>
                                                                        <h4>Attachment {index + 1}</h4>
                                                                    </FlexItem>
                                                                    <FlexItem>
                                                                        <button type="button"
                                                                                className="btn btn-red-ghost"
                                                                                title="Remove attachment"
                                                                                aria-label="Remove attachment"
                                                                                onClick={() => removePresentedForm(index)}
                                                                                disabled={submitting}>
                                                                            <Trash2 />
                                                                        </button>
                                                                    </FlexItem>
                                                                </Flex>
                                                            </CardHeader>
                                                            <CardBody>
                                                                <InputControl
                                                                              label="Upload File"
                                                                              type="file"
                                                                              onChange={handleFileUpload(index)}/>

                                                                <Spacer margin={spacerMargin}/>

                                                                <Controller name={`presentedForm.${index}.title`}
                                                                            control={control}
                                                                            render={({ field }) => (
                                                                                <InputControl
                                                                                              {...field}
                                                                                              label="Title"
                                                                                              placeholder="Title"/>
                                                                            )}/>

                                                                <Spacer margin={spacerMargin}/>

                                                                <Controller name={`presentedForm.${index}.url`}
                                                                            control={control}
                                                                            render={({ field }) => (
                                                                                <InputControl
                                                                                              {...field}
                                                                                              label="URL"
                                                                                              placeholder="Web address"/>
                                                                            )}/>

                                                                <Spacer margin={spacerMargin}/>

                                                                <Controller name={`presentedForm.${index}.contentType`}
                                                                            control={control}
                                                                            render={({ field }) => (
                                                                                <InputControl
                                                                                              {...field}
                                                                                              label="Content Type"
                                                                                              placeholder="File type, for example application/pdf"/>
                                                                            )}/>
                                                            </CardBody>
                                                        </Card>
                                                        <Spacer margin={spacerMargin}/>
                                                    </React.Fragment>
                                                ))}

                                                {presentedFormFieldArray.fields.length > 0 && (
                                                    <Flex justify="center">
                                                        <FlexItem>
                                                            <button type="button"
                                                                    className={`btn btn-blue${submitting ? ' btn-busy' : ''}`}
                                                                    onClick={addPresentedForm}
                                                                    disabled={submitting}>
                                                                <PlusCircle />
                                                                Add Attachment
                                                            </button>
                                                        </FlexItem>
                                                    </Flex>
                                                )}
                                            </div>
                                        );
                                    }

                                    // Details tab
                                    if (tab.name === 'details') {
                                        return (
                                            <div style={{ paddingTop: '16px' }}>
                                                <Heading level={5}>Performers</Heading>
                                                <Divider margin="2"/>
                                                <Spacer margin={spacerMargin}/>

                                                {performerFieldArray.fields.length === 0 && (
                                                    <>
                                                        <Flex>
                                                            <FlexItem>
                                                                <button type="button"
                                                                        className={`btn btn-blue${submitting ? ' btn-busy' : ''}`}
                                                                        onClick={addPerformer}
                                                                        disabled={submitting}>
                                                                    <PlusCircle />
                                                                    Add Performer
                                                                </button>
                                                            </FlexItem>
                                                        </Flex>
                                                        <Spacer margin="8"/>

                                                        <DismissibleAlert status="info">
                                                            No performers added yet.
                                                        </DismissibleAlert>
                                                        <Spacer margin={spacerMargin}/>
                                                    </>
                                                )}

                                                {performerFieldArray.fields.map((field, index) => (
                                                    <React.Fragment key={field.id}>
                                                        <Flex align="center">
                                                            <FlexItem style={{ flexGrow: 1 }}>
                                                                <FhirValueSetSearch label={`Performer ${index + 1}`}
                                                                                    context={`performer.${index}`}
                                                                                    valueSetUrl={valueSetUrls.practitioner}
                                                                                    placeholder="Search for practitioners..."
                                                                                    multiple={false}/>
                                                            </FlexItem>
                                                            <FlexItem style={{ marginLeft: '8px', alignSelf: 'flex-end' }}>
                                                                <button type="button"
                                                                        className="btn btn-red-ghost"
                                                                        title="Remove performer"
                                                                        aria-label="Remove performer"
                                                                        onClick={() => removePerformer(index)}
                                                                        disabled={submitting}>
                                                                    <Trash2 />
                                                                </button>
                                                            </FlexItem>
                                                        </Flex>
                                                        <Spacer margin={spacerMargin}/>
                                                    </React.Fragment>
                                                ))}

                                                {performerFieldArray.fields.length > 0 && (
                                                    <Flex justify="center">
                                                        <FlexItem>
                                                            <button type="button"
                                                                    className={`btn btn-blue${submitting ? ' btn-busy' : ''}`}
                                                                    onClick={addPerformer}
                                                                    disabled={submitting}>
                                                                <PlusCircle />
                                                                Add Performer
                                                            </button>
                                                        </FlexItem>
                                                    </Flex>
                                                )}

                                                <Spacer margin={spacerMargin}/>

                                                <Heading level={5}>Results Interpreters</Heading>
                                                <Divider margin="2"/>
                                                <Spacer margin={spacerMargin}/>

                                                {resultsInterpreterFieldArray.fields.length === 0 && (
                                                    <>
                                                        <Flex>
                                                            <FlexItem>
                                                                <button type="button"
                                                                        className={`btn btn-blue${submitting ? ' btn-busy' : ''}`}
                                                                        onClick={addResultsInterpreter}
                                                                        disabled={submitting}>
                                                                    <PlusCircle />
                                                                    Add Results Interpreter
                                                                </button>
                                                            </FlexItem>
                                                        </Flex>
                                                        <Spacer margin="8"/>

                                                        <DismissibleAlert status="info">
                                                            No results interpreters added yet.
                                                        </DismissibleAlert>

                                                        <Spacer margin={spacerMargin}/>
                                                    </>
                                                )}

                                                {resultsInterpreterFieldArray.fields.map((field, index) => (
                                                    <React.Fragment key={field.id}>
                                                        <Flex align="center">
                                                            <FlexItem style={{ flexGrow: 1 }}>
                                                                <FhirValueSetSearch label={`Results Interpreter ${index + 1}`}
                                                                                    context={`resultsInterpreter.${index}`}
                                                                                    valueSetUrl={valueSetUrls.practitioner}
                                                                                    placeholder="Search for practitioners..."
                                                                                    multiple={false}/>
                                                            </FlexItem>
                                                            <FlexItem style={{ marginLeft: '8px', alignSelf: 'flex-end' }}>
                                                                <button type="button"
                                                                        className="btn btn-red-ghost"
                                                                        title="Remove results interpreter"
                                                                        aria-label="Remove results interpreter"
                                                                        onClick={() => removeResultsInterpreter(index)}
                                                                        disabled={submitting}>
                                                                    <Trash2 />
                                                                </button>
                                                            </FlexItem>
                                                        </Flex>
                                                        <Spacer margin={spacerMargin}/>
                                                    </React.Fragment>
                                                ))}

                                                {resultsInterpreterFieldArray.fields.length > 0 && (
                                                    <Flex justify="center">
                                                        <FlexItem>
                                                            <button type="button"
                                                                    className={`btn btn-blue${submitting ? ' btn-busy' : ''}`}
                                                                    onClick={addResultsInterpreter}
                                                                    disabled={submitting}>
                                                                <PlusCircle />
                                                                Add Results Interpreter
                                                            </button>
                                                        </FlexItem>
                                                    </Flex>
                                                )}

                                                <Spacer margin={spacerMargin}/>

                                                <Heading level={5}>Based On</Heading>
                                                <Divider margin="2"/>
                                                <Spacer margin={spacerMargin}/>

                                                {basedOnFieldArray.fields.length === 0 && (
                                                    <>
                                                        <Flex>
                                                            <FlexItem>
                                                                <button type="button"
                                                                        className={`btn btn-blue${submitting ? ' btn-busy' : ''}`}
                                                                        onClick={addBasedOn}
                                                                        disabled={submitting}>
                                                                    <PlusCircle />
                                                                    Add Based On
                                                                </button>
                                                            </FlexItem>
                                                        </Flex>
                                                        <Spacer margin="8"/>

                                                        <DismissibleAlert status="info">
                                                            Nothing added yet.
                                                        </DismissibleAlert>

                                                        <Spacer margin={spacerMargin}/>
                                                    </>
                                                )}

                                                {basedOnFieldArray.fields.map((field, index) => (
                                                    <React.Fragment key={field.id}>
                                                        <Flex align="center">
                                                            <FlexItem style={{ flexGrow: 1 }}>
                                                                <FhirValueSetSearch label={`Based On ${index + 1}`}
                                                                                    context={`basedOn.${index}`}
                                                                                    valueSetUrl={valueSetUrls.serviceRequest}
                                                                                    placeholder="Search for service requests..."
                                                                                    multiple={false}/>
                                                            </FlexItem>
                                                            <FlexItem style={{ marginLeft: '8px', alignSelf: 'flex-end' }}>
                                                                <button type="button"
                                                                        className="btn btn-red-ghost"
                                                                        title="Remove based on"
                                                                        aria-label="Remove based on"
                                                                        onClick={() => removeBasedOn(index)}
                                                                        disabled={submitting}>
                                                                    <Trash2 />
                                                                </button>
                                                            </FlexItem>
                                                        </Flex>
                                                        <Spacer margin={spacerMargin}/>
                                                    </React.Fragment>
                                                ))}

                                                {basedOnFieldArray.fields.length > 0 && (
                                                    <Flex justify="center">
                                                        <FlexItem>
                                                            <button type="button"
                                                                    className={`btn btn-blue${submitting ? ' btn-busy' : ''}`}
                                                                    onClick={addBasedOn}
                                                                    disabled={submitting}>
                                                                <PlusCircle />
                                                                Add Based On
                                                            </button>
                                                        </FlexItem>
                                                    </Flex>
                                                )}

                                                <Spacer margin={spacerMargin}/>

                                                <Heading level={5}>Identifiers</Heading>
                                                <Divider margin="2"/>
                                                <Spacer margin={spacerMargin}/>

                                                {identifierFieldArray.fields.length === 0 && (
                                                    <>
                                                        <Flex>
                                                            <FlexItem>
                                                                <button type="button"
                                                                        className={`btn btn-blue${submitting ? ' btn-busy' : ''}`}
                                                                        onClick={addIdentifier}
                                                                        disabled={submitting}>
                                                                    <PlusCircle />
                                                                    Add Identifier
                                                                </button>
                                                            </FlexItem>
                                                        </Flex>
                                                        <Spacer margin="8"/>

                                                        <DismissibleAlert status="info">
                                                            No identifiers added yet.
                                                        </DismissibleAlert>

                                                        <Spacer margin={spacerMargin}/>
                                                    </>
                                                )}

                                                {identifierFieldArray.fields.map((field, index) => (
                                                    <React.Fragment key={field.id}>
                                                        <Card>
                                                            <CardHeader>
                                                                <Flex align="center" justify="space-between">
                                                                    <FlexItem>
                                                                        <h4>Identifier {index + 1}</h4>
                                                                    </FlexItem>
                                                                    <FlexItem>
                                                                        <button type="button"
                                                                                className="btn btn-red-ghost"
                                                                                title="Remove identifier"
                                                                                aria-label="Remove identifier"
                                                                                onClick={() => removeIdentifier(index)}
                                                                                disabled={submitting}>
                                                                            <Trash2 />
                                                                        </button>
                                                                    </FlexItem>
                                                                </Flex>
                                                            </CardHeader>
                                                            <CardBody>
                                                                <Controller name={`identifier.${index}.system`}
                                                                            control={control}
                                                                            render={({ field }) => (
                                                                                <InputControl
                                                                                              {...field}
                                                                                              label="System"
                                                                                              placeholder="Identifier system"/>
                                                                            )}/>

                                                                <Spacer margin={spacerMargin}/>

                                                                <Controller name={`identifier.${index}.value`}
                                                                            control={control}
                                                                            render={({ field }) => (
                                                                                <InputControl
                                                                                              {...field}
                                                                                              label="Value"
                                                                                              placeholder="Identifier value"/>
                                                                            )}/>
                                                            </CardBody>
                                                        </Card>
                                                        <Spacer margin={spacerMargin}/>
                                                    </React.Fragment>
                                                ))}

                                                {identifierFieldArray.fields.length > 0 && (
                                                    <Flex justify="center">
                                                        <FlexItem>
                                                            <button type="button"
                                                                    className={`btn btn-blue${submitting ? ' btn-busy' : ''}`}
                                                                    onClick={addIdentifier}
                                                                    disabled={submitting}>
                                                                <PlusCircle />
                                                                Add Identifier
                                                            </button>
                                                        </FlexItem>
                                                    </Flex>
                                                )}
                                            </div>
                                        );
                                    }

                                    return null;
                                }}
                            </TabPanel>
                        </CardBody>
                    </Card>
                </ProfileLayoutContainer>

                {/* Delete Confirmation Modal */}
                {showDeleteModal && (
                    <Modal title="Delete report"
                           onRequestClose={() => setShowDeleteModal(false)}>
                        <Text>
                            Delete this report?
                        </Text>

                        <Flex justify="end" style={{ marginTop: 32 }}>
                            <FlexItem>
                                <button type="button"
                                        className="btn btn-red"
                                        onClick={handleDeleteDiagnosticReport}>
                                    <Trash2 />
                                    Delete
                                </button>
                            </FlexItem>
                        </Flex>
                    </Modal>
                )}
            </form>
        </FormProvider>
    );
};

export default EditDiagnosticReportPage;

