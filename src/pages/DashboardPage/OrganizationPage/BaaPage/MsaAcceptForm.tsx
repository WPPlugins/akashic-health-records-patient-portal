import React, { useId, useMemo, useRef, useState } from 'react';
import { useDirtyReport } from '../../../../hooks/useDirtyReport';
import { CheckboxControl } from '../../../../components/ui/checkbox-control';
import { TextControl } from '../../../../components/ui/text-control';
import { DismissibleAlert } from '../../../../components/ui/dismissible-alert';
import { Flex, FlexItem } from '../../../../components/ui/flex';
import { useAuthServiceContext } from '../../../../services/AuthService';
import { authSessionId } from '../../../../services/authStorage';
import { BAA_SIGNING_ATTESTATION, isMsaAcceptance, useBAAService } from '../../../../services/BAAService.tsx';
import { AgreementBlocks } from '../../../../components/FirstSignInGate/AgreementBlocks';
import { formatFhirHumanName } from '../../../../utils/fhirHumanName.tsx';
import { SaveRetiredError, isSaveRetired, isSaveTimedOut, useSaveScope } from '../../../../utils/saveOperation';
import { msaClosingLines, resolveMsaBlocks, type MsaPreview } from '../../../../utils/msaAgreement';
import type { BaaSignFormParts } from './BaaSignForm';
import { MSA_ACCEPTED_EVENT } from '../../../../hooks/useMsaOwnerEntry';
import { readHeldMsa as readHeld, writeHeldMsa as writeHeld } from '../../../../utils/msaRecovery';
import { LegacyHoldError } from '../../../../utils/stackScopedStorage';
import { MsaHeldForm } from './MsaRecovery';

interface MsaAcceptFormProps {
    preview: MsaPreview;
    /** Told once the acceptance is confirmed by the server, including one finished after a lost answer. */
    onAccepted: () => void;
    /** Re-reads what the owner reviews, after the server says the agreement or its details changed. */
    onRefresh: (notice?: string) => void;
    /** Where the page has the steps that supply the practice's details: goes to the first one still owed. */
    onAddDetails?: () => void;
    onDirtyChange?: (dirty: boolean) => void;
    children: (parts: BaaSignFormParts) => React.ReactNode;
}

const reasonOf = (error: unknown): string | undefined => {
    const body = (error as { body?: { reason?: unknown } } | null)?.body;
    return typeof body?.reason === 'string' ? body.reason : undefined;
};

const RECORDING = 'Your acceptance could not be confirmed yet. Press Accept again to finish the same acceptance.';

