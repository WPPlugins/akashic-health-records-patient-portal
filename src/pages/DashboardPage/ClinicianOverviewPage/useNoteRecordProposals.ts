import { useCallback, useMemo, useRef, useState } from 'react';
import { useListOwner, type ListOwner } from '../../../hooks/useListOwner';
import { useOptionalRecordProposalService } from '../../../services/RecordProposalService';
import {
    decideProposal,
    prescriptionDirections,
    startProposals,
    type ProposalState,
    type RecordProposal,
} from '../../../utils/recordProposals';
import { isFiledAs, proposalKey } from '../../../utils/filedToEncounter';

/**
 * What the note just saved offers to put on the record, and what the clinician decided about each.
 *
 * IT FIRES ON SAVE rather than behind a button, and Spencer named the reason: *"on-demand-only means
 * the practitioners who most need it are the ones who never press the button."*
 *
 * NOTHING HERE FILES ANYTHING. This owns the OFFER and the DECISION; the write happens on the ordinary
 * resource route for the kind, from the overlay the decision opens. That separation is what makes
 * "nothing is filed without being pressed" a property of the code rather than a claim about it.
 *
 * Added items stay listed as added. Declining a prescription applies to the directions that were offered.
 * What the record already shows filed to this visit counts as added, including after a reload.
 */
export type ProposalRoundOrigin = 'check' | 'save';

const titleKey = (proposal: Pick<RecordProposal, 'kind' | 'title'>) => proposalKey(proposal.kind, proposal.title);
const declineKey = (proposal: Pick<RecordProposal, 'kind' | 'title' | 'prefilled'>) =>
    JSON.stringify([titleKey(proposal), prescriptionDirections(proposal)?.replace(/\s+/g, ' ')]);

/** The keys of items the record already shows filed to this visit, for the kinds asked about. */
export type AlreadyFiled = (kinds: RecordProposal['kind'][]) => Promise<Set<string>>;

export interface NoteRecordProposals {
    proposals: ProposalState[];
    /** Read the note and offer what it describes; `save` when it was just committed. */
    offerFrom: (text: string, origin?: ProposalRoundOrigin) => Promise<void>;
    /** What started the current round. */
    origin: ProposalRoundOrigin;
    /** The last round could not read the note, so its empty list means unknown. */
    failed: boolean;
    add: (id: string) => void;
    decline: (id: string) => void;
    /** Put the list away - the clinician is done with this round. */
    clear: () => void;
    /** True while the note is being read. The list is not shown yet, and nothing is claimed about it. */
    reading: boolean;
    /**
     * Has a round been run for the text currently in the editor?
     *
     * WITHOUT THIS, AN EMPTY ROUND AND NO ROUND ARE THE SAME STATE, and the caller can only gate on
     * "are there proposals" - which hides the whole panel exactly when the extraction found nothing.
     * That is the clinician who most needs the manual search, and it is the case the design calls the
     * one most worth getting right.
     */
    attempted: boolean;
}

interface ProposalRound {
    owner: ListOwner;
    text: string;
    origin: ProposalRoundOrigin;
    proposals: ProposalState[];
    reading: boolean;
    failed: boolean;
}

interface ProposalRead {
    owner: ListOwner;
    text: string;
    failed: boolean;
}

