import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
    Dialog,
    DialogContent,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '../components/ui/dialog';
import { DismissibleAlert } from '../components/ui/dismissible-alert';
import { describeWriteFailure, ownFailureSentence } from '../utils/fetchFailureMessage';
import { useForm, FormProvider } from 'react-hook-form';
import { AllergyIntolerance } from 'fhir/r4';
import {
    useAllergyIntoleranceServiceContext,
    useAuthServiceContext,
    usePatientServiceContext
} from '../services';
import { FhirAllergyIntolerance } from '../components';
import { useFhirAllergyIntoleranceTargetedBroadcast, useActiveEncounterReference } from '../hooks';
import { useEditBaseline } from '../hooks/useEditBaseline';
import { isSaveRetired, isSaveTimedOut, outcomeUnknown, useSaveScope } from '../utils/saveOperation';
import { reloadBaseline, saveOverBaseline } from '../utils/saveOverBaseline';
import { StaleRecordNotice } from '../components/StaleRecordNotice/StaleRecordNotice';
import { OwnEntryQuestion } from '../components/ui/own-entry-question';
import { useOwnEntryAnswer } from '../hooks/useOwnEntryAnswer';
import { OWN_ENTRY_PRODUCERS } from '../utils/conditionContentClass';

interface AllergyIntoleranceModalProps {
    isOpen: boolean;
    onClose: () => void;
    allergyIntolerance?: AllergyIntolerance;
    onSuccess?: (allergyIntolerance: AllergyIntolerance) => void;
    onError?: (error: string) => void;
    title?: string;
}

