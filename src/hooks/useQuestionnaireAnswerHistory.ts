import { useEffect, useRef, useState } from 'react';
import type { QuestionnaireResponse } from 'fhir/r4';
import { useQuestionnaireServiceContext } from '../services';
import { previousSentVersion } from '../utils/changedAnswers';
import { isAnswerHistoryPending } from '../utils/answerHistoryPending';

// The history index usually catches up within a minute or two of a send, so check again without a click.
const PENDING_WAITS_MS = [5_000, 15_000, 30_000, 60_000];

/** Reads once per displayed edition, separately from changes to the task that carries it. */
export const useQuestionnaireAnswerHistory = (response?: QuestionnaireResponse, enabled = true, firstSubmission = false) => {
    const { fetchQuestionnaireResponseHistory } = useQuestionnaireServiceContext();
    const responseId = enabled ? response?.id : undefined;
    const versionId = response?.meta?.versionId;
    // A first send can follow several autosaved draft editions. None was a previous submission.
    const hasNoPreviousSubmission = versionId === '1' || firstSubmission;
    const key = `${responseId ?? ''}|${versionId ?? ''}|${hasNoPreviousSubmission}`;
    const [read, setRead] = useState<{ key: string; previous?: QuestionnaireResponse; status: 'loading' | 'ready' | 'pending' | 'failed' }>({ key, status: 'loading' });
    const [attempt, setAttempt] = useState(0);
    const waited = useRef({ key, tries: 0 });

    useEffect(() => {
        setRead(prior => prior.key === key && prior.status === 'pending' ? prior : { key, status: 'loading' });
        if (!responseId || hasNoPreviousSubmission) {
            setRead({ key, status: 'ready' });
            return;
        }
        let retired = false;
        fetchQuestionnaireResponseHistory(responseId, 20).then(history => {
            if (retired) return;
            const versions = (history.entry ?? []).map(entry => entry.resource)
                .filter((resource): resource is QuestionnaireResponse => Boolean(resource));
            setRead({ key, previous: previousSentVersion(versions, versionId), status: 'ready' });
        }).catch((error: unknown) => {
            if (!retired) setRead({ key, status: isAnswerHistoryPending(error) ? 'pending' : 'failed' });
        });
        return () => { retired = true; };
    }, [responseId, versionId, key, hasNoPreviousSubmission, attempt, fetchQuestionnaireResponseHistory]);

    useEffect(() => {
        if (waited.current.key !== key) waited.current = { key, tries: 0 };
        const wait = PENDING_WAITS_MS[waited.current.tries];
        if (read.key !== key || read.status !== 'pending' || wait === undefined) return;
        const timer = setTimeout(() => {
            waited.current.tries += 1;
            setAttempt(value => value + 1);
        }, wait);
        return () => clearTimeout(timer);
    }, [read, key]);

    return { previous: read.key === key ? read.previous : undefined,
        status: read.key === key ? read.status : 'loading' as const,
        retry: () => setAttempt(value => value + 1) };
};
