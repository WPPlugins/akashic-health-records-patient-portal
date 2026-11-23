import React, { useEffect, useMemo, useRef, useState } from 'react';
import { RECORD_ACTIONS } from '../../../utils/recordActions';
import { formatFhirHumanName } from '../../../utils/fhirHumanName';
import type { Encounter, Patient, Practitioner } from 'fhir/r4';
import { toast } from 'sonner';
import PlaceDiagnosticOrderDialog, { type PlaceDiagnosticOrderDialogProps } from '../CareProvisionPage/DiagnosticOrders/PlaceDiagnosticOrderDialog';
import PlaceReferralDialog from '../CareProvisionPage/Referrals/PlaceReferralDialog';
import { orderEncounterIdForPatient } from '../../../hooks/useOrderEncounterId';
import { AddProposedItem } from './AddProposedItem';
import { useFileRecordItem } from './useFileRecordItem';
import { useAuthServiceContext } from '../../../services/AuthService';
import { relayServerFailure } from '../../../utils/fetchFailureMessage';
import { HttpError } from '../../../services/HttpService';
import { DiagnosisVisitLinkError, DIAGNOSIS_NOT_LINKED_MESSAGE, useConditionServiceContext } from '../../../services/ConditionService';
import { isSaveRetired, outcomeUnknown, useSaveScope, TIMED_OUT_MAY_HAVE_SAVED } from '../../../utils/saveOperation';
import type { Condition } from 'fhir/r4';
import type { RecordProposal } from '../../../utils/recordProposals';
import type { CataloguedKind } from '../../../utils/recordFieldCatalogue.generated';
import { EarlierSaveNotice } from '../../../components/EarlierSaveNotice/EarlierSaveNotice';
import { operationPartiesOf, useObservationOperation, type EarlierOutcome, type OperationRoutes } from '../../../hooks/useObservationOperation';
import { useObservationServiceContext } from '../../../services/ObservationService';
import { OPERATION_NOT_SAVED_MESSAGE, OPERATION_REUSED_MESSAGE, OPERATION_UNAVAILABLE_MESSAGE, operationNotYetAdmitted, operationReused, operationUnconfirmed } from '../../../utils/observationOperation';
import { RecoveryFull, RecoveryUnavailable } from '../../../utils/messaging/sendRecovery';
import { useVisitNoteWriteAccess, withVisitNoteTransport } from './visitNoteWriteAccess';
import { useOwnEntryAnswer } from '../../../hooks/useOwnEntryAnswer';
import { OWN_ENTRY_PRODUCERS } from '../../../utils/conditionContentClass';
import { OwnEntryQuestion } from '../../../components/ui/own-entry-question';
import { PrescriptionAllergySummary, PrescriptionAllergyWarning, prescriptionRxCui, usePrescriptionAllergyPreview } from '../../../components/PrescriptionAllergy/PrescriptionAllergyPanel';
import { useMedicationRequestServiceContext } from '../../../services/MedicationRequestService';

const SOURCE_PRODUCERS = {
    allergy: OWN_ENTRY_PRODUCERS.AllergyIntolerance,
    immunization: OWN_ENTRY_PRODUCERS.Immunization,
    medication: OWN_ENTRY_PRODUCERS.MedicationRequest,
    observation: OWN_ENTRY_PRODUCERS.Observation,
    procedure: OWN_ENTRY_PRODUCERS.Procedure,
};
const NO_SOURCE_PRODUCERS = new Set<string>();

/**
 * The one proposed item currently being added, and the write behind it.
 *
 * IT IS MOUNTED ONLY WHILE AN ITEM IS OPEN, and that placement is deliberate rather than tidy. It
 * reaches nine resource services and the signed-in practitioner; holding those from inside the note
 * editor would make the editor itself require ten providers to render. The editor's own rule, learned
 * on the scribe and again on the proposal service: an add-on must never be able to take note writing
 * down with it.
 *
 * THE ITEM IS MARKED ADDED ONLY AFTER THE WRITE SUCCEEDS. A decision is not re-decidable - that is what
 * stops an item being filed twice - so marking it on the press would leave a FAILED write looking filed
 * and impossible to retry. The clinician would believe something is in the chart that is not.
 */

