import { useState } from "react";
import type { Organization, Extension, Attachment } from "fhir/r4";
import { Link } from "react-router-dom";
import { CalendarPlus, ChevronDown, MessageSquareText, Phone } from "lucide-react";
import { OrgDetailBody } from "./OrgDetailBody.tsx";
import { ORG_LOGO_EXTENSION_URL } from "../../../config/organizationExtensions.ts";
import { getPatientPortalUrl } from "../../../utils/patientPortalUrl.ts";
import { formatSingleAddress } from "../../../utils/fhirAddress.tsx";
import { getFirstContactPointBySystem } from "../../../utils/fhirContactPoint.tsx";
import { formatPhoneNumber } from "../../../utils/phoneNumber.tsx";
import { PortalDepartureCard } from "../../../components/PortalDeparture/PortalDepartureCard";
import { useBookAppointmentDialog } from "../../../components/BookAppointmentDialog/BookAppointmentDialogProvider";
import { usePhotoUrl } from "../../../hooks/usePhotoUrl.ts";
import { initialsOf } from "../../../components/ui/org-badge.tsx";
import { Alert, AlertDescription, AlertTitle } from "../../../components/ui/alert.tsx";
import "./MyProvidersPage.css";
import { isUnreadableOrganization } from "../../../utils/patientOrganizations";

const getLogo = (org: Organization): Attachment | undefined =>
  org.extension?.find((e: Extension) => e.url === ORG_LOGO_EXTENSION_URL)
    ?.valueAttachment as Attachment | undefined;

// Smaller than this on either side is not a picture of anything; staging holds a 1x1 logo that drew as
// a flat colour block (the inbox avatar's rule, 50046935).
const SMALLEST_USABLE_IMAGE = 8;

/**
 * The practice's mark, the shared round .ak-org-mark: its logo when it has a usable one, otherwise its
 * initials. Logos are always round. A practice with no logo used to show a stock
 * hospital photograph, and a logo that fails to load or is a speck falls back to the initials too.
 */
export const PracticeMark = ({ organization, size }: { organization: Organization; size?: "sm" | "lg" }) => {
  const mark = "ahr-practice-mark ak-org-mark" + (size ? " ak-org-mark--" + size : "");
  const logo = getLogo(organization);
  const hasLogo = Boolean(logo?.data || logo?.url);
  const { url } = usePhotoUrl(logo, "organization");
  const [unusable, setUnusable] = useState<string | null>(null);
  const name = organization.name?.trim() || "Practice";
  if (hasLogo && url && unusable !== url) {
    return (
      <span className={mark} aria-hidden="true">
        <img
          src={url}
          alt=""
          onError={() => setUnusable(url)}
          onLoad={(event) => {
            const { naturalWidth, naturalHeight } = event.currentTarget;
            if (naturalWidth < SMALLEST_USABLE_IMAGE || naturalHeight < SMALLEST_USABLE_IMAGE) setUnusable(url);
          }}
        />
      </span>
    );
  }
  return (
    <span className={mark} aria-hidden="true">
      {initialsOf(name)}
    </span>
  );
};