export const AllergyIntoleranceModal: React.FC<AllergyIntoleranceModalProps> = ({
                                                                                    isOpen,
                                                                                    onClose,
                                                                                    allergyIntolerance,
                                                                                    onSuccess,
                                                                                    onError,
                                                                                    title
                                                                                }) => {
    const { currentUser } = useAuthServiceContext();
    const { patientState, encounterState } = usePatientServiceContext();
    const activeEncounter = useActiveEncounterReference();
    const {
        transformToFhirAllergyIntolerance,
        transformFromFhirAllergyIntolerance,
        createAllergyIntolerance,
        updateAllergyIntolerance,
        fetchAllergyIntolerance
    } = useAllergyIntoleranceServiceContext();

    const [submitting, setSubmitting] = useState(false);
    const [success, setSuccess] = useState<string | undefined>();
    const [error, setError] = useState<string | undefined>();
    const [reloading, setReloading] = useState(false);
    // A create whose save could not be confirmed may exist already: not offered again, so it is never made twice.
    const [createUnconfirmed, setCreateUnconfirmed] = useState(false);
    // A create that was answered is done for this opening: nothing is created again while it closes.
    const [created, setCreated] = useState(false);

    const isNew = !allergyIntolerance;
    const modalTitle = title || `${isNew ? 'Create' : 'Edit'} Allergy/Intolerance`;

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
    // The version this opening of the form was filled from, and the only one it saves against. A newer one arriving
    // (by broadcast or a refreshed prop) while the form holds changes is never filled over them: the opening is marked
    // changed, and Reload record is the way on. See useEditBaseline.
    const baseline = useEditBaseline<AllergyIntolerance, Record<string, unknown>>({ formOf, read, write });
    const ownEntry = useOwnEntryAnswer(isOpen ? allergyIntolerance?.id ?? 'new' : undefined, baseline.opening, isNew, OWN_ENTRY_PRODUCERS.AllergyIntolerance);
    const { open: openBaseline, arrive, close: closeBaseline } = baseline;
    // Each save - an update or a create - belongs to this opening of the modal: closing it (or another person signing
    // in) retires it, and everything it would still say, close or hand on is dropped with its busy flag.
    const saveScope = useSaveScope(isOpen ? allergyIntolerance?.id ?? 'new' : undefined, () => {
        closeBaseline();
        setSubmitting(false);
        setReloading(false);
        setSuccess(undefined);
        setError(undefined);
        setCreateUnconfirmed(false);
        setCreated(false);
    });

    useFhirAllergyIntoleranceTargetedBroadcast({
        allergyIntolerance,
        isOpen,
        onUpdate: arrive,
        onDelete: onClose
    });

    // Each opening starts from the record handed in; a newer one handed in while open arrives like a broadcast.
    const filledThisOpening = useRef(false);
    useEffect(() => {
        if (!isOpen) {
            filledThisOpening.current = false;
            return;
        }
        if (!allergyIntolerance) return;
        if (!filledThisOpening.current) {
            filledThisOpening.current = true;
            openBaseline(allergyIntolerance);
            return;
        }
        arrive(allergyIntolerance);
    }, [isOpen, allergyIntolerance, openBaseline, arrive]);

    const onSubmit = async (data: any) => {
        if (!patientState) {
            const errorMsg = 'Patient information is missing. Please try again.';
            setError(errorMsg);
            onError?.(errorMsg);
            return;
        }

        if (baseline.stale || createUnconfirmed || created) return;
        const operation = saveScope.start();
        setSubmitting(true);
        setSuccess(undefined);
        setError(undefined);

        try {
            let result: AllergyIntolerance;

            if (isNew) {
                result = await operation.step(() => createAllergyIntolerance(
                    transformToFhirAllergyIntolerance(data, patientState, encounterState, currentUser?.fhir),
                    operation.transport,
                    ownEntry.source,
                ), true);
            } else {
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
                    onError?.(outcome.refused);
                    return;
                }
                result = outcome.saved;
                ownEntry.clear();
            }

            if (isNew) setCreated(true);
            if (isNew) ownEntry.clear();
            const successMsg = `Allergy/intolerance ${isNew ? 'created' : 'updated'} successfully.`;
            setSuccess(successMsg);
            onSuccess?.(result);

            // Closes this opening only: if the modal was closed (and perhaps opened again) meanwhile, it is left alone.
            setTimeout(() => {
                if (!operation.belongs()) return;
                setSuccess(undefined);
                onClose();
            }, 1500);
        } catch (err: any) {
            if (isSaveRetired(err)) return;
            // An answer that never came - out of time, or the connection failed after the request may have left -
            // may mean it was created: not offered again until what is saved is looked at.
            if (isNew && outcomeUnknown(err)) {
                setCreateUnconfirmed(true);
                const unconfirmed = 'Whether it was created could not be confirmed. Close this and check the list before trying again.';
                setError(unconfirmed);
                onError?.(unconfirmed);
                return;
            }
            if (isSaveTimedOut(err)) {
                setError(ownFailureSentence(err));
                onError?.(ownFailureSentence(err));
                return;
            }
            console.error(`Error ${isNew ? 'creating' : 'updating'} allergy/intolerance:`, err);
            const errorMsg = describeWriteFailure(
                err,
                `Failed to ${isNew ? 'create' : 'update'} allergy/intolerance`,
            );
            setError(errorMsg);
            onError?.(errorMsg);
        } finally {
            if (operation.belongs()) setSubmitting(false);
        }
    };

    // Reload record: what is saved now, read fresh, becomes the opening; the draft is discarded (the notice says so).
    const reload = async () => {
        const id = baseline.opening?.id;
        if (!id) return;
        const operation = saveScope.start();
        setReloading(true);
        setError(undefined);
        try {
            await reloadBaseline({ baseline, operation, readNow: (transport) => fetchAllergyIntolerance(id, true, transport) });
        } catch (reloadError) {
            if (isSaveRetired(reloadError)) return;
            setError('The record could not be read. Try Reload record again.');
        } finally {
            if (operation.belongs()) setReloading(false);
        }
    };

    if (!isOpen) return null;

    return (
        <Dialog open onOpenChange={(next) => { if (!next) onClose(); }}>
            <DialogContent className="sm:max-w-[900px]">
                <DialogHeader>
                    <DialogTitle>{modalTitle}</DialogTitle>
                </DialogHeader>

                <FormProvider {...methods}>
                    <form>
                        {success && (
                            <DismissibleAlert status="success"
                                              onDismiss={() => setSuccess(undefined)}
                                              className="mb-4">
                                {success}
                            </DismissibleAlert>
                        )}

                        {error && (
                            <DismissibleAlert status="error"
                                              onDismiss={() => setError(undefined)}
                                              className="mb-4">
                                {error}
                            </DismissibleAlert>
                        )}

                        <StaleRecordNotice reason={baseline.stale} onReload={() => void reload()} reloading={reloading} />
                        {ownEntry.asks && (
                            <OwnEntryQuestion name="allergy-source" value={ownEntry.source} onChange={ownEntry.setSource}
                                              editing={ownEntry.editing} disabled={submitting}/>
                        )}

                        <div className="pb-4">
                            <FhirAllergyIntolerance isNew={isNew} elevated={false}
                                                    disabled={submitting}
                                                    enableInlineActions={false}/>
                        </div>
                    </form>
                </FormProvider>

                <DialogFooter>
                    <button type="button"
                            className="btn btn-green"
                            disabled={submitting || Boolean(baseline.stale) || createUnconfirmed || created}
                            onClick={handleSubmit(onSubmit)}>
                        {submitting ? 'Saving…' : isNew ? 'Create' : 'Update'}
                    </button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
};
