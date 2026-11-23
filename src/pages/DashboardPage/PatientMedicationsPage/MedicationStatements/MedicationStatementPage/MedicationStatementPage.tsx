import { OwnEntryQuestion } from '../../../../../components/ui/own-entry-question';
import { useOwnEntryAnswer } from '../../../../../hooks/useOwnEntryAnswer';
import { OWN_ENTRY_PRODUCERS } from '../../../../../utils/conditionContentClass';
import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { DismissibleAlert } from '../../../../../components/ui/dismissible-alert';
import { Spacer } from '../../../../../components/ui/spacer';
import { useForm, FormProvider } from 'react-hook-form';
import { MedicationStatement } from 'fhir/r4';
import { Check, FileText } from 'lucide-react';
import { useMedicationStatementServiceContext, usePatientServiceContext } from '../../../../../services';
import { AppHeader, AppSpinner, ProfileLayoutContainer, ScrollableTab, HistoryNavigator, FhirMedicationStatement } from '../../../../../components';
import { useFhirMedicationStatementTargetedBroadcast } from '../../../../../hooks';
import { ARCHIVE_ABANDONED, useArchive } from '../../../../../hooks/useArchive';
import ArchiveConfirmModal from '../../../../../components/ArchiveConfirmModal/ArchiveConfirmModal';
import { describeWriteFailure, ownFailureSentence } from '../../../../../utils/fetchFailureMessage';
import { useEditBaseline } from '../../../../../hooks/useEditBaseline';
import { isSaveRetired, isSaveTimedOut, outcomeUnknown, useSaveScope, type SaveOperation } from '../../../../../utils/saveOperation';
import { isRecordChanged } from '../../../../../utils/recordChanged';
import { reloadBaseline, saveOverBaseline } from '../../../../../utils/saveOverBaseline';
import { StaleRecordNotice } from '../../../../../components/StaleRecordNotice/StaleRecordNotice';

