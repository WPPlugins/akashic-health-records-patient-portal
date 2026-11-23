export const PUBLIC_FORM_URL_PARAMETER = 'https://akashichealthrecords.com/fhir/StructureDefinition/public-form-url-parameter';
export const QUESTIONNAIRE_HIDDEN_URL = 'http://hl7.org/fhir/StructureDefinition/questionnaire-hidden';

export const isUrlParameterName = (value: string): boolean => /^[A-Za-z0-9_.-]{1,64}$/.test(value);

export const isHiddenTextField = (item: {
    type?: string;
    hidden?: boolean;
    repeats?: boolean;
    answerOption?: unknown[];
}): boolean => item.hidden === true && (item.type === 'string' || item.type === 'text')
    && !item.repeats && !item.answerOption?.length;
