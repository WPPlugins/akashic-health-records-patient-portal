import { CodeableConcept } from 'fhir/r4';

interface FHIRCodeableConceptDisplayProps {
    code: CodeableConcept | CodeableConcept[] | undefined | null;
    className?: string;
    emptyText?: string;
    multiple?: boolean;
}

export const formatFhirCodeableConcept = (value: CodeableConcept | CodeableConcept[] | undefined | null): string => {
    if (!value) {
        return '';
    }

    if (Array.isArray(value)) {
        if (value.length === 0) {
            return '';
        }

        const texts = value
            .map(concept => conceptWords(concept))
            .filter(text => text);

        return texts.join(', ');
    }

    return conceptWords(value);
};

// A concept's own text, or else its first coding's readable name; never a bare code.
const conceptWords = (concept: CodeableConcept | undefined | null): string =>
    concept?.text?.trim() || getCodeableConceptDisplay(concept);

export const useFhirCodeableConcept = (
    value: CodeableConcept | CodeableConcept[] | undefined | null
): string => {
    return formatFhirCodeableConcept(value);
};

export const getCodeableConceptDisplay = (
    value: CodeableConcept | undefined | null
): string => {
    if (!value || !value.coding || value.coding.length === 0) {
        return '';
    }

    // The first readable name, wherever it sits: a coding with only a code says nothing a person can read.
    return value.coding.find(coding => coding.display?.trim())?.display?.trim() ?? '';
};

export const getCodeableConceptCode = (
    value: CodeableConcept | undefined | null
): string => {
    if (!value || !value.coding || value.coding.length === 0) {
        return '';
    }

    return value.coding[0].code ?? '';
};

export const FhirCodeableConceptDisplay: React.FC<FHIRCodeableConceptDisplayProps> = ({
                                                                                          code,
                                                                                          className,
                                                                                          emptyText = '',
                                                                                          multiple = false
                                                                                      }) => {
    if (!code || (Array.isArray(code) && code.length === 0)) {
        return <span className={className}>{emptyText || 'Not recorded'}</span>;
    }

    if (multiple && Array.isArray(code)) {
        return (
            <div className={className}>
                {code.map((concept, index) => {
                    const formattedConcept = formatFhirCodeableConcept(concept);
                    return (
                        <div
                            key={index}
                            style={{
                                marginBottom: index < code.length - 1 ? '4px' : '0'
                            }}
                        >
                            {formattedConcept || emptyText || '-'}
                        </div>
                    );
                })}
            </div>
        );
    }

    const formattedConcept = formatFhirCodeableConcept(code);
    return (
        <span className={className}>{formattedConcept || emptyText || '-'}</span>
    );
};
