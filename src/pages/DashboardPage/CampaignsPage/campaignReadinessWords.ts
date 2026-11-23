import { campaignSetupDestination, NOT_CONFIGURED_COPY } from './campaignStatus';
import type { CampaignNotConfigured } from '../../../services/CampaignService';

// What a practice reads when the server says a channel cannot send yet. Never the server's code.
type Words = { reason: string; remedy: string; subscription?: true; setup?: string };
const WORDS: Record<string, Words> = {
    'campaigns-addon-required': { reason: 'Marketing campaigns are not on this practice\u2019s plan.', remedy: 'Turn on Marketing campaigns on the Subscription page.', subscription: true },
    'sms-addon-required': { reason: 'Text messages are not on this practice\u2019s plan.', remedy: 'Turn on SMS messaging on the Subscription page.', subscription: true },
    'sms-registration-required': { reason: 'Carrier registration for text messages is not finished.', remedy: 'Submit the text message registration on the Organization page, then wait for the carriers.' },
    'sms-activation-held': { reason: 'Text messages are being switched on for this practice.', remedy: 'Check again later.' },
    'sms-sender-unavailable': { reason: 'The practice\u2019s text message number is not ready.', remedy: 'Check again later.' },
    'practice-closed': { reason: 'This practice is closed, so it cannot send campaigns.', remedy: 'Reopen the practice to send.' },
    'disabled-in-sandbox': { reason: 'Campaigns are not sent from a sandbox practice.', remedy: 'Use a live practice to send.' },
};
const FALLBACK = { reason: 'This channel is not ready to send yet.', remedy: 'Check again later.' };

// An email setting the practice has not finished uses the same words as the campaign that waits on it, and links to it.
const own = (table: object, key: string) => Object.prototype.hasOwnProperty.call(table, key);
const setupWords = (reason: string): Words | undefined => {
    if (!own(NOT_CONFIGURED_COPY, reason)) return undefined;
    const copy = NOT_CONFIGURED_COPY[reason as CampaignNotConfigured];
    const setup = campaignSetupDestination(reason as CampaignNotConfigured);
    return { reason: `${copy.title}.`, remedy: copy.fix, ...(setup ? { setup } : {}) };
};

export const campaignReadinessWords = (reason: string | undefined): Words =>
    (reason && (own(WORDS, reason) ? WORDS[reason] : setupWords(reason))) || FALLBACK;
