import { useCallback, useEffect, useRef, useState } from 'react';
import { environment } from '../../environments/environment';
import { enterSandboxMode, reloadPage } from '../../environments/sandboxMode';
import { readDpopJkt } from '../../utils/dpopSession';
import { dpopKeyStore } from '../../utils/dpopKeyStore';
import { isStaffExperience } from '../../utils/mountContext';
import { useAuthServiceContext, useHttpService } from '../../services';
import { prepareSandbox, SandboxNotReadyError, NOT_READY_COPY, RESTORE_INCOMPLETE_COPY } from './prepareSandbox';
import { refusalCopy, restoreFromLive } from './sandboxLifecycle';
import { markLanding } from './SandboxLandingNotice';
import { agreementChanged, type SandboxAgreementCopy } from './sandboxAgreement';
import { storedSessionId } from '../../services/sessionEndedElsewhere';
import type { SaveTransport } from '../../utils/saveOperation';

export const RESTORE_STARTED_COPY = 'The restore from live has started. Enter again in a few minutes, once it finishes.';

export const ACK_NOT_RECORDED_COPY =
    'We could not record that you agreed, so Sandbox Mode did not open. Nothing has changed. Try again.';

export const SIGN_IN_AGAIN_COPY = 'Your sign-in could not be confirmed, so Sandbox Mode did not open. Sign in again and try again.';

export const AGREEMENT_CHANGED_COPY =
    'The Sandbox agreement has changed. Read the new version below and agree again to enter.';

export const canEnterSandbox = async (accessToken: string | null | undefined): Promise<boolean> => {
    const jkt = readDpopJkt(accessToken);
    if (jkt === undefined) return false;

    const thumbprint = await dpopKeyStore.currentThumbprint();
    return thumbprint === jkt;
};

export const SANDBOX_KEY_REFUSAL =
    'Sandbox Mode needs a browser that can keep a sign-in key. Allow site data and sign in again, or try another browser.';

// Both gates, for every door into the sandbox: `environment.sandboxAvailable` is fixed once at module
// load, and the live mount-context read stops a patient seeing a door even if that value were wrong.
export const sandboxOffered = (): boolean => environment.sandboxAvailable && isStaffExperience();

