import SandboxSampleSheet from './SandboxSampleSheet';

const RESTORE_DESCRIPTION = 'Replace this sandbox\x27s configuration.';
const RESTORE_WHAT = 'Restore your live practice\x27s name, logo, contacts, locations, practitioners, staff, services and schedules.';

type RestoreSetupSheetProps = {
    pending: boolean;
    error: string | null;
    onConfirm: () => void;
    onClose: () => void;
};

// The one confirmation for a Restore, wherever it is started: it replaces setup for everyone.
const RestoreSetupSheet = ({ pending, error, onConfirm, onClose }: RestoreSetupSheetProps) => (
    <SandboxSampleSheet
        title="Restore setup from live?"
        description={RESTORE_DESCRIPTION}
        points={[
            <><b>This affects everyone in this practice sandbox.</b><span>Coordinate with your coworkers before continuing.</span></>,
            <><b>Your sandbox configuration changes will be lost.</b><span>{RESTORE_WHAT}</span></>,
            <><b>Sample records will be cleared.</b><span>Populate fresh sample data afterward to match the restored setup.</span></>,
            <><b>Your live practice is untouched.</b><span>No patient records or payment credentials are copied.</span></>,
        ]}
        action="Restore setup"
        pending={pending}
        error={error}
        onConfirm={onConfirm}
        onClose={onClose}
    />
);

export default RestoreSetupSheet;
