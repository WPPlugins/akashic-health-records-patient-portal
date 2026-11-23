// The server's sentence when a patient's online booking, cancel or move falls outside the practice's limits;
// undefined for any other answer.
export const bookingRuleRefusal = (error: unknown): string | undefined => {
    const answer = error as { status?: unknown; body?: { code?: unknown; message?: unknown } } | null;
    if (answer?.status !== 409 || answer.body?.code !== 'BOOKING_RULE') return undefined;
    const message = answer.body.message;
    return typeof message === 'string' && message.trim() ? message.trim() : "This change can't be made online. Please call the practice.";
};
