import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Communication, Practitioner, Reference } from 'fhir/r4';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '../ui/dialog';
import {
    useAuthServiceContext,
    useCommunicationServiceContext,
    useFhirServiceContext,
} from '../../services';
import { useCommunicationManager } from '../../hooks';
import { formatFhirHumanName } from '../../utils/fhirHumanName';
import PresenceDot from '../PresenceDot/PresenceDot';

export type QuickMessageModalProps = {
    open: boolean;
    target?: Practitioner;
    onClose: () => void;
};

// In-overview quick message to a staff member. Keeps the receptionist on the overview:
// send here, or follow "View full conversation" to the full staff-messages page.
const QuickMessageModal = ({ open, target, onClose }: QuickMessageModalProps) => {
    const navigate = useNavigate();
    const { currentUser } = useAuthServiceContext();
    const { createCommunication, createCommunicationForThread } = useCommunicationServiceContext();
    const { createReferenceObject } = useFhirServiceContext();
    const { openStaffDirectThread } = useCommunicationManager();

    const [message, setMessage] = useState('');
    const [sending, setSending] = useState(false);
    const [error, setError] = useState<string | undefined>();

    const targetName = formatFhirHumanName(target?.name) || 'staff member';

    const handleSend = async () => {
        if (!message.trim() || !target || !currentUser?.fhir) {
            return;
        }
        setSending(true);
        setError(undefined);
        try {
            const sender = currentUser.fhir as Practitioner;
            const thread = await openStaffDirectThread(sender, target);
            const recipientReferences: Reference[] = [
                createReferenceObject(
                    target.resourceType,
                    target.id as string,
                    formatFhirHumanName(target.name),
                ),
            ];
            const communication: Communication = createCommunicationForThread(
                message,
                thread.request.id as string,
                sender,
                recipientReferences,
            );
            await createCommunication(communication);
            setMessage('');
            onClose();
        } catch (sendError: unknown) {
            console.error('Quick message send failed:', sendError);
            setError('Could not send the message. Try again.');
        } finally {
            setSending(false);
        }
    };

    const viewFullConversation = () => {
        if (!target?.id) {
            return;
        }
        onClose();
        navigate('/dashboard/staff-messages', { state: { tab: 'colleagues', openWith: target.id } });
    };

    return (
        <Dialog open={open} onOpenChange={(next) => { if (!next) { onClose(); } }}>
            <DialogContent className="max-w-md">
                <DialogHeader>
                    <DialogTitle className="flex items-center gap-2">
                        {target?.id && (
                            <PresenceDot reference={`Practitioner/${target.id}`} showOffline />
                        )}
                        Message {targetName}
                    </DialogTitle>
                </DialogHeader>

                <textarea
                    className="min-h-[120px] w-full rounded border border-gray-300 p-2 text-sm"
                    placeholder={`Message ${targetName}...`}
                    value={message}
                    onChange={(event) => setMessage(event.target.value)}
                    autoFocus
                />

                {error && <p className="text-sm text-destructive">{error}</p>}

                <div className="flex items-center justify-between">
                    <button
                        type="button"
                        className="text-sm text-primary hover:underline"
                        onClick={viewFullConversation}
                    >
                        View full conversation →
                    </button>
                    <button
                        type="button"
                        className="btn btn-blue"
                        disabled={!message.trim() || sending}
                        onClick={() => void handleSend()}
                    >
                        {sending ? 'Sending…' : 'Send'}
                    </button>
                </div>
            </DialogContent>
        </Dialog>
    );
};

export default QuickMessageModal;
