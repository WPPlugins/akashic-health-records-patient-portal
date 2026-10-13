import { ArrowLeft, SquarePen } from 'lucide-react';

// The clinician deck draws one tab row, so the list moves between conversations and people from here.
export const NewConversationButton = ({ audience, onClick }: { audience: 'patient' | 'colleague'; onClick: () => void }) => (
    <button
        type="button"
        className="btn btn-blue-ghost-sm ahr-mm-listswitch"
        onClick={onClick}
    >
        <SquarePen aria-hidden="true" />
        New message{" "}<span className="sr-only">{`to a ${audience}`}</span>
    </button>
);

export const BackToConversationsButton = ({ onClick }: { onClick: () => void }) => (
    <button type="button" className="btn btn-blue-ghost-sm ahr-mm-listswitch ahr-mm-listswitch--back" onClick={onClick}>
        <ArrowLeft aria-hidden="true" />
        Conversations
    </button>
);
