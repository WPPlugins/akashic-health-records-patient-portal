import type { Coverage, Reference } from 'fhir/r4';
import { isNoPayerType } from './coverageKind';

export const CLAIM_MD_PAYER_ID_SYSTEM = 'https://akashichealthrecords.com/fhir/NamingSystem/claim-md-payer-id';
const CLAIM_MD_PAYER_ID_URL = 'https://akashichealthrecords.com/fhir/StructureDefinition/claim-md-payer-id';
export const isClaimMdPayerId = (id: string): boolean => /^[A-Za-z0-9]{1,15}$/.test(id);

const hasLegacyClaimMdId = (payor: Reference) => payor.identifier?.system === CLAIM_MD_PAYER_ID_SYSTEM;
const isClaimMdExtension = (extension: { url: string }) => extension.url === CLAIM_MD_PAYER_ID_URL;
const claimMdEntries = (payor: Reference) => (payor.extension ?? []).filter(isClaimMdExtension);
const claimMdExtension = (value: string) => ({
    url: CLAIM_MD_PAYER_ID_URL, valueIdentifier: { system: CLAIM_MD_PAYER_ID_SYSTEM, value },
});

export function readClaimMdPayerId(coverage: { payor?: Reference[]; type?: Coverage['type'] }): string {
    const payors = coverage.payor ?? [];
    if (coverage.type?.coding?.some(coding => isNoPayerType(coding.code))) return '';
    const [primary, ...others] = payors;
    if (!primary || others.some(payor => hasLegacyClaimMdId(payor) || claimMdEntries(payor).length)) return '';
    const [entry, ...duplicates] = claimMdEntries(primary);
    if (duplicates.length || (entry && hasLegacyClaimMdId(primary))) return '';
    const identifier = entry ? entry.valueIdentifier : primary.identifier;
    const id = identifier?.system === CLAIM_MD_PAYER_ID_SYSTEM ? identifier.value?.trim() ?? '' : '';
    return isClaimMdPayerId(id) ? id : '';
}

export function keepLegacyClaimMdIdWithInsurer(payor: Reference): Reference {
    if (!hasLegacyClaimMdId(payor) || claimMdEntries(payor).length) return payor;
    const id = payor.identifier?.value?.trim() ?? '';
    if (!isClaimMdPayerId(id)) return payor;
    return { ...payor, extension: [...(payor.extension ?? []), claimMdExtension(id)] };
}

export function writeClaimMdPayerId(payors: Reference[], id: string): Reference[] {
    return payors.map((payor, index) => {
        const updated = { ...payor };
        if (hasLegacyClaimMdId(payor)) delete updated.identifier;
        const extensions = (payor.extension ?? []).filter(extension => !isClaimMdExtension(extension));
        if (index === 0 && id) extensions.push(claimMdExtension(id));
        if (extensions.length) updated.extension = extensions;
        else delete updated.extension;
        return updated;
    }).filter(payor => payor.reference || payor.display || payor.identifier || payor.extension?.length);
}
