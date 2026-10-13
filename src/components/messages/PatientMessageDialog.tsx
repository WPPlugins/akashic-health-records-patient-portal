import { useEffect, useMemo, useState } from "react";
import type { Communication, CommunicationRequest, Patient, Reference } from "fhir/r4";
import { Send } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../ui/dialog.tsx";
import { useCommunicationManager } from "../../hooks/useCommunicationManager";
import { useAuthServiceContext, useCommunicationServiceContext } from "../../services";
import { resolveCounterpartyReference, toSelfReference } from "../../utils/messaging/counterparty";
import { replyRecipientsFor } from "../../utils/messaging/poolThread";

/**
 * A conversation, read and answered WHERE THE PATIENT IS. R5,.
 *
 * Spencer, 2026-08-14: *"The goal for this overview page was to try and prevent the need of being
 * directed off to another section for quick access stuff."* Reading *"can you come at 3 instead?"* and
 * answering *"yes"* is quick-access work - it is precisely what the overview exists for. Sending the
 * patient to the messages page to do it is the same shape of loss as sending them to the appointments
 * list to read one appointment.
 *
 * IT READS AND WRITES THROUGH THE SHARED LAYER, NOT A SECOND COPY OF THE MESSAGES PAGE.
 * `getMessagesForRequest` is the manager the page itself reads, `createCommunicationForThread` is the
 * service the page itself sends with, and the counterparty comes from `resolveCounterpartyReference` -
 * the same resolver the queue row already uses to decide who a message is from. A second implementation
 * of "show a thread" would drift, and the drift would show as two different answers to *who is this
 * conversation with*.
 *
 * IT IS NOT A SECOND INBOX. There is no thread list here, no search, no roster - one conversation,
 * because one conversation is what was clicked. The full page stays the place you go for the rest.
 */

export interface PatientMessageDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  request: CommunicationRequest | undefined;
}

const bodyOf = (message: Communication): string =>
  (message.payload ?? [])
    .map((part) => part.contentString?.trim())
    .filter(Boolean)
    .join("\n");

const Conversation = ({ request }: { request: CommunicationRequest }) => {
  const { currentUser } = useAuthServiceContext();
  const { getMessagesForRequest, setActiveThread } = useCommunicationManager();
  const { createCommunication, createCommunicationForThread } = useCommunicationServiceContext();
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState(false);

  const self = currentUser?.fhir as Patient | undefined;
  const selfReference = toSelfReference(self);
  const counterparty: Reference | undefined = resolveCounterpartyReference(request, selfReference);

  // Opening the conversation is what marks it read - the same call the messages page makes, so the
  // unread badge, the summary band and this dialog cannot disagree about what has been seen.
  // Cleared on unmount: leaving it set would keep this thread "active" after the dialog closed, and
  // the next message to arrive would be silently marked read on a screen nobody is looking at.
  useEffect(() => {
    if (!request.id) return;
    setActiveThread(request.id);
    return () => setActiveThread(null);
  }, [request.id, setActiveThread]);

  const messages = useMemo(
    () =>
      [...getMessagesForRequest(request)].sort(
        (a, b) => new Date(a.sent ?? 0).getTime() - new Date(b.sent ?? 0).getTime(),
      ),
    [getMessagesForRequest, request],
  );

  const send = async () => {
    if (!draft.trim() || !self) return;
    setSending(true);
    setFailed(false);
    try {
      await createCommunication(
        createCommunicationForThread(
          draft,
          request.id as string,
          self,
          replyRecipientsFor(request, counterparty, selfReference),
        ),
      );
      setDraft("");
    } catch {
      // Said on screen, never swallowed. A reply that vanished silently is worse than one that failed
      // loudly: the patient believes their practice has been told something it has not.
      setFailed(true);
    } finally {
      setSending(false);
    }
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>
          {counterparty?.display || request.requester?.display || "Your practice"}
        </DialogTitle>
        <DialogDescription className="sr-only">
          This conversation, and a box to reply in.
        </DialogDescription>
      </DialogHeader>

      <div className="max-h-72 space-y-2 overflow-y-auto thin-scrollbar" aria-label="Conversation">
        {messages.length === 0 ? (
          <p className="text-sm text-secondary">No messages in this conversation yet.</p>
        ) : (
          messages.map((message) => {
            const mine = message.sender?.reference === selfReference;
            return (
              <div
                key={message.id ?? message.sent}
                className={`rounded-lg p-2.5 text-sm ${mine ? "bg-primary/10 ml-6" : "bg-muted mr-6"}`}
              >
                {/* Who wrote it is stamped on the message, never resolved at read time — a practitioner
                    who leaves would otherwise make every historical message render as nobody. */}
                <p className="text-xs font-medium text-secondary">
                  {mine ? "You" : message.sender?.display || "Your practice"}
                </p>
                <p className="whitespace-pre-wrap">{bodyOf(message)}</p>
              </div>
            );
          })
        )}
      </div>

      <div className="space-y-2">
        <label className="sr-only" htmlFor="patient-message-reply">
          Your reply
        </label>
        <textarea
          id="patient-message-reply"
          className="w-full rounded-lg border border-border bg-card p-2 text-sm"
          rows={3}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          placeholder="Write a reply…"
        />
        {failed && (
          <p role="alert" className="text-sm text-destructive">
            Your reply was not sent. Please try again.
          </p>
        )}
      </div>

      <DialogFooter className="ak-overlay__footer">
        <button
          type="button"
          className="btn btn-blue"
          disabled={!draft.trim() || sending}
          onClick={() => void send()}
        >
          <Send size={16} aria-hidden="true" /> {sending ? "Sending…" : "Send"}
        </button>
      </DialogFooter>
    </>
  );
};

export const PatientMessageDialog = ({ open, onOpenChange, request }: PatientMessageDialogProps) => (
  <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent className="max-w-md">
      {/* ⚠️ WHAT THIS GUARD ACTUALLY DOES, measured rather than assumed: Radix already unmounts
          DialogContent's children while the dialog is closed, so it is NOT what keeps a closed dialog
          from subscribing to the messaging manager — putting the hooks inside `Conversation` is. What
          this guard covers is the other case: open with nothing to show, where the body would read
          `request.id` off undefined. Both matter; only one of them is this line. */}
      {request && <Conversation request={request} />}
    </DialogContent>
  </Dialog>
);

export default PatientMessageDialog;
