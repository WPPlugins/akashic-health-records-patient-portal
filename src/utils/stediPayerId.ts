import type { Reference } from 'fhir/r4';
import { keepLegacyClaimMdIdWithInsurer } from './claimMdPayerId';

export const STEDI_PAYER_ID_SYSTEM = 'https://akashichealthrecords.com/fhir/NamingSystem/stedi-payer-id';
export const STEDI_PAYER_NETWORK = 'https://www.stedi.com/payers';

export const normalizeStediPayerId = (value: string): string => value.trim().toUpperCase();
export const isStediPayerId = (value: string): boolean => /^[A-Z]{5}$/.test(value);

const hasStediIdentifier = (payor: Reference) => payor.identifier?.system === STEDI_PAYER_ID_SYSTEM;

export const keepsSavedStediPayer = (payer: Reference | undefined, id: string): boolean => {
    const savedId = payer?.identifier?.value;
    return Boolean(payer && isStediPayerId(id) && hasStediIdentifier(payer)
        && typeof savedId === 'string' && normalizeStediPayerId(savedId) === id);
};

export const matchingSavedStediPayers = (payors: Reference[] | undefined, id: string): Reference[] =>
    (payors ?? []).filter(payor => keepsSavedStediPayer(payor, id));

export function readCoveragePayerDraft(storedPayors?: Reference[]) {
    const payors = Array.isArray(storedPayors) ? storedPayors : [];
    const matches = payors.filter(hasStediIdentifier);
    const selected = matches.length === 1 ? matches[0] : undefined;
    const value = selected?.identifier?.value ?? '';
    const stediPayerId = isStediPayerId(value) ? value : '';
    // Keep the identifier with its own insurer. On the next write it becomes the first payor.
    const savedPayors = selected && stediPayerId ? [selected, ...payors.filter((payor) => payor !== selected)] : payors;
    return { savedPayors, stediPayerId, stediPayerConflict: matches.length > 0 && !stediPayerId };
}

export const withoutStediIdentifier = (payor: Reference): Reference => {
    if (!hasStediIdentifier(payor)) return payor;
    const { identifier: _discarded, ...rest } = payor;
    return rest;
};

export function writeCoveragePayors(
    name: string, stediPayerId: string, savedPayors: Reference[] = [], resolvingConflict = false,
): Reference[] {
    if (resolvingConflict) {
        const chosen = matchingSavedStediPayers(savedPayors, stediPayerId);
        if (chosen.length > 1) {
            throw new Error('This Stedi payer ID belongs to more than one saved insurer. Clear the saved IDs and enter the verified insurer and ID.');
        }
        const [selected] = chosen;
        if (selected) {
            const insurer = {
                ...selected,
                identifier: { ...selected.identifier, system: STEDI_PAYER_ID_SYSTEM, value: stediPayerId },
            };
            return [insurer, ...otherInsurers(savedPayors.filter(payor => payor !== selected))];
        }
    }

    const display = name.trim();
    const [primary = {}, ...others] = savedPayors;
    if (!display && !keepsSavedStediPayer(primary, stediPayerId)) return [];
    const sameInsurer = primary.display?.trim() === display;
    const savedPrimary = sameInsurer
        ? withoutStediIdentifier(stediPayerId ? keepLegacyClaimMdIdWithInsurer(primary) : primary)
        : {};
    const savedIdentifier = sameInsurer && keepsSavedStediPayer(primary, stediPayerId) ? primary.identifier : undefined;
    const insurer: Reference = display ? {
        ...savedPrimary, display,
        ...(stediPayerId && { identifier: { ...savedIdentifier, system: STEDI_PAYER_ID_SYSTEM, value: stediPayerId } }),
    } : primary;
    return [insurer, ...otherInsurers(others)];
}

const otherInsurers = (payors: Reference[]) => payors.map(withoutStediIdentifier)
    .filter(payor => payor.reference || payor.display || payor.identifier);
