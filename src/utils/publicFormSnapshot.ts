import { Questionnaire, QuestionnaireItem } from 'fhir/r4';
import { COLUMN_GRID, COLUMN_SPAN_EXTENSION_URL, normalizeColumnSpan } from './questionnaireLayout';
import { EMAIL_ADDRESS_REGEX, REGEX_EXTENSION_URL } from './questionnaireEmailField';
import { isHiddenTextField, isUrlParameterName, PUBLIC_FORM_URL_PARAMETER, QUESTIONNAIRE_HIDDEN_URL } from './publicFormUrlField';

// The published snapshot carries only the data the public renderer and submission route use.
export interface PublicFormItem {
    linkId: string;
    text?: string;
    type: string;
    required?: boolean;
    columnSpan?: number;
    inputKind?: 'email';
    hidden?: true;
    urlParameter?: string;
    startingAnswer?: string;
    answerOption?: any[];
    enableWhen?: any[];
    item?: PublicFormItem[];
}

// Mirrors the `_help` synthetic-child filter used elsewhere (see
// QuestionnaireService.tsx's `transformFromFhirQuestionnaireItem`): help-text display items are
// synthesized server/client-side as a child with linkId `${parent.linkId}_help` and are not
// real authored questions, so they're excluded from the public snapshot.
const isHelpChild = (parentLinkId: string, childLinkId: string): boolean =>
    childLinkId === `${parentLinkId}_help`;

const buildPublicFormItem = (item: QuestionnaireItem): PublicFormItem => {
    const children = (item.item ?? []).filter((childItem) => !isHelpChild(item.linkId, childItem.linkId));
    const columnSpan = normalizeColumnSpan(
        item.extension?.find((extension) => extension.url === COLUMN_SPAN_EXTENSION_URL)?.valueInteger
    );

    const isEmail = item.type === 'string'
        && item.extension?.some((extension) => extension.url === REGEX_EXTENSION_URL && extension.valueString === EMAIL_ADDRESS_REGEX);
    const hidden = isHiddenTextField({
        ...item,
        hidden: item.extension?.some((extension) => extension.url === QUESTIONNAIRE_HIDDEN_URL && extension.valueBoolean === true),
    });
    const parameter = hidden ? item.extension?.find((extension) => extension.url === PUBLIC_FORM_URL_PARAMETER)?.valueString : undefined;
    const startingAnswer = hidden ? item.initial?.[0]?.valueString : undefined;

    return {
        linkId: item.linkId,
        ...(item.text !== undefined && { text: item.text }),
        type: item.type,
        ...(item.required !== undefined && { required: item.required }),
        // Full width is the renderer's default, so only a non-default span is worth the bytes.
        ...(columnSpan !== COLUMN_GRID && { columnSpan }),
        ...(isEmail && !hidden && { inputKind: 'email' as const }),
        ...(hidden && { hidden: true as const }),
        ...(parameter && isUrlParameterName(parameter) && { urlParameter: parameter }),
        ...(startingAnswer !== undefined && { startingAnswer }),
        ...(item.answerOption && item.answerOption.length !== 0 && { answerOption: item.answerOption }),
        ...(item.enableWhen && item.enableWhen.length !== 0 && { enableWhen: item.enableWhen }),
        ...(children.length !== 0 && { item: children.map(buildPublicFormItem) })
    };
};

export function buildPublicFormSnapshot(questionnaire: Questionnaire): { title: string; description?: string; items: PublicFormItem[] } {
    const description = questionnaire.description?.trim();
    return {
        title: questionnaire.title ?? '',
        ...(description && { description }),
        items: (questionnaire.item ?? []).map(buildPublicFormItem)
    };
}
