import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { useAuthServiceContext } from '../../services/AuthService';
import { useOrgAuthorizationServiceContext, type OrgAuthorizationAgreement } from '../../services/OrgAuthorizationService';
import { useProxyMayAnswerAgreements, isAgreementAuthorityLost } from '../../hooks/useProxyMayAnswerAgreements';
import { useFirstSignInGateStatus } from '../FirstSignInGate/firstSignInGateStatus';
import { answerEligibilityOf } from '../../utils/proxyFormAuthority';
import { isSaveRetired } from '../../utils/saveOperation';
import { agreementOwner, renderedViewer } from './agreementOwner';
import { announceAgreementRecorded } from './agreementRecorded';
import { ORG_AGREEMENT_ORDER, answerFromStatus, orgAgreementName, type OrgAgreementState } from './orgAgreements';
import { formatFhirHumanName } from '../../utils/fhirHumanName';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '../ui/dialog';
import AgreementDocumentDialog from './AgreementDocumentDialog';
import type { ConsentInstrumentId } from '../../config/consentInstruments';

type Practice = { id: string; name: string };

/** Reviews the named practice with this origin's patient session; no other portal session is opened. */
export const ReviewPracticeAgreements = ({ practice, onClose }: { practice: Practice; onClose?: () => void }) => {
    const { currentUser, actingAs } = useAuthServiceContext();
    const gate = useFirstSignInGateStatus();
    const [openedFor, setOpenedFor] = useState<string>();
    const mayReviewHere = gate === 'clear' && !actingAs && currentUser?.fhir?.resourceType === 'Patient';
    const owner = agreementOwner(renderedViewer(currentUser), practice.id, actingAs);
    useEffect(() => setOpenedFor(undefined), [owner]);
    return <>
        <button type="button" className="btn btn-green" disabled={!mayReviewHere} onClick={() => setOpenedFor(owner)}>Review agreements</button>
        {!mayReviewHere && <p className="text-sm mt-2">The patient needs to review these agreements while signed in as themselves.</p>}
        {openedFor === owner && mayReviewHere && <PracticeAgreementReview key={owner} practice={practice} onClose={() => { setOpenedFor(undefined); onClose?.(); }} />}
    </>;
};