const MsaAcceptFormOpening = ({ preview: currentPreview, onAccepted, onRefresh, onAddDetails, onDirtyChange, children }: MsaAcceptFormProps) => {
    const { wpOrganization, currentUser, actingAsSessionRef } = useAuthServiceContext();
    const { acceptMsa } = useBAAService();
    const organizationId = wpOrganization.current?.id;
    const actorId = currentUser?.cognito?.sub;
    const scope = useSaveScope(organizationId);

    const [initial] = useState(() => organizationId && actorId ? readHeld(organizationId, actorId) : 'unavailable');
    const [held, setHeld] = useState(initial === 'unavailable' ? undefined : initial);
    const heldRef = useRef(held);
    const preview = held?.preview ?? currentPreview;
    const operationId = useRef(held?.request.operationId ?? crypto.randomUUID());
    const defaultSigner = currentUser?.fhir?.name?.[0] ? formatFhirHumanName(currentUser.fhir.name[0]) : '';
    const [signerName, setSignerName] = useState(held?.request.signerName ?? defaultSigner);
    const [signerTitle, setSignerTitle] = useState(held?.request.signerTitle ?? '');
    const acceptHintId = useId();
    const [checkedRead, setCheckedRead] = useState(false);
    const [checkedBind, setCheckedBind] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(held ? RECORDING : null);
    const [blocked, setBlocked] = useState(initial === 'unavailable');
    const missingDetails = [!preview.facts.orgName.trim() && 'name', !preview.facts.orgAddress.trim() && 'address', !preview.facts.orgPhone.trim() && 'phone']
        .filter(Boolean) as string[];
    const factsLoaded = missingDetails.length === 0;
    // Nothing typed here can be accepted until the details are saved, so leaving to add them discards nothing of use.
    useDirtyReport(factsLoaded && (Boolean(signerTitle.trim()) || checkedRead || checkedBind), onDirtyChange);

    const renew = () => {
        if (organizationId && actorId && !writeHeld(organizationId, actorId, undefined, operationId.current)) return false;
        heldRef.current = undefined;
        setHeld(undefined);
        operationId.current = crypto.randomUUID();
        return true;
    };

    const start = () => {
        const operation = scope.start();
        const session = authSessionId();
        const viewer = actingAsSessionRef.current;
        const belongs = () => operation.belongs() && wpOrganization.current?.id === organizationId
            && authSessionId() === session && actingAsSessionRef.current === viewer;
        const admit = () => {
            if (!belongs()) {
                operation.retire();
                throw new SaveRetiredError();
            }
            operation.admit();
        };
        return { operation, admit, belongs, transport: { admit, signal: operation.transport.signal } };
    };

    const facts = useMemo(() => ({ ...preview.facts, signerName, signerTitle, signDate: preview.signDate }),
        [preview, signerName, signerTitle]);
    const blocks = useMemo(() => resolveMsaBlocks(preview.blocks, facts), [preview.blocks, facts]);
    const nameMissing = !signerName.trim();
    const titleMissing = !signerTitle.trim();
    const attestationsMissing = !checkedRead || !checkedBind;
    const acceptDisabled = blocked || busy || !factsLoaded || nameMissing || titleMissing || attestationsMissing;
    const acceptHint = nameMissing && titleMissing ? 'Enter your name and title or role to accept the agreement.'
        : titleMissing ? 'Enter your title or role to accept the agreement.'
        : nameMissing ? 'Enter your name to accept the agreement.'
        : attestationsMissing ? 'Check both boxes to accept the agreement.' : undefined;
    const showAcceptHint = Boolean(acceptHint) && !blocked && !busy && factsLoaded;

    const handleAccept = async () => {
        if (!organizationId || !actorId || acceptDisabled) return;
        const { operation, admit, belongs, transport } = start();
        const practice = organizationId;
        const body = heldRef.current?.request ?? {
            operationId: operationId.current,
            signerName: signerName.trim(),
            signerTitle: signerTitle.trim(),
            documentVersion: preview.version,
            editionHash: preview.editionHash,
            signDate: preview.signDate,
            factsDigest: preview.factsDigest,
            signingAttestation: { statementVersion: BAA_SIGNING_ATTESTATION.version },
        };
        setBusy(true);
        setError(null);
        try {
            admit();
            const frozen = heldRef.current ?? { organizationId: practice, actorId, request: body, preview };
            if (!writeHeld(practice, actorId, frozen)) {
                const current = readHeld(practice, actorId);
                if (current && current !== 'unavailable') { heldRef.current = current; setHeld(current); }
                else setBlocked(true);
                setError(RECORDING);
                return;
            }
            heldRef.current = frozen;
            setHeld(frozen);
            const accepted = await operation.step(() => acceptMsa(body, transport, practice), true);
            admit();
            if (!isMsaAcceptance(accepted, body, practice)) throw new Error('Acceptance not checked');
            if (!writeHeld(practice, actorId, undefined, body.operationId)) throw new SaveRetiredError();
            window.dispatchEvent(new Event(MSA_ACCEPTED_EVENT));
            onAccepted();
        } catch (failure) {
            if (isSaveRetired(failure) || !belongs()) return;
            const reason = reasonOf(failure);
            if (isSaveTimedOut(failure) || reason === 'msa-unavailable') {
                setError(RECORDING);
            } else if (reason === 'msa-facts-changed' || reason === 'msa-stale-version') {
                if (!renew()) { operation.retire(); return; }
                setCheckedRead(false);
                setCheckedBind(false);
                const notice = reason === 'msa-stale-version'
                    ? 'A newer agreement was published while this was open. Read the current version, then accept again.'
                    : 'Your organization details or the date changed while this was open. Check them below, then accept again.';
                setError(notice);
                onRefresh(notice);
            } else if (reason === 'operation-mismatch') {
                setBlocked(true);
                setError('This acceptance reference holds other details. Contact Akashic support; its original reference has been kept.');
            } else if (reason === 'msa-copy-conflict') {
                setBlocked(true);
                setError('The signed copy could not be confirmed as reviewed. Contact Akashic support; its original reference has been kept.');
            } else if (failure instanceof LegacyHoldError) {
                setBlocked(true);
                setError(failure.message);
            } else {
                setError(heldRef.current ? RECORDING : 'This browser could not save your progress. Check that it allows site storage, then try again.');
            }
        } finally {
            if (belongs()) setBusy(false);
            operation.retire();
        }
    };

    if (held && !busy) return <MsaHeldForm held={held} onAccepted={onAccepted}>{children}</MsaHeldForm>;
    if (initial === 'unavailable') return <>{children({
        body: <p role="status">We could not check your earlier acceptance. Contact Akashic support before you accept again.</p>,
        actions: <button type="button" className="btn btn-blue-ghost" onClick={() => onRefresh()}>Check again</button>, wide: true,
    })}</>;

    const actions = (
        <Flex justify="end">
            {showAcceptHint && (
                <FlexItem>
                    <p id={acceptHintId} className="ak-field-help baa-sign__missing">{acceptHint}</p>
                </FlexItem>
            )}
            <FlexItem>
                <button
                    type="button"
                    className={'btn btn-green' + (busy ? ' btn-busy' : '')}
                    onClick={handleAccept}
                    disabled={acceptDisabled}
                    aria-describedby={showAcceptHint ? acceptHintId : undefined}
                >
                    Accept agreement
                </button>
            </FlexItem>
        </Flex>
    );

    const body = (
        <div className="flex flex-col gap-4">
            {error && (
                <DismissibleAlert status={error === RECORDING ? 'warning' : 'error'} onDismiss={() => setError(null)}>
                    {error}
                </DismissibleAlert>
            )}
            <div className="grid gap-4 sm:grid-cols-2">
                <TextControl label="Who is accepting" value={signerName} onChange={setSignerName} disabled={busy || Boolean(held)} />
                <TextControl label="Your title or role (required)" aria-required="true" value={signerTitle} onChange={setSignerTitle} disabled={busy || Boolean(held)} />
            </div>
            <div className="flex flex-col gap-2">
                <p className="block text-sm font-medium">{preview.title}</p>
                {!factsLoaded && (
                    <div role="status" className="text-sm">
                        This agreement needs your practice's {missingDetails.join(missingDetails.length > 2 ? ', ' : ' and ')} before you can accept it.{' '}
                        {onAddDetails && (
                            <button type="button" className="btn btn-blue" onClick={onAddDetails} disabled={busy}>
                                Add practice details
                            </button>
                        )}{' '}
                        <button type="button" className="btn btn-blue-ghost" onClick={() => onRefresh()} disabled={busy}>
                            Check practice details again
                        </button>
                    </div>
                )}
                <div className="baa-published max-h-[50vh] space-y-3 overflow-y-auto rounded border border-border bg-muted p-4 text-sm text-foreground">
                    <AgreementBlocks blocks={blocks} />
                    <div className="space-y-1 border-t border-border pt-3">
                        {msaClosingLines(facts).map((line) => <p key={line}>{line}</p>)}
                    </div>
                </div>
                <p className="text-sm text-ink-muted">
                    The organization details come from your practice profile. It is accepted only when you click below.
                </p>
            </div>
            <div className="flex flex-col gap-2">
                <CheckboxControl label="I have read and understood this agreement." checked={checkedRead} onChange={setCheckedRead} disabled={busy} />
                <CheckboxControl label={BAA_SIGNING_ATTESTATION.text} checked={checkedBind} onChange={setCheckedBind} disabled={busy} />
            </div>
        </div>
    );

    return <>{children({ body, actions, wide: true })}</>;
};

const MsaAcceptForm = (props: MsaAcceptFormProps) => {
    const { wpOrganization, currentUser, actingAsSessionRef } = useAuthServiceContext();
    const key = [wpOrganization.current?.id, currentUser?.cognito?.sub, currentUser?.fhir?.id, authSessionId(), actingAsSessionRef.current].join('|');
    return <MsaAcceptFormOpening key={key} {...props} />;
};

export default MsaAcceptForm;
