import { useCallback, useEffect, useMemo, useState } from 'react';
import { useHttpService } from '../services/HttpService.tsx';
import { environment } from '../environments/environment';
import { PRACTICE_TYPE_SYSTEM } from '../utils/staffRoleCatalog';
import { relayServerFailure } from '../utils/fetchFailureMessage';

// Byte-identical to the server type
// (infra: aws/sam/services/api/src/config/service-categories.ts). The SERVER owns this taxonomy
// (design §5: docs/appointments/service-catalog-consolidation-design.md); the client only fetches + caches it -
// no categories or ECL are baked in here.
export interface ServiceCategory {
  code: string;
  display: string;
  ecl: string;
  disciplines: string[];
  standardCategory?: { system: string; code: string; display: string };
}

interface ServiceCategoriesResponse {
  categories: ServiceCategory[];
}

// The taxonomy is session-stable - cache the resolved list (and any in-flight request) at module scope so
// every caller shares a single fetch.
let cache: ServiceCategory[] | undefined;
let inFlight: Promise<ServiceCategory[]> | undefined;

export const useServiceCategories = () => {
  const { get } = useHttpService();
  const [categories, setCategories] = useState<ServiceCategory[]>(cache ?? []);
  const [loading, setLoading] = useState<boolean>(!cache);
  const [error, setError] = useState<string | undefined>();

  const load = useCallback(async () => {
    if (cache) {
      setCategories(cache);
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      if (!inFlight) {
        // Public endpoint (infra Authorizer: NONE) - bypass auth/org so it never runs the token-refresh path,
        // which on failure does logout() window.location.reload() (the fresh-install org-setup reload loop AND
        // the reload seen when opening AddServiceModal on a page that hadn't cached the taxonomy yet).
        inFlight = get<ServiceCategoriesResponse>(`${environment.apiUrl}/service-categories`, { bypassAuth: true, bypassOrganization: true })
          .then((response) => {
            cache = response.categories ?? [];
            return cache;
          })
          .finally(() => {
            inFlight = undefined;
          });
      }
      const result = await inFlight;
      setCategories(result);
      setError(undefined);
    } catch (loadError) {
      setError(relayServerFailure(loadError, 'Failed to load service categories'));
    } finally {
      setLoading(false);
    }
  }, [get]);

  useEffect(() => {
    void load();
  }, [load]);

  return { categories, loading, error };
};

// Practice-type options in the {system, code, display} shape the selectors/codings expect, sourced from the
// fetched taxonomy - the drop-in replacement for the old static PRACTICE_TYPE_OPTIONS.
export interface PracticeTypeOptionValue {
  system: string;
  code: string;
  display: string;
}

export const usePracticeTypeOptions = (): PracticeTypeOptionValue[] => {
  const { categories } = useServiceCategories();
  return useMemo(
    () =>
      categories.map((category) => ({
        system: PRACTICE_TYPE_SYSTEM,
        code: category.code,
        display: category.display,
      })),
    [categories],
  );
};
