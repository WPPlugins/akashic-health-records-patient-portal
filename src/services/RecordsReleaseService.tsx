import { useCallback } from 'react';
import { environment } from '../environments/environment.ts';
import { useHttpService } from './HttpService.tsx';
import type { RecordsRequest } from './RecordsService.tsx';

// The release steps of an incoming records request: build the packet, preview it, approve it, and send it.
// Every step is decided on the server; each write carries the operation id and the version it was read at.
// Every call belongs to one opening of one request at one practice: its signal cancels it once that opening is
// retired, and its admit refuses to send it after that.
const API_URL = environment.orgAuthorizationApi;

export type RecordsCategory =
    | 'Condition' | 'AllergyIntolerance' | 'MedicationStatement' | 'MedicationRequest' | 'Immunization' | 'Observation'
    | 'DiagnosticReport' | 'Procedure' | 'Encounter' | 'ClinicalImpression' | 'DocumentReference' | 'CarePlan' | 'ServiceRequest'
    | 'Communication' | 'Consent';

export interface RecordsManifestSummary {
    manifestId: string;
    digest: string;
    completeness: 'available-through-cutoff' | 'incomplete';
    cutoff?: string;
    /** Each included document's files: attached to the packet, or left out and why. */
    files?: Array<{ reference: string; title: string; status: 'attached' | 'left-out'; reason?: string }>;
    categories: Array<{ category: RecordsCategory; status: 'read-whole' | 'truncated' | 'unavailable'; reason?: string }>;
    items: Array<{
        resourceType: RecordsCategory;
        id: string;
        versionId?: string;
        association: 'included' | 'outside' | 'unavailable';
        disposition: 'include' | 'withheld' | 'unavailable';
        dispositionReason?: string;
    }>;
}

/**
 * One fax attempt as the server recorded it. Intent: written before the vendor was called, with no answer recorded;
 * submitted: the vendor took it (not delivery); failed: certainly not sent; unconfirmed: the vendor did not say.
 */
export interface RecordsFaxAttempt {
    state: 'intent' | 'submitted' | 'failed' | 'unconfirmed';
    vendorRef?: string;
    toFax?: string;
}

export interface ReleaseWrite { operationId: string; expectedVersion: number }

/** Which opening a call belongs to: the practice it is sent for, and how it is cancelled and refused once retired. */
export interface ReleaseCallOwner { organizationId: string; signal: AbortSignal; admit: () => void }

/**
 * The longest one release call is waited on: just above the server's own 24 seconds, by which every step answers,
 * plus room for the token, the proof and the network. Past it the call is given up, never resent by itself.
 */
export const RELEASE_CALL_MS = 30_000;

/** A release call given up on its deadline: whether the server applied it is not known, so it is retried as sent. */
export class ReleaseCallUnanswered extends Error {
  constructor() {
    super('That step got no answer in time. Try again; it will not be applied twice.');
    this.name = 'ReleaseCallUnanswered';
  }
}

/** One call held to its deadline: its own signal ends it then, or when the opening is retired, whichever is first. */
const bounded = async <T,>(owner: ReleaseCallOwner, call: (sent: ReleaseCallOwner) => Promise<T>): Promise<T> => {
  const own = new AbortController();
  const retire = () => own.abort();
  owner.signal.addEventListener('abort', retire, { once: true });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => { own.abort(); reject(new ReleaseCallUnanswered()); }, RELEASE_CALL_MS);
  });
  const sent: ReleaseCallOwner = {
    organizationId: owner.organizationId,
    signal: own.signal,
    admit: () => {
      owner.admit();
      if (own.signal.aborted) throw new DOMException('This release call was given up.', 'AbortError');
    },
  };
  try {
    return await Promise.race([call(sent), late]);
  } finally {
    clearTimeout(timer);
    owner.signal.removeEventListener('abort', retire);
  }
};

const at = (requestId: string, step: string) => `${API_URL}/records/requests/${encodeURIComponent(requestId)}/${step}`;
const sentFor = (owner: ReleaseCallOwner) => ({ organizationId: owner.organizationId, signal: owner.signal, admit: owner.admit });

export const useRecordsReleaseService = () => {
    const { get, post } = useHttpService();

    const buildPacket = useCallback(
        async (requestId: string, write: ReleaseWrite, categories: RecordsCategory[], owner: ReleaseCallOwner) =>
            bounded(owner, (sent) => post<{ request: RecordsRequest; manifest: RecordsManifestSummary }>(at(requestId, 'manifest'), { ...write, categories }, sentFor(sent))),
        [post],
    );

    /** A link to the exact packet bytes that will be sent, valid for a few minutes, and what the packet holds. */
    const previewPacket = useCallback(
        async (requestId: string, owner: ReleaseCallOwner) =>
            bounded(owner, (sent) => get<{ url: string; manifest: RecordsManifestSummary }>(at(requestId, 'preview'), sentFor(sent))),
        [get],
    );

    const approveRelease = useCallback(
        async (requestId: string, write: ReleaseWrite, owner: ReleaseCallOwner) =>
            bounded(owner, (sent) => post<{ request: RecordsRequest }>(at(requestId, 'approve'), write, sentFor(sent))),
        [post],
    );

    /** The hand-over is recorded with its receipt; the link may be owed, and is asked for again under the same write. */
    const handOver = useCallback(
        async (requestId: string, write: ReleaseWrite, kind: 'download' | 'print', owner: ReleaseCallOwner) =>
            bounded(owner, (sent) => post<{ request: RecordsRequest; url?: string; linkOwed?: string }>(at(requestId, 'hand-over'), { ...write, kind }, sentFor(sent))),
        [post],
    );

    /** What the server recorded of the attempt; owed says its answer is not settled, and it is never sent again. */
    const sendFax = useCallback(
        async (requestId: string, write: ReleaseWrite, owner: ReleaseCallOwner) =>
            bounded(owner, (sent) => post<{ request: RecordsRequest; receipt?: RecordsFaxAttempt; owed?: string; message?: string }>(at(requestId, 'fax'), write, sentFor(sent))),
        [post],
    );

    /** The note says how the recipient confirmed; it is kept with the confirmation as its evidence. */
    const confirmDelivered = useCallback(
        async (requestId: string, write: ReleaseWrite, note: string, owner: ReleaseCallOwner) =>
            bounded(owner, (sent) => post<{ request: RecordsRequest }>(at(requestId, 'delivered'), { ...write, note }, sentFor(sent))),
        [post],
    );

    return { buildPacket, previewPacket, approveRelease, handOver, sendFax, confirmDelivered };
};
