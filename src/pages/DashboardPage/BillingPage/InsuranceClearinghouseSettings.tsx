import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { environment } from '../../../environments/environment';
import { HttpError, useHttpService } from '../../../services/HttpService';
import { hideUnconfirmedInsuranceRead, insuranceUnavailableStatuses, isInsuranceRouteUnavailable } from '../../../utils/insuranceRouteAvailability';
import { outcomeUnknown, useSaveScope, type SaveOperation } from '../../../utils/saveOperation';
import { insuranceClearinghousePath } from './useInsuranceClearinghouseAccess';

const names = { stedi: 'Stedi', 'claim-md': 'Claim.MD' } as const;
type Clearinghouse = keyof typeof names;
type Choice = { clearinghouse: Clearinghouse | null; offered: Clearinghouse[]; revision: string | null };
type Feedback = { text: string; error?: true };
type View = { state: 'loading' | 'hidden' } | { state: 'check'; text: string } | {
    state: 'ready'; saved: Choice; draft: Clearinghouse | null; saving?: true; feedback?: Feedback;
};

const isClearinghouse = (value: unknown): value is Clearinghouse => value === 'stedi' || value === 'claim-md';

function readChoice(value: unknown): Choice {
    const choice = value as Partial<Choice> | null;
    if (!Array.isArray(choice?.offered) || !choice.offered.every(isClearinghouse)
        || (choice.clearinghouse !== null && (!isClearinghouse(choice.clearinghouse) || !choice.offered.includes(choice.clearinghouse)))
        || (choice.revision !== null && (typeof choice.revision !== 'string' || !choice.revision))) {
        throw new Error('Invalid clearinghouse settings');
    }
    return { clearinghouse: choice.clearinghouse, offered: [...new Set(choice.offered)], revision: choice.revision };
}