const PracticeAgreementReview = ({ practice, onClose }: { practice: Practice; onClose: () => void }) => {
    const { currentUser } = useAuthServiceContext();
    const { getConsentStatuses, getAgreement, agree } = useOrgAuthorizationServiceContext();
    const { limitation, readEligibility, begin, renew } = useProxyMayAnswerAgreements('', '', {
        scope: 'patient-review:' + practice.id,
        read: transport => getConsentStatuses(undefined, practice.id, transport),
    });
    const [agreements, setAgreements] = useState<OrgAgreementState[] | null>(null);
    const [error, setError] = useState<string>();
    const [attempt, setAttempt] = useState(0);
    const [selected, setSelected] = useState<ConsentInstrumentId>();
    const [document, setDocument] = useState<OrgAuthorizationAgreement>();
    const [documentError, setDocumentError] = useState<string>();
    const [busy, setBusy] = useState(false);
    const [blockedDocument, setBlockedDocument] = useState(false);
    const heldAnswers = useRef(new Set<ConsentInstrumentId>());
    const documentRead = useRef<ReturnType<typeof begin>>();
    const who = currentUser?.fhir?.resourceType === 'Patient'
        ? formatFhirHumanName(currentUser.fhir.name, { emptyText: 'you' }) : 'you';

    useEffect(() => {
        const read = readEligibility();
        setAgreements(null); setError(undefined);
        getConsentStatuses(undefined, practice.id, read.transport).then(statuses => {
            if (!read.publish(answerEligibilityOf(statuses))) return;
            setAgreements(ORG_AGREEMENT_ORDER.map<OrgAgreementState>(instrument => {
                const answer = answerFromStatus(statuses.instruments[instrument] ?? 'none');
                return { instrument, answer: answer === 'outstanding' && heldAnswers.current.has(instrument) ? 'agreed' : answer };
            }));
        }).catch(() => {
            if (read.publish({ status: 'unavailable' })) setError('We could not load this practice’s agreements. Try again.');
        });
    }, [practice.id, getConsentStatuses, readEligibility, attempt]);

    const closeDocument = () => {
        renew(); documentRead.current = undefined;
        setSelected(undefined); setDocument(undefined); setDocumentError(undefined); setBusy(false);
        setBlockedDocument(false); setAttempt(value => value + 1);
    };
    const readDocument = async (instrument: ConsentInstrumentId) => {
        renew();
        const reading = begin(); documentRead.current = reading;
        setSelected(instrument); setDocument(undefined); setDocumentError(undefined); setBusy(false);
        setBlockedDocument(false);
        try {
            const result = await reading.step(() => getAgreement(practice.id, instrument, reading.transport));
            if (reading.belongs()) setDocument(result);
        } catch (failure) {
            if (!isSaveRetired(failure) && reading.belongs()) setDocumentError('We could not load this document. Close it and try again.');
        }
    };
    const affirm = async () => {
        if (!selected || !document || !documentRead.current?.belongs()) return;
        const instrument = selected;
        const operation = begin(); setBusy(true); setDocumentError(undefined);
        try {
            await operation.admitSend();
            const answer = await operation.step(() => agree({ captureMethod: 'portal-pending', agreedVersion: document.version, instrument }, practice.id, operation.transport), true);
            if (!operation.belongs()) return;
            if (answer.status !== 'active') {
                setBlockedDocument(true);
                setDocumentError('Your agreement could not be confirmed. Close this document and check again before retrying.');
                return;
            }
            heldAnswers.current.add(instrument);
            announceAgreementRecorded(instrument, agreementOwner(renderedViewer(currentUser), practice.id, undefined));
            setAgreements(previous => previous?.map<OrgAgreementState>(row => row.instrument === instrument ? { ...row, answer: 'agreed' } : row) ?? null);
            toast.success(`${orgAgreementName(instrument)} recorded for ${practice.name}.`);
            closeDocument();
        } catch (failure) {
            if (isSaveRetired(failure) || !operation.belongs()) return;
            setBlockedDocument(true);
            setDocumentError(isAgreementAuthorityLost(failure)
                ? 'You cannot answer this agreement here. Contact the practice for help.'
                : 'We could not confirm your answer. Close this document and check again before retrying.');
        } finally {
            if (operation.belongs()) setBusy(false);
        }
    };
    const allAgreed = agreements?.every(row => row.answer === 'agreed');
    const alreadyAgreed = agreements?.find(row => row.instrument === selected)?.answer === 'agreed';
    return <>
        <Dialog open onOpenChange={value => { if (!value) onClose(); }}>
            <DialogContent className="sm:max-w-lg">
                <DialogHeader>
                    <DialogTitle>{practice.name}: agreements</DialogTitle>
                    <DialogDescription>Reviewing for {who}, using the account signed in on this site.</DialogDescription>
                </DialogHeader>
                {!agreements && !error && <p role="status">Loading agreements…</p>}
                {error && <div role="alert"><p>{error}</p><button type="button" className="btn btn-blue" onClick={() => setAttempt(value => value + 1)}>Try again</button></div>}
                {limitation && <p role="status">{limitation}</p>}
                {agreements && <ul className="space-y-3">{agreements.map(row => <li key={row.instrument}>
                    <span className="block">{orgAgreementName(row.instrument)}{row.answer === 'agreed' ? ' — recorded' : ''}</span>
                    <button type="button" className="btn btn-blue-ghost" onClick={() => { void readDocument(row.instrument); }}>Read document</button>
                </li>)}</ul>}
                {allAgreed && <p role="status">All three agreements are recorded for {practice.name}.</p>}
                {!allAgreed && <p className="text-sm">You can close this review without answering the remaining documents. Recorded answers stay saved.</p>}
                <button type="button" className="btn btn-blue" onClick={onClose}>{allAgreed ? 'Done' : 'Close'}</button>
            </DialogContent>
        </Dialog>
        {selected && <AgreementDocumentDialog open instrument={selected} organizationName={practice.name}
            text={document?.text ?? null} version={document?.version} loadError={documentError ?? null}
            busy={busy} limitation={blockedDocument ? 'Close this document and check the current status before trying again.' : alreadyAgreed ? 'This agreement is already recorded.' : limitation}
            onAgree={() => { void affirm(); }} onClose={closeDocument} />}
    </>;
};
