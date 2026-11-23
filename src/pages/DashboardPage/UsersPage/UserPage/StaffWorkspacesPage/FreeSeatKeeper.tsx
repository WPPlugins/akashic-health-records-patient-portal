import { useEffect, useRef, useState } from 'react';
import { AlertCircle } from 'lucide-react';
import { Alert, AlertDescription } from '../../../../../components/ui/alert.tsx';
import { environment } from '../../../../../environments/environment.ts';
import { useHttpService } from '../../../../../services/HttpService.tsx';
import { relayServerFailure } from '../../../../../utils/fetchFailureMessage';
import { currentSeatOwner, currentSeatScope, setSeatStanding, useSeatStanding } from '../../../../../utils/seatStanding.ts';

type FreeSeatSelection = { version: number; practitionerId?: string } | null;
type Pending = { holder: string; operationId: string; expectedVersion: number };

/**
 * While the practice is lapsed, one clinician keeps a seat. This says whether this person is that clinician and lets
 * someone who manages clinicians give it to them; their own seat flag is kept for when the practice pays again.
 */
const FreeSeatKeeper = ({ practitionerId, staffName, seated, mayChoose }: {
    practitionerId: string | undefined;
    staffName: string;
    seated: boolean;
    mayChoose: boolean;
}) => {
    const seat = useSeatStanding();
    const { get, put } = useHttpService();
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string>();
    // This person's opening under this billing owner: another person, another owner or leaving the page retires it,
    // with its busy state, its error and any change it was still confirming.
    const billingOwner = currentSeatOwner();
    const opening = useRef<{ ended: boolean; pending?: Pending }>({ ended: false });
    useEffect(() => {
        const mine: { ended: boolean; pending?: Pending } = { ended: false };
        opening.current = mine;
        return () => { mine.ended = true; setBusy(false); setError(undefined); };
    }, [practitionerId, billingOwner]);
    if (seat?.standing !== 'lapsed' || !seated || !practitionerId) return null;
    const keeps = seat.freeSeatPractitionerId === practitionerId;

    const choose = async () => {
        // Bound to this opening and to the billing owner it was made under: the read, the send and the answer.
        const mine = opening.current;
        const owner = currentSeatScope();
        const live = () => !mine.ended && opening.current === mine && (!owner || owner.live());
        const transport = owner
            ? { organizationId: owner.organizationId, signal: owner.signal, admit: () => { if (!live()) throw new DOMException('Retired', 'AbortError'); owner.admit(); } }
            : undefined;
        setBusy(true);
        setError(undefined);
        try {
            const url = `${environment.apiUrl}/free-seat`;
            // A change not yet confirmed is asked again under the same operation and the version it was made from, so
            // the server finishes that one, and a later choice by someone else refuses it rather than being overwritten.
            let pending = mine.pending?.holder === practitionerId ? mine.pending : undefined;
            if (!pending) {
                const read = await (transport ? get<{ selection: FreeSeatSelection }>(url, transport) : get<{ selection: FreeSeatSelection }>(url));
                if (!live()) return;
                pending = { holder: practitionerId, operationId: crypto.randomUUID(), expectedVersion: read.selection?.version ?? 0 };
            }
            mine.pending = pending;
            const body = { practitionerId, expectedVersion: pending.expectedVersion, operationId: pending.operationId };
            const answer = await (transport ? put<{ selection: FreeSeatSelection }>(url, body, transport) : put<{ selection: FreeSeatSelection }>(url, body));
            if (!live()) return;
            // Only a holder the server names is shown; an answer without one changes nothing here.
            mine.pending = undefined;
            const holder = answer.selection?.practitionerId;
            if (holder) setSeatStanding({ standing: 'lapsed', freeSeatPractitionerId: holder }, owner?.owner);
        } catch (failure) {
            if (!live()) return;
            const status = (failure as { status?: unknown } | null)?.status;
            // A refusal is an answer, and the next try is a new change; anything else may have landed and is finished.
            const answered = typeof status === 'number' && status >= 400 && status < 500;
            if (answered) mine.pending = undefined;
            setError(answered
                ? relayServerFailure(failure, 'Who keeps the free seat was not changed.')
                : 'We could not confirm whether the free seat moved. Try again to finish the same change.');
        } finally {
            if (live()) setBusy(false);
        }
    };

    return (
        <div className="mb-4 pb-4 border-b border-border">
            <p className="text-sm text-muted-foreground">
                {keeps
                    ? `${staffName} has the free clinician seat.`
                    : mayChoose
                        ? `Your practice has one free clinician seat. Choose ${staffName} to use it.`
                        : `A practice administrator can give ${staffName} the free clinician seat.`}
            </p>
            {!keeps && mayChoose && (
                <button type="button" className="btn btn-blue-ghost-sm mt-2" disabled={busy} onClick={() => void choose()}>
                    Give {staffName} the free seat
                </button>
            )}
            {error && (
                <Alert variant="destructive" className="mt-2">
                    <AlertCircle className="h-4 w-4" />
                    <AlertDescription>{error}</AlertDescription>
                </Alert>
            )}
        </div>
    );
};

export default FreeSeatKeeper;
