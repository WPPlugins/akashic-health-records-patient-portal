import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { Heading } from '../../components/ui/heading';
import { InputControl } from '../../components/ui/input-control';
import { Button } from '../../components/ui/button';
import { DismissibleAlert } from '../../components/ui/dismissible-alert';
import PracticeDoorCard from '../LoginPage/PracticeDoorCard';
import { useOptionalAuthServiceContext } from '../../services/AuthService';
import {
    commitPhoneRecovery,
    requestPhoneRecovery,
    verifyPhoneRecovery,
    type PhoneRecoveryOutcome,
} from '../../services/phoneRecovery';

type Step = 'addresses' | 'phone-code' | 'email-code' | 'done';

const UNREACHABLE = 'We could not reach Akashic. Check your connection and try again.';

// For a patient who has lost their login email: prove the mobile they verified, then the new address.
export const PhoneRecoveryPage = () => {
    // The same door as sign-in; the route runs outside the org check, so the practice is whatever the
    // app already knows, and the card stands without a header when it knows none.
    const organization = useOptionalAuthServiceContext()?.wpOrganization.current;
    const [step, setStep] = useState<Step>('addresses');
    const [email, setEmail] = useState('');
    const [newEmail, setNewEmail] = useState('');
    const [code, setCode] = useState('');
    const [pendingChangeId, setPendingChangeId] = useState('');
    const [notice, setNotice] = useState('');
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);

    const run = async <T,>(call: () => Promise<PhoneRecoveryOutcome<T>>, onOk: (data: T) => void) => {
        setBusy(true);
        setError('');
        const outcome = await call();
        setBusy(false);
        if (outcome.kind === 'ok') onOk(outcome.data);
        else setError(outcome.kind === 'refused' ? outcome.message : UNREACHABLE);
    };

    const onSubmit = (event: FormEvent) => {
        event.preventDefault();
        if (busy) return;
        if (step === 'addresses') {
            void run(() => requestPhoneRecovery(email, newEmail), (data) => {
                setPendingChangeId(data.pendingChangeId);
                setNotice(data.message);
                setStep('phone-code');
            });
        } else if (step === 'phone-code') {
            void run(() => verifyPhoneRecovery(pendingChangeId, code), (data) => {
                setNotice(`We sent a code to ${data.maskedNewEmail}.`);
                setCode('');
                setStep('email-code');
            });
        } else if (step === 'email-code') {
            void run(() => commitPhoneRecovery(pendingChangeId, code), (data) => {
                setNotice(`Your sign-in email is now ${data.maskedNewEmail}.`);
                setStep('done');
            });
        }
    };

    if (step === 'done') {
        return (
            <PracticeDoorCard organization={organization} sub="Patient portal">
                <div className="space-y-3">
                    <DismissibleAlert status="success">{notice}</DismissibleAlert>
                    <Link to="/login">Sign in</Link>
                </div>
            </PracticeDoorCard>
        );
    }

    return (
        <PracticeDoorCard organization={organization} sub="Patient portal">
            <form onSubmit={onSubmit} noValidate className="space-y-3">
                <Heading level={2}>Recover your account with your phone</Heading>
                {step === 'addresses' && (
                    <p>If you lost access to the email you sign in with, a mobile you verified yourself can move your sign-in to a new address.</p>
                )}
                {notice && step !== 'addresses' && <p>{notice}</p>}
                {error && <DismissibleAlert status="error">{error}</DismissibleAlert>}
                {step === 'addresses' ? (
                    <>
                        <InputControl label="The email you signed in with" type="email" autoComplete="email" value={email} onChange={(value) => setEmail(value ?? '')} />
                        <InputControl label="Your new email" type="email" value={newEmail} onChange={(value) => setNewEmail(value ?? '')} />
                    </>
                ) : (
                    <InputControl
                        label={step === 'phone-code' ? 'The code we texted you' : 'The code we emailed to your new address'}
                        inputMode="numeric"
                        autoComplete="one-time-code"
                        value={code}
                        onChange={(value) => setCode(value ?? '')}
                    />
                )}
                <div className="flex items-center justify-between">
                    <Link to="/login">Back to sign in</Link>
                    <Button type="submit" disabled={busy}>{step === 'addresses' ? 'Text me a code' : 'Continue'}</Button>
                </div>
            </form>
        </PracticeDoorCard>
    );
};

export default PhoneRecoveryPage;