export const useNoteRecordProposals = (text: string, scope: string, alreadyFiled?: AlreadyFiled): NoteRecordProposals => {
    // OPTIONAL, for the reason the scribe accessor beside it is: this hook lives inside the note editor,
    // and a suggestion feature must never be able to take down note writing. Absent the provider there
    // are simply no proposals.
    const service = useOptionalRecordProposalService();

    const { owner, live } = useListOwner(scope);
    const [state, setState] = useState<ProposalRound>();
    const decisions = useMemo(() => ({ added: new Set<string>(), declined: new Set<string>() }), [owner]);
    const round = useRef(0);
    const lastRead = useRef<ProposalRead>();
    const trimmedText = text.trim();
    const currentText = useRef(trimmedText);
    currentText.current = trimmedText;
    const current = state?.owner === owner && state.text === trimmedText ? state : undefined;

    const offerFrom = useCallback(async (draft: string, from: ProposalRoundOrigin = 'check') => {
        const checkedText = draft.trim();
        if (!checkedText || currentText.current !== checkedText || !live(owner)) return;
        const previousRead = lastRead.current;
        if (from === 'save' && previousRead?.owner === owner && previousRead.text === checkedText && !previousRead.failed) return;
        const read = { owner, text: checkedText, failed: false };
        lastRead.current = read;
        const thisRound = ++round.current;
        const canPublish = () => round.current === thisRound && live(owner);
        setState(previous => ({
            owner, text: checkedText, origin: from, reading: true, failed: false,
            proposals: previous?.owner === owner ? previous.proposals.filter(item => item.decision === 'added') : [],
        }));
        try {
            let result: { proposals: { kind: RecordProposal['kind']; title: string; prefilled: Record<string, unknown> }[]; failed?: boolean };
            try {
                result = service ? await service.proposeFromNote(draft, from) : { proposals: [] };
            } catch {
                result = { proposals: [], failed: true };
            }
            if (!canPublish()) return;
            let filed = new Set<string>();
            if (alreadyFiled && result.proposals.length) {
                try {
                    filed = await alreadyFiled(result.proposals.map((item) => item.kind));
                } catch {
                    filed = new Set<string>();
                }
            }
            if (!canPublish()) return;
            read.failed = Boolean(result.failed);
            const found = result.proposals.filter(item => {
                const key = titleKey(item);
                return !decisions.added.has(key) && !decisions.declined.has(declineKey(item)) && !isFiledAs(filed, key);
            });

            // THE REASON LINE IS THE DRAWING'S, NOT A QUOTE FROM THE NOTE. Echoing the sentence invites
            // the clinician to check the extraction's reading comprehension rather than the item, and
            // the note is on the same screen anyway.
            const offered: RecordProposal[] = found.map((item, index) => ({
                id: `proposal-${thisRound}-${index}`,
                kind: item.kind,
                title: item.title,
                reason: 'discussed in the visit',
                prefilled: item.prefilled,
            }));

            setState(previous => canPublish() && previous?.owner === owner ? {
                ...previous, failed: read.failed,
                proposals: [...previous.proposals, ...startProposals(offered)],
            } : previous);
        } finally {
            // Released whatever happened. The service never throws, but a reading flag left stuck on
            // would hide the manual search behind a spinner that never resolves.
            if (canPublish()) {
                setState(previous => canPublish() && previous?.owner === owner ? { ...previous, reading: false } : previous);
            }
        }
    }, [service, alreadyFiled, owner, live, decisions]);

    const decide = useCallback((id: string, decision: 'added' | 'declined') => {
        setState(previous => {
            if (previous?.owner !== owner || !live(owner)) return previous;
            const decidedOne = previous.proposals.find(item => item.proposal.id === id && item.decision === 'pending')?.proposal;
            if (!decidedOne) return previous;
            if (decision === 'added') decisions.added.add(titleKey(decidedOne));
            else decisions.declined.add(declineKey(decidedOne));
            return { ...previous, proposals: decideProposal(previous.proposals, id, decision) };
        });
    }, [owner, live, decisions]);

    const add = useCallback((id: string) => decide(id, 'added'), [decide]);
    const decline = useCallback((id: string) => decide(id, 'declined'), [decide]);

    // Puts the round away entirely, so the panel goes with it rather than sitting there empty.
    const clear = useCallback(() => {
        if (!live(owner)) return;
        round.current++;
        lastRead.current = undefined;
        setState(undefined);
    }, [live, owner]);

    return {
        proposals: current?.proposals ?? [], offerFrom, origin: current?.origin ?? 'check',
        failed: current?.failed ?? false, add, decline, clear,
        reading: current?.reading ?? false, attempted: Boolean(current),
    };
};
