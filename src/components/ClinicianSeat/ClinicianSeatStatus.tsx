import type { MouseEvent } from 'react';

/**
 * Navigation state that asks the Workspaces tab to tick the seat and open its confirmation. The tab keeps
 * every rule about who may grant a seat and what it costs; this only saves the admin the hunt for it.
 */
export const GIVE_CLINICIAN_SEAT_STATE = { grantClinicianSeat: true } as const;

export const asksToGiveClinicianSeat = (state: unknown): boolean =>
    (state as { grantClinicianSeat?: unknown } | null)?.grantClinicianSeat === true;

export const GiveClinicianSeatButton = ({ onGive, className = '' }: {
    onGive: () => void;
    className?: string;
}) => (
    <button
        type="button"
        className={`btn btn-blue-ghost-sm ${className}`.trim()}
        onClick={(event: MouseEvent) => {
            event.stopPropagation();
            onGive();
        }}
        onKeyDown={(event) => event.stopPropagation()}
    >
        Give clinician seat
    </button>
);

/** The seat line at the top of a provider's staff record. */
export const ClinicianSeatStatus = ({ seated, onGive }: {
    seated: boolean;
    /** Absent when the reader may not grant a seat; the status still shows. */
    onGive?: () => void;
}) => (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2" data-testid="clinician-seat-status">
        <span className="text-sm">
            <span className="font-semibold">Clinician seat:</span>{' '}
            {seated ? 'Held' : 'None'}
        </span>
        {!seated && onGive && <GiveClinicianSeatButton onGive={onGive} />}
    </div>
);