// The one entry path, shared by the header's mode menu and the dashboard's setup row so the key check
// cannot be skipped by whichever door somebody used. A practice the sandbox lacks is copied and applied before entry, and a
// failed preparation refuses and stays on live; `beforeEnter` runs only after it succeeds.
//
// ONE OWNER PER OPENING, SIGN-IN, VIEWER AND PRACTICE. Any change of those, even back to earlier values, starts a new
// owner: the sheet reads and is agreed to again, and the earlier owner's requests, outcomes and switch are retired. The
// sign-in is the shared session id, read from storage at every check, so a sign-out elsewhere is seen without a render.
export const useSandboxEntry = (beforeEnter?: (transport: SaveTransport) => Promise<void>) => {
    const { getValidToken, wpOrganization, currentUser } = useAuthServiceContext();
    const { get, post } = useHttpService();
    const [refusal, setRefusal] = useState<string | null>(null);
    const [pending, setPending] = useState(false);
    const [notice, setNotice] = useState<string | null>(null);

    const cancelledRef = useRef(false);
    const userRef = useRef(currentUser);
    userRef.current = currentUser;
    const ownerRef = useRef<{ session: string | null; user: unknown; viewer: string | undefined; practice: string | undefined; id: number }>(
        { session: storedSessionId(), user: currentUser, viewer: currentUser?.fhir?.id, practice: wpOrganization?.current?.id, id: 1 });
    const liveOwner = useCallback(() => {
        const practice = wpOrganization?.current?.id;
        const user = userRef.current;
        const viewer = user?.fhir?.id;
        const session = storedSessionId();
        const seen = ownerRef.current;
        if (seen.session !== session || seen.user !== user || seen.viewer !== viewer || seen.practice !== practice) {
            ownerRef.current = { session, user, viewer, practice, id: seen.id + 1 };
        }
        return ownerRef.current.id;
    }, [wpOrganization]);
    const owner = liveOwner();
    // The operation whose outcome the sheet shows; a newer one, or a new owner, retires it.
    const operationRef = useRef(0);
    const busyRef = useRef(false);
    // Reset on mount too: StrictMode replays mount effects, and a cleanup left true would refuse every entry.
    useEffect(() => {
        cancelledRef.current = false;
        return () => { cancelledRef.current = true; };
    }, []);
    useEffect(() => {
        operationRef.current += 1;
        busyRef.current = false;
        setPending(false);
        setRefusal(null);
        setNotice(null);
    }, [owner]);

    const begin = () => {
        const operation = ++operationRef.current;
        const admitted = owner;
        // Owner retirement alone: the onboarding door may unmount this sheet as part of a legitimate commit. No
        // session is no owner: nothing is admitted without a sign-in to bind it to.
        const ownerRetired = () => liveOwner() !== admitted || ownerRef.current.session === null;
        const retired = () => cancelledRef.current || ownerRetired() || operationRef.current !== operation;
        const admit = () => { if (retired()) throw new DOMException('The entry was retired.', 'AbortError'); };
        const owned = <T,>(send: () => Promise<T>) => { admit(); return send(); };
        const ownedPost = (url: string, body: unknown, options: Record<string, unknown> = {}) =>
            owned(() => post(url, body, { ...options, admit }));
        const ownedGet = (url: string, options: Record<string, unknown> = {}) =>
            owned(() => get(url, { ...options, admit }));
        const controller = new AbortController();
        const settle = () => { if (ownerRetired()) controller.abort(); };
        const ownerAdmit = () => { settle(); if (ownerRetired()) throw new DOMException('The entry was retired.', 'AbortError'); };
        // For the onboarding record: owned by the same entry, but it may remove this sheet, so only the owner is checked.
        const record: SaveTransport = { admit: ownerAdmit, signal: controller.signal };
        return { retired, ownerRetired, ownedPost, ownedGet, record };
    };

    // Agrees to exactly the copy on screen. Answers `changed` when the server holds other copy, so the sheet reads
    // it again and asks again; a retired entry sends, shows and opens nothing more.
    const enter = async (copy: SandboxAgreementCopy, copyOwner: number): Promise<'changed' | void> => {
        if (busyRef.current || copyOwner !== owner) return;
        if (storedSessionId() === null) {
            setRefusal(SIGN_IN_AGAIN_COPY);
            return;
        }
        busyRef.current = true;
        const { retired, ownerRetired, ownedPost, ownedGet, record } = begin();
        setPending(true);
        setRefusal(null);
        setNotice(null);
        try {
            const token = await getValidToken().catch(() => null);
            if (retired()) return;
            if (!(await canEnterSandbox(token))) {
                if (!retired()) setRefusal(SANDBOX_KEY_REFUSAL);
                return;
            }
            if (retired()) return;
            const organizationId = wpOrganization?.current?.id;
            if (!organizationId || !environment.sandboxFhirFoundationApi) {
                setRefusal(NOT_READY_COPY);
                return;
            }
            // EVERY ENTRY IS AGREED TO, AND THE AGREEMENT IS ON THE RECORD FIRST. Asked of the live practice,
            // where the person is when they choose to enter. A record that cannot be written is a refused
            // entry: an agreement nobody can show was given is not one.
            try {
                await ownedPost(`${environment.liveFhirFoundationApi}/sandbox-acknowledgement`, { version: copy.version, bodyHash: copy.bodyHash });
            } catch (error) {
                if (retired()) return;
                if (agreementChanged(error)) {
                    setRefusal(AGREEMENT_CHANGED_COPY);
                    return 'changed';
                }
                setRefusal(ACK_NOT_RECORDED_COPY);
                return;
            }
            if (retired()) return;
            const prepared = await prepareSandbox({
                post: ownedPost as never,
                get: ownedGet as never,
                liveFhirFoundationApi: environment.liveFhirFoundationApi,
                sandboxFhirFoundationApi: environment.sandboxFhirFoundationApi,
                organizationId,
            });
            if (retired()) return;
            // Recording the setup step is not a reason to refuse; a failed preparation is. Once it starts,
            // entry is committed: the record can hide the door that opened this sheet, so only the owner is
            // checked after it, never the sheet.
            await beforeEnter?.(record).catch(() => undefined);
            if (ownerRetired()) return;
            if (prepared === 'landing') markLanding(sessionStorage);
            enterSandboxMode(localStorage, reloadPage);
        } catch (error) {
            if (!retired()) setRefusal(error instanceof SandboxNotReadyError ? error.message : NOT_READY_COPY);
        } finally {
            if (!retired()) {
                busyRef.current = false;
                setPending(false);
            }
        }
    };

    // The way out of an incomplete Restore is to finish one; the server decides who may.
    const restore = async () => {
        const { retired, ownedPost } = begin();
        setPending(true);
        try {
            await restoreFromLive(ownedPost as never);
            if (retired()) return;
            setRefusal(null);
            setNotice(RESTORE_STARTED_COPY);
        } catch (error) {
            if (!retired()) setRefusal(refusalCopy(error));
        } finally {
            if (!retired()) setPending(false);
        }
    };

    return { enter, owner, pending, refusal, notice, restore, canRestore: refusal === RESTORE_INCOMPLETE_COPY };
};
