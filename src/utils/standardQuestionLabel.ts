const plainNames = new Map([
    ['Laboratory comment [Text] in Report Narrative', 'Lab report note'],
    ['Annotation comment [Interpretation] Narrative', 'Note about the interpretation'],
    ['Service comment', 'Note about the service'],
]);

export function standardQuestionLabel(display: string): string {
    return plainNames.get(display) ?? display;
}