const EditMedicationStatementPage: React.FC = () => {
    const { medicationStatementId } = useParams<{ medicationStatementId: string }>();
    const navigate = useNavigate();
    const { patientState, encounterState } = usePatientServiceContext();
    const {
        fetchMedicationStatement,
        transformToFhirMedicationStatement,
        transformFromFhirMedicationStatement,
        createMedicationStatement,
        updateMedicationStatement,
        archiveMedicationStatement,
        medicationStatementsList,
    } = useMedicationStatementServiceContext();

    const [loading, setLoading] = useState(false);
    const [submitting, setSubmitting] = useState(false);
    const [success, setSuccess] = useState<string | undefined>();
    const [error, setError] = useState<string | undefined>();
    const [medicationStatement, setMedicationStatement] = useState<MedicationStatement | undefined>();
    const [reloading, setReloading] = useState(false);
    const [loadGeneration, setLoadGeneration] = useState(0);
    // A new statement whose save could not be confirmed may exist already: not offered again, so it is never made twice.
    const [createUnconfirmed, setCreateUnconfirmed] = useState(false);

    const isNew = medicationStatementId === 'new';
    const spacerMargin = '24px';

    const methods = useForm({
        defaultValues: {
            status: '',
            statusReason: null,
            category: null,
            medicationCodeableConcept: null,
            effectiveType: '',
            effectiveDateTime: '',
            dateAsserted: '',
            informationSource: null,
            reasonCode: [],
            reasonReference: [],
            context: [],
            partOf: [],
            basedOn: [],
            note: [],
            dosage: []
        }
    });

    const { handleSubmit, reset, getValues } = methods;
    const formOf = useCallback((record: MedicationStatement) => transformFromFhirMedicationStatement(record) as Record<string, unknown>, [transformFromFhirMedicationStatement]);
    // The form's values, as plain data the baseline can compare.
    const read = useCallback(() => getValues() as Record<string, unknown>, [getValues]);
    const write = useCallback((values: Record<string, unknown>) => reset(values as never), [reset]);
    // The version the form was opened on, and the only one it saves against. A newer one arriving while the form holds
    // changes (another practitioner's dose correction, say) is never filled over them: the opening is marked changed,
    // and Reload record is the way on - so a stale note edit cannot bring the old dose back. See useEditBaseline.
    const baseline = useEditBaseline<MedicationStatement, Record<string, unknown>>({ formOf, read, write, onFill: setMedicationStatement });
    const ownEntry = useOwnEntryAnswer(`${patientState?.id}:${medicationStatementId}:${baseline.opening?.meta?.versionId ?? ''}`, baseline.opening, isNew, OWN_ENTRY_PRODUCERS.MedicationStatement);
    // WHICH RECORD THIS PAGE IS FOR: on a change of record (or of the person signed in, or their practice) everything
    // belonging to the last one - record, form, baseline, loads, saves and busy flags - is retired, and nothing can be
    // saved until the new record is loaded and opened.
    const saveScope = useSaveScope(medicationStatementId, () => {
        baseline.close();
        setMedicationStatement(undefined);
        setError(undefined);
        setSuccess(undefined);
        setLoading(false);
        setSubmitting(false);
        setReloading(false);
        setCreateUnconfirmed(false);
        // The record is loaded again for whoever is signed in now.
        setLoadGeneration((generation) => generation + 1);
    });
    const owned = isNew || (medicationStatement?.id === medicationStatementId && baseline.opening?.id === medicationStatementId);
    // The archive that finished, so the page leaves only while that archive still belongs here.
    const archived = useRef<SaveOperation>();
    const loadInFlight = useRef<SaveOperation>();

    useFhirMedicationStatementTargetedBroadcast({
        medicationStatement,
        medicationStatementId,
        onUpdate: baseline.arrive,
        onDelete: () => navigate('..', { relative: 'path' })
    });

    // Archiving writes the record as this page holds it, so it is the version the form was opened on, within an
    // operation of this page: retired with the record or the person signed in, so nothing of it lands elsewhere.
    // Refused because someone else changed it, out of date, or unanswered: the archive is a write like any other, so
    // the opening it was made from is done - the dialog closes, the page says so, and only Reload record moves on.
    const closeArchive = useRef<() => void>();
    const archive = useArchive(async (reason, note) => {
        const held = baseline.opening;
        if (!held || baseline.stale) return ARCHIVE_ABANDONED;
        const operation = saveScope.start();
        try {
            await operation.step(() => archiveMedicationStatement(held, reason, note, operation.transport), true);
        } catch (archiveError) {
            if (isSaveRetired(archiveError)) return ARCHIVE_ABANDONED;
            const ends = isRecordChanged(archiveError)
                ? (archiveError.outOfDate ? 'outOfDate' as const : 'changed' as const)
                : outcomeUnknown(archiveError) ? 'unconfirmed' as const : undefined;
            if (!ends) throw archiveError;
            baseline.refuse(ends);
            closeArchive.current?.();
            return ARCHIVE_ABANDONED;
        }
        archived.current = operation;
    });
    closeArchive.current = archive.close;

    useEffect(() => {
        if (isNew || medicationStatement) return;

        const foundMedicationStatement = medicationStatementsList?.find(ms => ms.id === medicationStatementId);

        // Arrives rather than opens: if something newer is already open, an older copy changes nothing.
        if (foundMedicationStatement) {
            baseline.arrive(foundMedicationStatement);
            return;
        }

        // One read at a time for this record and person: a read still under way is not started again.
        if (loadInFlight.current?.belongs()) return;
        // The read, its answer, its error and the spinner all belong to the record and the person signed in as it
        // starts; the record or the person changing (A -> B -> A included) retires it, and a late answer lands nowhere.
        const operation = saveScope.start();
        loadInFlight.current = operation;
        setLoading(true);
        operation.step(() => fetchMedicationStatement(medicationStatementId as string, false, operation.transport))
            .then((fetchedMedicationStatement) => baseline.arrive(fetchedMedicationStatement))
            .catch((err: unknown) => {
                if (!operation.belongs()) return;
                console.error('Error loading medication statement:', err);
                setError('We could not load this record. Try again.');
            })
            .finally(() => {
                if (loadInFlight.current === operation) loadInFlight.current = undefined;
                if (operation.belongs()) setLoading(false);
            });
    }, [medicationStatement, medicationStatementsList, medicationStatementId, fetchMedicationStatement, baseline.arrive, saveScope, loadGeneration]);

    // Reload record: what is saved now, read fresh, becomes the opening; the draft is discarded (the notice says so).
    const reload = async () => {
        const id = baseline.opening?.id;
        if (!id) return;
        const operation = saveScope.start();
        setReloading(true);
        setError(undefined);
        setSuccess(undefined);
        try {
            await reloadBaseline({ baseline, operation, readNow: (transport) => fetchMedicationStatement(id, true, transport) });
        } catch (reloadError) {
            if (isSaveRetired(reloadError)) return;
            setError('We could not read the record. Press Reload record to try again.');
        } finally {
            if (operation.belongs()) setReloading(false);
        }
    };

    const onSubmit = async (data: any) => {
        if (!patientState) {
            setError('We could not find this patient. Close this and open the patient again.');
            return;
        }

        // Nothing is saved until the record this page is for is the one open, nor from an opening that is done.
        if (!owned || baseline.stale || createUnconfirmed) return;

        // ONE OPERATION FOR THE SAVE, create or update: the record or the person signed in changing retires it, so
        // nothing more is sent, published, said or navigated for it - and its busy flag is its own.
        const operation = saveScope.start();
        setSubmitting(true);
        setSuccess(undefined);
        setError(undefined);

        try {
            if (isNew) {
                await operation.step(() => createMedicationStatement(
                    transformToFhirMedicationStatement(data, patientState, encounterState),
                    operation.transport, ownEntry.source,
                ), true);

                navigate('..', { relative: 'path' });
                return;
            }
            const outcome = await saveOverBaseline<MedicationStatement>({
                baseline,
                operation,
                write: (basedOn, transport) => updateMedicationStatement({
                    id: medicationStatement?.id,
                    ...transformToFhirMedicationStatement(data, patientState)
                }, basedOn, transport, ownEntry.source),
            });
            if ('retired' in outcome) return;
            if ('refused' in outcome) {
                // A finished opening says so in its own notice; only a save that sent nothing says it here.
                if (!outcome.stale) setError(outcome.refused);
                return;
            }

            ownEntry.clear();
            setSuccess('Medicine taken saved.');
            setTimeout(() => setSuccess(undefined), 3_000);
        } catch (err: any) {
            if (isSaveRetired(err)) return;
            // An answer that never came - out of time, or the connection failed after the request may have left - may
            // mean it was created: not offered again until what is saved is looked at.
            if (isNew && outcomeUnknown(err)) {
                setCreateUnconfirmed(true);
                setError('We are not sure the medicine taken was saved. Go back to the list and check before you try again.');
                return;
            }
            if (isSaveTimedOut(err)) {
                setError(ownFailureSentence(err));
                return;
            }
            console.error(`Error ${isNew ? 'creating' : 'updating'} medication statement:`, err);
            setError(describeWriteFailure(err, 'We could not save this record'));
        } finally {
            if (operation.belongs()) setSubmitting(false);
        }
    };

    if (loading) {
        return (
            <AppSpinner/>
        );
    }

    return (
        <HistoryNavigator<MedicationStatement> resourceType="MedicationStatement" resourceId={medicationStatementId || ''}>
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

                            <button
                                className={`btn btn-green${submitting ? ' btn-busy' : ''}`}
                                disabled={submitting || !owned || Boolean(baseline.stale) || createUnconfirmed}
                                type="submit"
                            >
                                <Check />
                                Save
                            </button>

                            {!isNew && (
                                <button type="button" className="btn btn-green" onClick={archive.open} disabled={Boolean(baseline.stale)}>
                                    Archive
                                </button>
                            )}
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
                                    <div className="whitespace-pre-line">{error}</div>
                                </DismissibleAlert>

                                <Spacer margin={spacerMargin}/>
                            </>
                        )}

                        <StaleRecordNotice reason={baseline.stale} onReload={() => void reload()} reloading={reloading} />

                        <ScrollableTab>
                            <ProfileLayoutContainer>
                                {ownEntry.asks && <OwnEntryQuestion name="medication-statement-source" value={ownEntry.source} onChange={ownEntry.setSource}
                                    editing={ownEntry.editing} disabled={submitting || Boolean(baseline.stale) || !owned} />}
                                <FhirMedicationStatement elevated={true}
                                                         disabled={submitting}/>
                            </ProfileLayoutContainer>
                        </ScrollableTab>

                        <ArchiveConfirmModal
                            open={archive.isOpen}
                            onOpenChange={(o) => { if (!o) archive.close(); }}
                            resourceLabel="medicine taken"
                            submitting={archive.submitting}
                            error={archive.error}
                            onConfirm={async (reason, note) => {
                                // The service took it off the list when the archive landed; the page leaves only while
                                // that archive still belongs to the record and person on screen.
                                if (await archive.submit(reason, note) && archived.current?.belongs()) {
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

export default EditMedicationStatementPage;
