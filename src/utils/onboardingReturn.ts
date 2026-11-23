// Bridges the "fill a role" flow across a hop into a canonical staff page: the launcher stashes where
// to return + which onboarding task is in progress; the dashboard-level banner reads it to offer
// " Back to setup". sessionStorage (per-tab, cleared on tab close), mirroring the akashere_setup_token bridge.
const ONBOARDING_RETURN_KEY = 'akashere_onboarding_return';

export type OnboardingReturn = {
  returnTo: string;
  task: string;
};

export const setOnboardingReturn = (ctx: OnboardingReturn): void => {
  try {
    window.sessionStorage.setItem(ONBOARDING_RETURN_KEY, JSON.stringify(ctx));
  } catch {
    // sessionStorage unavailable (private mode / disabled) — non-fatal; the flow still works, just no banner.
  }
};

export const getOnboardingReturn = (): OnboardingReturn | null => {
  try {
    const raw = window.sessionStorage.getItem(ONBOARDING_RETURN_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<OnboardingReturn>;
    if (typeof parsed?.returnTo === 'string' && typeof parsed?.task === 'string') {
      return { returnTo: parsed.returnTo, task: parsed.task };
    }
    return null;
  } catch {
    return null;
  }
};

export const clearOnboardingReturn = (): void => {
  try {
    window.sessionStorage.removeItem(ONBOARDING_RETURN_KEY);
  } catch {
    // ignore
  }
};
