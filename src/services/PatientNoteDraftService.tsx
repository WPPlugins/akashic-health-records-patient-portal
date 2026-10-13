import { ReactNode, createContext, useCallback, useContext } from 'react';
import { environment } from '../environments/environment';
import { HttpError, useHttpService } from './HttpService';
import type { PatientNoteDraft } from '../components/PatientNotes/patientNoteDraftStore';

const API_URL = environment.apiUrl;

/**
 * The PRIVATE note's draft, on the server.
 *
 * DELIBERATELY THE SAME SHAPE AS `EncounterNoteDraftService`, because the defect this fixes is the
 * DIFFERENCE between the two tabs rather than the absence of a feature. Two controls one tab apart that
 * behave oppositely will keep costing notes however good either one is on its own.
 *
 * KEYED BY PATIENT, not encounter. Spencer, 2026-09-02: *"these need to remain attached to the patient,
 * not just to a specific encounter."* A private note is a running internal record about a person, reached
 * from the chart as well as from inside a visit.
 */

export interface StoredPatientNoteDraft {
    patientId: string;
    /** Always the caller - the author is part of the server's sort key. */
    authorPractitionerId: string;
    /** The whole draft: body, visibility, and any in-progress edit of an existing note. */
    draft: PatientNoteDraft;
    version: number;
    createdAtMs: number;
    updatedAtMs: number;
}

/**
 * THREE OUTCOMES, NOT TWO, and collapsing them is the defect this type exists to prevent. An autosave
 * makes somebody stop thinking about saving, so a failure they are not told about is strictly worse than
 * no autosave at all - they have been taught to trust it. "Saved", "your other window got there first"
 * and "it did not save" need three different things said on screen.
 */
export type PatientNoteDraftSaveOutcome =
    | { status: 'saved'; version: number; updatedAtMs: number }
    | { status: 'conflict'; current?: StoredPatientNoteDraft }
    | { status: 'failed'; tooLarge: boolean };

export interface PatientNoteDraftApi {
    /** This practitioner's in-progress private note for the patient, or null when there is none. */
    getPatientNoteDraft: (patientId: string) => Promise<StoredPatientNoteDraft | null>;
    savePatientNoteDraft: (input: {
        patientId: string;
        draft: PatientNoteDraft;
        version: number;
    }) => Promise<PatientNoteDraftSaveOutcome>;
    /** Only after the note has been POSTED - there is nothing behind a clinician's own writing. */
    deletePatientNoteDraft: (patientId: string) => Promise<void>;
}

const PatientNoteDraftContext = createContext<PatientNoteDraftApi | undefined>(undefined);

export const usePatientNoteDraftService = (): PatientNoteDraftApi => {
    const ctx = useContext(PatientNoteDraftContext);
    if (!ctx) {
        throw new Error('usePatientNoteDraftService must be used within a PatientNoteDraftProvider');
    }
    return ctx;
};

/**
 * The same accessor, tolerant of an absent provider.
 *
 * `PatientNotes` has three unrelated consumers - the patient chart, the receptionist workspace dialog and
 * the encounter's private tab - and not all of them are wrapped. Absent the provider the note behaves
 * exactly as it did before: in memory, lost on refresh. A degradation rather than a break, which is the
 * right direction: the alternative is a missing provider taking down note writing entirely.
 */
export const useOptionalPatientNoteDraftService = (): PatientNoteDraftApi | undefined =>
    useContext(PatientNoteDraftContext);

export const PatientNoteDraftProvider = ({ children }: { children: ReactNode }) => {
    const { get, put, delete: del } = useHttpService();

    const getPatientNoteDraft = useCallback(async (
        patientId: string,
    ): Promise<StoredPatientNoteDraft | null> => {
        try {
            return await get<StoredPatientNoteDraft>(
                `${API_URL}/patient-note-draft?patient=${encodeURIComponent(patientId)}`,
            );
        } catch (error) {
            // 404 is the ordinary "nothing in progress for this patient" case, which is most patients.
            // Surfaced as null so every caller does not have to unwrap it.
            if (error instanceof HttpError && error.status === 404) return null;
            throw error;
        }
    }, [get]);

    const savePatientNoteDraft = useCallback(async (input: {
        patientId: string;
        draft: PatientNoteDraft;
        version: number;
    }): Promise<PatientNoteDraftSaveOutcome> => {
        try {
            const result = await put<{ version: number; updatedAtMs: number }>(
                `${API_URL}/patient-note-draft`,
                input,
            );
            return { status: 'saved', version: result.version, updatedAtMs: result.updatedAtMs };
        } catch (error) {
            if (error instanceof HttpError && error.status === 409) {
                // NOT a failure and NOT a success. Text this client has not seen is in there, written by
                // this same practitioner in another window, and the caller has to stop overwriting rather
                // than retry - a retry loop races their other window and the loser's work vanishes.
                const current = (error.body as { current?: StoredPatientNoteDraft } | undefined)?.current;
                return { status: 'conflict', current };
            }
            if (error instanceof HttpError && error.status === 413) {
                return { status: 'failed', tooLarge: true };
            }
            /*
             * SWALLOWED HERE AND REPORTED AS `failed`, never thrown. This runs on a timer while somebody
             * is typing; an exception escaping into the editor would be an unhandled rejection on every
             * keystroke batch during an outage. The caller's job is to SAY it did not save - which is the
             * whole safety property - not to crash.
             */
            console.error('Failed to autosave the private note draft', error);
            return { status: 'failed', tooLarge: false };
        }
    }, [put]);

    const deletePatientNoteDraft = useCallback(async (patientId: string): Promise<void> => {
        await del(`${API_URL}/patient-note-draft?patient=${encodeURIComponent(patientId)}`);
    }, [del]);

    return (
        <PatientNoteDraftContext.Provider
            value={{ getPatientNoteDraft, savePatientNoteDraft, deletePatientNoteDraft }}
        >
            {children}
        </PatientNoteDraftContext.Provider>
    );
};
