import { minimumSearchHint } from '../../utils/searchQuery';
import { useEffect, useRef, useState } from "react";
import { AlertCircle } from "lucide-react";
import { IValueSet, useValueSetServiceContext } from "../../services";
import { Input } from "../ui/input.tsx";
import { Alert, AlertDescription } from "../ui/alert.tsx";
import { Button } from "../ui/button.tsx";

/**
 * Choosing the diagnosis an order answers.
 *
 * THE SIBLING OF LabTestPicker, for the same reason it exists: the status-aware search says whether
 * nothing matched or the lookup is down, and those must never look alike on a clinical screen.
 *
 * ICD-10-CM, NOT SNOMED, because a diagnosis on a lab or imaging order is the medical-necessity
 * code a claim carries, and the server holds the valid (billable) codes only - a category header
 * such as E11 cannot be offered here, by decision. One code, optional: the order's free-text
 * "why" stays beside it and a practitioner who cannot look a code up is not blocked.
 */
const MIN_SEARCH_CHARS = 2;
const DEBOUNCE_MS = 300;

type SearchState =
  | { status: "idle" }
  | { status: "searching" }
  | { status: "results"; results: IValueSet[] }
  | { status: "none" }
  | { status: "unavailable" };

const DiagnosisPicker = ({
  value,
  onChange,
  disabled = false,
  systemVersion,
}: {
  value: IValueSet | null;
  onChange: (diagnosis: IValueSet | null) => void;
  disabled?: boolean;
  systemVersion?: string;
}) => {
  const { searchValueSetWithStatus, valueSetUrls } = useValueSetServiceContext();
  const [query, setQuery] = useState("");
  const [state, setState] = useState<SearchState>({ status: "idle" });
  const searchIdRef = useRef(0);
  const canSearch = query.trim().length >= MIN_SEARCH_CHARS;

  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length < MIN_SEARCH_CHARS) {
      setState({ status: "idle" });
      return;
    }
    const currentId = ++searchIdRef.current;
    setState({ status: "searching" });
    const timer = setTimeout(async () => {
      const outcome = await (systemVersion
        ? searchValueSetWithStatus(valueSetUrls.icd10cmDiagnosis, trimmed, systemVersion)
        : searchValueSetWithStatus(valueSetUrls.icd10cmDiagnosis, trimmed));
      // Race guard: a slower earlier request must not overwrite a later one's answer.
      if (currentId !== searchIdRef.current) return;
      if (outcome.outcome === "unavailable") {
        setState({ status: "unavailable" });
        return;
      }
      setState(
        outcome.results.length > 0
          ? { status: "results", results: outcome.results }
          : { status: "none" },
      );
    }, DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      searchIdRef.current += 1;
    };
  }, [query, searchValueSetWithStatus, systemVersion, valueSetUrls.icd10cmDiagnosis]);

  const choose = (diagnosis: IValueSet) => {
    searchIdRef.current += 1;
    setState({ status: "idle" });
    setQuery("");
    onChange(diagnosis);
  };

  if (value) {
    return (
      <div className="flex items-center gap-2 rounded-md border px-3 py-2 text-sm">
        <span className="font-mono">{value.code}</span>
        <span className="flex-1">{value.display}</span>
        <Button type="button" className="btn btn-blue-ghost" size="sm" disabled={disabled} onClick={() => onChange(null)}>
          Clear
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <Input
        value={query}
        disabled={disabled}
        placeholder="Search a diagnosis, e.g. dental caries or K02.9"
        aria-label={systemVersion ? "Search ICD-10-CM billing diagnoses" : "Search for a diagnosis"}
        onChange={(event) => setQuery(event.target.value)}
      />
      {!disabled && query && !canSearch && (
        <p className="text-sm text-muted-foreground" role="status">{minimumSearchHint(MIN_SEARCH_CHARS)}</p>
      )}
      {canSearch && state.status === "searching" && (
        <p className="text-sm text-muted-foreground">Searching…</p>
      )}
      {canSearch && state.status === "unavailable" && (
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" />
          <AlertDescription>
            {systemVersion
              ? "The ICD-10-CM lookup is unavailable. You can save the visit diagnosis without a billing code."
              : "The diagnosis lookup is unavailable, so no codes can be searched right now. This is not a search that found nothing. The order can still be placed with the reason written below."}
          </AlertDescription>
        </Alert>
      )}
      {canSearch && state.status === "none" && (
        <p className="text-sm text-muted-foreground">
          {systemVersion
            ? "No ICD-10-CM diagnosis matched that search."
            : "No diagnosis matched that. Check the spelling, or describe the reason below."}
        </p>
      )}
      {canSearch && state.status === "results" && (
        <ul className="divide-y rounded-md border">
          {state.results.map((diagnosis) => (
            <li key={`${diagnosis.system}|${diagnosis.code}`}>
              <button
                type="button"
                disabled={disabled}
                className="w-full px-3 py-2 text-left text-sm hover:bg-muted"
                onClick={() => choose(diagnosis)}
              >
                <span className="font-mono">{diagnosis.code}</span>
                <span className="ml-2">{diagnosis.display}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};

export default DiagnosisPicker;
