// Phase 2 (clinical-authorization gate), client Task 9 - pure presentational renderer for the
// org-authorization agreement body fetched via OrgAuthorizationService.getAgreement(). Kept as
// its own tiny component so OrgAuthorizationPrompt.tsx's dialog markup stays uncluttered and this
// piece can grow independently (e.g. markdown rendering) without touching the prompt's logic.
export type AgreementTextProps = {
    text: string;
};

const AgreementText = ({ text }: AgreementTextProps) => (
    <div className="max-h-64 overflow-y-auto whitespace-pre-wrap rounded border border-gray-200 bg-gray-50 p-3 text-sm text-gray-700">
        {text}
    </div>
);

export default AgreementText;