interface Props {
    proposal: RecordProposal;
    patient?: Patient;
    encounter?: Encounter;
    /**
     * Called once the item is genuinely on the record, with what was filed.
     *
     * The VALUES travel with it because what a clinician adds most is read back out of them - the same
     * field the search seeds is the field that names the thing, so the two cannot disagree.
     */
    onFiled: (id: string, values: Record<string, unknown>) => void;
    onClose: () => void;
}

const kindLabelOf = (kind: string) => RECORD_ACTIONS.find((action) => action.kind === kind)?.label ?? 'Item';

export const FileProposedItem: React.FC<Props> = (props) => {
    const { proposal, patient, encounter, onFiled, onClose } = props;
    if (proposal.kind !== 'labOrder' && proposal.kind !== 'referral') return <FileCataloguedItem {...props} />;
    const encounterId = orderEncounterIdForPatient(patient?.id, encounter);
    if (!patient?.id || !encounterId) {
        return (
            <div role="alert" className="text-sm text-destructive">
                Open this patient’s active visit to place an order here.
                <button type="button" className="btn btn-blue-ghost-sm" onClick={onClose}>Close</button>
            </div>
        );
    }
    const dialog = {
        open: true,
        onOpenChange: (open: boolean) => { if (!open) onClose(); },
        patientId: patient.id,
        patientName: formatFhirHumanName(patient.name, { emptyText: '' }),
        encounterId,
    };
    if (proposal.kind === 'referral') {
        return <PlaceReferralDialog {...dialog} onPlaced={() => {
            onFiled(proposal.id, {});
            toast.success('Referral placed.');
        }} />;
    }
    const code = proposal.prefilled.code as { display?: string; system?: string; code?: string } | undefined;
    const { orderKind, testSearch } = proposal.prefilled;
    const initialTest: PlaceDiagnosticOrderDialogProps['initialTest'] = code?.display && (orderKind === 'laboratory' || orderKind === 'imaging') ? {
        text: code.display,
        kind: orderKind,
        coding: code.code && code.system ? { display: code.display, code: code.code, system: code.system } : undefined,
    } : undefined;
    return <PlaceDiagnosticOrderDialog {...dialog} initialTest={initialTest}
        initialTestSearch={typeof testSearch === 'string' ? testSearch : undefined} onPlaced={(orders) => {
        if (!orders.length) return;
        onFiled(proposal.id, {});
        toast.success(orders.length === 1 ? 'Order placed.' : 'Orders placed.');
    }} />;
};

