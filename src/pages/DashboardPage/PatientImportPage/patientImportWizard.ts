import type {
    DryRunResult, ImportDecision, PlannedImportRow, ColumnMapping, CommitResult,
} from '../../../services/PatientImportService.tsx';

// - the wizard's decisions, kept out of the component so they can be tested.
//
// The pattern the inventory importer set: parse/map/resolve logic lives in a plain module and the
// component only renders it. What is here is the set of judgements that decide whether a practice can
// press the button - and getting any of them wrong is a wrong patient record, not a wrong pixel.

/** The step the practice is on. `review` is the one the whole feature exists for. */
export type ImportStep = 'upload' | 'mapping' | 'review' | 'committing' | 'done';

/** Fields whose column MUST be chosen. Everything else is optional - a partial import beats none. */
export const REQUIRED_FIELDS = ['firstname', 'lastname'] as const;

/** Plain-English names, because `postalCode` is our schema and not what a receptionist reads. */
export const FIELD_LABELS: Record<string, string> = {
    sourceId: 'Patient ID in your old system',
    mrn: 'Medical record number',
    ssn: 'Social Security Number',
    prefix: 'Title',
    firstname: 'First name',
    middlename: 'Middle name',
    lastname: 'Last name',
    suffix: 'Suffix',
    birthDate: 'Date of birth',
    gender: 'Sex',
    maritalStatus: 'Marital status',
    language: 'Language',
    race: 'Race',
    ethnicity: 'Ethnicity',
    phone: 'Phone',
    phoneHome: 'Home phone',
    phoneMobile: 'Mobile phone',
    phoneWork: 'Work phone',
    email: 'Email',
    addressLine1: 'Address',
    addressLine2: 'Address line 2',
    city: 'City',
    state: 'State',
    postalCode: 'ZIP code',
    country: 'Country',
    emergencyContactName: 'Emergency contact name',
    emergencyContactPhone: 'Emergency contact phone',
    emergencyContactRelationship: 'Emergency contact relationship',
};

export const fieldLabel = (field: string): string => FIELD_LABELS[field] ?? field;

/** Rows a human has to adjudicate. Everything else is already settled by the dry run. */
export const rowsNeedingDecision = (result: DryRunResult): PlannedImportRow[] =>
    result.rows.filter((row) => row.outcome === 'match');

/**
 * THE GATE ON THE COMMIT BUTTON, and it is deliberately strict in one direction only.
 *
 * An undecided match must block: committing it would either create a duplicate of somebody who
 * already exists or silently skip a patient the practice believes they imported. Both are invisible
 * until much later.
 *
 * But error rows must NOT block. A file where 3 of 4,000 rows have no last name is a normal file, and
 * refusing the whole import over them would send the practice back to a system they are leaving to fix
 * three cells. Those rows are reported and left out.
 */
export interface CommitReadiness {
    ready: boolean;
    /** Why not, in the words the button's helper text uses. Empty when ready. */
    blockers: string[];
}

export function commitReadiness(
    result: DryRunResult | undefined,
    decisions: Map<number, ImportDecision>,
): CommitReadiness {
    if (!result) return { ready: false, blockers: ['Upload a file first.'] };

    const blockers: string[] = [];

    if (result.validation.errors.length > 0) {
        blockers.push('Finish matching the columns.');
    }

    const undecided = rowsNeedingDecision(result).filter((row) => !decisions.has(row.rowNumber));
    if (undecided.length > 0) {
        blockers.push(
            undecided.length === 1
                ? '1 row needs you to say whether it is someone we already have.'
                : `${undecided.length} rows need you to say whether they are someone we already have.`,
        );
    }

    // Nothing to do is a refusal, not a no-op. A button that "succeeds" having written nothing is how
    // a practice concludes the import worked and waits for patients that will never appear.
    if (result.summary.create === 0 && rowsNeedingDecision(result).length === 0) {
        blockers.push('There is nothing in this file left to import.');
    }

    return { ready: blockers.length === 0, blockers };
}

/** The decisions the server expects - only the rows a human actually answered. */
export const decisionList = (decisions: Map<number, ImportDecision>): ImportDecision[] =>
    [...decisions.values()];

/**
 * THE SENTENCE THAT HAS TO BE ON SCREEN BEFORE THEY COMMIT, not discovered afterwards. A practice
 * WILL upload the same file twice, because the first run looked stuck - and whether that is harmless
 * depends entirely on whether the file carried their old system's patient id.
 */
export function reRunWarning(summary: DryRunResult['summary']): string | undefined {
    if (summary.reRunnable) return undefined;

    // - MEASURED AGAINST THE IMPORTABLE ROWS, NOT EVERY ROW. `withoutSourceId` counts only
    // rows that could actually be written (the server stopped counting `error` rows, which are left out
    // of every run and so cannot be created twice). Comparing it against `total` - which still includes
    // those refused rows - means one unusable row downgrades the true sentence "this file has no patient
    // ID column" into a row count, on a file that has no ID column at all.
    const importable = summary.total - summary.error;

    return summary.withoutSourceId === importable
        ? 'This file has no patient ID column, so uploading it again would create everyone a second time.'
        : `${summary.withoutSourceId} of these rows have no patient ID, so uploading this file again would create those people a second time.`;
}

/** What actually happened, in one sentence, in the order a practice cares about it. */
export function commitOutcomeSummary(result: CommitResult): string {
    const parts: string[] = [];
    if (result.created.length) parts.push(`${result.created.length} added`);
    if (result.linked.length) parts.push(`${result.linked.length} matched to existing patients`);
    if (result.failed.length) parts.push(`${result.failed.length} could not be added`);
    if (result.undecided.length) parts.push(`${result.undecided.length} skipped with no answer`);

    return parts.length ? parts.join(', ') : 'Nothing was imported.';
}

/** Every field the mapping UI offers, in the order it shows them. */
export const mappedFields = (mapping: ColumnMapping, allFields: string[]): string[] =>
    allFields.filter((field) => Boolean(mapping[field]));
