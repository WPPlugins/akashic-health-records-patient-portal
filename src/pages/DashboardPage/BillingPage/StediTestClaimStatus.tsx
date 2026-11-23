import { useRef, useState } from 'react';
import { environment } from '../../../environments/environment';
import { useHttpService } from '../../../services/HttpService';
import { useSaveScope, type SaveOperation, type SaveTransport } from '../../../utils/saveOperation';

type Dispatch = 'queued' | 'review-required' | 'submitted' | 'unconfirmed' | 'rejected';
type Acknowledgment = 'received' | 'accepted' | 'rejected';
type Claim = { mode: 'test'; attemptId: string; dispatch: Dispatch; acknowledgment?: Acknowledgment };
type Action = 'status' | 'reserve' | 'send';

export type ClaimSendReview = { verify: (transport: SaveTransport) => Promise<boolean> };

const dispatchLabel: Record<Dispatch, string> = {
    queued: 'Test claim prepared',
    'review-required': 'Needs review',
    submitted: 'Sent to the clearinghouse',
    unconfirmed: 'We are not sure it was sent. Check claim status.',
    rejected: 'The clearinghouse rejected the claim',
};
const acknowledgmentLabel: Record<Acknowledgment, string> = {
    received: 'The test payer received the claim',
    accepted: 'Test payer accepted the claim',
    rejected: 'Test claim rejected',
};
const attemptPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function readClaim(answer: { claim?: Claim | null }): Claim | null {
    const claim = answer?.claim;
    if (claim === null) return null;
    if (claim?.mode !== 'test' || !attemptPattern.test(claim.attemptId)
        || !Object.prototype.hasOwnProperty.call(dispatchLabel, claim.dispatch)
        || (claim.acknowledgment && !Object.prototype.hasOwnProperty.call(acknowledgmentLabel, claim.acknowledgment))) {
        throw new Error('Unreadable test claim');
    }
    return claim;
}

function canReplace(claim: Claim): boolean {
    if (claim.acknowledgment === 'accepted' || claim.acknowledgment === 'received') return false;
    return claim.acknowledgment === 'rejected' || claim.dispatch === 'queued'
        || claim.dispatch === 'review-required' || claim.dispatch === 'rejected';
}

export function StediTestClaimStatus({ owner, visitId, canSubmit, review, onReviewExpired }: {
    owner: string;
    visitId: string;
    canSubmit: boolean;
    review?: ClaimSendReview;
    onReviewExpired: () => void;
}) {
    const { get, post } = useHttpService();
    const [claim, setClaim] = useState<Claim | null>();
    const [notice, setNotice] = useState<string>();
    const [needsStatus, setNeedsStatus] = useState(false);
    const [busy, setBusy] = useState<Action>();
    const [prepared, setPrepared] = useState<{ attemptId: string; review: ClaimSendReview }>();
    const live = useRef<SaveOperation>();
    const knownAttempt = useRef<string>();
    const currentReview = useRef(review);
    currentReview.current = review;
    const scope = useSaveScope(owner, () => {
        setClaim(undefined);
        setNotice(undefined);
        setBusy(undefined);
        setPrepared(undefined);
        setNeedsStatus(false);
        knownAttempt.current = undefined;
    });
    const canPrepare = canSubmit && Boolean(review) && !needsStatus && (!claim || canReplace(claim));
    const confirmable = canPrepare && prepared?.review === review && prepared?.attemptId === claim?.attemptId
        && claim?.dispatch === 'queued' && !claim.acknowledgment;
    const endpoint = `${environment.fhirBaseApi}/invoice-stedi-test-claim/${encodeURIComponent(visitId)}`;

    const run = async (action: Action) => {
        if (live.current?.belongs() || (action === 'reserve' && !canPrepare) || (action === 'send' && !confirmable)) return;
        const operation = scope.start();
        live.current = operation;
        const expected = review;
        const verify = async () => {
            if (!expected || currentReview.current !== expected) return false;
            const verified = await operation.step(() => expected.verify(operation.transport)).catch(() => false);
            return verified && currentReview.current === expected;
        };
        const expireReview = () => {
            if (!operation.belongs()) return;
            setNotice('We could not confirm the reviewed charges. Reload and review them again.');
            onReviewExpired();
        };
        setBusy(action);
        setPrepared(undefined);
        setNotice(undefined);
        try {
            if (action === 'send' && !await verify()) { expireReview(); return; }
            const transport: SaveTransport = {
                ...operation.transport,
                admit: (phase) => {
                    operation.transport.admit(phase);
                    if (action !== 'status' && phase !== 'answer' && currentReview.current !== expected) {
                        throw new Error('The claim review changed');
                    }
                },
            };
            const answer = await operation.step(() => action === 'status'
                ? get<{ claim: Claim | null }>(endpoint, transport)
                : post<{ claim: Claim | null }>(endpoint, action === 'reserve'
                    ? { action: 'reserve', ...(claim && { replaceAttemptId: claim.attemptId }) }
                    : { action: 'send', attemptId: prepared?.attemptId }, transport), action !== 'status');
            const result = readClaim(answer);
            if ((!result && (action !== 'status' || knownAttempt.current))
                || (action === 'send' && result?.attemptId !== prepared?.attemptId)) {
                throw new Error('Test claim changed');
            }
            knownAttempt.current = result?.attemptId;
            setClaim(result);
            setNeedsStatus(false);
            if (action === 'reserve' && result?.dispatch === 'queued' && expected && !result.acknowledgment) {
                if (await verify() && operation.belongs()) setPrepared({ attemptId: result.attemptId, review: expected });
                else expireReview();
            }
        } catch {
            if (!operation.belongs()) return;
            setClaim(undefined);
            setNeedsStatus(true);
            setNotice('We could not check the claim status. Check it again before sending.');
        } finally {
            if (live.current === operation) live.current = undefined;
            if (operation.belongs()) setBusy(undefined);
            operation.retire();
        }
    };

    return (
        <section aria-label="Test claim status" className="space-y-3 border-t pt-4">
            <h3 className="ak-section-title">Test claim status</h3>
            {claim && <p role="status">{claim.acknowledgment ? acknowledgmentLabel[claim.acknowledgment] : dispatchLabel[claim.dispatch]}</p>}
            {claim === null && <p role="status">No test claim on file.</p>}
            {notice && <p role="alert">{notice}</p>}
            {confirmable && <p>Send the reviewed claim to the test payer.</p>}
            <div className="flex flex-wrap justify-end gap-2">
                <button type="button" className="btn btn-blue-ghost" disabled={Boolean(busy)} onClick={() => void run('status')}>
                    {busy === 'status' ? 'Checking status…' : 'Check claim status'}
                </button>
                {canPrepare && !confirmable && <button type="button" className="btn btn-blue" disabled={Boolean(busy)} onClick={() => void run('reserve')}>
                    {busy === 'reserve' ? 'Preparing test claim…' : 'Prepare to send'}
                </button>}
                {(confirmable || busy === 'send') && <button type="button" className="btn btn-green" disabled={Boolean(busy)} onClick={() => void run('send')}>
                    {busy === 'send' ? 'Sending test claim…' : 'Send to insurance'}
                </button>}
            </div>
        </section>
    );
}
