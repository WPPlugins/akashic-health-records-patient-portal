import { useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Search } from "lucide-react";
import { usePatientNav } from "../../patientNav.tsx";
import { PATIENT_RECORD_DESTINATIONS } from "../../patientRecordNav.tsx";
import {
  PROFILE_SECTION,
  resolvePatientRecordSections,
  sectionMatchesQuery,
} from "./patientRecordSections.ts";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "../../../../components/ui/accordion.tsx";
import { Input } from "../../../../components/ui/input.tsx";
import { EmptyState } from "../../../../components/ui/empty-state.tsx";
import { useOptionalAuthServiceContext } from "../../../../services/AuthService";
import { patientAccountLabel } from "../../../../utils/patientAccountLabel";

/**
 * The patient's way around their own record..
 *
 * Until this existed, `PatientChartSidebar` rendered only for STAFF (`!isPatient` in
 * `PatientPage`), so a patient who opened their own chart could not go anywhere from it: all 36
 * record destinations were reachable only through the hamburger - the exact thing design ruling D6
 * forbids, for the cohort it names.
 *
 * Deliberately NOT the staff sidebar: that one is a clinician scanning a whole patient. This is a
 * person looking for their own blood test, so the sections are authored in patient words and the
 * search matches what they would type rather than what we filed it under.
 *
 * Two variants, one component, because a phone cannot afford two:
 * `index` - open, the chart's landing surface. This is what the home's "My visits & results" door
 * opens onto, and the reason the door stops being a dead end.
 * `browse` - collapsed to a single row above a record page, so every leaf keeps a way onward
 * without spending a screen on navigation.
 */
export const PatientRecordNav = ({
  variant = "browse",
}: {
  variant?: "index" | "browse";
}) => {
  const navigate = useNavigate();
  const navItems = usePatientNav();
  const actingAs = useOptionalAuthServiceContext()?.actingAs;
  const label = actingAs ? "Browse the record" : "Browse your record";
  const [query, setQuery] = useState("");
  const [collapsedSections, setCollapsedSections] = useState<string[]>([]);

  // The authored destinations are handed in as the fallback the resolver uses when the sidebar
  // offers no record children - which is every patient today. Without it this list is empty and the
  // component returns null, which is exactly how the record lost its second way in.
  const sections = useMemo(() => resolvePatientRecordSections(navItems, PATIENT_RECORD_DESTINATIONS).map((section) => ({
    ...section,
    label: patientAccountLabel(section.label, actingAs),
    destinations: section.destinations.map((destination) => ({
      ...destination,
      label: patientAccountLabel(destination.label, actingAs),
    })),
  })), [navItems, actingAs]);
  const matching = useMemo(
    () => sections.filter((section) => sectionMatchesQuery(section, query)),
    [sections, query],
  );

  // Groups start open. A search also reveals matches in groups the patient has collapsed.
  const searching = query.trim().length > 0;
  const groupIds = matching.filter((section) => section.destinations.length > 1).map((section) => section.id);
  const openSections = searching ? groupIds : groupIds.filter((id) => !collapsedSections.includes(id));

  // Nothing published (outside the dashboard shell) - render nothing rather than an empty frame
  // implying the record is empty.
  if (sections.length === 0) return null;

  // - "SEARCH YOUR RECORD" WAS A PROMISE THIS BOX CANNOT KEEP, and the old wording made the
  // product lie to a patient about their own chart. It matches section labels, their keywords and
  // destination labels: `usePatientNav()` supplies NAVIGATION, and no allergy, condition or result is
  // loaded here to match against.
  // Measured on a chart holding one allergy, Peanut: typing `Peanut` returned "Nothing in your record
  // matches" while the item sat one click away under Allergies & Intolerances.
  // That is the worst shape a wrong answer can take - confident, specific, and it stops the person
  // looking. A patient checking whether their allergy is on file was told it is not, which is worse than
  // having no search at all.
  // Searching the record's CONTENTS is a real feature and belongs on its own card. Keeping the promise
  // this box actually makes costs nothing and is the honest half of the fix.
  const body = (
    <div className="space-y-3">
      <div className="relative">
        <Search
          size={16}
          className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground"
          aria-hidden="true"
        />
        <Input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Find a section"
          aria-label={actingAs ? "Find a section of the record" : "Find a section of your record"}
          /* `!pl-9` - measured on the running app: the computed padding was 14px, so the
 placeholder started at x43 while the magnifying glass ran to x57. Fourteen pixels of the
 icon sat under the text. Spencer: *"the magnifying glass icon and text overlaps."*
 An id-scoped `input` rule in index.css sets the padding and beats a plain utility, which
 is the same trap that made the assistant icon grey and stopped the header labels hiding.
 The class was there and doing nothing. */
          className="!pl-9"
        />
      </div>

      {matching.length === 0 ? (
        // Says what was searched for AND what was searched. "No results" alone leaves a patient unsure
        // whether they typed the wrong thing or their record is empty - and the second sentence is the
        // one that stops them concluding the item is missing when it is one click away.
        //
        // `compact` and NO ICON: this sits inside the browse panel, above a list, not on a page of its
        // own. A full-size state with a 40px icon would push the search box it belongs to off a phone.
        <EmptyState
          size="compact"
          title={`No section matches “${query.trim()}”`}
          description={actingAs ? "Search by section name." : "This finds sections of your record, not the items inside them."}
          data-testid="record-nav-search-empty"
        />
      ) : (
        <Accordion
          type="multiple"
          value={openSections}
          onValueChange={(open) => {
            if (!searching) setCollapsedSections(groupIds.filter((id) => !open.includes(id)));
          }}
          className="rounded-lg border border-border bg-card overflow-hidden"
        >
          {matching.map((section) => section.destinations.length === 1 ? (
            <Link
              key={section.id}
              to={section.destinations[0].to}
              className="block border-b px-3 py-4 text-sm font-medium hover:bg-accent last:border-b-0"
            >
              {section.destinations[0].label}
            </Link>
          ) : (
            <AccordionItem key={section.id} value={section.id} className="border-b last:border-b-0">
              <AccordionTrigger className="px-3 text-sm font-medium hover:no-underline">
                {section.label}
              </AccordionTrigger>
              <AccordionContent className="pb-1">
                {section.destinations.map((destination) => (
                  <button
                    key={destination.id}
                    type="button"
                    onClick={() => navigate(destination.to)}
                    className="w-full text-left text-sm text-primary px-6 py-2 hover:bg-accent"
                  >
                    {destination.label}
                  </button>
                ))}
              </AccordionContent>
            </AccordionItem>
          ))}
        </Accordion>
      )}

      <button
        type="button"
        onClick={() => navigate(PROFILE_SECTION.to)}
        className="w-full text-left text-sm text-primary px-3 py-2 rounded-lg border border-border bg-card hover:bg-accent"
      >
        {patientAccountLabel(PROFILE_SECTION.label, actingAs)}
      </button>
    </div>
  );

  if (variant === "index") {
    return (
      <section aria-label={label} className="space-y-3">
        <h2 className="text-lg font-bold">{label}</h2>
        {body}
      </section>
    );
  }

  return (
    <details className="mb-4 rounded-lg border border-border bg-card">
      <summary className="cursor-pointer select-none px-3 py-2 text-sm font-medium">
        {label}
      </summary>
      <div className="p-3 pt-0">{body}</div>
    </details>
  );
};

export default PatientRecordNav;
