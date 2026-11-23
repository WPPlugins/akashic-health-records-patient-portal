// Shared presence timings. Invariant (server-side): TTL(120) > stale(90) > heartbeat(45),
// so a live client is never falsely aged out between pings.
export const HEARTBEAT_SECONDS = 45;
export const PRESENCE_STALE_SECONDS = 90;
