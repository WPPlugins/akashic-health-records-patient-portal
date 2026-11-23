import type { ConditionSource } from './conditionContentClass';

/** What the clinician says about where an allergy, vaccine or prescription came from. */
export type EntrySource = ConditionSource;

// The server owns these on a stated entry: it builds the patient, the recorder and every share fact itself.
const SERVER_KEYS = ['resourceType', 'id', 'meta', 'patient', 'subject', 'recorder', 'extension', 'modifierExtension',
    'contained', 'identifier', 'text', 'implicitRules', 'language', 'informationSource', 'author', 'assessor', 'custodian'];

/**
 * The body for an ordinary create or update route when the clinician answered the own-entry question: the clinical
 * fields with the answer, in place of the resource. Unanswered, the caller sends the resource as before.
 */
export function ownEntryBody(envelope: 'nativeEntry' | 'nativeEdit', resource: object, source: EntrySource) {
    const entry: Record<string, unknown> = { ...resource };
    for (const key of SERVER_KEYS) delete entry[key];
    return { [envelope]: { entry, source } };
}
