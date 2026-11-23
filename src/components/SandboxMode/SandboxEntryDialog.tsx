import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '../ui/sheet';
import { useState } from 'react';
import { useSandboxEntry } from './useSandboxEntry';
import { CHECK_FAILED_COPY } from './sandboxLifecycle';
import RestoreSetupSheet from './RestoreSetupSheet';
import { PREPARING_LABEL } from './prepareSandbox';
import type { SaveTransport } from '../../utils/saveOperation';
import './SandboxEntryDialog.css';

type SandboxEntryDialogProps = {
    onClose: () => void;
    beforeEnter?: (transport: SaveTransport) => Promise<void>;
};

export const SANDBOX_ENTRY_NOTICE = 'Sandbox is for testing and training only. Do not use real patient information.';

// Both entry doors show the same notice. Access, preparation and restore checks still own the switch.
const SandboxEntryDialog = ({ onClose, beforeEnter }: SandboxEntryDialogProps) => {
    const {
        enter, owner, pending, refusal, notice, restore, canRestore,
        restoreHeld, restoreStatus, checkFailed, canResume, checkRestore, resumeRestore,
    } = useSandboxEntry(beforeEnter);
    const [confirmingRestore, setConfirmingRestore] = useState(false);

    return (
        <>
            {confirmingRestore && (
                <RestoreSetupSheet
                    pending={pending}
                    error={null}
                    onConfirm={() => { setConfirmingRestore(false); void restore(); }}
                    onClose={() => setConfirmingRestore(false)}
                />
            )}
            <Sheet open onOpenChange={(open) => !open && !pending && onClose()}>
                <SheetContent
                    className="ak-panel gap-0 sm:max-w-none"
                    showCloseButton={!pending}
                    onEscapeKeyDown={(event) => pending && event.preventDefault()}
                    onInteractOutside={(event) => pending && event.preventDefault()}
                >
                    <SheetHeader className="ak-overlay__header">
                        <SheetTitle>You are entering Sandbox Mode</SheetTitle>
                        <SheetDescription className="ak-overlay__description">
                            Practice with sample data in a copy of your practice.
                        </SheetDescription>
                    </SheetHeader>
                    <div className="ak-overlay__body flex-1">
                        <p>{SANDBOX_ENTRY_NOTICE}</p>
                        <p className="ak-field-help">The first entry can take about a minute.</p>
                        {refusal && <p role="alert" className="ak-field-error">{refusal}</p>}
                        {notice && <p role="status" className="ak-field-help">{notice}</p>}
                        {restoreStatus && <p role="status" className="ak-field-help">{restoreStatus}</p>}
                        {checkFailed && <p role="alert" className="ak-field-error">{CHECK_FAILED_COPY}</p>}
                    </div>
                    <div className="ak-overlay__footer">
                        {restoreHeld && (
                            <button type="button" onClick={() => void checkRestore()} className="btn btn-blue-ghost">
                                Check
                            </button>
                        )}
                        {canResume && (
                            <button type="button" onClick={() => void resumeRestore()} disabled={pending} className="btn btn-blue-ghost">
                                Resume
                            </button>
                        )}
                        {canRestore && (
                            <button type="button" onClick={() => setConfirmingRestore(true)} disabled={pending} className="btn btn-blue-ghost">
                                Restore setup from live
                            </button>
                        )}
                        <button type="button" onClick={onClose} disabled={pending} className="btn btn-blue-ghost">
                            Cancel
                        </button>
                        <button type="button" onClick={() => void enter(owner)} disabled={pending || restoreHeld} className="btn btn-blue">
                            {pending ? PREPARING_LABEL : 'Enter Sandbox'}
                        </button>
                    </div>
                </SheetContent>
            </Sheet>
        </>
    );
};

export default SandboxEntryDialog;
