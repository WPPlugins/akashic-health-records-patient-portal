import { createContext, useContext, useLayoutEffect, useMemo, useRef } from 'react';
import { SaveRetiredError, type SaveTransport } from '../../../utils/saveOperation';
import type { VisitNoteLead } from './useVisitNoteLead';

export interface VisitNoteWriteAccess {
  allowed: boolean;
  state: VisitNoteLead['state'];
  retry(): void;
  admit(phase?: 'answer'): void;
}

const Context = createContext<VisitNoteWriteAccess | undefined>(undefined);
export const VisitNoteWriteAccessProvider = Context.Provider;
export const useVisitNoteWriteAccess = () => useContext(Context);

export function withVisitNoteTransport(transport: SaveTransport, access?: VisitNoteWriteAccess): SaveTransport {
  if (!access) return transport;
  return { ...transport, admit: (phase?: 'answer') => {
    transport.admit(phase);
    access.admit(phase);
  } };
}

interface Frame {
  owner: string;
  active: boolean;
  allowed: boolean;
  granted: boolean;
  retained: boolean;
}

export function useVisitNoteWriteBoundary(lead: VisitNoteLead, owner: string, clinicalMode: boolean) {
  const current = useRef<Frame>();
  const allowed = lead.state === 'ready' && lead.mayWriteClinical;
  if (!current.current || current.current.owner !== owner
    || (lead.state === 'ready' && !allowed && current.current.granted)) {
    if (current.current) current.current.active = false;
    current.current = { owner, active: false, allowed: false, granted: false, retained: false };
  }
  const frame = current.current;
  if (!allowed) frame.allowed = false;
  const visible = allowed || (clinicalMode && lead.state !== 'ready' && frame.retained);

  useLayoutEffect(() => {
    frame.active = true;
    frame.allowed = allowed;
    if (allowed) frame.granted = true;
    if (!clinicalMode || lead.state === 'ready') frame.retained = allowed && clinicalMode;
    return () => { frame.active = false; frame.allowed = false; };
  }, [frame, allowed, lead.state, clinicalMode]);

  const admit = useMemo(() => (phase?: 'answer') => {
    if (current.current !== frame || !frame.active) throw new SaveRetiredError();
    // An already-sent answer belongs to its opening even while a fresh lead read is pending.
    if (phase !== 'answer') {
      if (!frame.allowed) throw new Error('Wait while we check who can write this visit note.');
      lead.admitWrite();
    }
  }, [frame, lead.admitWrite]);
  const access = useMemo<VisitNoteWriteAccess>(() => ({ allowed, state: lead.state, retry: lead.reload, admit }),
    [allowed, lead.state, lead.reload, admit]);
  return { visible, access };
}
