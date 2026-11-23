import { useEffect, useMemo, useState } from 'react';
import { IValueSet, useAuthServiceContext, useValueSetServiceContext } from '../../services';
import { ServiceCategory, useServiceCategories } from '../../config/serviceCategories';
import { PRACTICE_TYPE_SYSTEM } from '../../utils/staffRoleCatalog';

// A service's type is a SNOMED concept found by a live search scoped to one practice category (design §3). Both
// service editors choose it this way, so a type one of them saves is always one the other, and the server, accept.

export const SNOMED_SYSTEM = 'http://snomed.info/sct';
// The terminology server rejects term searches shorter than this (HAPI-0389).
export const MIN_SNOMED_SEARCH_CHARS = 3;

/** Whether a type is one booking can route by: a SNOMED concept with its code. */
export const isCodedServiceType = (concept: Partial<IValueSet> | null | undefined): boolean =>
    concept?.system === SNOMED_SYSTEM && Boolean(concept.code);

/**
 * The practice categories, and those limited to the org's selected practice types (unified taxonomy, design §5). If the
 * org hasn't set any practice types yet, the limited list falls back to the full one so services can still be added.
 */
export const usePracticeServiceCategories = () => {
    const { categories, loading, error } = useServiceCategories();
    const { wpOrganization } = useAuthServiceContext();
    const scopedCategories = useMemo(() => {
        const orgTypeCodes = (wpOrganization.current?.type ?? [])
            .flatMap((concept) => concept.coding ?? [])
            .filter((coding) => coding.system === PRACTICE_TYPE_SYSTEM)
            .map((coding) => coding.code)
            .filter((code): code is string => Boolean(code));
        if (orgTypeCodes.length === 0) return categories;
        const set = new Set(orgTypeCodes);
        return categories.filter((category) => set.has(category.code));
    }, [categories, wpOrganization]);
    return { categories, scopedCategories, loading, error };
};

// Every word of a term search must match, and SNOMED names visits as consultations or examinations, so "new patient
// visit" finds nothing. A search that finds nothing is asked again without these words.
const VISIT_WORDS = new Set(['visit', 'visits', 'appointment', 'appointments', 'appt']);

export const withoutVisitWords = (query: string): string => {
    const words = query.trim().split(' ').filter(Boolean);
    const kept = words.filter((word) => !VISIT_WORDS.has(word.toLowerCase()));
    return kept.length > 0 && kept.length < words.length ? kept.join(' ') : query.trim();
};

// SNOMED calls an ordinary office or clinic visit a consultation, so those words are also asked as that.
const PLAIN_WORDS: Record<string, string> = { office: 'consultation', clinic: 'consultation' };

export const plainTerm = (query: string): string =>
    withoutVisitWords(query).split(' ').map((word) => PLAIN_WORDS[word.toLowerCase()] ?? word).join(' ');

/**
 * Debounced SNOMED search within a category's ECL scope. Paused, or with no category or too short a query, it offers
 * nothing. Each answer belongs to the category and term that requested it.
 */
export const useScopedServiceTypeSearch = (category: ServiceCategory | undefined, query: string, paused = false) => {
    const { searchSnomed } = useValueSetServiceContext();
    const ecl = category?.ecl;
    const typed = query.trim();
    const key = ecl && typed.length >= MIN_SNOMED_SEARCH_CHARS && !paused ? JSON.stringify([ecl, typed]) : undefined;
    const [answer, setAnswer] = useState<{ key: string; results: IValueSet[]; failed?: true }>();
    const current = key && answer?.key === key ? answer : undefined;

    useEffect(() => {
        if (!ecl || !key) return;
        let active = true;
        setAnswer(undefined);
        const timer = setTimeout(async () => {
            try {
                let found = await searchSnomed(ecl, typed);
                const shorter = withoutVisitWords(typed);
                if (active && found.length === 0 && shorter !== typed && shorter.length >= MIN_SNOMED_SEARCH_CHARS) {
                    found = await searchSnomed(ecl, shorter);
                }
                const plain = plainTerm(typed);
                if (active && plain !== shorter && plain !== typed) {
                    const asPlain = await searchSnomed(ecl, plain).catch((error: unknown) => {
                        if (found.length === 0) throw error;
                        return [];
                    });
                    found = [...asPlain, ...found.filter((hit) => !asPlain.some((p) => p.system === hit.system && p.code === hit.code))];
                }
                if (active) setAnswer({ key, results: found });
            } catch {
                if (active) setAnswer({ key, results: [], failed: true });
            }
        }, 300);
        return () => {
            active = false;
            clearTimeout(timer);
        };
    }, [ecl, key, typed, searchSnomed]);
    return {
        results: current?.results ?? [],
        searching: Boolean(key && !current),
        failed: current?.failed === true,
        empty: Boolean(current && !current.failed && current.results.length === 0),
    };
};
