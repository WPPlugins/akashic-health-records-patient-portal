import { useEffect, useState, useCallback, useRef } from 'react';
import { useQuestionnaireServiceContext } from '../services';

import { describeFetchFailure } from '../utils/fetchFailureMessage';
import { SaveRetiredError } from '../utils/saveOperation';
import { viewerEpoch } from '../utils/writeThroughHold';

interface UseFhirQuestionnairesOptions {
    autoLoad?: boolean;
    errorMessage?: string;
    forceReload?: boolean;
    pageSize?: number;
    fresh?: { scope: string; organizationId?: string };
}

interface UseFhirQuestionnairesReturn {
    loading: boolean;
    error: string | undefined;
    loadQuestionnaires: () => Promise<void>;
    clearError: () => void;
    questionnaireBundle: ReturnType<typeof useQuestionnaireServiceContext>['questionnaireBundle'];
    questionnaireList: ReturnType<typeof useQuestionnaireServiceContext>['questionnaireList'];
}

export const useFhirQuestionnaires = (options: UseFhirQuestionnairesOptions = {}): UseFhirQuestionnairesReturn => {
    const {
        autoLoad = true,
        errorMessage = "Failed to load questionnaires",
        forceReload = false,
        pageSize = 100,
        fresh,
    } = options;

    const {
        fetchQuestionnaires, fetchQuestionnairesWithPolling,
        questionnaireBundle,
        questionnaireList,
        shouldReload
    } = useQuestionnaireServiceContext();

    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | undefined>();
    const [freshResult, setFreshResult] = useState<{
        scope: string; bundle: UseFhirQuestionnairesReturn['questionnaireBundle']; error?: string;
    }>();
    const freshRequest = useRef<AbortController>();
    const freshScope = fresh?.scope;
    const organizationId = fresh?.organizationId;

    const loadCached = useCallback(async () => {
        setLoading(true);
        setError(undefined);

        try {
            await fetchQuestionnairesWithPolling(pageSize);
        } catch (err) {
            console.error('Failed to load questionnaires:', err);
            setError(describeFetchFailure(err, errorMessage));
        } finally {
            setLoading(false);
        }
    }, [fetchQuestionnairesWithPolling, pageSize, errorMessage]);

    const loadFresh = useCallback(async () => {
        if (freshScope === undefined) return;
        freshRequest.current?.abort();
        const request = new AbortController();
        freshRequest.current = request;
        const epoch = viewerEpoch();
        const current = () => !request.signal.aborted && viewerEpoch() === epoch;
        setFreshResult(undefined);
        try {
            const bundle = await fetchQuestionnaires(pageSize, undefined, undefined, {
                organizationId, signal: request.signal,
                admit: () => { if (!current()) throw new SaveRetiredError(); },
            });
            if (current()) setFreshResult({ scope: freshScope, bundle });
        } catch (err) {
            if (current()) setFreshResult({ scope: freshScope, bundle: null, error: describeFetchFailure(err, errorMessage) });
        }
    }, [fetchQuestionnaires, pageSize, errorMessage, freshScope, organizationId]);

    const clearError = useCallback(() => {
        setError(undefined);
    }, []);

    useEffect(() => {
        if (!autoLoad || freshScope !== undefined) return;

        // A write elsewhere marks the cached list stale; mounting on it would hand out the old copy.
        if (!questionnaireBundle || forceReload || shouldReload) {
            void loadCached();
        }
    }, [autoLoad, questionnaireBundle, forceReload, shouldReload, loadCached, freshScope]);

    useEffect(() => {
        if (freshScope === undefined) return;
        if (!autoLoad) {
            setFreshResult(undefined);
            return;
        }
        void loadFresh();
        return () => freshRequest.current?.abort();
    }, [autoLoad, freshScope, loadFresh]);

    if (freshScope !== undefined) {
        const result = autoLoad && freshResult?.scope === freshScope ? freshResult : undefined;
        return {
            loading: autoLoad && !result,
            error: result?.error,
            loadQuestionnaires: loadFresh,
            clearError,
            questionnaireBundle: result?.bundle ?? null,
            questionnaireList: result?.bundle?.entry?.flatMap(({ resource }) => resource?.resourceType === 'Questionnaire' ? [resource] : []) ?? [],
        };
    }

    return {
        loading,
        error,
        loadQuestionnaires: loadCached,
        clearError,
        questionnaireBundle,
        questionnaireList
    };
};
