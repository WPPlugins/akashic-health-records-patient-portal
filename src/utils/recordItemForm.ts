/**
 * Joining a proposal to the form it opens into.
 *
 * The overlay wants three bands of fields; a proposal carries a kind and whatever the note filled in. This
 * is the one line between them, kept apart from both so the catalogue stays a description of the forms and
 * the composer stays ignorant of what a proposal is.
 */

import { composeRecordForm, type ComposedField } from './composeRecordForm';
import { fieldsForKind } from './recordFieldCatalogue.generated';
import type { RecordProposal } from './recordProposals';

/**
 * The composed form for a proposal, or nothing when its kind has no form to compose from.
 *
 * NOTHING IS NOT AN EMPTY FORM, and the difference is the whole reason this returns `undefined` rather
 * than `[]`. A referral has no resource form yet - falling back to an empty list would open an overlay
 * with a working Save button and no fields, which files an item nobody described. The caller has to say
 * what happens instead.
 */
export const composeProposalForm = (proposal: RecordProposal): ComposedField[] | undefined => {
    const fields = fieldsForKind(proposal.kind);
    return fields ? composeRecordForm(fields, proposal.prefilled) : undefined;
};
