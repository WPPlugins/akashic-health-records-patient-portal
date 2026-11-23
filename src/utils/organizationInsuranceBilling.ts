import type { Organization } from 'fhir/r4';

const INSURANCE_BILLING_URL = 'https://akashichealthrecords.com/fhir/StructureDefinition/organization-insurance-billing';

export interface InsuranceBillingSettingsChange {
    taxId?: string;
    taxIdChangeId?: string;
    previousTaxIdChangeId?: string | null;
    taxonomy?: string;
}

export const readInsuranceBillingSettings = (organization?: Organization | null) => {
    const parts = organization?.extension?.find(({ url }) => url === INSURANCE_BILLING_URL)?.extension ?? [];
    const taxIdOnFile = parts.some(({ url, valueBase64Binary }) => url === 'tax-id-ciphertext' && Boolean(valueBase64Binary));
    return {
        taxonomy: parts.find(({ url }) => url === 'taxonomy')?.valueCode ?? '',
        taxIdChangeId: taxIdOnFile ? parts.find(({ url }) => url === 'tax-id-change-id')?.valueString : undefined,
        taxIdOnFile,
    };
};
