import { useCallback, createContext, useContext, useEffect, useRef, useState, ReactNode } from 'react';
import { environment } from '../environments/environment.ts';
import { useHttpService } from './HttpService.tsx';
import { buildProofingReturnUrl } from '../utils/proofingFlow';
import { onViewerChange, viewerEpoch } from '../utils/writeThroughHold';
import { verifyIdentityInPlace } from '../utils/verifyIdentityInPlace';

// Phase 2 (full-proxy identity-proofing hard-gate), client Task 6 - the CLIENT half of Stripe
// Identity verification. A related person (or a patient acting for themselves) starts document
// verification on AKASHIC'S PLATFORM Stripe account; these two routes live on `fhirBaseApi`
// (/R4/proofing/...) alongside RelatedPerson/payment - NOT apiUrl. Both routes are self-scoped:
// the server derives the acting person's identity from the caller's own auth context (never a
// path/body parameter), so neither call here takes or sends an id.
const API_URL = environment.fhirIdentityApi;

export type ProofingStatusValue = 'pending' | 'verified' | 'failed' | 'expired' | 'none';

export type ProofingStatusResponse = {
    status: ProofingStatusValue;
};

export const useProofingService = () => {
    const { get, post } = useHttpService();
    const [lastResult, setLastResult] = useState<ProofingStatusValue>();
    const inFlight = useRef(false);
    const mounted = useRef(false);

    useEffect(() => {
        mounted.current = true;
        const unsubscribe = onViewerChange(() => setLastResult(undefined));
        return () => {
            mounted.current = false;
            unsubscribe();
        };
    }, []);

    const getProofingStatus = useCallback((): Promise<ProofingStatusResponse> =>
        get<ProofingStatusResponse>(API_URL + '/proofing/status', { bypassActingAs: true }), [get]);

    const startVerification = useCallback(async (): Promise<void> => {
        if (inFlight.current) return;
        const owner = viewerEpoch();
        const isCurrent = () => mounted.current && owner === viewerEpoch();
        inFlight.current = true;
        setLastResult(undefined);
        try {
            const returnUrl = buildProofingReturnUrl(
                window.location.origin,
                window.location.pathname + window.location.search,
                window.location.hash,
            );
            const submitted = await verifyIdentityInPlace(() => post<{ clientSecret: string }>(
                API_URL + '/proofing/session', { returnUrl, presentation: 'modal' }, { bypassActingAs: true },
            ), isCurrent);

            // The provider result tells us a document was submitted. Only server proof can grant access.
            for (let attempt = 0; isCurrent() && attempt < (submitted ? 6 : 1); attempt++) {
                const result = await getProofingStatus().catch(() => undefined);
                if (!isCurrent()) return;
                if (result) {
                    setLastResult(result.status);
                    if (result.status === 'verified' || result.status === 'failed' || result.status === 'expired') return;
                }
                if (submitted && attempt < 5) {
                    await new Promise<void>((resolve) => window.setTimeout(resolve, 1500));
                }
            }
            if (isCurrent() && !submitted) throw new Error('Your identity check did not finish. Try again.');
        } finally {
            inFlight.current = false;
        }
    }, [post, getProofingStatus]);

    return { startVerification, getProofingStatus, lastResult };
};

const ProofingServiceContext = createContext<ReturnType<typeof useProofingService> | undefined>(undefined);

export const ProofingServiceProvider = ({ children }: { children: ReactNode }) => {
    const proofingService = useProofingService();
    return (
        <ProofingServiceContext.Provider value={proofingService}>
            {children}
        </ProofingServiceContext.Provider>
    );
};

export const useProofingServiceContext = () => {
    const context = useContext(ProofingServiceContext);
    if (context === undefined) {
        throw new Error('useProofingServiceContext must be used within a ProofingServiceProvider');
    }
    return context;
};
