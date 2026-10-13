import type { BillingEntitlements } from '../../../../../services/BillingContext.tsx';

// The add-ons the practice buys per clinician, in the order the bill lists them. A seated clinician has
// each one the practice holds, so the profile says so rather than leaving it to the Subscription page.
const PER_CLINICIAN: Array<{ held: (e: Partial<BillingEntitlements>) => boolean; name: string }> = [
    { held: (e) => e.telehealthUnlimitedEnabled === true, name: 'Telehealth unlimited' },
    { held: (e) => e.directPatientPaymentsEnabled === true, name: 'Direct patient payments' },
    { held: (e) => e.aiNotesEnabled === true, name: 'AI notes transcription' },
];

const ClinicianSeatIncludes = ({ seated, entitlements }: {
    seated: boolean;
    entitlements: Partial<BillingEntitlements> | null;
}) => {
    if (!seated || !entitlements) return null;
    const names = PER_CLINICIAN.filter((addOn) => addOn.held(entitlements)).map((addOn) => addOn.name);
    if (names.length === 0) return null;
    return <p className="text-sm text-muted-foreground">Included with this seat: {names.join(', ')}.</p>;
};

export default ClinicianSeatIncludes;
