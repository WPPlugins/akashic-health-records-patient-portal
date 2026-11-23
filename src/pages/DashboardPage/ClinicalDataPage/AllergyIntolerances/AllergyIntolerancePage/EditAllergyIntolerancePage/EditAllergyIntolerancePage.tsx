import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { DismissibleAlert } from '../../../../../../components/ui/dismissible-alert';
import { Spacer } from '../../../../../../components/ui/spacer';
import { useForm, FormProvider } from 'react-hook-form';
import { AllergyIntolerance } from 'fhir/r4';
import { Check, FileText } from 'lucide-react';
import {
    useAllergyIntoleranceServiceContext,
    useAuthServiceContext,
    usePatientServiceContext
} from '../../../../../../services';
import { AppHeader, AppSpinner, FhirAllergyIntolerance, HistoryNavigator, ProfileLayoutContainer, ScrollableTab } from '../../../../../../components';
import { useFhirAllergyIntoleranceTargetedBroadcast, useActiveEncounterReference } from '../../../../../../hooks';
import { ARCHIVE_ABANDONED, useArchive } from '../../../../../../hooks/useArchive';
import ArchiveConfirmModal from '../../../../../../components/ArchiveConfirmModal/ArchiveConfirmModal';
import { describeWriteFailure, ownFailureSentence } from '../../../../../../utils/fetchFailureMessage';
import { patientCacheGuard } from '../../../../../../utils/cacheOwner';
import { useEditBaseline } from '../../../../../../hooks/useEditBaseline';
import { isSaveRetired, isSaveTimedOut, outcomeUnknown, useSaveScope, type SaveOperation } from '../../../../../../utils/saveOperation';
import { isRecordChanged } from '../../../../../../utils/recordChanged';
import { reloadBaseline, saveOverBaseline } from '../../../../../../utils/saveOverBaseline';
import { StaleRecordNotice } from '../../../../../../components/StaleRecordNotice/StaleRecordNotice';
import { ArchivedNotice } from '../../../../../../components/ArchivedNotice/ArchivedNotice';
import { isArchived } from '../../../../../../utils/archivedResource';
import { OwnEntryQuestion } from '../../../../../../components/ui/own-entry-question';
import { useOwnEntryAnswer } from '../../../../../../hooks/useOwnEntryAnswer';
import { OWN_ENTRY_PRODUCERS } from '../../../../../../utils/conditionContentClass';