export default function InsuranceClearinghouseSettings({ organizationId, canEdit, switchToAdmin, onChoiceChanged }: {
    organizationId: string;
    canEdit: boolean;
    switchToAdmin?: () => void;
    onChoiceChanged: () => void;
}) {
    const { get, put } = useHttpService();
    const [view, setView] = useState<View>({ state: 'loading' });
    const inFlight = useRef<SaveOperation>();
    const confirmed = useRef<Choice>();
    const scope = useSaveScope(organizationId);
    const endpoint = environment.fhirBaseApi + insuranceClearinghousePath;

    const publish = useCallback((saved: Choice, feedback?: Feedback) => {
        const previous = confirmed.current;
        confirmed.current = saved;
        setView({ state: 'ready', saved, draft: saved.clearinghouse, feedback });
        if (previous && previous.clearinghouse !== saved.clearinghouse) onChoiceChanged();
    }, [onChoiceChanged]);

    const checkChoice = useCallback(async () => {
        if (inFlight.current?.belongs()) return;
        const operation = scope.start();
        inFlight.current = operation;
        setView({ state: 'loading' });
        try {
            const answer = await operation.step(() => get<unknown>(endpoint, {
                organizationId, cache: 'no-store', quietErrorStatus: insuranceUnavailableStatuses, ...operation.transport,
            }));
            publish(readChoice(answer));
        } catch (error) {
            if (operation.belongs()) setView(hideUnconfirmedInsuranceRead(error, Boolean(confirmed.current))
                ? { state: 'hidden' } : { state: 'check', text: 'We could not load the saved clearinghouse.' });
        } finally {
            operation.retire();
        }
    }, [endpoint, get, organizationId, publish, scope]);

    useEffect(() => { void checkChoice(); }, [checkChoice]);

    const save = async (event: FormEvent) => {
        event.preventDefault();
        if (!canEdit || view.state !== 'ready' || view.saving || inFlight.current?.belongs()) return;
        const { saved, draft } = view;
        if (draft === saved.clearinghouse || (draft !== null && !saved.offered.includes(draft))) return;

        const operation = scope.start();
        inFlight.current = operation;
        setView({ ...view, saving: true, feedback: undefined });
        let putAnswered = false;
        try {
            const answer = await operation.step(() => put<unknown>(endpoint, {
                clearinghouse: draft, revision: saved.revision,
            }, { organizationId, quietErrorStatus: insuranceUnavailableStatuses, ...operation.transport }), true);
            putAnswered = true;
            const next = readChoice(answer);
            if (next.clearinghouse !== draft || !next.revision || next.revision === saved.revision) {
                throw new Error('Unconfirmed clearinghouse change');
            }
            publish(next, { text: draft === null ? 'Clearinghouse cleared.' : 'Clearinghouse saved.' });
        } catch (error) {
            if (!operation.belongs()) return;
            if (isInsuranceRouteUnavailable(error)) {
                setView({ state: 'hidden' });
            } else if (error instanceof HttpError && error.status === 409) {
                setView({ state: 'check', text: 'The saved clearinghouse changed. Check the current choice before saving again.' });
            } else if (error instanceof HttpError && error.status === 400) {
                setView({ state: 'check', text: 'The clearinghouse could not be saved. Check which options are available.' });
            } else if (putAnswered || outcomeUnknown(error)) {
                setView({ state: 'check', text: 'We could not confirm the change. Check the saved choice before trying again.' });
            } else {
                setView({ ...view, feedback: { error: true, text: 'We could not save the clearinghouse. Try again.' } });
            }
        } finally {
            operation.retire();
        }
    };

    if (view.state === 'hidden') return null;
    return (
        <section aria-labelledby="insurance-clearinghouse-heading" className="space-y-4">
            <h3 id="insurance-clearinghouse-heading" className="ak-section-title">Insurance clearinghouse</h3>
            <p id="insurance-clearinghouse-help" className="text-sm text-muted-foreground">
                The service that sends your insurance claims and eligibility checks to insurers.
            </p>
            {view.state === 'loading' && <p role="status">Loading clearinghouse settings…</p>}
            {view.state === 'check' && <>
                <p role="alert">{view.text}</p>
                <button type="button" className="btn btn-blue-ghost" onClick={() => void checkChoice()}>Check saved choice</button>
            </>}
            {view.state === 'ready' && view.saved.offered.length === 0 && <p>No clearinghouses are available for this practice.</p>}
            {view.state === 'ready' && view.saved.offered.length > 0 && !canEdit && <>
                <dl className="ak-facts">
                    <div className="ak-facts__item">
                        <dt>Current clearinghouse</dt>
                        <dd>{view.saved.clearinghouse ? names[view.saved.clearinghouse] : 'None selected'}</dd>
                    </div>
                </dl>
                {switchToAdmin ? (
                    <button type="button" className="btn btn-blue-ghost" onClick={switchToAdmin}>
                        Switch to Admin to choose a clearinghouse
                    </button>
                ) : !view.saved.clearinghouse && (
                    <p>A practice administrator can choose the clearinghouse in Admin → Billing → Pricing options → Settings.</p>
                )}
            </>}
            {view.state === 'ready' && view.saved.offered.length > 0 && canEdit && (
                <form className="space-y-3" onSubmit={save}>
                    <label className="block space-y-1">
                        <span className="ak-label">Clearinghouse</span>
                        <select className="ak-input w-full" aria-describedby="insurance-clearinghouse-help"
                            value={view.draft ?? ''} disabled={view.saving}
                            onChange={event => {
                                const value = event.target.value;
                                if (value === '' || (isClearinghouse(value) && view.saved.offered.includes(value))) {
                                    setView({ ...view, draft: value === '' ? null : value, feedback: undefined });
                                }
                            }}>
                            <option value="">None selected</option>
                            {view.saved.offered.map(option => <option key={option} value={option}>{names[option]}</option>)}
                        </select>
                    </label>
                    {view.feedback && <p role={view.feedback.error ? 'alert' : 'status'}>{view.feedback.text}</p>}
                    <button type="submit" className="btn btn-green" disabled={view.saving || view.draft === view.saved.clearinghouse}>
                        {view.saving ? 'Saving…' : 'Save clearinghouse'}
                    </button>
                </form>
            )}
        </section>
    );
}
