import { PATIENT_COUNT_KINDS } from '../../../services/PracticeMigrationService.tsx';
import type {
    KeptReason, MigrationPatient, MigrationPatientState, MigrationState, MigrationStatus, MigrationVendor, OperatorStep, PatientCountKind,
} from '../../../services/PracticeMigrationService.tsx';

// The words for an import from a practice's EHR. A step a source still needs is said as what is not set up yet: none
// of them is something staff can do in the app, so none is offered as a button.

export const VENDOR_NAMES: Readonly<Record<MigrationVendor, string>> = { epic: 'Epic', athena: 'athenaOne' };

/** Said for every source that is not ready: it cannot import, and nothing stands in for it. */
export const notReady = (vendor: MigrationVendor): string => `Akashic is still setting up imports from ${VENDOR_NAMES[vendor]} for your practice.`;

export const OPERATOR_STEP_LABELS: Readonly<Record<OperatorStep, string>> = {
    'vendor-registration': "Akashic's app is not yet registered with this EHR vendor for practice imports.",
    'customer-activation': "Your practice has not yet turned on Akashic's app in its EHR.",
    'group-built': 'The list of patients to import has not been set up in the EHR yet.',
    'signing-key': "Akashic's secure connection key for this EHR is not set up yet.",
    'fee-disclosed': 'Any vendor fee for this import has not been confirmed with your practice yet.',
};


const STATE_LABELS: Readonly<Record<MigrationState, string>> = {
    registered: 'Starting',
    'kickoff-unknown': 'Checking that your EHR started the export',
    exporting: 'Your EHR is preparing the export',
    downloading: 'Downloading the export',
    'roster-review': 'Waiting for you to review the patient list',
    retrieving: 'Bringing in records',
    settled: 'Finished',
    cancelling: 'Stopping',
    cancelled: 'Stopped',
    expired: 'The export expired before it was read',
    failed: 'Failed',
};

/** Where an import stands, in a list of earlier imports. */
export const stateLabel = (state: MigrationState): string => STATE_LABELS[state];
/** The day an import started, as people read it. */
export const startedOn = (iso: string): string => {
    const at = new Date(iso);
    return Number.isNaN(at.getTime()) ? 'Unknown date' : at.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
};

/** An import can be stopped only while it runs: not once it is finished, and not twice. */
const NOT_STOPPABLE: readonly MigrationState[] = ['settled', 'cancelling', 'cancelled', 'expired', 'failed'];
export const canStopMigration = (status: MigrationStatus): boolean => !NOT_STOPPABLE.includes(status.state);

/** Said for a stop the server did not carry out; never shown as an import that is stopping. */
export const STOP_REFUSED = {
    final: 'This import has already finished, so it cannot be stopped.',
    changed: 'The import changed while it was being stopped. Check again to see where it stands.',
    failed: 'We could not stop this import. Check again to see where it stands.',
} as const;

/** Where one source patient stands. Held is said as held: it is waiting, not empty and not finished. */
export const PATIENT_STATE_LABELS: Readonly<Record<MigrationPatientState, string>> = {
    pending: 'Still to do',
    retained: 'Records received, ready to review',
    reviewing: 'Being reviewed',
    filed: 'Filed',
    'held-access': 'Waiting for the patient to give your practice access',
    failed: 'Failed',
    foreign: 'Not on your patient list',
    excluded: 'Left out of the import',
};

/** Why lines of the export were kept as sent instead of filed. */
export const KEPT_LABELS: Readonly<Record<KeptReason, string>> = {
    oversize: 'too large to read',
    unreadable: 'could not be read',
    foreign: 'about someone not on your patient list',
    excluded: 'left out of the import',
};

const KIND_LABELS: Readonly<Record<PatientCountKind, string>> = {
    AllergyIntolerance: 'Allergies', Condition: 'Conditions', MedicationStatement: 'Medications',
    MedicationRequest: 'Prescriptions', Immunization: 'Immunizations', Observation: 'Results', Procedure: 'Procedures',
    other: 'Other records, kept as sent',
};

/** What a start brings in, from the record types the source imports, said once in the confirm. */
export function bringsIn(types: readonly string[]): string {
    const named = [...new Set(types.map((type) => (KIND_LABELS[type as PatientCountKind] && type !== 'other'
        ? KIND_LABELS[type as PatientCountKind].toLowerCase() : 'other records')))];
    if (named.length === 0) return 'Your patients.';
    const list = named.length === 1 ? named[0] : `${named.slice(0, -1).join(', ')} and ${named[named.length - 1]}`;
    return `Your patients, with their ${list}.`;
}

/** The EHR's own id for a source patient: the last part of vendor|issuer|id. */
export const sourcePatientId = (patient: MigrationPatient): string => patient.sourcePatient.split('|').pop() ?? patient.sourcePatient;

/** What came in for one patient, by kind; a zero is left out. */
export const patientCountLines = (patient: MigrationPatient): string[] => PATIENT_COUNT_KINDS
    .filter((kind) => (patient.counts[kind] ?? 0) > 0).map((kind) => `${KIND_LABELS[kind]}: ${patient.counts[kind]}`);

const patients = (count: number) => `${count} ${count === 1 ? 'patient' : 'patients'}`;

/** Where an import stands. A settled run is said to be finished alone only when it left nothing out. */
export function migrationStateLabel(status: MigrationStatus): string {
    if (status.state === 'roster-review' && status.roster?.reviewed) return 'Getting ready to bring in records';
    if (status.state !== 'settled') return STATE_LABELS[status.state];
    const { failed, heldForAccess, unsupported, foreign } = status.counts;
    const gaps = [
        [failed, `${patients(failed)} failed`],
        [heldForAccess, `${heldForAccess} waiting for the patient to give access`],
        [unsupported, `${unsupported} of a kind Akashic keeps as sent`],
        [foreign, `${foreign} about someone not on your patient list`],
    ].filter(([count]) => (count as number) > 0).map(([, gap]) => gap as string);
    return gaps.length === 0 ? STATE_LABELS.settled : `Finished, but not everything was brought in: ${gaps.join(', ')}`;
}

/** The counts a practice acts on, each as its own line; a zero is left out. */
export function migrationCountLines(status: MigrationStatus): string[] {
    const { counts } = status;
    return [
        [counts.patients, `${patients(counts.patients)} in the export`],
        [counts.retained, `${counts.retained} received, ready to review`],
        [counts.filed, `${counts.filed} filed`],
        [counts.pending, `${counts.pending} still to do`],
        [counts.heldForAccess, `${counts.heldForAccess} waiting for the patient to give access`],
        [counts.failed, `${counts.failed} failed`],
        [counts.foreign, `${counts.foreign} about someone not on your patient list`],
        [counts.unsupported, `${counts.unsupported} of a kind Akashic keeps as sent`],
    ].filter(([count]) => (count as number) > 0).map(([, line]) => line as string);
}
