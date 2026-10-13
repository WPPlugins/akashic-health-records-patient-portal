// Sends to the front-desk pool and never reads it: a sender without a messages grant cannot open the
// thread, so the dialog says no reply will appear here. Renders nothing without a patient.

import { useMemo, useState } from 'react';
import type { Practitioner } from 'fhir/r4';
import { toast } from 'sonner';
import {
    useAuthServiceContext,
    useCommunicationServiceContext,
    useFhirServiceContext,
    usePractitionerServiceContext,
} from '../../services';
import { useCapabilityServiceContext } from '../../services/CapabilityService';
import { organizationIdsWithFrontDesk } from '../../utils/patientMessagingDirectory';
import { mayOfferFrontDeskDoor } from '../../utils/messaging/frontDeskDoor';
import { Button } from '../ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../ui/dialog';
import { Textarea } from '../ui/textarea';

interface TellTheFrontDeskProps {
    /** The patient the sender already has in front of them. Nothing renders without one. */
    patientId?: string;
    organizationId?: string;
}

const FrontDeskNoteDoor = ({ patientId, organizationId }: TellTheFrontDeskProps & { patientId: string }) => {
    const { currentUser, userRole, USER_ROLES } = useAuthServiceContext();
    const { practitionersList } = usePractitionerServiceContext();
    const { extractReferenceId } = useFhirServiceContext();
    const { mayCall } = useCapabilityServiceContext();
    const { resolveFrontDeskNoteThread, createCommunicationForThread, createCommunication } = useCommunicationServiceContext();
    const [open, setOpen] = useState(false);
    const [note, setNote] = useState("");
    const [sending, setSending] = useState(false);

    // A practice with no receptionist has nobody on the desk, so the door is not offered there.
    const orgIdsWithFrontDesk = useMemo(
        () => organizationIdsWithFrontDesk(practitionersList, (role) => {
            const id = extractReferenceId(role.organization) as string | undefined;
            return id || role.organization?.display?.trim();
        }),
        [practitionersList, extractReferenceId],
    );

    const offered = mayOfferFrontDeskDoor({
        // An empty list here is a refusal, not a practice with no desk: this seat cannot
        // read staff at all. Unknown offers, and the server refuses if nobody is on the desk.
        organizationHasFrontDesk: practitionersList.length === 0
            ? undefined
            : (organizationId ? orgIdsWithFrontDesk.has(organizationId) : orgIdsWithFrontDesk.size > 0),
        callerIsReceptionist: userRole === USER_ROLES.RECEPTIONIST,
        patientId,
        mayOpenThread: mayCall('POST', '/front-desk-note'),
    });

    // No patient, no desk, or the caller is the desk: the control is absent rather than disabled.
    if (!offered) return null;

    const send = async () => {
        const text = note.trim();
        if (!text || sending) return;
        setSending(true);
        try {
            // RESOLVE, never open. openFrontDeskThread also FETCHES the conversation, and a sender who
            // only holds this door is refused that read - correctly. Asking anyway would turn a
            // working send into an error on screen.
            // THE ASIDE POOL, not the patient one. The patient-facing thread is a conversation they are
            // a party to; a note about them is not, and sharing that thread made it a disclosure.
            const thread = await resolveFrontDeskNoteThread(patientId);
            // Addressed to the OFFICE. Naming the patient here is what put the note in their inbox - they
            // are the subject of this thread, which the thread record already carries.
            const message = createCommunicationForThread(text, thread.threadId, currentUser?.fhir as Practitioner, [
                { reference: `Organization/${thread.organizationId ?? organizationId}` },
            ]);
            await createCommunication(message);
            setNote("");
            setOpen(false);
            // It says WHO has it, because the sender cannot open the thread to see for themselves.
            toast.success("The front desk has it");
        } catch (error) {
            const said = (error as { body?: { message?: string } })?.body?.message;
            // A refusal and a network failure read the same to the sender, so say the thing that is
            // true of both: it did not go. The server denial is named in its own response, and this
            // screen never claims a send that did not happen.
            toast.error(said ?? "That did not reach the front desk - nothing was sent");
        } finally {
            setSending(false);
        }
    };

    return (
        <>
            <Button type="button" className="btn btn-blue-ghost" onClick={() => setOpen(true)}>
                Tell the front desk
            </Button>

            <Dialog open={open} onOpenChange={setOpen}>
                <DialogContent>
                    <DialogHeader className="text-start">
                        <DialogTitle>Tell the front desk</DialogTitle>
                        <DialogDescription>
                            The front desk team receives this message. Replies will not appear here.
                        </DialogDescription>
                    </DialogHeader>

                    <Textarea
                        aria-label="What the front desk should know"
                        placeholder="What should the desk know before this patient checks in?"
                        value={note}
                        onChange={(e) => setNote(e.target.value)}
                        rows={4}
                    />

                    {/* No Cancel in a modal, and Save on the right: the button standard. */}
                    <DialogFooter>
                        <Button type="button" className="btn btn-blue" disabled={!note.trim() || sending} onClick={send}>
                            {sending ? "Sending..." : "Send"}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
        </>
    );
};

// Nothing to address without a patient, so none of the door's lookups run.
export const TellTheFrontDesk = (props: TellTheFrontDeskProps) =>
    props.patientId ? <FrontDeskNoteDoor {...props} patientId={props.patientId} /> : null;
