import type { Communication, CommunicationRequest } from 'fhir/r4';

export type ThreadMessageReadState = 'pending' | 'complete' | 'partial' | 'failed' | 'refused';

export const messagePreview = (request: CommunicationRequest, messages: readonly Communication[], state: ThreadMessageReadState = 'pending'): string | undefined => {
    if (state === 'refused') return 'You cannot view this message.';
    const sorted = [...messages].sort((a, b) => new Date(b.sent || b.meta?.lastUpdated || '').getTime()
        - new Date(a.sent || a.meta?.lastUpdated || '').getTime());
    const text = sorted[0]?.payload?.find(payload => typeof payload.contentString === 'string' && payload.contentString.trim())?.contentString;
    if (text?.trim()) return text.trim();
    const note = request.note?.[0]?.text?.trim();
    if (note) return note;
    if (state === 'pending' && messages.length === 0) return undefined;
    if (state === 'failed') return 'Message preview could not load. Open the conversation.';
    if (state === 'partial') return 'Open the conversation to load the full message.';
    return messages.length === 0 ? 'No messages yet' : 'Open conversation';
};
