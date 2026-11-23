import { useEffect, useRef, useState } from 'react';
import type { PractitionerRole } from 'fhir/r4';
import type { ClinicianSeatSave } from '../../hooks/useClinicianSeatCreate';
import { holdBillingLimitPrompt, useOptionalBillingContext } from '../../services/BillingContext';
import { isBillingLimitRefusal } from '../../utils/billingLimitRefusal';
import { useOptionalStaffPermissionServiceContext } from '../../services/StaffPermissionService';
import { useAuthServiceContext } from '../../services/AuthService';
import { usePractitionerRoleServiceContext } from '../../services/PractitionerRoleService';
import { useHttpService } from '../../services/HttpService';
import { practiceBillingAddress, startAddOnCheckout } from '../../lib/billingCheckout';
import { PracticeBillingAddress } from '../PracticeBillingAddress';
import { clinicianSeatScopeDigest } from '../../utils/clinicianSeatCreate';
import { scopeDigest } from '../../utils/messaging/sendRecovery';
import { claimSavedClinicianCheckout } from '../../utils/savedClinicianCheckout';
import { isClinicianEnabled, setClinicianEnabled } from '../../utils/clinicianEnabled';
import { STAFF_WORKSPACES, getPractitionerRoleWorkspaces } from '../../utils/staffRoleCatalog';
import { describeClinicianSeatCharge } from '../../utils/clinicianSeatCharge';
import { describeWriteFailure } from '../../utils/fetchFailureMessage';
import { isSaveTimedOut } from '../../utils/saveOperation';
import { ClinicianSeatConfirmDialog } from './ClinicianSeatField';
import { viewerEpoch } from '../../utils/writeThroughHold';
import { StripeCheckoutModal } from '../../pages/SubscriptionPage/StripeCheckoutModal';
import { legacySession, stackSessionStorage } from '../../utils/stackScopedStorage';

export interface SavedClinicianSeatActionsProps {
    roleId: string;
    /** The editor's full viewer/practice/subject/opening identity, independent of one Check press. */
    ownerKey: string;
    beginSave(): ClinicianSeatSave;
    onRole(role: PractitionerRole, owner: ClinicianSeatSave): void | Promise<void>;
    disabled?: boolean;
    /** The saved role as this screen holds it. */
    role?: PractitionerRole;
}

const COGNITO_GROUP_TAG_SYSTEM = 'https://akashichealthrecords.com/fhir/tags/cognitoGroup';
// Mirrors the api: only a role that opens the Practitioner workspace can hold a seat.
const opensPractitioner = (role: PractitionerRole) => getPractitionerRoleWorkspaces(role,
    role.meta?.tag?.find((tag) => tag.system === COGNITO_GROUP_TAG_SYSTEM)?.code).includes(STAFF_WORKSPACES.PRACTITIONER);
export const NEEDS_PRACTITIONER_WORKSPACE = 'To make this person a clinician, give them the Practitioner workspace and turn on their clinician seat on the Workspaces tab.';
type Billing = NonNullable<ReturnType<typeof useOptionalBillingContext>>;

export const SavedClinicianSeatActions = (props: SavedClinicianSeatActionsProps) => {
    const billing = useOptionalBillingContext();
    const permissions = useOptionalStaffPermissionServiceContext();
    const auth = useAuthServiceContext();
    if (!billing || !permissions?.canManage('clinicians')) return null;
    const isAdmin = permissions.activeWorkspace === auth.USER_ROLES.ADMIN;
    if (billing.billingStatus === null || billing.clinicianCount === undefined
        || billing.addOnPricing?.unitPriceCents?.clinicianSeats === undefined
        || billing.billingOwner.viewerId !== auth.currentUser?.fhir?.id) return null;
    if (billing.billingStatus === 'free_basic' && billing.clinicianCount > 0 && !isAdmin) return null;
    if (props.role && isClinicianEnabled(props.role)) return null;
    if (props.role && !opensPractitioner(props.role)) return <p className="text-sm">{NEEDS_PRACTITIONER_WORKSPACE}</p>;
    return <SavedSeatAction key={JSON.stringify([props.roleId, props.ownerKey, billing.billingOwner, viewerEpoch()])} {...props} billing={billing} />;
};

