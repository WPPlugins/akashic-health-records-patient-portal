import { useCallback, useRef, useState } from 'react';
import type { Extension } from 'fhir/r4';
import { useAuthServiceContext } from '../services';
import { isOwnNativeEntry } from '../utils/conditionContentClass';
import type { EntrySource } from '../utils/ownEntryBody';

/**
 * An answer belongs to one editor opening, author and practice. Returning to an earlier screen must not revive its
 * answer; stored source proof decides whether an existing record may offer the question.
 */
export function useOwnEntryAnswer(owner: string | undefined, opening: { extension?: Extension[]; meta?: { versionId?: string } } | undefined, isNew: boolean,
    producers: ReadonlySet<string>) {
    const { currentUser, userRole, USER_ROLES, currentOrganization, wpOrganization } = useAuthServiceContext();
    const practiceId = currentOrganization?.id ?? wpOrganization?.current?.id;
    const scope = JSON.stringify([currentUser?.fhir?.id, practiceId, userRole, owner, opening?.meta?.versionId]);
    const answerOpening = useRef({ scope });
    if (answerOpening.current.scope !== scope) answerOpening.current = { scope };
    const currentOpening = answerOpening.current;
    const [answer, setAnswer] = useState<{ owner: typeof currentOpening; value: EntrySource }>();
    const isClinician = userRole === USER_ROLES.PRACTITIONER && currentUser?.fhir?.resourceType === 'Practitioner';
    const asks = isClinician && (isNew || isOwnNativeEntry(opening, currentUser?.fhir?.id, practiceId, producers));
    const source = asks && answer?.owner === currentOpening ? answer.value : undefined;
    const setSource = useCallback((value: EntrySource) => {
        if (answerOpening.current === currentOpening) setAnswer({ owner: currentOpening, value });
    }, [currentOpening]);
    const clear = useCallback(() => setAnswer(undefined), []);
    return { asks, editing: !isNew, source, setSource, clear };
}
