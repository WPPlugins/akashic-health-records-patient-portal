import type { PacketInput, QuestionnairePacket } from '../../../../services/QuestionnairePacketService';

export const packetInputOf = (draft: PacketInput): PacketInput => ({ ...draft, title: draft.title.trim().replace(/\s+/g, ' ') });

export const packetName = (packet: QuestionnairePacket) => packet.title.replace(/[.?!\s]+$/, '') || 'this packet';

/** Whether a listed packet holds exactly what a create sent. Equal content is not proof of whose create it was. */
export const sameAsSent = (packet: QuestionnairePacket, sent: PacketInput) =>
    packet.title === sent.title
    && packet.status === sent.status
    && packet.trigger === sent.trigger
    && (sent.trigger === 'off' || packet.priority === sent.priority)
    && packet.members.map((member) => member.questionnaireId).join('\n') === sent.members.join('\n');