const SavedSeatAction = (props: SavedClinicianSeatActionsProps & { billing: Billing }) => {
    const { currentUser, currentOrganization } = useAuthServiceContext();
    const address = practiceBillingAddress(currentOrganization);
    const [usePracticeAddress, setUsePracticeAddress] = useState(false);
    const { checkClinicianSeat, readPractitionerRole, updatePractitionerRole } = usePractitionerRoleServiceContext();
    const { post } = useHttpService();
    const current = useRef(props); current.current = props;
    const live = useRef<ClinicianSeatSave>();
    const mounted = useRef(true);
    const [checkoutVisible, setCheckoutVisible] = useState(true);
    const [busy, setBusy] = useState(false);
    const [message, setMessage] = useState<string>();
    const [paid, setPaid] = useState<string>();
    const [checkoutRequested, setCheckoutRequested] = useState<string>();
    const [prepared, setPrepared] = useState<{ owner: ClinicianSeatSave; role: PractitionerRole; money: string }>();
    const [checkout, setCheckout] = useState<{ owner: ClinicianSeatSave; secret: string }>();
    useEffect(() => {
        mounted.current = true;
        return () => { mounted.current = false; live.current?.retire(); };
    }, []);
    const moneyNow = () => JSON.stringify([current.current.roleId, current.current.billing.billingOwner,
        current.current.billing.billingStatus, current.current.billing.clinicianCount,
        current.current.billing.addOnPricing?.unitPriceCents?.clinicianSeats]);
    const scopeKey = (owner: ClinicianSeatSave) => JSON.stringify([props.roleId, owner.clientScope]);
    const charge = describeClinicianSeatCharge({ enabledClinicians: props.billing.clinicianCount,
        seatPriceCents: props.billing.addOnPricing?.unitPriceCents?.clinicianSeats,
        hasSubscription: props.billing.billingStatus !== 'free_basic' });
    const owned = (owner: ClinicianSeatSave) => {
        if (!mounted.current) throw new Error('This saved-role action is no longer open.');
        owner.admit();
        if (current.current.roleId !== props.roleId || current.current.billing.billingOwner.practiceId !== owner.clientScope.organizationId
            || current.current.billing.billingOwner.actingAsId !== null) throw new Error('Reopen this saved role in its practice before enabling it.');
    };
    const prepare = async () => {
        if (!mounted.current) return;
        live.current?.retire();
        const owner = props.beginSave(); live.current = owner;
        try {
            owned(owner); setBusy(true); setPrepared(undefined); setMessage(undefined);
            const result = await owner.step(() => checkClinicianSeat(props.roleId, { transport: owner.transport,
                organizationId: owner.clientScope.organizationId, practitionerId: owner.clientScope.practitionerId }));
            owned(owner);
            if (result.standing === 'enabled' && result.role) {
                await owner.step(async () => { await props.onRole(result.role!, owner); }); owned(owner); setMessage('This saved role already has an enabled clinician seat.'); return;
            }
            if (result.standing !== 'disabled' || !result.role?.meta?.versionId) throw new Error('Check this saved role again before enabling it.');
            if (!opensPractitioner(result.role)) { setMessage(NEEDS_PRACTITIONER_WORKSPACE); return; }
            if ((paid === scopeKey(owner) || checkoutRequested === scopeKey(owner)) && charge.startsSubscription) {
                setMessage('The checkout result is not confirmed here. Check billing before another purchase or enabling this saved role.'); return;
            }
            if (result.role.id !== props.roleId || result.role.organization?.reference !== `Organization/${owner.clientScope.organizationId}`
                || result.role.practitioner?.reference !== `Practitioner/${owner.clientScope.practitionerId}`) throw new Error('The saved role does not match this staff record.');
            setPrepared({ owner, role: structuredClone(result.role), money: moneyNow() });
        } catch (error: unknown) {
            if (owner.belongs()) setMessage(isSaveTimedOut(error) ? error.message : describeWriteFailure(error, 'Could not check this saved role'));
        } finally {
            if (owner.belongs()) setBusy(false);
        }
    };
    const confirm = async () => {
        if (!prepared) return;
        const { role, money } = prepared;
        // The check's deadline ran while the dialog was read, and the dialog's close retires it: write on a fresh save.
        prepared.owner.retire();
        const owner = props.beginSave(); live.current = owner;
        setBusy(true); setPrepared(undefined);
        try {
            owned(owner);
            if (scopeKey(owner) !== scopeKey(prepared.owner)) throw new Error('Check this saved role again before enabling it.');
            if (money !== moneyNow()) throw new Error('The billing details changed. Check this saved role and confirm the current price again.');
            const transport = { ...owner.transport, admit: () => {
                owned(owner);
                if (money !== moneyNow()) throw new Error('The billing details changed. Confirm the current price again.');
            } };
            if (charge.startsSubscription) {
                // Asked of the server first: its refusal keeps this seat waiting, so it is assigned once the checkout is paid.
                const release = holdBillingLimitPrompt('clinicianSeats');
                try {
                    const result = await owner.step(() => updatePractitionerRole(setClinicianEnabled({ ...role, active: true }, true), {
                        transport, organizationId: owner.clientScope.organizationId, expectedVersion: role.meta!.versionId,
                    }), true);
                    owned(owner); await owner.step(async () => { await props.onRole(result, owner); }); owned(owner);
                    setMessage('The saved role has an enabled clinician seat.');
                    return;
                } catch (error: unknown) {
                    if (!isBillingLimitRefusal(error)) throw error;
                } finally {
                    release();
                }
                setCheckoutRequested(scopeKey(owner));
                const scope = await owner.step(() => clinicianSeatScopeDigest(owner.clientScope));
                const receipt = await owner.step(() => scopeDigest(['saved-clinician-checkout-v1', scope, props.roleId]));
                transport.admit();
                const navigation = performance.getEntriesByType?.('navigation')[0] as PerformanceNavigationTiming | undefined;
                claimSavedClinicianCheckout(stackSessionStorage, receipt, navigation?.type !== 'reload', legacySession);
                const result = await owner.step(() => startAddOnCheckout(<T,>(url: string, data: unknown) => {
                    owned(owner);
                    if (money !== moneyNow()) throw new Error('The billing details changed. Confirm the current price again.');
                    return post<T>(url, data, { ...transport, organizationId: owner.clientScope.organizationId });
                }, 'clinicianSeats', props.billing.addOnPricing?.unitPriceCents, props.billing.clinicianCount, currentUser?.cognito?.email, props.roleId,
                usePracticeAddress ? address : undefined), true);
                owned(owner);
                if (result.clientSecret) { setCheckout({ owner, secret: result.clientSecret }); setCheckoutVisible(true); }
                else if (result.updated) setMessage('The subscription change was accepted. The clinician seat is assigned in a moment.');
                else throw new Error('The payment form is unavailable. Check billing before trying again.');
            } else {
                const result = await owner.step(() => updatePractitionerRole(setClinicianEnabled({ ...role, active: true }, true), {
                    transport, organizationId: owner.clientScope.organizationId, expectedVersion: role.meta!.versionId,
                    expectIncludedSeat: charge.chargeCents === 0,
                }), true);
                owned(owner); await owner.step(async () => { await props.onRole(result, owner); }); owned(owner); setMessage('The saved role has an enabled clinician seat.');
            }
        } catch (error: unknown) {
            if (owner.belongs()) setMessage(isSaveTimedOut(error) ? error.message
                : describeWriteFailure(error, 'The result is not confirmed. Check the saved role before trying again.'));
        } finally {
            if (owner.belongs()) setBusy(false);
            owner.retire();
        }
    };
    const paymentComplete = async () => {
        if (!mounted.current || !checkout?.owner.isCurrentScope()) return;
        setPaid(scopeKey(checkout.owner)); setCheckout(undefined);
        setMessage('Payment received. Assigning the clinician seat…');
        const owner = props.beginSave(); live.current = owner;
        const notYet = 'Your payment went through, but the seat is not assigned yet. Press Enable saved role to finish. You will not be charged twice.';
        try {
            // Payment marks the seat paid and the administrator's page assigns it; this waits a bounded while for that.
            for (const until = Date.now() + 130_000; Date.now() < until;) {
                owned(owner);
                await owner.step(() => props.billing.refreshBilling({ signal: owner.transport.signal, deadline: Date.now() + 30_000 })).catch(() => undefined);
                const role = await owner.step(() => readPractitionerRole(props.roleId)).catch(() => undefined);
                owned(owner);
                if (role && isClinicianEnabled(role)) {
                    await owner.step(async () => { await props.onRole(role, owner); }); owned(owner);
                    setMessage('The saved role has an enabled clinician seat.');
                    return;
                }
                await new Promise((resolve) => setTimeout(resolve, 5_000));
            }
            setMessage(notYet);
        } catch {
            if (owner.belongs()) setMessage(notYet);
        } finally { owner.retire(); }
    };
    return <>
        <button type="button" className="btn" disabled={busy || props.disabled || Boolean(checkout?.owner.isCurrentScope())} onClick={() => { void prepare(); }}>Enable saved role</button>
        {checkout?.owner.isCurrentScope() && !checkoutVisible && <button type="button" className="btn"
            onClick={() => setCheckoutVisible(true)}>Resume checkout</button>}
        {message && <p role="status">{message}</p>}
        <ClinicianSeatConfirmDialog open={Boolean(prepared?.owner.isCurrentScope())} seatCharge={charge}
            onOpenChange={open => { if (!open) { prepared?.owner.retire(); setPrepared(undefined); } }}
            onConfirm={() => { void confirm(); }}>
            {charge.startsSubscription && <PracticeBillingAddress address={address} checked={usePracticeAddress} onChange={setUsePracticeAddress} />}
        </ClinicianSeatConfirmDialog>
        {checkout?.owner.isCurrentScope() && checkoutVisible && <StripeCheckoutModal clientSecret={checkout.secret}
            onDismiss={() => { setCheckoutVisible(false); }} onPaymentComplete={() => { void paymentComplete(); }} />}
    </>;
};