const FileCataloguedItem: React.FC<Props> = ({
    proposal, patient, encounter, onFiled, onClose,
}) => {
    const fileRecordItem = useFileRecordItem();
    const signedIn = useAuthServiceContext();
    const { currentUser } = signedIn;
    const prescription = proposal.kind === 'medication';
    const [rxcui, setRxCui] = useState<string>();
    const { checkPrescriptionAllergies } = useMedicationRequestServiceContext();
    const allergyPreview = usePrescriptionAllergyPreview(prescription ? patient?.id : undefined, rxcui, checkPrescriptionAllergies);
    const producers = SOURCE_PRODUCERS[proposal.kind as keyof typeof SOURCE_PRODUCERS];
    const ownEntry = useOwnEntryAnswer(JSON.stringify([proposal.id, patient?.id, proposal.prefilled]), undefined, true,
        producers ?? NO_SOURCE_PRODUCERS);
    const writeAccess = useVisitNoteWriteAccess();
    const paused = Boolean(writeAccess && !writeAccess.allowed);

    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<string>();
    const kindLabel = kindLabelOf(proposal.kind);
    // What a clinician is told when nothing better can honestly be said.
    const FAILED = `${kindLabel} not saved. Your entries are still here. Check them and retry.`;
    const { linkDiagnosisToItsEncounter } = useConditionServiceContext();
    // Filed with no answer: it may be on record, so it is not filed again from here.
    const [unconfirmed, setUnconfirmed] = useState(false);
    const filing = useRef(false);
    // A diagnosis stored without its visit link: only the link is offered again, never the diagnosis.
    const [unlinked, setUnlinked] = useState<Condition>();
    // This item, for this patient and the person signed in: another retires its filing and what it was showing.
    const scope = useSaveScope(`${proposal.id}:${patient?.id ?? ''}`, () => {
        setSaving(false);
        setError(undefined);
        setUnconfirmed(false);
        setUnlinked(undefined);
    });
    const mayWrite = () => {
        try {
            writeAccess?.admit();
            return true;
        } catch (failure) {
            setError(failure instanceof Error ? failure.message : 'We could not check who can write this visit note. Try again.');
            return false;
        }
    };

    // Linking again is safe: a visit that already lists the diagnosis is left as it is.
    const linkToVisit = async (stored: Condition) => {
        if (!mayWrite()) return;
        const operation = scope.start();
        setSaving(true);
        setError(undefined);
        try {
            const transport = withVisitNoteTransport(operation.transport, writeAccess);
            await operation.step(() => linkDiagnosisToItsEncounter(stored, transport), true);
            onClose();
        } catch (err) {
            if (isSaveRetired(err) || !operation.belongs()) return;
            console.error('Diagnosis not linked to its encounter:', err);
            setError(outcomeUnknown(err)
                ? 'We could not check that the diagnosis was linked to this visit. It is safe to link it again.'
                : 'The diagnosis could not be linked to this visit. Try linking again.');
        } finally {
            if (operation.belongs()) setSaving(false);
        }
    };
    // A reading is filed under one operation id; an earlier filing of it never confirmed is checked when this opens.
    const isReading = proposal.kind === 'observation';
    const observationRoutes: OperationRoutes = useObservationServiceContext();
    const finishObservation = observationRoutes.finishObservationOperation;
    const routes = useMemo<OperationRoutes>(() => ({
        fetchObservationOperation: observationRoutes.fetchObservationOperation,
        finishObservationOperation: finishObservation ? (operationId, patientId, transport, continuation) => {
            writeAccess?.admit();
            return finishObservation(operationId, patientId,
                transport ? withVisitNoteTransport(transport, writeAccess) : transport, continuation);
        } : undefined,
    }), [observationRoutes.fetchObservationOperation, finishObservation, writeAccess]);
    const reading = useObservationOperation(`visit-note-item:${proposal.id}`, operationPartiesOf(signedIn, patient?.id), routes);
    useEffect(() => {
        if (isReading) void reading.opening();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isReading, proposal.id, patient?.id]);
    const settleEarlier = async (outcome: Promise<EarlierOutcome>) => {
        const result = await outcome;
        if (result?.saved) {
            onFiled(proposal.id, {});
            onClose();
        } else if (result) {
            setError('Your last save did not go through. Nothing from it was saved.');
        }
    };
    const patientName = patient ? formatFhirHumanName(patient.name) : '';

    const save = async (values: Record<string, unknown>) => {
        if (!mayWrite()) return;
        // Nothing can be filed without a patient to file it against, and this says so rather than
        // posting a resource whose subject would be undefined.
        if (!patient) {
            setError('This item cannot be added without a patient.');
            return;
        }

        if (unlinked) {
            await linkToVisit(unlinked);
            return;
        }
        if (unconfirmed || filing.current) return;
        if (prescription && !allergyPreview.confirmSave(prescriptionRxCui(values.medicationCodeableConcept))) return;
        // One filing at a time: a second press while this one prepares or sends files nothing more.
        filing.current = true;
        const operation = scope.start();
        setSaving(true);
        setError(undefined);
        let operationId: string | undefined;
        try {
            if (isReading) {
                try {
                    operationId = await reading.begin();
                } catch (holdError) {
                    if (holdError instanceof RecoveryUnavailable || holdError instanceof RecoveryFull) {
                        if (operation.belongs()) setError(OPERATION_UNAVAILABLE_MESSAGE);
                        return;
                    }
                    throw holdError;
                }
            }
            await fileRecordItem(proposal.kind as CataloguedKind, values, {
                patient,
                encounter,
                practitioner: currentUser?.fhir as Practitioner | undefined,
                operation: { ...operation, transport: withVisitNoteTransport(operation.transport, writeAccess) },
                operationId,
                source: producers ? ownEntry.source : undefined,
            });
            if (operationId) reading.settled(operationId);
            if (!operation.belongs()) return;
            onFiled(proposal.id, values);
            onClose();
        } catch (err) {
            if (isSaveRetired(err) || !operation.belongs()) return;
            console.error('Could not add this item to the record', err);
            // The diagnosis is on record; only its visit link is not. It is filed, and only the link is offered.
            if (err instanceof DiagnosisVisitLinkError) {
                onFiled(proposal.id, values);
                setUnlinked(err.condition);
                setError(DIAGNOSIS_NOT_LINKED_MESSAGE);
                return;
            }
            if (outcomeUnknown(err) || (isReading && operationUnconfirmed(err))) {
                setUnconfirmed(true);
                setError(TIMED_OUT_MAY_HAVE_SAVED);
                return;
            }
            if (isReading && operationReused(err)) {
                setUnconfirmed(true);
                setError(OPERATION_REUSED_MESSAGE);
                return;
            }
            // Fenced unsaved by the server: checked, then finished under the same operation, never filed again blind.
            if (operationId && operationNotYetAdmitted(err)) {
                setError(OPERATION_NOT_SAVED_MESSAGE);
                reading.unconfirmed(operationId);
                return;
            }
            // Refused with nothing written: the next filing is a new one.
            if (operationId) reading.settled(operationId);

            /*
                ONLY THE SERVER'S OWN WORDS ARE RELAYED, and that is the whole premise of
                `relayServerFailure` - it exists because a refusal explains itself better than any
                sentence we could write. A failure raised on THIS side never came from a server, so
                relaying it puts an internal message where the explanation should be.

                WALKED AND FOUND, 2026-09-04: a resource transform threw before any request was made,
                and a clinician was shown "Cannot read properties of undefined (reading 'map')".
            */
            setError(err instanceof HttpError
                ? relayServerFailure(err, FAILED)
                : FAILED);
        } finally {
            filing.current = false;
            if (operation.belongs()) setSaving(false);
        }
    };

    return (
        <AddProposedItem
            proposal={proposal}
            open
            onClose={onClose}
            onSave={save}
            onMedicineChange={prescription ? setRxCui : undefined}
            saving={saving}
            held={paused || unconfirmed || (isReading && Boolean(reading.earlier))}
            locked={paused || Boolean(unlinked)}
            saveLabel={unlinked ? 'Link to this visit' : undefined}
            /*
                SHOWN INSIDE THE OVERLAY, because the overlay deliberately STAYS OPEN on a failure - so
                anything rendered behind it sits under the modal scrim and cannot be read.

                WALKED AND FOUND, 2026-09-04: this was rendered above the overlay, reasoned as
                "so it survives the overlay staying open". The overlay staying open is exactly what
                hides it, so the save appeared to do nothing at all.
            */
            error={error}
            notice={<>
                {prescription && <>
                    <PrescriptionAllergySummary patientId={patient?.id} />
                    <PrescriptionAllergyWarning preview={allergyPreview} />
                </>}
                {producers && ownEntry.asks && <OwnEntryQuestion name="proposed-item-source" value={ownEntry.source}
                    onChange={ownEntry.setSource} editing={false}
                    disabled={saving || paused || unconfirmed || Boolean(unlinked) || (isReading && Boolean(reading.earlier))} />}
                {paused && <p role="status" className="ak-field-help">
                    {writeAccess?.state === 'checking' ? 'Checking who can write this visit note…' : <>
                        We could not check who can write this visit note.{' '}
                        <button type="button" className="btn btn-blue-ghost-sm" onClick={writeAccess?.retry}>Try again</button>
                    </>}
                </p>}
                {isReading && reading.earlier ? (
                    <EarlierSaveNotice
                        earlier={reading.earlier}
                        onCheck={() => void settleEarlier(reading.check())}
                        onFinish={() => { if (mayWrite()) void settleEarlier(reading.finish()); }}
                        onStartNew={() => { setError(undefined); reading.startNew(); }}
                    />
                ) : undefined}
            </>}
            // Titled by kind, as the deck draws it; the item itself is in the body's first band.
            title={kindLabel}
            closeLabel={`Close ${kindLabel.toLowerCase()} without saving`}
            subtitle={[patientName, 'this visit'].filter(Boolean).join(' · ')}
            footer={`Closing this overlay does not add the ${kindLabel.toLowerCase()} or change whether the note is saved.`}
        />
    );
};

export default FileProposedItem;
