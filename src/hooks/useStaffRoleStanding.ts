import { useEffect, useState } from 'react';
import { useStaffRoleStandingService } from '../services/StaffRoleStandingService';
import type { RoleStandingRead } from '../utils/staff/staffSignInStanding';

// Four at a time: each read proves the person's roles on the server, as a sign-in does.
const AT_ONCE = 4;

/**
 * The role standing of each person named, read once per person while the page is open. Only whoever manages staff
 * asks (the route's own authority); a read that fails stays failed, and its row says sign-in is not checked.
 */
export const useStaffRoleStanding = (practitionerIds: readonly string[], enabled: boolean): Record<string, RoleStandingRead> => {
    const { readStanding } = useStaffRoleStandingService();
    const [reads, setReads] = useState<Record<string, RoleStandingRead>>({});
    const wanted = enabled ? [...new Set(practitionerIds)].sort().join('\n') : '';

    useEffect(() => {
        if (!wanted) return;
        const controller = new AbortController();
        // Anything still loading here was cut short by the run before this one, which has stopped it.
        const queue = wanted.split('\n').filter(id => !reads[id] || reads[id].state === 'loading');
        if (queue.length === 0) return;
        setReads(now => ({ ...now, ...Object.fromEntries(queue.map(id => [id, { state: 'loading' } as RoleStandingRead])) }));
        const next = async (): Promise<void> => {
            const id = queue.shift();
            if (!id || controller.signal.aborted) return;
            let read: RoleStandingRead;
            try { read = { state: 'read', answer: await readStanding(id, controller.signal) }; }
            catch { read = { state: 'failed' }; }
            if (controller.signal.aborted) return;
            setReads(now => ({ ...now, [id]: read }));
            return next();
        };
        void Promise.all(Array.from({ length: Math.min(AT_ONCE, queue.length) }, next));
        return () => {
            controller.abort();
            // A read cut short is asked again on the next run, not left loading.
            setReads(now => Object.fromEntries(Object.entries(now).filter(([, read]) => read.state !== 'loading')));
        };
        // `reads` is read only to skip people already asked; adding it would restart every read on each answer.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [wanted, readStanding]);

    return reads;
};
