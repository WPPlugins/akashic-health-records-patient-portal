import { useTenant } from '../../services/TenantService.tsx';

// Sandbox sends no email or text (outbound is suppressed server-side), so screens that would send one say so.
export const SANDBOX_NO_SEND = 'In Sandbox, no email or text is sent.';
export const useInSandbox = (): boolean => useTenant().kind === 'sandbox';