export const EditAllergyIntolerancePage: React.FC = () => {
    const { allergyIntoleranceId } = useParams<{ allergyIntoleranceId: string }>();
    const navigate = useNavigate();
    const { currentUser } = useAuthServiceContext();
    const { patientState, encounterState } = usePatientServiceContext();
    const {
        cachedForPatientId: allergyIntolerancesOwner,
        fetchAllergyIntolerance,
        transformToFhirAllergyIntolerance,
        transformFromFhirAllergyIntolerance,
        createAllergyIntolerance,
        updateAllergyIntolerance,
        archiveAllergyIntolerance,
        allergyIntolerancesList: rawAllergyIntolerancesList,
    } = useAllergyIntoleranceServiceContext();
    // The cache outlives a change of patient: read only the patient on screen.
    const allergyIntolerancesGuard = patientCacheGuard(allergyIntolerancesOwner, patientState?.id);
    const allergyIntolerancesList = allergyIntolerancesGuard.list(rawAllergyIntolerancesList);

    const [loading, setLoading] = useState(false);
    const [submitting, setSubmitting] = useState(false);
    const [success, setSuccess] = useState<string | undefined>();
    const [error, setError] = useState<string | undefined>();
    const [allergyIntolerance, setAllergyIntolerance] = useState<AllergyIntolerance | undefined>();
    const [reloading, setReloading] = useState(false);
    const [loadGeneration, setLoadGeneration] = useState(0);
    // A new allergy whose save could not be confirmed may exist already: not offered again, so it is never made twice.
    const [createUnconfirmed, setCreateUnconfirmed] = useState(false);

    const isNew = allergyIntoleranceId === 'new';
    const spacerMargin = '24px';

    // THE FIELD AGREES WITH THE SAVE NOW. The service already applied `encounterState` whether or not
    // this field was touched, so the record filed against the visit correctly - and the control read
    // "Select..." while it did. A clinician reading that is told their record is unattached when it is not,
    // and the natural correction is to open a list of every past visit and pick one.
    //
    // The same hook the eight clinical MODALS use, so there is one rule rather than a second copy. It
    // returns undefined outside a visit, which is what keeps the plain chart route opening empty.
    const activeEncounter = useActiveEncounterReference();

    const methods = useForm({
        defaultValues: {
            encounter: activeEncounter,
            clinicalStatus: null,
            verificationStatus: null,
            type: '',
            category: [],
            criticality: '',
            code: null,
            onsetType: '',
            onsetDateTime: '',
            onsetString: '',
            recordedDate: '',
            recorder: null,
            asserter: null,
            lastOccurrence: '',
            note: [],
            reaction: [],
        }
    });

    const { handleSubmit, reset, getValues } = methods;
    const formOf = useCallback((record: AllergyIntolerance) => transformFromFhirAllergyIntolerance(record) as Record<string, unknown>, [transformFromFhirAllergyIntolerance]);
    // The form's values, as plain data the baseline can compare.
    const read = useCallback(() => getValues() as Record<string, unknown>, [getValues]);
    const write = useCallback((values: Record<string, unknown>) => reset(values as never), [reset]);
    // The version the form was opened on, and the only one it saves against. A newer one arriving while the form holds
    // changes is never filled over them: the opening is marked changed, and Reload record is the way on. See
    // useEditBaseline.
    const baseline = useEditBaseline<AllergyIntolerance, Record<string, unknown>>({ formOf, read, write, onFill: setAllergyIntolerance });
    // WHICH RECORD THIS PAGE IS FOR. The route reuses this component for another allergy, so on a change of record (or
    // of the person signed in, or their practice) everything belonging to the last one - its record, form, baseline,
    // loads, saves and their busy flags - is retired, and nothing can be saved until the new record is loaded and
    // opened. A late answer for the last one lands nowhere, even after A -> B -> A.
    const saveScope = useSaveScope(allergyIntoleranceId, () => {
        baseline.close();
        setAllergyIntolerance(undefined);
        setError(undefined);
        setSuccess(undefined);
        setLoading(false);
        setSubmitting(false);
        setReloading(false);
        setCreateUnconfirmed(false);
        // The record is loaded again for whoever is signed in now.
        setLoadGeneration((generation) => generation + 1);
    });
    const owned = isNew || (allergyIntolerance?.id === allergyIntoleranceId && baseline.opening?.id === allergyIntoleranceId);
    // The archive that finished, so the page leaves only while that archive still belongs here.
    const archived = useRef<SaveOperation>();
    const loadInFlight = useRef<SaveOperation>();

    useFhirAllergyIntoleranceTargetedBroadcast({
        allergyIntolerance,
        allergyIntoleranceId,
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
            await operation.step(() => archiveAllergyIntolerance(held, reason, note, operation.transport), true);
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
    const archivedRecord = !isNew && isArchived(allergyIntolerance);
    const ownEntry = useOwnEntryAnswer(allergyIntoleranceId, baseline.opening, isNew, OWN_ENTRY_PRODUCERS.AllergyIntolerance);

    useEffect(() => {
        if (isNew || allergyIntolerance) return;

        const foundAllergyIntolerance = allergyIntolerancesList?.find(ai => ai.id === allergyIntoleranceId);

        // Arrives rather than opens: if something newer is already open, an older copy changes nothing.
        if (foundAllergyIntolerance) {
            baseline.arrive(foundAllergyIntolerance);
            return;
        }

        // One read at a time for this record and person: a read still under way is not started again.
        if (loadInFlight.current?.belongs()) return;
        // The read, its answer, its error and the spinner all belong to the record and the person signed in as it
        // starts; the record or the person changing (A -> B -> A included) retires it, and a late answer lands nowhere.
        const operation = saveScope.start();
        loadInFlight.current = operation;
        setLoading(true);
        operation.step(() => fetchAllergyIntolerance(allergyIntoleranceId as string, false, operation.transport))
            .then((fetchedAllergyIntolerance) => baseline.arrive(fetchedAllergyIntolerance))
            .catch((err: unknown) => {
                if (!operation.belongs()) return;
                console.error('Error loading allergy intolerance:', err);
                setError('We could not load this allergy. Try again.');
            })
            .finally(() => {
                if (loadInFlight.current === operation) loadInFlight.current = undefined;
                if (operation.belongs()) setLoading(false);
            });
    }, [allergyIntolerance, allergyIntolerancesList, allergyIntoleranceId, fetchAllergyIntolerance, baseline.arrive, saveScope, loadGeneration]);

    // Reload record: what is saved now, read fresh, becomes the opening; the draft is discarded (the notice says so).
    const reload = async () => {
        const id = baseline.opening?.id;
        if (!id) return;
        const operation = saveScope.start();
        setReloading(true);
        setError(undefined);
        setSuccess(undefined);
        try {
            await reloadBaseline({ baseline, operation, readNow: (transport) => fetchAllergyIntolerance(id, true, transport) });
        } catch (reloadError) {
            if (isSaveRetired(reloadError)) return;
            setError('The record could not be read. Try Reload record again.');
        } finally {
            if (operation.belongs()) setReloading(false);
        }
    };

    const onSubmit = async (data: any) => {
        if (!patientState) {
            setError('Patient information is missing. Please try again.');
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
                await operation.step(() => createAllergyIntolerance(
                    transformToFhirAllergyIntolerance(data, patientState, encounterState, currentUser?.fhir),
                    operation.transport,
                    ownEntry.source,
                ), true);

                navigate('..', { relative: 'path' });
                return;
            }
            const outcome = await saveOverBaseline<AllergyIntolerance>({
                baseline,
                operation,
                write: (basedOn, transport) => updateAllergyIntolerance({
                    id: allergyIntolerance?.id,
                    ...transformToFhirAllergyIntolerance(data)
                }, basedOn, transport, ownEntry.source),
            });
            if ('retired' in outcome) return;
            if ('refused' in outcome) {
                // A finished opening says so in its own notice; only a save that sent nothing says it here.
                if (!outcome.stale) setError(outcome.refused);
                return;
            }
            // The next change is asked about again.
            ownEntry.clear();

            setSuccess('Allergy saved.');
            setTimeout(() => setSuccess(undefined), 3_000);
        } catch (err: any) {
            if (isSaveRetired(err)) return;
            // An answer that never came - out of time, or the connection failed after the request may have left - may
            // mean it was created: not offered again until what is saved is looked at.
            if (isNew && outcomeUnknown(err)) {
                setCreateUnconfirmed(true);
                setError('Whether the allergy was created could not be confirmed. Go back to the list and check before trying again.');
                return;
            }
            if (isSaveTimedOut(err)) {
                setError(ownFailureSentence(err));
                return;
            }
            console.error(`Error ${isNew ? 'creating' : 'updating'} allergy/intolerance:`, err);
            setError(describeWriteFailure(err, 'We could not save this allergy'));
        } finally {
            if (operation.belongs()) setSubmitting(false);
        }
    };

    if (loading) {
        return <AppSpinner/>;
    }

    return (
        <HistoryNavigator<AllergyIntolerance> resourceType="AllergyIntolerance" resourceId={allergyIntoleranceId || ''}>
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

                            {/* An archived allergy is read, not edited: an ordinary Save would put it back in current use. */}
                            <button
                                className={`btn btn-green${submitting ? ' btn-busy' : ''}`}
                                disabled={submitting || !owned || Boolean(baseline.stale) || createUnconfirmed || archivedRecord}
                                type="submit"
                            >
                                <Check />
                                {submitting ? 'Saving…' : 'Save'}
                            </button>

                            {!isNew && !archivedRecord && (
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
                                    <div style={{ whiteSpace: 'pre-line' }}>{error}</div>
                                </DismissibleAlert>

                                <Spacer margin={spacerMargin}/>
                            </>
                        )}

                        <StaleRecordNotice reason={baseline.stale} onReload={() => void reload()} reloading={reloading} />
                        <ArchivedNotice resource={allergyIntolerance} />
                        {ownEntry.asks && !archivedRecord && (
                            <OwnEntryQuestion name="allergy-source" value={ownEntry.source} onChange={ownEntry.setSource}
                                              editing={ownEntry.editing} disabled={submitting}/>
                        )}

                        <ScrollableTab>
                            <ProfileLayoutContainer>
                                <FhirAllergyIntolerance isNew={isNew} elevated={true} disabled={submitting || archivedRecord}/>
                            </ProfileLayoutContainer>
                        </ScrollableTab>

                        <ArchiveConfirmModal
                            open={archive.isOpen}
                            onOpenChange={(o) => { if (!o) archive.close(); }}
                            resourceLabel="allergy"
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

export default EditAllergyIntolerancePage;
