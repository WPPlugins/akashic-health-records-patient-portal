import { useEffect, useState } from 'react';
import { onViewerChange } from '../../utils/writeThroughHold';
import { takeSandboxDisabledNotice } from './sandboxAccessRevoked';

export function SandboxDisabledNotice() {
    const [notice, setNotice] = useState<string | null>(null);
    useEffect(() => {
        const read = () => setNotice(takeSandboxDisabledNotice());
        read();
        return onViewerChange(read);
    }, []);
    return notice ? <div role="status" className="sbx-banner">{notice}</div> : null;
}
