/**
 * Who can clear a held join, as the accept answer names it (infrastructure accept.ts `heldAnswer`). 'try-later' is a
 * hold on our side: the link is kept and the same account's later try finishes it. 'ask-practice' needs a new
 * invitation. Anything else is not an action this page knows, and is dropped.
 */
export type HeldJoinAction = 'try-later' | 'ask-practice';
export const heldJoinAction = (value: unknown): HeldJoinAction | undefined =>
    value === 'try-later' || value === 'ask-practice' ? value : undefined;
