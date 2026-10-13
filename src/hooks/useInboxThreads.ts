import { useMemo } from 'react';
import type { CommunicationRequest } from 'fhir/r4';
import { isPoolThreadRequest, threadBelongsInInbox } from '../utils/messaging/poolThread';
import { isEncounterRoomThreadRequest } from '../utils/messaging/roomThread';

interface InboxThreadsDeps {
  getMessagesForRequest: (request: CommunicationRequest) => unknown[];
  getUnreadCountForRequest: (id: string) => number;
}

const latestTimestamp = (request: CommunicationRequest): number => {
  const value = request.authoredOn || request.meta?.lastUpdated;
  return value ? new Date(value).getTime() : 0;
};

// Shared inbox derivation, extracted verbatim from StaffMessagesPage/PatientMessagesPage (identical logic,
// only the source array + counterparty extractor differ). dedupedThreads = one per counterparty (latest
// kept); inboxThreads = those with >=1 message, unread-first.
export const useInboxThreads = (
  requests: CommunicationRequest[],
  getCounterpartyId: (request: CommunicationRequest) => string | undefined,
  { getMessagesForRequest, getUnreadCountForRequest }: InboxThreadsDeps,
) => {
  const dedupedThreads = useMemo(() => {
    const map = new Map<string, CommunicationRequest>();
    requests.forEach((request) => {
      // - a POOL thread keys on ITSELF. Deduping by counterparty is right for one-to-one
      // conversations, but on the staff side a pool thread's counterparty is the PATIENT, which is the
      // same key as the receptionist's own direct thread with that patient. "Latest wins" then hides one
      // of the two, and the one carrying what the patient wrote to the practice is the one that loses
      // whenever the receptionist replied more recently.
      // A VISIT'S THREAD KEYS ON ITSELF FOR THE SAME REASON THE POOL DOES, and it is the same
      // collision: its counterparty on the staff side is the PATIENT, which is the key the clinician's
      // own direct thread with that patient already holds. "Latest wins" then shows one of the two, and
      // which one is decided by whoever spoke most recently - so the visit's conversation disappears the
      // moment anybody replies in the other one.
      const id = isPoolThreadRequest(request) || isEncounterRoomThreadRequest(request)
        ? (request.id as string)
        : getCounterpartyId(request) || (request.id as string);
      if (!id) return;
      const existing = map.get(id);
      if (!existing || latestTimestamp(request) >= latestTimestamp(existing)) map.set(id, request);
    });
    return Array.from(map.values()).sort((a, b) => latestTimestamp(b) - latestTimestamp(a));
  }, [requests, getCounterpartyId]);

  const inboxThreads = useMemo(() => {
    return dedupedThreads
      // ⛔ Card 356 — the rule itself lives in `poolThread`, shared with the patient inbox. Two copies of
      // it is why the front desk was invisible on both sides at once.
      .filter((request) => threadBelongsInInbox(request, getMessagesForRequest(request).length))
      .sort((a, b) => {
        const aUnread = getUnreadCountForRequest(a.id as string) > 0 ? 1 : 0;
        const bUnread = getUnreadCountForRequest(b.id as string) > 0 ? 1 : 0;
        return bUnread - aUnread;
      });
  }, [dedupedThreads, getMessagesForRequest, getUnreadCountForRequest]);

  return { dedupedThreads, inboxThreads };
};
