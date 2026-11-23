import { useEffect, useState } from 'react';
import type { AllergyIntolerance, Coding } from 'fhir/r4';
import { useFhirAllergyIntolerances } from '../../hooks/useFhirAllergyIntolerances';
import { usePatientServiceContext } from '../../services/PatientService';
import { isCurrent } from '../../utils/patientHealthSummary';
import { isServedAtCutoff } from '../../utils/searchTruncation';
import { isSearchTruncated } from '../../utils/fetchAllPagesAsBundle';
import { mayMissRecentWrite } from '../../utils/recentWritesUnresolved';
import { isAllergyMarkerText, isAllergyPlaceholder, originalAllergyWording } from '../../utils/allergyPlaceholder';
import { viewerEpoch } from '../../utils/writeThroughHold';
import { hasPrescriptionWarning, PrescriptionAdvisoryDetails, prescriptionAdvisory, type PrescriptionAdvisory } from './PrescriptionClassWarnings';

const knownNone = (coding: Coding) => coding.system === 'http://snomed.info/sct'
    && (coding.code === '716186003' || coding.code === '409137002');
const rxNormIngredientCode = (coding: Coding) => coding.system === 'http://www.nlm.nih.gov/research/umls/rxnorm'
    && /^\d+$/.test(coding.code ?? '');
const isClinicalName = (name: string) => !isAllergyMarkerText(name)
    && !/^no known (?:drug )?allerg(?:y|ies)(?:\s*\(situation\))?$/i.test(name);

function namesForAllergy(allergy: AllergyIntolerance): string[] {
    if (!isCurrent(allergy) || isAllergyPlaceholder(allergy)
        || allergy.verificationStatus?.coding?.some(({ code }) => code === 'refuted' || code === 'entered-in-error')) return [];
    const { code, reaction, note, criticality } = allergy;
    const names = [code, ...(reaction ?? []).map(({ substance }) => substance)]
        .flatMap(originalAllergyWording).filter(isClinicalName);
    if (names.length) return names;
    const standaloneKnownNone = code?.coding?.length && code.coding.every(knownNone)
        && !reaction?.length && !note?.length && criticality !== 'high';
    return standaloneKnownNone ? [] : ['Allergy name unclear'];
}

export function PrescriptionAllergySummary({ patientId }: { patientId?: string }) {
    const { patientState } = usePatientServiceContext();
    const ownsPatient = Boolean(patientId && patientState?.id === patientId);
    const allergies = useFhirAllergyIntolerances({ autoLoad: ownsPatient });
    const available = ownsPatient && allergies.listIsThisPatients && !allergies.error;
    const bundle = allergies.allergyIntolerancesBundle;
    const namesBySpelling = new Map<string, string>();
    let manualReview = false;
    if (available) {
        for (const allergy of allergies.allergyIntolerancesList) {
            const names = namesForAllergy(allergy);
            const affectsPrescribing = !allergy.category?.length || allergy.category.includes('medication') || allergy.category.includes('biologic');
            if (names.length && affectsPrescribing && !allergy.code?.coding?.some(rxNormIngredientCode)) manualReview = true;
            for (const name of names) {
                const spelling = name.toLowerCase().replace(/\s+/g, ' ');
                if (!namesBySpelling.has(spelling)) namesBySpelling.set(spelling, name);
            }
        }
    }
    const names = [...namesBySpelling.values()];
    const incomplete = bundle?.resourceType !== 'Bundle' || bundle.type !== 'searchset'
        || allergies.incomplete || allergies.freshness !== 'fresh' || isServedAtCutoff(bundle)
        || isSearchTruncated(bundle) || mayMissRecentWrite(bundle) || bundle.link?.some(link => link.relation === 'next')
        || bundle.entry?.some(({ resource }) => isAllergyPlaceholder(resource));
    const message = !patientId ? 'Allergies are unavailable.' : !ownsPatient ? 'Checking allergies…'
        : allergies.error ? 'We could not load allergies.' : allergies.loading || !available ? 'Checking allergies…'
        : incomplete ? 'The allergy list may be incomplete.' : names.length === 0 ? 'No active allergies recorded.' : undefined;

    return <section aria-label="Allergies" className="ak-card ak-card--panel mb-3 space-y-2">
        <h3 className="ak-section-title">Allergies</h3>
        {names.length > 0 && <ul className="ak-pill-row flex flex-wrap gap-2">
            {names.map(name => <li className="ak-pill ak-pill--warn" key={name}>{name}</li>)}
        </ul>}
        {message && <p role="status" className="ak-field-help">{message}</p>}
        {manualReview && <p className="ak-field-help">Some recorded allergies may need manual review. Automatic checks cover verified ingredients and supported drug classes and cross-reactions.</p>}
    </section>;
}

export function prescriptionRxCui(medicine: unknown): string | undefined {
    const selected = medicine as Coding | null | undefined;
    return selected && rxNormIngredientCode(selected) ? selected.code : undefined;
}

type AdvisoryReader = (patientId: string, rxcui: string, signal: AbortSignal) => Promise<PrescriptionAdvisory>;

export function usePrescriptionAllergyPreview(patientId?: string, rxcui?: string, read?: AdvisoryReader) {
    const viewer = viewerEpoch();
    const key = JSON.stringify([viewer, patientId, rxcui]);
    const [state, setState] = useState<{ key: string; advisory: PrescriptionAdvisory }>();
    useEffect(() => {
        if (!patientId || !rxcui || !read) return;
        const request = new AbortController();
        let current = true;
        const answer = (advisory: PrescriptionAdvisory) => {
            if (current && viewer === viewerEpoch()) setState({ key, advisory });
        };
        setState(undefined);
        void read(patientId, rxcui, request.signal).then(answer, () => answer(prescriptionAdvisory({ incomplete: true })));
        return () => { current = false; request.abort(); };
    }, [key, patientId, rxcui, read, viewer]);
    const enabled = Boolean(patientId && rxcui && read);
    const advisory = enabled && state?.key === key ? state.advisory : undefined;
    const confirmSave = (selected: string | undefined) => {
        if (viewer !== viewerEpoch()) return false;
        if (!patientId || !selected || !read || (selected === rxcui && advisory)) return true;
        return window.confirm('The allergy check is still running. Review the recorded allergies before saving. Save now?');
    };
    return { advisory, pending: enabled && !advisory, confirmSave };
}

export function PrescriptionAllergyWarning({ preview }: { preview: ReturnType<typeof usePrescriptionAllergyPreview> }) {
    const { advisory, pending } = preview;
    if (pending) return <p role="status" className="ak-field-help">Checking this medicine against recorded allergies…</p>;
    if (!advisory || !hasPrescriptionWarning(advisory)) return null;
    return <section role="alert" aria-label="Prescription allergy warning" className="ak-notice ak-notice--warn mb-3 block">
        <PrescriptionAdvisoryDetails advisory={advisory} />
    </section>;
}
