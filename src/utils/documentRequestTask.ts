import type { Attachment, DocumentReference, Extension, Reference, Task, TaskOutput } from 'fhir/r4';
import { ORGANIZATION_TAG_SYSTEM } from './carePlanAuthorship';

// A custom task that asks the patient for a FILE, and what answering one produces.
//
// A custom task is an instruction - "bring photo ID" - and it already collects one typed thing:
// `measurementTask.ts` makes one ask for a NUMBER, write an Observation and close itself. This is that
// shape with a different payload, and it is built decision for decision from that file rather than
// invented beside it.
//
// THE DOCUMENT REFERENCE IS THE POINT RATHER THAN A SIDE EFFECT, and this is where it differs from the
// questionnaire half of the same feature. A questionnaire answer is held by the response that produced
// it, so writing a DocumentReference as well would file the same file twice. Here there is no response,
// and a TASK IS NOT A RECORD ARTIFACT - tasks are voided with their appointment and are not what a
// clinician reads a record through. So the DocumentReference is the only thing that puts the letter in
// the record at all.
//
// This is ASKED-FOR, never collected. There is no surface here where a patient uploads whatever they
// like, and it must not become one: a purpose-scoped request from a practice is the approved shape.

export const AKASHIC_TASK_DOCUMENT_REQUEST_EXTENSION =
    'https://akashichealthrecords.com/fhir/extensions/task-document-request';

/** What this task asks the patient to send, in the practice's own words. */
export interface TaskDocumentRequest {
    /** "Your referral letter" - shown to the patient as the ask. */
    label: string;
}

/**
 * What this task asks for, or `undefined` when it asks for no file.
 *
 * A BLANK LABEL IS NOT A REQUEST, which is the same call `getTaskMeasurement` makes about a
 * half-configured measurement. A file control with nothing naming what to send asks the patient to guess
 * what the practice wants, and a document that arrives under a guess is worse than one that never came:
 * nobody can tell from the record whether it is the thing that was needed.
 */
/**
 * READ OFF THE TEMPLATE AND OFF THE TASK, which is why this takes the shape they share rather than a
 * Task. The request is AUTHORED on an ActivityDefinition and ANSWERED on the Task copied from it, and
 * both surfaces have to ask the same question of the same extension - a second reader for the template
 * is how the two would come to disagree about what counts as a request.
 */
export const getTaskDocumentRequest = (
    task: { extension?: Extension[] } | undefined,
): TaskDocumentRequest | undefined => {
    const label = task?.extension?.find(
        (extension) => extension.url === AKASHIC_TASK_DOCUMENT_REQUEST_EXTENSION,
    )?.valueString?.trim();

    if (!label) {
        return undefined;
    }

    return { label };
};

/** Whether the patient should be asked for a file. */
export const isDocumentRequestTask = (task: { extension?: Extension[] } | undefined): boolean =>
    getTaskDocumentRequest(task) !== undefined;

/**
 * How to find the document a task already produced.
 *
 * ONE TASK, ONE DOCUMENT, AND THE TASK IS WHAT SAYS SO. Answering is two writes and the document
 * goes first; if closing the task then fails, the request stays open and the patient sends again. A
 * second DocumentReference would put two copies of the same letter in the record with nothing saying
 * which is current, so the retry has to find the first one and replace it.
 *
 * IT IS A SEARCH RATHER THAN A DERIVED ID, and that was a correction rather than a preference. The
 * first build named the document `document-${task.id}` and wrote it with a PUT, copying the
 * measurement path where a client-chosen id creates an Observation. `PUT /R4/DocumentReference` is
 * UPDATE-ONLY - its handler reads the existing resource first - so that write 404s on the first
 * send. Measured in the product, and no test caught it: they all asserted the shape of the writes
 * rather than whether the route accepts them.
 *
 * So identity moved to where it already was. `context.related` names the task, `related` is a
 * searchable parameter, and the document that answers this task IS the one pointing back at it.
 */
export const documentRequestSearch = (task: Task, patientId: string): URLSearchParams => {
    if (!task.id) {
        throw new Error('A requested document needs the task that asked for it');
    }

    if (!patientId) {
        throw new Error('A requested document search needs the patient whose record it is in');
    }

    // `subject` is not decoration: the server refuses a DocumentReference search that names no
    // patient, and that refusal is what stops one patient reading another's documents.
    //
    // `_count=1` makes the single result STRUCTURAL rather than merely expected. At most one
    // document answers a task - that is the invariant this whole search exists to keep - so asking
    // for one is the honest request, and it is what lets the caller skip paging without guessing.
    return new URLSearchParams({ subject: patientId, related: `Task/${task.id}`, _count: '1' });
};

export interface DocumentRequestContext {
    /** When the patient sent it, as an ISO instant. */
    now: string;
    /** The visit this task is bound to, when one is. */
    appointmentReference?: Reference;
    /** The encounter the visit became, when there is one. */
    encounterReference?: Reference;
}

