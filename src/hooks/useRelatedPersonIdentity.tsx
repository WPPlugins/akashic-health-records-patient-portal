import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { ContactPoint, HumanName } from 'fhir/r4';
import { useRelatedPersonServiceContext } from '../services';
import type { ProofingStatusValue } from '../services/ProofingService.tsx';
import type { RelatedPersonIdentity } from '../services/RelatedPersonService.tsx';
import { onViewerChange, viewerEpoch } from '../utils/writeThroughHold';
import { useRereadWhileInvited } from './useRereadWhileInvited';
import { useRereadOnReturn } from './useRereadOnReturn';

export interface UseRelatedPersonIdentityResult {
    name?: HumanName[];
    contact?: ContactPoint[];
    // Phase 2 (full-proxy identity-proofing hard-gate), client Task 8 - additive: this related
    // person's own identity-proofing status, read from the same projection. `undefined` while
    // loading or on a degraded/failed fetch, same as name/contact.
    proofingStatus?: ProofingStatusValue;
    /** False until the caregiver first signs in as themselves; `undefined` when not known. */
    joined?: boolean;
    loading: boolean;
    /** The read for this id failed; nothing here is known about them. */
    failed: boolean;
}

// RelatedPerson re-foundation (Slice A, Phase 1, client Task 10): the RelatedPerson resource is
// now a thin link: account identity/contact come from the scoped server-side projection
// (`GET /RelatedPerson/{id}/identity`). Its saved name is only this patient's display label;
// it never replaces the helper's home Patient or the projection's proofing/contact facts.
// Degrades gracefully on any failure (network error, 403, legacy RelatedPerson with no
// home-patient link) rather than throwing - callers should treat `{ name: undefined, contact:
// undefined }` as "unavailable" and fall back to something else they already have (e.g. the
// relationship label), never render `NaN`/blank demographics.
export const useRelatedPersonIdentity = (
    id: string | undefined | null,
    localName?: HumanName[],
    { followFirstSignIn = false, confirmedJoins, rereadOnReturn = false }: {
        followFirstSignIn?: boolean;
        confirmedJoins?: Map<string, boolean>;
        /** Read again when the person comes back to the page, so a verification finished meanwhile shows. */
        rereadOnReturn?: boolean;
    } = {},
): UseRelatedPersonIdentityResult => {
    const { fetchRelatedPersonIdentity } = useRelatedPersonServiceContext();
    const viewer = useSyncExternalStore(onViewerChange, viewerEpoch);
    const [answer, setAnswer] = useState<IdentityAnswer | null>(null);
    const current = answer && answer.id === id && answer.viewer === viewer ? answer : null;
    const joined = id ? confirmedJoins?.get(id) ?? current?.joined : undefined;
    const publish = useCallback((identity: RelatedPersonIdentity) => {
        if (!id || viewer !== viewerEpoch()) return;
        // Verification proves they used their own account even if the sign-in marker is absent.
        const joined = identity?.proofingStatus === 'verified' || identity?.joined;
        if (confirmedJoins && typeof joined === 'boolean' && confirmedJoins.get(id) !== true) {
            confirmedJoins.set(id, joined);
        }
        setAnswer({ ...identity, joined, id, viewer, failed: false });
    }, [id, viewer, confirmedJoins]);

    // A return reruns the read below, so it keeps that read's abort and checks: a reply for an earlier
    // link is dropped, and the answer on screen stays until the new one lands. While the first-sign-in
    // reread below is following this link, its read on return carries the same answer, so this one waits.
    const followingSignIn = followFirstSignIn && joined === false;
    const [returns, setReturns] = useState(0);
    useRereadOnReturn(useCallback(() => setReturns((count) => count + 1), []), rereadOnReturn && Boolean(id) && !followingSignIn);
    useEffect(() => {
        if (!id || viewer !== viewerEpoch()) return;
        const controller = new AbortController();
        const stillCurrent = () => !controller.signal.aborted && viewer === viewerEpoch();

        fetchRelatedPersonIdentity(id, controller.signal)
            .then((identity) => {
                if (stillCurrent()) publish(identity);
            })
            .catch((error: unknown) => {
                if (!stillCurrent()) return;
                console.error('Failed to load related person identity:', error);
                setAnswer(previous => previous?.id === id && previous.viewer === viewer ? previous : { id, viewer, failed: true });
            });

        return () => controller.abort();
    }, [id, viewer, fetchRelatedPersonIdentity, publish, returns]);

    // A new account can sign in without changing its already-active RelatedPerson link.
    useRereadWhileInvited(followingSignIn, async (stillCurrent, signal) => {
        if (!id || viewer !== viewerEpoch()) return;
        const identity = await fetchRelatedPersonIdentity(id, signal);
        if (stillCurrent() && viewer === viewerEpoch() && (typeof identity?.joined === 'boolean' || identity?.proofingStatus === 'verified')) {
            publish(identity);
        }
    });

    const savedName = localName?.some(name => name.text?.trim() || name.family?.trim() || name.given?.some(part => part.trim()))
        ? localName : undefined;
    if (!id) return { loading: false, failed: false };
    if (!current) return { name: savedName, joined, loading: true, failed: false };
    return { name: savedName ?? current.name, contact: current.contact, proofingStatus: current.proofingStatus, joined, loading: false, failed: current.failed };
};

interface IdentityAnswer extends RelatedPersonIdentity {
    id: string;
    viewer: number;
    failed: boolean;
}

export default useRelatedPersonIdentity;
