import type { MedicationRequest, MedicationStatement } from 'fhir/r4';
import { ChevronRight } from 'lucide-react';
import { formatDate } from '../../utils/dateUtils';
import { medicationNameOf } from '../../utils/medicationName';
import {
    requestMeaningOn, todayKey, statementMeaning, statementSource, medicationSourcePerson, isFormalOrder,
} from '../../utils/medicationMeaning';
import { statusLabel } from '../../utils/fhirStatusVocabulary';
import { useSubjectBirthDate } from '../../services/PatientService';
import { DATE_NOT_GIVEN, isDateNotGiven } from '../../utils/placeholderDate';
import { isFromAnotherHealthSystem } from '../../utils/personalRecordSource';

/** A short medicine card; the caller opens the full record. A caregiver passes the patient's name as subject. */
export const MedicationCard = ({ record, onOpen, subject }: {
    record: MedicationRequest | MedicationStatement;
    onOpen: () => void;
    subject?: string;
}) => {
    const prescription = record.resourceType === 'MedicationRequest';
    const birthDate = useSubjectBirthDate(record);
    const name = medicationNameOf(record) ?? 'Medicine not named';
    // The same meaning that sorted it: a prescription past its fill period says Prescription expired, not Active.
    const meaning = prescription ? requestMeaningOn({
        status: record.status, intent: record.intent, doNotPerform: record.doNotPerform,
        dispenseRequest: record.dispenseRequest, dosageInstruction: record.dosageInstruction,
    }, todayKey()) : statementMeaning(record);
    const status = ('label' in meaning && meaning.label.replace('Intent not recorded', 'Type not recorded'))
        || statusLabel(record.status) || 'Status unknown';
    const date = prescription ? record.authoredOn : record.dateAsserted;
    const dateNotGiven = isDateNotGiven(record, date, birthDate);
    const source = prescription ? undefined : statementSource(record);
    const display = prescription
        ? (isFromAnotherHealthSystem(record) ? medicationSourcePerson(record.requester) : record.requester)?.display
        : undefined;
    const person = prescription
        ? (typeof display === 'string' && display.trim() ? display.trim()
            : isFormalOrder(record.intent) ? 'Prescriber not recorded' : 'Person not recorded')
        : source?.who === 'patient' ? subject ?? 'You'
        : source?.who === 'helper' ? source.name || (subject ? `Someone caring for ${subject}` : 'Someone caring for you')
        : source?.who === 'clinician' ? source.name || 'A clinician'
        : 'Source not recorded';

    return (
        <article aria-label={name} className="rounded border bg-card p-3 space-y-3">
            <button
                type="button"
                aria-haspopup="dialog"
                className="flex w-full items-center gap-3 rounded text-left hover:bg-muted"
                onClick={onOpen}
            >
                <span className="min-w-0 flex-1 space-y-1">
                    <span className="flex flex-wrap items-start justify-between gap-2">
                        <span className="font-bold text-lg break-words text-primary">{name}</span>
                        <span className="chip whitespace-normal">{status}</span>
                    </span>
                    <span className="block text-sm text-secondary">
                        {dateNotGiven ? DATE_NOT_GIVEN
                            : date ? <>{prescription ? 'Written' : 'Reported'} <time dateTime={date}>{formatDate(date)}</time></>
                            : prescription ? 'Date not recorded' : 'Report date not recorded'}
                        {' · '}{person}
                    </span>
                </span>
                <ChevronRight className="size-5 shrink-0 text-secondary" aria-hidden />
            </button>
        </article>
    );
};
