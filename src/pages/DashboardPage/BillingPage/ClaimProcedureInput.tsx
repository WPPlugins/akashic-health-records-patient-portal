import { useId } from 'react';
import { Input } from '../../../components/ui/input';
import { CPT_SYSTEM, HCPCS_SYSTEM, type ProcedureSystem } from '../../../utils/claimProcedure';

export function ClaimProcedureInput({ system, code, onSystem, onCode }: {
    system: ProcedureSystem;
    code: string;
    onSystem: (value: ProcedureSystem) => void;
    onCode: (value: string) => void;
}) {
    const codeId = useId();
    return (
        <div className="grid gap-3 sm:grid-cols-2">
            <label className="space-y-1">
                <span className="ak-label">Procedure code type</span>
                <select className="ak-input w-full" value={system}
                    onChange={event => onSystem(event.target.value === HCPCS_SYSTEM ? HCPCS_SYSTEM : CPT_SYSTEM)}>
                    <option value={CPT_SYSTEM}>CPT code</option>
                    <option value={HCPCS_SYSTEM}>HCPCS Level II code</option>
                </select>
            </label>
            <label className="space-y-1" htmlFor={codeId}>
                <span className="ak-label">Procedure code ({system === HCPCS_SYSTEM ? 'HCPCS Level II' : 'CPT'})</span>
                <Input id={codeId} value={code} maxLength={5} autoCapitalize="characters" spellCheck={false}
                    onChange={event => onCode(event.target.value)} />
            </label>
        </div>
    );
}
