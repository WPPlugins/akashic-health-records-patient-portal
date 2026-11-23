import { environment } from '../../environments/environment';
import { leaveSandboxMode, reloadPage } from '../../environments/sandboxMode';
import { authSessionId } from '../../services/authStorage';
import { viewerEpoch, writeThroughViewer } from '../../utils/writeThroughHold';

export const SANDBOX_DISABLED_NOTICE_KEY = 'akashic-sandbox-disabled-notice';
export const SANDBOX_DISABLED_NOTICE = 'Your administrator turned Sandbox Mode off. You’re back in your live practice.';
export const captureSandboxRequest = () => ({ session: authSessionId(), epoch: viewerEpoch(), viewer: writeThroughViewer() });
export function sandboxRequestNamesOwner(owner: ReturnType<typeof captureSandboxRequest>, headers?: HeadersInit): boolean {
    // AuthService.viewerScope writes person|acted-for link|practice. A request prepared for a previous
    // practice must not turn off the new practice, even if the credential did not change in between.
    const parts = owner.viewer?.split('|');
    return parts?.length === 3 && !!parts[2] && new Headers(headers).get('X-Organization-ID') === parts[2];
}
export function sandboxRequestStillOwned(then: ReturnType<typeof captureSandboxRequest>, now = captureSandboxRequest()): boolean {
    return !!then.session && !!then.viewer && then.session === now.session && then.epoch === now.epoch && then.viewer === now.viewer;
}
let leaving = false;
export function noteSandboxDisabled(response: Response, owner: ReturnType<typeof captureSandboxRequest>): void {
    if (leaving || !environment.inSandboxMode || response.status !== 403 ||
        response.headers.get('X-Akashic-Sandbox-Disabled') !== 'true' || !sandboxRequestStillOwned(owner)) return;
    leaving = true;
    try { sessionStorage.setItem(SANDBOX_DISABLED_NOTICE_KEY, JSON.stringify(owner)); } catch { /* The exit still works. */ }
    leaveSandboxMode(localStorage, reloadPage);
}
export function takeSandboxDisabledNotice(): string | null {
    if (environment.inSandboxMode) return null;
    try {
        const kept = sessionStorage.getItem(SANDBOX_DISABLED_NOTICE_KEY);
        if (!kept) return null;
        const owner = JSON.parse(kept);
        // The canonical viewer is rebuilt after reload; keep the notice until that point.
        if (!writeThroughViewer()) return null;
        sessionStorage.removeItem(SANDBOX_DISABLED_NOTICE_KEY);
        return owner.session === authSessionId() && owner.viewer === writeThroughViewer() ? SANDBOX_DISABLED_NOTICE : null;
    } catch { return null; }
}
