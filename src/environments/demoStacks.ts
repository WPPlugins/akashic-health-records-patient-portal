// The public demo's settings per stack, by stack name. Unlisted means that stack offers no demo; production is
// never listed.

// The reviewed hosted origin each stack's public demo entrance opens. It serves demo visits only.
export const DEMO_APP_ORIGIN: Partial<Record<string, string>> = {
    staging: 'https://demo-app.staging.akashic.health',
};
// The exact origins that show the public demo landing; any other host, whatever its name, mounts the app.
export const DEMO_LANDING_ORIGINS: Partial<Record<string, string[]>> = {
    staging: ['https://demo.staging.akashic.health', 'https://demo.akashic.health'],
};
// The dedicated demo Cognito clients; without them no demo sign-in is attempted.
export const DEMO_COGNITO_CLIENTS: Partial<Record<string, { patient: string; staff: string }>> = {
    staging: { patient: '66ma5mnt0v34s4sd77cjr857nt', staff: '6fosvjnq3pro6b6iiac3dqer3s' },
};
// The demo widget's public Turnstile site key; without one the entry asks for no challenge and leases nothing.
export const DEMO_TURNSTILE_SITE_KEY: Partial<Record<string, string>> = {
    staging: '0x4AAAAAAEHRdM0DdTId2sjX',
};
