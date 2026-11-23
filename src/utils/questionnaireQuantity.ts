import type { Coding, Quantity } from 'fhir/r4';

export const recordedQuantityUnit = (quantity?: Quantity) =>
    quantity?.code?.trim() || quantity?.unit?.trim() || '';

export const questionnaireQuantityUnits = (item: { unit: Coding | null; unitOption?: (Coding | undefined)[] }) => {
    const withCode = (option: Coding | undefined | null): option is Coding & { code: string } =>
        Boolean(option?.code?.trim());
    const options = (item.unitOption ?? []).filter(withCode);
    return options.length ? options : withCode(item.unit) ? [item.unit] : [];
};