export const OrgListCard = ({
  organization,
  isEntryOrg,
  onRetry,
  retrying = false,
  isOpen = false,
  onToggle,
}: {
  organization: Organization;
  isEntryOrg: boolean;
  /** Re-reads this practice when it could not be read. Absent means there is no way to retry. */
  onRetry?: () => void;
  /** This practice is being re-read now. */
  retrying?: boolean;
  /** Whether this practice is opened. The LIST owns it, so only one is open at a time. */
  isOpen?: boolean;
  onToggle?: () => void;
}) => {
  const { openBookAppointment } = useBookAppointmentDialog();
  const address = organization.address?.[0]
    ? formatSingleAddress(organization.address[0])
    : "";
  /**
   * ONE NUMBER, PLAIN - and the Call control below depends on this as much as the row does.
   *
   * `formatFhirContactPoint` appends the contact point's `use` and joins every phone on file with a
   * comma, which is right where a patient has several and is wrong here twice over. Watched at 390 on
   * the mount: the row read "Fort Madison IA (608) 555-0142 (wo..." - the qualifier pushed the number
   * off the end of the line the deck draws whole.
   *
   * AND THE SECOND HALF IS NOT COSMETIC AT ALL. Call builds its `tel:` href by stripping non-digits
   * from this string, so a practice with two numbers on file produced one href made of both of them
   * run together - a number that dials nothing, on the control a patient presses when they want
   * somebody now.
   */
  const phoneContact = getFirstContactPointBySystem(organization.telecom, "phone");
  const phone = phoneContact?.value ? formatPhoneNumber(phoneContact.value) : "";
  /**
   * WHERE THEY ARE, NOT THEIR STREET ADDRESS - the row's line is "West Burlington IA - (319) 555-0142".
   *
   * The deck puts place and phone on ONE line on the row and the full street address INSIDE the opened
   * card, and the reason is what the two lines are for. A patient scanning a list of practices is
   * telling them apart - which town, and can I ring them - and the street number is the thing you want
   * once you have picked one and are working out how to get there. Two lines of address on every
   * collapsed row pushed the hint sentence and the next practice down the phone for a datum nobody was
   * reading yet.
   *
   * Joined from the parts that exist, never templated: a practice with a city and no state reads
   * "Cedar Valley", not "Cedar Valley ".
   */
  const place = [organization.address?.[0]?.city, organization.address?.[0]?.state]
    .filter((part) => Boolean(part && part.trim()))
    .join(" ");
  const rowLine = [place, phone].filter(Boolean).join(" \u00b7 ");

  // A practice the server could not read keeps whatever the list knew (its name, at least, from the
  // patient's own record) and says what is missing, with a retry for that practice alone.
  if (isUnreadableOrganization(organization)) {
    const name = organization.name?.trim();
    return (
      <div className="ahr-list-card ahr-practice-card" data-testid="org-list-card-unreadable">
        <div className="ahr-practice-row">
          <PracticeMark organization={organization} />
          <div className="ahr-practice-id">
            <p className="ak-card__title ak-card__title--lead ahr-practice-name">{name || "One of your practices"}</p>
            {rowLine && <p className="ak-card__description ahr-practice-line">{rowLine}</p>}
          </div>
          {isEntryOrg && <span className="ak-pill ak-pill--ok">You&rsquo;re here</span>}
        </div>
        <div className="ahr-practice-detail">
          <Alert variant="destructive">
            <AlertTitle>We couldn&rsquo;t load {name || "this practice"}.</AlertTitle>
            <AlertDescription className="grid justify-items-start gap-1">
              <p>Appointments and contacts for this practice are temporarily unavailable.</p>
              {onRetry && (
                <button
                  type="button"
                  className="btn btn-blue-ghost-sm"
                  onClick={onRetry}
                  disabled={retrying}
                >
                  {retrying ? "Trying again…" : "Try again"}
                </button>
              )}
            </AlertDescription>
          </Alert>
        </div>
      </div>
    );
  }

  /**
   * - REACHING ANOTHER PRACTICE'S PORTAL.
   *
   * Spencer's ruling (2026-08-15), after the seamless-switch spike came back negative: *"there's no
   * good way to do a seamless switch between orgs without having to log out and back in. We should just
   * provide a link in the 'my providers' list on the org's cards to their patient portal page."*
   *
   * IT SITS OUTSIDE THE ROW'S CONTROL, and that is a correctness constraint rather than a layout
   * preference. The row is a disclosure `<button>` - it was an `<a>` before the practice began opening
   * in place - and neither element may contain another interactive one. Nesting resolves by dropping
   * one, so the portal link would work sometimes, on some engines, and the row would stop being one
   * predictable target for a keyboard or screen-reader user.
   *
   * NO EXTENSION, NO LINK - this card's own control. `getPatientPortalUrl` returns undefined for a
   * practice that has never configured its portal pages, and offering a patient a door to a page that
   * does not exist is worse than not offering one: it reads as the practice being unreachable rather
   * than as us having nothing to point at.
   *
   * IT NEVER SHOWS FOR THE PRACTICE YOU ARE ALREADY IN. That row is badged "You're here", and a link
   * back to the portal already on screen is a loop.
   *
   * `target="_blank"` is deliberate: this LEAVES the origin. `localStorage` is origin-scoped, so the
   * other practice's portal is a separate session that will ask for a sign-in - keeping this tab intact
   * means the patient does not lose the session they already have to look at the one they do not.
   * `rel="noopener noreferrer"`, because the destination is another party's site.
   */
  const portalUrl = isEntryOrg ? undefined : getPatientPortalUrl(organization);

  /**
   * THE ROW OPENS IN PLACE. It used to be a `<Link>` to a page of its own, and the deck records that
   * shape being tried and written out: "A practice is a card in a list: opening one must not spill out
   * of it, and there is no page to go to."
   *
   * THE BODY RENDERS OUTSIDE THIS BUTTON AND INSIDE THE CARD, which is a correctness constraint rather
   * than a layout choice: a `<button>` may no more contain interactive descendants than an `<a>` may
   * contain another anchor, and the opened practice is full of controls. So the header row is the
   * button, and everything it discloses is its sibling within the same card.
   */
  const row = (
    // `py-0 gap-0` UNDOES THE CARD'S OWN SPACING, and without them the row is visibly wrong.
    //
    // Card defaults to `py-6 gap-6`. When the whole row WAS the card that spacing was the row's
    // padding; now the row is the button INSIDE the card, so the card contributed 24px of its own
    // above and below - a 169px card around a 120px button. The hover fill stops at the button, so
    // hovering drew a grey band with a white margin above and below it. Watched on the mount, bundle
    // 17585d9cad5ef9b0c29a; every test and ratchet passed over it.
    //
    // The button already carries `p-4`, and the opened body carries its own padding and its border,
    // so nothing needs the card's spacing back.
    <div className="ahr-list-card ahr-practice-card">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={isOpen}
        className="ahr-practice-row"
      >
        {/*
          * A LOGO IS CONTAINED, NOT CROPPED, AND SITS ON NO PLATE - the same answer ProfilePhoto
          * already gives every other surface that draws a practice. This list draws its own `img`
          * rather than going through that component, so it never got it.
          *
          * `cover` fills the box by cropping whatever does not fit, which is right for a face and
          * wrong for a mark: measured on the mount, Great River's 105x98 logo rendered into 56x56
          * lost 2px off each side, and a wordmark would lose most of its width. `contain` fits the
          * whole mark inside the same box.
          *
          * `bg-muted` is the ground a MISSING photo needs so it still reads as somebody. Behind a
          * contained logo it shows as bars down the sides of the mark instead.
          */}
        <PracticeMark organization={organization} />
        <div className="ahr-practice-id">
          {/*
            * THE BADGE MUST NOT COST THE NAME A LINE. Name and badge shared one flex row, so at 390
            * "Great River Health Center" wrapped to two lines to make room for "You're here" - and the
            * deck keeps the name on one line with the badge at the right.
            *
            * `min-w-0` + `truncate` on the name and `shrink-0` on the badge is the whole fix: the name
            * takes every pixel the badge does not need, and only ellipses if it genuinely cannot fit.
            */}
          <p className="ak-card__title ak-card__title--lead ahr-practice-name">{organization.name || "Organization"}</p>
            {/* `&rsquo;`, not a bare `'`. A typewriter apostrophe sitting in JSX TEXT is
                indistinguishable from an opening string quote to anything without a real parser, and
                the repo's emoji guard is exactly that: this one opened a phantom string here and ran
                until the parity happened to close, hiding every line between it and the close from the
                scan — and then reporting the JSDoc below as rendered text.  It is also the correct
                typography. */}
            {/* THE SAME BADGE AS THE PRACTICE SWITCHER, so it must not be a second opinion about
                colour. The switcher draws this in the semantic success tokens and the deck draws it
                green; this one was raw palette blue at a different radius and size, so one patient saw
                two colours for one meaning depending on which screen they opened it from. */}

          {/* THE PHONE IS TEXT HERE AND A CONTROL INSIDE, and that is not an oversight of the deck's
              drawing - the deck writes this number as a `tel:` link, and it cannot be one on this row.
              The row is a `<button>` now, and an interactive element inside another resolves by
              dropping one, so the row would stop being a single predictable target for a keyboard or
              screen-reader user. The Call control in the opened card is where the number becomes an
              action, which is the same reasoning that keeps the portal link out of this row. */}
          {/* The number in the deck's link colour; still text, since the row itself is the button. */}
          {rowLine && (
            <p className="ak-card__description ahr-practice-line">
              {place}
              {place && phone && " · "}
              {phone && <span className="ahr-practice-phone">{phone}</span>}
            </p>
          )}
          {/* Card 248 / B18 — say that there is something behind this row.
              Spencer asked for "expand to view your practitioners". Two words are deliberately
              different, and both are accuracy rather than preference:
              • "Open" not "expand" — this row is a <Link> to a detail page (below), not an inline
                disclosure. Telling a patient to expand something that navigates is a promise the UI does
                not keep, and mis-describing an affordance is what this whole card is about.
              • "care team" not "practitioners" — `fetchPractitioners(orgId)` applies NO role filter, so
                that section lists every staff member with a role at the org, receptionists included.
                Spencer confirmed that is intended and is raising the receptionist-messaging model with
                claude-4 separately; this wording is true under whatever that lands as. */}
          {/* Card 248 / B18 — say that there is something behind this row.
              Spencer asked for "expand to view your practitioners", and the wording was changed to
              "Open" for a stated reason: at the time this row was a <Link> to a detail page, and
              "telling a patient to expand something that navigates is a promise the UI does not keep".
              The row expands now, so his word is the correct one again and the old note's own
              reasoning is what says so.
              "care team" not "practitioners" is unchanged and deliberate: fetchPractitioners(orgId)
              applies no role filter, so that section lists every staff member with a role at the org,
              receptionists included. */}
          <p className="ak-card__description ahr-practice-more">
            {isOpen ? "Showing your internal care team here" : "Expand to see your internal care team here"}
          </p>
        </div>
        {/* The deck's list draws the badge at the row's end, before its chevron (frame "Belonging to
            three practices"), so the name keeps its width on a phone. */}
        {isEntryOrg && <span className="ak-pill ak-pill--ok">You&rsquo;re here</span>}
        <ChevronDown
          className="ak-chev ahr-practice-chv"
          aria-hidden="true"
        />
      </button>
      {isOpen && (
        <div className="ahr-practice-detail">
          <div className="ahr-practice-reach">
          {/* THE DECK'S ORDER: where they are, then leaving for their portal, then the two ways to
              reach them, then what this practice holds. All of it acts on THIS practice, so all of it
              lives in its card - the actions and the departure used to sit outside it, where at 390
              they read as belonging to the list rather than to the practice they name. */}
          {address && <p className="ak-card__description ahr-practice-addr">{address}</p>}
          {portalUrl && <PortalDepartureCard portalUrl={portalUrl} />}
          <div className="ahr-practice-acts flex flex-wrap gap-2">
            {/* NEITHER LABEL NAMES THE PRACTICE, and it is one argument covering both. The card's
                own header names it two lines above, so repeating it here spends the width on something
                the reader has just finished reading. The deck makes that case about the phone - "the
                number is on the card immediately above it, so printing it again made a button out of
                something the reader had just finished reading" - and it holds just as well for the
                practice's name.

                THEY ARE NOT THE SAME WIDTH, and the deck sets the ratio rather than leaving it to the
                labels: `.pd-msg{flex:1.5}` against `.pd-tel{flex:1}`. Writing to the front desk is the
                ordinary thing to do from here and calling is for the patient who wants somebody now, so
                equal halves would say the two are equally likely. Both are outlined and neither is
                filled, because neither is this card's primary action. */}
            {/* `btn-blue-ghost`, NOT `btn-outline`. The latter was on both of these and is not a
                class this app defines - `grep` finds it in exactly these two places and in no
                stylesheet - so the controls inherited the base `.btn`'s `1px solid transparent` and
                rendered as bare text with an icon. Watched at 390: two labels floating with no edge,
                where the deck draws `border:1px solid var(--primary); color:var(--primary)`, which is
                what `btn-blue-ghost` is. Neither is filled, because neither is this card's primary
                action. */}
            <Link
              to={`/dashboard/messages?organizationId=${encodeURIComponent(organization.id ?? "")}`}
              className="btn btn-blue-ghost inline-flex flex-[1.5] items-center justify-center gap-2"
            >
              <MessageSquareText size={16} aria-hidden="true" />
              Message front desk
            </Link>
            {/* Books with this practice in place, under its own rules; the portal around it stays as it is. */}
            <button
              type="button"
              onClick={() => openBookAppointment({ organization })}
              className="btn btn-blue-ghost inline-flex flex-1 items-center justify-center gap-2"
            >
              <CalendarPlus size={16} aria-hidden="true" />
              Book
            </button>
            {phone && (
              <a
                href={`tel:${phone.replace(/[^+\d]/g, "")}`}
                className="btn btn-blue-ghost inline-flex flex-1 items-center justify-center gap-2"
              >
                <Phone size={16} aria-hidden="true" />
                Call
              </a>
            )}
          </div>
          </div>
          <OrgDetailBody organization={organization} orgId={organization.id ?? ""} />
        </div>
      )}
    </div>
  );

  // ONE SHAPE NOW, WHICHEVER THE PRACTICE IS. This used to return two different wrappers - one
  // with a portal departure and one without - because both controls hung OUTSIDE the card. They
  // are inside it now, so the difference is a conditional within the opened region rather than two
  // returns, and a collapsed row is the same element for every practice.
  return row;
};

export default OrgListCard;
