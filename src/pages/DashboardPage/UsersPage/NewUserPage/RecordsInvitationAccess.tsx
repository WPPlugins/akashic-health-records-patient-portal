import { useEffect, useRef, useState } from 'react';
import type { Coding, Organization } from 'fhir/r4';
import { useOrganizationServiceContext } from '../../../../services';
import { DismissibleAlert } from '../../../../components/ui/dismissible-alert';
import { getOrgRoleByCode } from '../../../../utils/staffRoleCatalog';
import { getOrganizationRolePermissionProfile, setOrganizationRolePermissionProfile } from '../../../../utils/staffAccess';
import { nextRoleProfile } from '../../../../utils/rolePermissionMatrix';
import { hasRecordsInvitationAccess } from '../../../../utils/staff/recordsInvitationAccess';
import { isSaveRetired, outcomeUnknown, useSaveScope } from '../../../../utils/saveOperation';
import { compareVersions } from '../../../../utils/writeThroughHold';

const coordinator = getOrgRoleByCode('medical-records-coordinator')!;
type Level = 'view' | 'manage';
type HeldChange = { base: Organization; level: Level };

interface Props {
    organization: Organization | null | undefined;
    codings: Coding[];
    isAdmin: boolean;
    disabled?: boolean;
    onConfirmed: (organization: Organization) => void;
    onPending: (pending: boolean) => void;
}

export default function RecordsInvitationAccess({ organization, codings, isAdmin, disabled, onConfirmed, onPending }: Props) {
    const { updateOrganization, fetchOrganizationAsCaller } = useOrganizationServiceContext();
    const [choice, setChoice] = useState<'' | Level>('');
    const [busy, setBusy] = useState(false);
    const [notice, setNotice] = useState('');
    const [held, setHeld] = useState<HeldChange>();
    const [retired, setRetired] = useState(false);
    const current = useRef(organization);
    current.current = organization;
    const inFlight = useRef(false);
    const pendingCallback = useRef(onPending);
    pendingCallback.current = onPending;
    useEffect(() => () => pendingCallback.current(false), []);
    const scope = useSaveScope(organization?.id, () => {
        setRetired(true);
        pendingCallback.current(true);
    });
    const accessible = hasRecordsInvitationAccess(organization, codings);
    const coordinatorSelected = codings.some(coding => coding.system === coordinator.system && coding.code === coordinator.code);
    const locked = disabled || busy || retired;

    const publish = (answer: Organization, expectedId: string): Organization => {
        if (answer.resourceType !== 'Organization' || answer.id !== expectedId || !answer.meta?.versionId) {
            throw new TypeError('The saved practice settings could not be confirmed.');
        }
        const latest = current.current;
        const result = latest?.id === expectedId && compareVersions(answer, latest) === -1 ? latest : answer;
        onConfirmed(result);
        return result;
    };

    const save = async () => {
        const base = current.current;
        if (!isAdmin || !coordinatorSelected || locked || held || inFlight.current || !choice || !base?.id) return;
        if (!base.meta?.versionId) {
            setNotice('Reload the practice settings before changing Records access. Your invitation has not been sent.');
            return;
        }
        inFlight.current = true;
        onPending(true);
        setBusy(true);
        setNotice('');
        const operation = scope.start();
        const change: HeldChange = { base, level: choice };
        try {
            const next = setOrganizationRolePermissionProfile(base, nextRoleProfile(base, coordinator, {
                kind: 'level', section: 'records', level: choice,
            }));
            const answer = await operation.step(() => updateOrganization(next, operation.transport), true);
            operation.admit();
            if (!answer || compareVersions(answer, base) !== 1) {
                throw new TypeError('The permission change could not be confirmed.');
            }
            const saved = publish(answer, base.id);
            const stored = getOrganizationRolePermissionProfile(saved, coordinator)?.permissions.records;
            setNotice(stored === choice ? 'Records access saved.' : 'Records access changed. Review the current permission before continuing.');
            setChoice('');
            onPending(false);
        } catch (error) {
            if (isSaveRetired(error) || !operation.belongs()) return;
            // A lost response must be checked before another permission change is offered.
            if (outcomeUnknown(error) || (error as { name?: string })?.name === 'StaleOrganizationError') {
                setHeld(change);
                setNotice('Records access is not confirmed. Check the saved settings before trying again.');
            } else {
                setNotice('Records access was not saved. Your invitation details are still here.');
                onPending(false);
            }
        } finally {
            inFlight.current = false;
            if (operation.belongs()) setBusy(false);
            operation.retire();
        }
    };

    const check = async () => {
        if (!held || locked || inFlight.current || !held.base.id) return;
        const change = held;
        const organizationId = held.base.id;
        inFlight.current = true;
        setBusy(true);
        const operation = scope.start();
        try {
            const answer = await operation.step(() => fetchOrganizationAsCaller(
                organizationId, undefined, organizationId, operation.transport,
            ));
            operation.admit();
            if (answer?.resourceType !== 'Organization' || answer.id !== change.base.id
                || compareVersions(answer, change.base) !== 1) {
                setNotice('Records access is still not confirmed. Check again in a moment.');
                return;
            }
            const saved = publish(answer, organizationId);
            setHeld(undefined);
            setChoice('');
            onPending(false);
            setNotice(getOrganizationRolePermissionProfile(saved, coordinator)?.permissions.records === change.level
                ? 'Records access saved.'
                : 'The saved settings differ from your choice. Review Records access before trying again.');
        } catch (error) {
            if (!isSaveRetired(error) && operation.belongs()) setNotice('Records access could not be checked. Your invitation details are still here.');
        } finally {
            inFlight.current = false;
            if (operation.belongs()) setBusy(false);
            operation.retire();
        }
    };

    return <section className="ak-stack mt-3" aria-label="Records access setup">
        <p>{accessible
            ? 'These roles can open Records requests.'
            : 'You chose the Records requests workspace. These roles need access to open it.'}</p>
        {isAdmin && coordinatorSelected ? <>
            <p>This changes Records requests access for everyone with this role: Medical Records Coordinator. Permission to release records is separate and will not change.</p>
            <label className="ak-label">Records requests access
                <select className="ak-field" value={choice} disabled={Boolean(locked || held)}
                    onChange={event => setChoice(event.target.value === 'view' || event.target.value === 'manage' ? event.target.value : '')}>
                    <option value="">Choose access</option>
                    <option value="view">View requests</option>
                    <option value="manage">Work records requests</option>
                </select>
            </label>
            <button type="button" className="btn btn-blue" disabled={Boolean(locked || held || !choice)} onClick={() => void save()}>
                Save Records access
            </button>
        </> : <p>{isAdmin
            ? 'Select the Medical Records Coordinator role to set its access here, or use Staff → Role permissions for another role.'
            : 'Ask a practice administrator to set Records requests access under Staff → Role permissions.'}</p>}
        {held && <button type="button" className="btn btn-blue-ghost" disabled={Boolean(locked)} onClick={() => void check()}>
            Check Records access
        </button>}
        {retired && <p role="status">Your sign-in changed. Reopen Add staff before changing Records access.</p>}
        {notice && <DismissibleAlert status={notice === 'Records access saved.' ? 'success' : 'warning'}>{notice}</DismissibleAlert>}
    </section>;
}
