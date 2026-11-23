import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Heading } from '../../components/ui/heading';
import { InputControl } from '../../components/ui/input-control';
import { Button } from '../../components/ui/button';
import { DismissibleAlert } from '../../components/ui/dismissible-alert';
import { requestNeutralAccount, type NeutralAccountOutcome } from '../../services/neutralAccountRequest';
import { rememberRequestedSignupEmail } from '../../utils/verifiedEmailHandoff';

// Creating an account on the org-less patient portal: an email and a name, no practice involved.
export const NeutralSignupPage = () => {
    const navigate = useNavigate();
    const mounted = useRef(false);
    useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
    const [email, setEmail] = useState('');
    const [firstname, setFirstname] = useState('');
    const [lastname, setLastname] = useState('');
    // The age-gated features read this from the record, so the account is not made without it.
    const [birthdate, setBirthdate] = useState('');
    const [submitting, setSubmitting] = useState(false);
    const [outcome, setOutcome] = useState<NeutralAccountOutcome | null>(null);

    const birthdateInFuture = birthdate !== '' && birthdate > new Date().toISOString().slice(0, 10);
    const canSubmit = email.trim() !== '' && firstname.trim() !== '' && lastname.trim() !== ''
        && birthdate !== '' && !birthdateInFuture && !submitting;

    const onSubmit = async (event: FormEvent) => {
        event.preventDefault();
        if (!canSubmit) return;
        setSubmitting(true);
        setOutcome(null);
        const requestedEmail = email.trim();
        const result = await requestNeutralAccount({ email: requestedEmail, firstname, lastname, birthdate });
        if (!mounted.current) return;
        if (result.outcome === 'accepted') {
            // Acceptance is opaque; the existing sign-in handoff requests a code without claiming an account exists.
            rememberRequestedSignupEmail(requestedEmail);
            navigate('/login', { replace: true });
            return;
        }
        setOutcome(result);
        setSubmitting(false);
    };

    return (
        <form onSubmit={onSubmit} noValidate className="p-8 max-w-lg mx-auto space-y-3">
            <Heading level={2}>Create your Akashic account</Heading>
            <p>Your account is free. Your record belongs to you, and you can add practices later. To sign in, we’ll email you a one-time code.</p>
            {outcome?.outcome === 'refused' && <DismissibleAlert status="error">{outcome.message}</DismissibleAlert>}
            {outcome?.outcome === 'unreachable' && (
                <DismissibleAlert status="error">We could not reach Akashic. Check your connection and try again.</DismissibleAlert>
            )}
            <InputControl label="Email" type="email" autoComplete="email" value={email} disabled={submitting} onChange={(value) => setEmail(value ?? '')} />
            <InputControl label="First name" autoComplete="given-name" value={firstname} disabled={submitting} onChange={(value) => setFirstname(value ?? '')} />
            <InputControl label="Last name" autoComplete="family-name" value={lastname} disabled={submitting} onChange={(value) => setLastname(value ?? '')} />
            <InputControl label="Date of birth" type="date" autoComplete="bday" value={birthdate} disabled={submitting} onChange={(value) => setBirthdate(value ?? '')} />
            <p className="text-sm text-muted-foreground">We use your date of birth to help match your records and show features meant for your age.</p>
            {birthdateInFuture && <p className="text-sm text-destructive">Date of birth cannot be in the future.</p>}
            <div className="flex items-center justify-between">
                <Link to="/login">I already have an account</Link>
                <Button type="submit" disabled={!canSubmit}>{submitting ? 'Creating...' : 'Create account'}</Button>
            </div>
        </form>
    );
};

export default NeutralSignupPage;
