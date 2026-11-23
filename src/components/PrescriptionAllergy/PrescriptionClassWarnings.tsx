export type PrescriptionClassWarning = { className: string; allergy: string; unconfirmed: boolean; source?: string };
type IngredientWarning = { ingredient: string; allergy: string; unconfirmed: boolean };
type CrossReactionWarning = IngredientWarning & { group: string; source: string };
export type PrescriptionAdvisory = {
    matches: IngredientWarning[];
    classWarnings: PrescriptionClassWarning[];
    crossReactionWarnings: CrossReactionWarning[];
    incomplete: boolean;
};

function prescriptionClassWarnings(value: unknown): PrescriptionClassWarning[] {
    return Array.isArray(value) ? value.filter(warning => typeof warning?.className === 'string'
        && typeof warning.allergy === 'string' && typeof warning.unconfirmed === 'boolean') : [];
}

const ingredientWarnings = (value: unknown): IngredientWarning[] => Array.isArray(value) ? value.filter(warning =>
    typeof warning?.ingredient === 'string' && typeof warning.allergy === 'string' && typeof warning.unconfirmed === 'boolean') : [];

export function prescriptionAdvisory(value: unknown): PrescriptionAdvisory {
    const body = value as Partial<PrescriptionAdvisory> | undefined;
    const crossReactionWarnings = ingredientWarnings(body?.crossReactionWarnings).filter((warning): warning is CrossReactionWarning =>
        'group' in warning && typeof warning.group === 'string' && 'source' in warning
        && typeof warning.source === 'string' && warning.source.startsWith('https://'));
    return {
        matches: ingredientWarnings(body?.matches), classWarnings: prescriptionClassWarnings(body?.classWarnings),
        crossReactionWarnings, incomplete: body?.incomplete === true,
    };
}

export const hasPrescriptionWarning = ({ matches, classWarnings, crossReactionWarnings, incomplete }: PrescriptionAdvisory) =>
    Boolean(matches.length || classWarnings.length || crossReactionWarnings.length || incomplete);

function PrescriptionClassWarnings({ warnings }: { warnings: PrescriptionClassWarning[] }) {
    return <ul className="list-disc pl-5">
        {warnings.map(({ className, allergy, unconfirmed, source }, index) => <li key={`${className}-${allergy}-${index}`}>
            {className}. Recorded allergy {allergy}{unconfirmed ? ' (unconfirmed)' : ''}.
            {typeof source === 'string' && source.startsWith('https://') && <>{' '}
                <a href={source} target="_blank" rel="noreferrer">Prescribing information</a>
            </>}
        </li>)}
    </ul>;
}

export function PrescriptionAdvisoryDetails({ advisory }: { advisory: PrescriptionAdvisory }) {
    const { matches, classWarnings, crossReactionWarnings, incomplete } = advisory;
    return <div className="space-y-2">
        {matches.length > 0 && <>
            <p className="font-semibold">Ingredient match</p>
            <ul className="list-disc pl-5">{matches.map(({ ingredient, allergy, unconfirmed }, index) =>
                <li key={`${ingredient}-${allergy}-${index}`}>{ingredient} matches {allergy}{unconfirmed ? ' (unconfirmed allergy)' : ''}.</li>)}</ul>
        </>}
        {classWarnings.length > 0 && <>
            <p className="font-semibold">Possible match by drug class</p>
            <PrescriptionClassWarnings warnings={classWarnings} />
        </>}
        {crossReactionWarnings.length > 0 && <>
            <p className="font-semibold">Possible cross-reaction</p>
            <ul className="list-disc pl-5">{crossReactionWarnings.map(({ ingredient, allergy, unconfirmed, group, source }, index) =>
                <li key={`${group}-${ingredient}-${allergy}-${index}`}>
                    {ingredient}. Recorded allergy {allergy}{unconfirmed ? ' (unconfirmed)' : ''}. {group}.{' '}
                    <a href={source} target="_blank" rel="noreferrer">Source</a>
                </li>)}</ul>
        </>}
        {incomplete && <p>The automatic allergy check was incomplete. Review the recorded allergies.</p>}
    </div>;
}