/**
 * The letter, as the record holds it.
 *
 * `author` IS THE PATIENT, and that is a fact about the document rather than bookkeeping. A referral
 * letter the patient photographed and one the desk scanned are not the same kind of fact, and a
 * clinician reading the record has to be able to tell which is which - the same distinction the
 * measurement draws with `performer`.
 *
 * `context.related` CARRIES THE TASK THAT ASKED, which is what satisfies the rule that a document hangs
 * off the thing that produced it. Without it the letter is in the record with no account of why it is
 * there, and the request it answers is a task that will be voided with its appointment.
 *
 * THE APPOINTMENT GOES IN `related`, NOT IN `context.encounter`. The design names the appointment for
 * that slot, and `DocumentReference.context.encounter` is typed for an Encounter - an Appointment there
 * is off-spec and is the kind of thing a validating datastore refuses on write. `related` is
 * `Reference(Any)` and carries it without lying about what it is. `encounter` is still populated when
 * the caller genuinely has an Encounter.
 *
 * THE PRACTICE THAT ASKED IS THE CUSTODIAN, AND WITHOUT IT THE LETTER IS INVISIBLE.
 *
 * Measured in the product on 2026-09-13: the patient sent a photographed letter, the document was
 * written correctly, and the practitioner's Documents section did not list it. That section queries
 * `DocumentReference?custodian=<orgId>&subject=<patientId>`, and every document the practice's own UI
 * writes carries a custodian because the service that writes them sets one. This one did not, so it was
 * filed in the record and reachable from nowhere - the completed task says only that it is complete.
 *
 * TAKEN FROM THE TASK RATHER THAN FROM THE PORTAL THE PATIENT HAPPENS TO BE IN. The practice that asked
 * for the letter is the practice that keeps it, and a patient with two practices can be reading either
 * one's portal when they answer. The tag is the same one every resource carries and the care-plan
 * reader already reads.
 *
 * OMITTED WHEN THE TAG IS ABSENT rather than guessed. A wrong custodian files the letter in another
 * practice's record, which is worse than the defect this fixes.
 */
/** The practice that asked for the letter, or `undefined` when the tag is missing. */
export const requestingOrganizationId = (task: Task | undefined): string | undefined =>
    task?.meta?.tag?.find((tag) => tag.system === ORGANIZATION_TAG_SYSTEM)?.code;

export const buildRequestedDocument = (
    task: Task,
    attachment: Attachment,
    context: DocumentRequestContext,
): DocumentReference => {
    const request = getTaskDocumentRequest(task);

    if (!request) {
        throw new Error('Only a task that asked for a file can file one');
    }

    const subject = task.for;

    if (!subject?.reference) {
        throw new Error('A requested document needs the patient it belongs to');
    }

    if (!attachment.url) {
        throw new Error('A requested document needs the stored file it points at');
    }

    const custodianId = requestingOrganizationId(task);

    const related: Reference[] = [
        { reference: `Task/${task.id}` },
        ...(context.appointmentReference ? [context.appointmentReference] : []),
    ];

    return {
        resourceType: 'DocumentReference',
        // NO ID. The server assigns one on create, and a retry finds this document by the task it
        // points back at rather than by a name the client chose.
        status: 'current',
        // The practice's own words for what it asked for. There is no coding here on purpose: this is
        // whatever that practice calls the thing, and inventing a code for it would assert a meaning
        // nobody chose.
        type: { text: request.label },
        subject,
        ...(custodianId && { custodian: { reference: `Organization/${custodianId}` } }),
        author: [subject],
        date: context.now,
        content: [{ attachment }],
        context: {
            related,
            ...(context.encounterReference && { encounter: [context.encounterReference] }),
        },
    };
};

/**
 * What the patient sent, recorded on the task itself.
 *
 * Typed by what was asked for, so a reader knows which request this answers without going back to
 * the task's extensions - the task travels to surfaces the request does not.
 *
 * The document's id is passed in rather than derived, because the server assigns it.
 */
export const buildDocumentRequestOutput = (task: Task, documentId: string): TaskOutput => {
    const request = getTaskDocumentRequest(task);

    if (!request) {
        throw new Error('Only a task that asked for a file can record one');
    }

    if (!documentId) {
        throw new Error('A closed file request must name the document it filed');
    }

    return {
        type: { text: request.label },
        valueReference: { reference: `DocumentReference/${documentId}` },
    };
};

/**
 * The task, closed, once the document it asked for has been filed under `documentId`.
 *
 * THE ORDER IS STILL THE DESIGN even though it is no longer a list of writes. The document is written
 * first and this is built from the id the server gave it, so it is structurally impossible to close
 * the request before the letter exists - which is the failure that looks like success, a completed
 * request with no document and nothing anywhere saying why. Walked on 2026-09-07: the document write
 * failed, this never ran, and the patient still had the control.
 */
export const closedDocumentRequestTask = (task: Task, documentId: string): Task => ({
    ...task,
    status: 'completed',
    output: [...(task.output ?? []), buildDocumentRequestOutput(task, documentId)],
});

/**
 * The extension array to store, with the request set, replaced, or removed.
 *
 * PURE, AND HERE RATHER THAN IN THE AUTHORING DIALOG, for the reason `withTimezoneExtension` is: an
 * authoring form rebuilds a resource from a field list, so an extension the form does not carry is one
 * the next save deletes. Non-request extensions pass through untouched, which is what stops the next
 * person adding a task extension from re-living that.
 *
 * A blank label REMOVES the request rather than storing an empty one, so "asks for no file" is a single
 * state rather than two that read differently to `getTaskDocumentRequest`.
 */
export const withDocumentRequestExtension = (
    existing: Task['extension'],
    label: string | undefined | null,
): NonNullable<Task['extension']> => {
    const others = (existing ?? []).filter(
        (extension) => extension.url !== AKASHIC_TASK_DOCUMENT_REQUEST_EXTENSION,
    );
    const trimmed = typeof label === 'string' ? label.trim() : '';

    return trimmed
        ? [...others, { url: AKASHIC_TASK_DOCUMENT_REQUEST_EXTENSION, valueString: trimmed }]
        : others;
};
