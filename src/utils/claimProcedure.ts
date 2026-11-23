export const CPT_SYSTEM = 'http://www.ama-assn.org/go/cpt';
export const HCPCS_SYSTEM = 'http://www.cms.gov/Medicare/Coding/HCPCSReleaseCodeSets';
export const FEE_PROCEDURE_URL = 'https://akashichealthrecords.com/fhir/StructureDefinition/fee-claim-procedure';

export type ProcedureSystem = typeof CPT_SYSTEM | typeof HCPCS_SYSTEM;
export type ClaimProcedure = { system: ProcedureSystem; code: string };

export function claimProcedure(system: string | undefined, rawCode: string | undefined): ClaimProcedure | undefined {
    const code = rawCode?.trim().toUpperCase();
    if (!code) return undefined;
    if (system === CPT_SYSTEM && /^(?:[0-9]{5}|[0-9]{4}[A-Z])$/.test(code)) return { system, code };
    if (system === HCPCS_SYSTEM && /^[A-Z][0-9]{4}$/.test(code)) return { system, code };
}
