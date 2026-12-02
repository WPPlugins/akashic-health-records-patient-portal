import { scannedPhotoSrc } from '../../../utils/fhirPhoto';
import { useActAs } from "../../../hooks/useActAs";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type SetStateAction } from "react";
import { FAMILY_SAVED, familySaveFailure, familySaveProblem, type FamilySaveProblem } from "./familySaveFailure";
import { RelatedPerson, Attachment, HumanName } from "fhir/r4";
import { useForm, FormProvider } from "react-hook-form";
import { FhirRelatedPersonDisplay, FhirRelatedPerson, AppSpinner } from "../../../components";
import {
  useFhirRelatedPersonBroadcast,
  useFhirRelatedPersons,
  useFhirRelatedPersonTargetedBroadcast,
  useRelatedPersonIdentity,
} from "../../../hooks";
import { EmptyState } from "../../../components/ui/empty-state";
import { useMyProxies, type MyProxy } from "../../../hooks/useMyProxies.tsx";
import { announceAddedChild, type AcceptedLinkSnapshot } from "../../../hooks/acceptedLinkRefresh";
import { useRereadWhileSeen } from "../../../hooks/useRereadWhileSeen";
import { describeProxyCannotManageRelatedPersons, mayManageRelatedPersonsAsProxy, proxyStanding } from "../../../utils/proxyFormAuthority";
import { GUARDIAN_KEEPS_GRANT_MESSAGE, coGuardianDetailsReadOnly, guardianKeepsGrant, hasRecordedGuardianship } from "../../../utils/guardianKeepsGrant";
import { AddDependentDialog, ActivateChildDialog, InviteCoGuardianDialog, type GuardianStanding } from "./DependentActions";
import { onViewerChange, viewerEpoch } from "../../../utils/writeThroughHold";
import { RecordGuardianDialog } from "./RecordGuardianDialog";
import { TakeoverContactPrompt } from "./TakeoverContactPrompt";
import {
  useAuthServiceContext,
  usePatientServiceContext,
  useRelatedPersonServiceContext,
  useFhirServiceContext,
} from "../../../services";
import type { ActingAsScope, ActingAsTarget } from "../../../services/AuthService.tsx";
import { useRelatedPersonAuthorityService } from "../../../services/RelatedPersonAuthorityService.tsx";
import { TIER_LABELS, endedFor, isCurrentGrant, tierShownFor as tierShownForGrants, type AuthorityGrant, type AuthorityTier } from "../../../services/relatedPersonAuthority";
import { shouldShowPendingProofingBadge, type CareAccessState } from "../../../components/FhirRelatedPersonDisplay/careAccess.helpers";
import CareAccess from "../../../components/FhirRelatedPersonDisplay/CareAccess.tsx";
import { isMinorPatient } from "../../../utils/adolescentFeatureGate";
import { InboundAccessActions } from "./InboundAccessActions";
import { PersonActivity } from "./PersonActivity";
import { NobodyToAdd } from "./NobodyToAdd";
import "./RelatedPersonsPage.css";
import {
  writtenAuthorityState,
  type InviteGrants,
} from "../../../services/relatedPersonInvite";
import { useInviteAuthority } from "../../../hooks/useInviteAuthority";
import type { UseRelatedPersonIdentityResult } from "../../../hooks/useRelatedPersonIdentity";
import { useRereadWhileInvited } from "../../../hooks/useRereadWhileInvited";
import { useLifetime } from "../../../hooks/useLifetime";
import { useListOwner, type ListOwner } from "../../../hooks/useListOwner";
import { invitationMailNotice, type InvitationMail } from "../../../services/invitationMail";
import ConfirmActAsDialog from "../../../components/ActAs/ConfirmActAsDialog.tsx";
import { ArrowLeftRight, Circle, HandHeart, MessageSquare, ScanEye, Minus, Plus, Receipt, SquareArrowRight, UserRoundPen, UserRoundPlus, Users } from "lucide-react";
import { AddRow, PersonAction, PersonAvatar, PersonHead, useWideFamilyLayout, type PersonTone } from "./FamilyPerson";
import { CaregiverVerifyAction } from "../../../components/ProofingBanner/ProofingBanner";
import { useProofingServiceContext } from "../../../services/ProofingService";
import { Skeleton } from "../../../components/ui/skeleton";
import { Button } from "../../../components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "../../../components/ui/sheet";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "../../../components/ui/dialog";
import { formatFhirHumanName } from "../../../utils/fhirHumanName.tsx";
import { formatFhirCodeableConcept } from "../../../utils/fhirCodeableConcept.tsx";
import { inviteAnswerOf, declinedAtOf } from "../../../config/relatedPersonInviteStatus";
import { formatDate } from "../../../utils/dateUtils";
import {
  PROXY_RELATIONSHIP_FALLBACK,
  proxyRelationshipLabel,
} from "./proxyRelationshipLabel";
import { toast } from "sonner";
import { Tabs, TabsList, TabsTrigger } from "../../../components/ui/tabs";
import { patientCacheGuard } from '../../../utils/cacheOwner';

// Creating a related person saves an invitation; nothing is granted until they accept it.
const INVITATION_SENT_DETAIL = "Nothing is granted until they accept.";

// The two directions this page shows. Named rather than a bare string union at the use site so the
// tab value and the render conditions cannot drift into disagreeing about the spelling.
type RelatedDirection = "outbound" | "inbound";

// One list row. RelatedPerson is now a thin link (Slice A, Phase 1) - no name/gender/birthDate on
// the resource itself - so this resolves the display name (and, indirectly, contact) via the
// scoped identity projection instead. Pulled out into its own component (rather than inline in the
// list.map()) so it can call the resolver hook unconditionally, once per row (rules of hooks).
export const RelatedPersonRow = ({
  relatedPerson,
  onSelect,
  tier,
  ended = false,
  selected = false,
  subjectIsMinor = false,
  identity,
  followFirstSignIn = false,
  rereadOnReturn = false,
  confirmedJoins,
  schedulingFormsDuringProofing = false,
}: {
  relatedPerson: RelatedPerson;
  onSelect: (relatedPerson: RelatedPerson) => void;
  /** The person this page is about is under 18, so a full proxy over them needs no verification. */
  subjectIsMinor?: boolean;
  /** The grant's tier, when the reader may see grants. */
  tier?: AuthorityTier;
  /** The server says this guardianship has ended: it grants nothing now, so it is never shown as Active. */
  ended?: boolean;
  /** The person open beside the list. */
  selected?: boolean;
  /** The projection already read for a person whose details are open. */
  identity?: UseRelatedPersonIdentityResult;
  followFirstSignIn?: boolean;
  /** Read the identity again when the patient comes back, so the row's verification badge is current. */
  rereadOnReturn?: boolean;
  confirmedJoins?: Map<string, boolean>;
  schedulingFormsDuringProofing?: boolean;
}) => {
  const inviteAnswer = inviteAnswerOf(relatedPerson);
  const ownIdentity = useRelatedPersonIdentity(identity ? undefined : relatedPerson.id, relatedPerson.name, {
    followFirstSignIn: followFirstSignIn && inviteAnswer === "accepted" && !ended,
    confirmedJoins,
    rereadOnReturn,
  });
  const { name: projectedName, loading, proofingStatus, joined } = identity ?? ownIdentity;
  const declinedAt = declinedAtOf(relatedPerson);

  // The tier, an open invitation and a missing verification are pills, as the board draws them (.tierpill,
  // .tierpill.wait); a declined invitation and a grant with no tier stay coloured text.
  // Pending and declined stay distinct: both are `active: false`, and only one of them is an answer.
  const accessMark =
    inviteAnswer === "declined" ? (
      <span
        className="access-mark is-declined"
        data-testid="invite-declined"
        title={declinedAt ? `Declined on ${formatDate(declinedAt)}` : "Declined"}
      >
        <Minus className="size-3" aria-hidden="true" />Declined
      </span>
    ) : inviteAnswer === "pending" ? (
      <span className="ak-pill ak-pill--warn" data-testid="invite-pending">Invited</span>
    ) : ended ? (
      // Before the first-sign-in check: a guardian who never joined ages out too, and signing in cannot undo it.
      <span className="access-mark is-declined" data-testid="access-ended">
        <Minus className="size-3" aria-hidden="true" />Guardianship ended
      </span>
    ) : joined === false ? (
      // A new-account link is active from creation; only their first sign-in says they joined.
      <span className="ak-pill ak-pill--warn" data-testid="invite-not-joined">Invited</span>
    ) : !tier ? (
      <span className="access-mark is-active">
        <Circle className="size-3 fill-current" aria-hidden="true" />Active
      </span>
    ) : !loading && shouldShowPendingProofingBadge(tier, proofingStatus, subjectIsMinor) ? (
      <span className="ak-pill ak-pill--warn ahr-family-proofing" data-testid="access-not-verified">
        {schedulingFormsDuringProofing && `${TIER_LABELS["scheduling-forms"]} now. `}Full proxy after they verify
      </span>
    ) : (
      <span className={`ak-pill${tier === "full-proxy" ? " ak-pill--ok" : ""}`} data-testid="access-tier">
        {TIER_LABELS[tier]}
      </span>
    );

  const photo = relatedPerson?.photo?.[0];
  const photoSrc = scannedPhotoSrc(photo) ?? "";

  const relationshipLabel = relatedPerson?.relationship?.[0]?.text
    ? relatedPerson.relationship[0].text.charAt(0).toUpperCase() +
      relatedPerson.relationship[0].text.slice(1)
    : "";

  // Graceful fallback chain, same as FhirRelatedPersonDisplay: projected name, then relationship
  // label, then a plain "No name given" once we're sure the projection resolved to nothing
  // (avoid flashing that text while still loading) - never blank or NaN.
  const displayName =
    formatFhirHumanName(projectedName, { emptyText: "" }) ||
    relationshipLabel ||
    (loading ? "" : "No name given");

  const languages = (relatedPerson?.communication ?? []).map((comm) =>
    comm.language?.text ||
    comm.language?.coding?.[0]?.display ||
    comm.language?.coding?.[0]?.code ||
    "Unknown");
  const relationshipLine = [relationshipLabel, ...languages].filter(Boolean).join(" · ");

  return (
    <div
      className="ahr-list-card ahr-family-row"
      role="button"
      tabIndex={0}
      aria-current={selected ? "true" : undefined}
      onClick={() => onSelect(relatedPerson)}
      onKeyDown={(event: React.KeyboardEvent) => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        onSelect(relatedPerson);
      }}
    >
      <PersonAvatar
        name={displayName}
        photoUrl={photoSrc}
        tone={personTone(relatedPerson, tier, !!tier && !loading && shouldShowPendingProofingBadge(tier, proofingStatus, subjectIsMinor))}
        presenceRef={relatedPerson.id ? `RelatedPerson/${relatedPerson.id}` : undefined}
      />
      <span className="ahr-family-row-text">
        <span className="ahr-family-row-name">{displayName}</span>
        {relationshipLine && <span className="ahr-family-row-rel">{relationshipLine}</span>}
      </span>
      {accessMark}
    </div>
  );
};

// The avatar takes the colour of what the person may do: sage for a full proxy, amber while they wait.
const personTone = (relatedPerson: RelatedPerson, tier: AuthorityTier | undefined, notVerified: boolean): PersonTone => {
  const answer = inviteAnswerOf(relatedPerson);
  if (answer === "pending" || (answer !== "declined" && notVerified)) return "wait";
  if (answer !== "declined" && tier === "full-proxy") return "full";
  return undefined;
};

// Graceful fallback chain, shared by the row and the sheet so the two can never disagree about who a
// person is: an undefined/empty subjectName must never render a blank row. Fall back to the
// relationship label, then a generic label, same shape as RelatedPersonRow's displayName above.
/**
 * THE RELATIONSHIP LINE IS INVERTED; THE SUBJECT FALLBACK IS NOT.
 *
 * `relationshipLine` states the relationship from the READER's side - this list names SUBJECTS, and
 * `RelatedPerson.relationship` stores what the reader is to them, so a passthrough would print
 * "parent" under a child's name. See `proxyRelationshipLabel.ts` for why that is not a fix to the
 * shared formatter.
 *
 * `subjectLabel` deliberately still uses the raw formatter. It is a last-ditch name for somebody with
 * no name, and feeding the inverted sentence into it would title an unnamed person "your child" - a
 * relationship where a name belongs. Its behaviour is unchanged.
 */
const proxyLabels = (proxy: MyProxy) => {
  const rawRelationship = formatFhirCodeableConcept(proxy.relationship);
  return {
    relationshipLine: proxyRelationshipLabel(proxy.relationship),
    subjectLabel: proxy.subjectName || rawRelationship || "No name given",
  };
};

// Related-person "act-as" account switcher, client Task 4 (Phase 1) - the outbound
// "switch-into" list. Reuses useMyProxies (Task 2b) for the proxy list and ConfirmActAsDialog
// (Task 3, which owns the actual useActAs().enter() call) for the confirm-on-entry flow; this
// component owns only the loading/error/empty/list rendering + which target is currently selected
// for confirmation. Exported (like RelatedPersonRow above) so it's directly testable without
// mounting the whole page.
// An Accept or an added child the list has not caught up with yet. Said as that, never as "no access":
// the write is saved, and only the search behind this list is late.
const AcceptedLinkLine = ({ link, onRetry }: { link: AcceptedLinkSnapshot; onRetry: () => void }) => {
  const name = link.subjectName;
  const added = link.kind === "added";
  if (link.status === "updating") {
    return (
      <p role="status" className="ahr-family-note" data-testid="accepted-link-updating">
        {added ? <>{name} was added.</> : <>Your acceptance was saved.</>} Updating your list&hellip;
      </p>
    );
  }
  const saved = added ? <>{name} was added</> : <>Your acceptance was saved</>;
  if (link.status === "refused") {
    return (
      <p role="alert" className="ahr-family-note" data-testid="accepted-link-refused">
        {saved}, but your account is not allowed to open this list.
      </p>
    );
  }
  // The server says this can never show: nothing to wait for, so no Retry.
  if (link.status === "ended" || link.status === "closed") {
    return (
      <p role="status" className="ahr-family-note" data-testid={`accepted-link-${link.status}`}>
        {link.status === "ended"
          ? <>The invitation was for guardianship. The person has since turned 18, so it gives no access now.</>
          : <>This invitation is no longer open, so it gives no access.</>}
      </p>
    );
  }
  return (
    <div role="alert" className="ahr-family-note flex items-center justify-between gap-2" data-testid={`accepted-link-${link.status}`}>
      <span>
        {saved}, but this list{" "}
        {link.status === "failed" ? "could not be refreshed." : "has not caught up yet."}
      </span>
      <Button type="button" variant="outline" size="sm" onClick={onRetry}>
        Retry
      </Button>
    </div>
  );
};

// While switched into someone, the people this person helps and adding a child belong to their own account: none of
// it is read or offered here, only the way back to that account.
const OwnAccountOnly = ({ subjectName }: { subjectName?: string }) => {
  const { exit } = useActAs();
  return (
    <div className="space-y-2" data-testid="family-own-account-only">
      <p className="text-sm text-secondary">
        You are in {subjectName ? subjectName + "'s" : "another person's"} account. The people you help, and adding a child, are in your own account.
      </p>
      <button type="button" className="btn btn-blue" onClick={() => void exit()}>Return to my account</button>
    </div>
  );
};

const RefreshAfterVerification = ({ reread }: { reread: (signal?: AbortSignal) => Promise<void> }) => {
  const { lastResult } = useProofingServiceContext();
  useEffect(() => {
    if (lastResult !== "verified") return;
    const controller = new AbortController();
    void reread(controller.signal);
    return () => controller.abort();
  }, [lastResult, reread]);
  return null;
};

export const MyProxiesSection = () => {
  const {
    proxies, isLoading, error, refetch, rereadQuietly, refetchUntilHasLogin, acceptedLink, retryAcceptedLink,
    latestUnconfirmed, confirmProxies,
  } = useMyProxies();
  // Nothing tells this page when somebody ends this account's access, so it reads its list again while seen.
  useRereadWhileSeen(true, rereadQuietly);
  // A link this account accepted that the list does not show yet is said so, with Retry, until it shows: also
  // after the wait found it once, when a later read did not (the list is still catching up). Never "no access".
  const waitingFor = acceptedLink
    && !proxies.some((proxy) => proxy.relatedPersonId === acceptedLink.relatedPersonId) ? acceptedLink : null;
  const acceptedLine = waitingFor && <AcceptedLinkLine link={waitingFor} onRetry={() => void retryAcceptedLink()} />;
  const [selectedTarget, setSelectedTarget] = useState<ActingAsTarget | null>(null);
  const [showConfirm, setShowConfirm] = useState(false);
  // Guardian-only actions are offered only from a read that still holds; each send asks again. While the newest
  // read failed, an already open form stays with its entries but is not offered anew, and cannot send.
  const mayActAsGuardian = (proxy: MyProxy) => proxy.callerIsGuardian === true && !latestUnconfirmed;
  const confirmGuardian = (proxy: MyProxy) => async (signal: AbortSignal): Promise<GuardianStanding> => {
    const fresh = await confirmProxies(signal);
    if (fresh.status !== "confirmed") return "unknown";
    const current = fresh.proxies.find((row) => row.relatedPersonId === proxy.relatedPersonId && row.subjectPatientId === proxy.subjectPatientId);
    // A whole index read can still omit a newly saved child. Only an explicit answer settles standing.
    if (current?.callerIsGuardian === false) return "denied";
    return current?.callerIsGuardian === true ? "allowed" : "unknown";
  };
  // A guardian-only form's settled answer, kept for this viewer and person after the form itself is retired.
  const [guardianAnswer, setGuardianAnswer] = useState<{ owner: string; text: string } | undefined>();
  const answerOwner = (proxy: MyProxy) => `${viewerEpoch()}|${proxy.relatedPersonId}`;
  // A fresh read can temporarily leave the child out of the list. The open draft belongs to this
  // viewer and link, and requires a fresh standing check on each send.
  const [inviteFor, setInviteFor] = useState<{ proxy: MyProxy; viewer: number }>();
  useEffect(() => onViewerChange(() => setInviteFor(undefined)), []);
  const withInvite = (content: ReactNode) => (
    <>
      {content}
      {inviteFor && inviteFor.viewer === viewerEpoch() && (
        <InviteCoGuardianDialog
          key={answerOwner(inviteFor.proxy)}
          childPatientId={inviteFor.proxy.subjectPatientId}
          childName={proxyLabels(inviteFor.proxy).subjectLabel}
          guardianLinkId={inviteFor.proxy.relatedPersonId}
          confirmEligible={confirmGuardian(inviteFor.proxy)}
          onSettled={(text) => setGuardianAnswer({ owner: answerOwner(inviteFor.proxy), text })}
          onInvited={rereadQuietly}
          onDismiss={() => setInviteFor(undefined)}
        />
      )}
    </>
  );
  // A row is a person, not a control panel: everything a guardian can do about ONE dependent lives behind
  // their row. On a phone it opens over the list; from a tablet up it sits beside it, first person open.
  const wide = useWideFamilyLayout();
  const [openProxyPicked, setOpenProxy] = useState<MyProxy | null>(null);
  // The phone sheet shows the person as the list has them NOW: their tier and flags from the latest read, and
  // closed once the list no longer has them. A snapshot taken when the row was opened is never shown.
  const openProxy = openProxyPicked
    ? proxies.find((proxy) => proxy.relatedPersonId === openProxyPicked.relatedPersonId) ?? null
    : null;
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const shownProxy = proxies.find((proxy) => proxy.relatedPersonId === selectedId) ?? proxies[0] ?? null;

  const handleSwitchIn = (proxy: MyProxy, scope?: ActingAsScope) => {
    setSelectedTarget({
      relatedPersonId: proxy.relatedPersonId,
      subjectPatientId: proxy.subjectPatientId,
      subjectName: proxy.subjectName,
      ...(scope ? { scope } : {}),
    });
    // Close the sheet BEFORE the confirm opens. Switching in leaves this screen entirely, so leaving the
    // sheet mounted underneath would stack two focus traps for a panel the guardian is done with.
    setOpenProxy(null);
    setShowConfirm(true);
  };

  const openRow = (proxy: MyProxy) => {
    setSelectedId(proxy.relatedPersonId);
    if (!wide) setOpenProxy(proxy);
  };

  if (isLoading) {
    return withInvite(
      <div className="ahr-family-list" data-testid="my-proxies-loading">
        {[...Array(2)].map((_, i) => (
          <Skeleton key={i} className="h-14 w-full rounded" />
        ))}
      </div>
    );
  }

  if (error) {
    return withInvite(
      <div className="flex items-center justify-between gap-2 p-3 rounded bg-muted text-sm text-destructive">
        <span>{error}</span>
        <Button type="button" variant="outline" size="sm" onClick={() => refetch()}>
          Retry
        </Button>
      </div>
    );
  }

  if (proxies.length === 0) {
    if (acceptedLine) return withInvite(<div className="ahr-family-list">{acceptedLine}</div>);
    return withInvite(
      // The shared empty state, with Add a child in it: the empty state is exactly where a parent adds
      // their first child. Reached only after `isLoading` returns above.
      <EmptyState
        icon={Users}
        title="You don't have access to anyone else's account"
        description="Add a child you care for."
        action={<AddDependentDialog onCreated={announceAddedChild} />}
        data-testid="my-proxies-empty"
      />
    );
  }

  // Everything a guardian can do about ONE person. The gates are unchanged and each is still compared
  // against an explicit value, so an absent flag HIDES the action rather than offering it.
  const proxyDetail = (proxy: MyProxy) => {
    const { relationshipLine, subjectLabel } = proxyLabels(proxy);
    // Whether this person can sign in is said here, rather than left to be inferred from an action
    // disappearing. Compared against explicit values: an absent flag says nothing.
    const hasLogin = proxy.subjectHasSignedInThemselves === true || proxy.subjectHasLogin;
    const login = hasLogin === true ? "Has their own login" : hasLogin === false ? "no login of their own" : "";
    return (
      <>
        <PersonHead
          name={subjectLabel}
          sub={[relationshipLine ?? PROXY_RELATIONSHIP_FALLBACK, login].filter(Boolean).join(" · ")}
          avatar={<PersonAvatar name={subjectLabel} tone={proxy.careTier === "full-proxy" ? "full" : undefined} />}
        />
        {hasLogin === true && (
          <span className="sr-only" data-testid="proxy-has-login">Can sign in themselves</span>
        )}
        {guardianAnswer?.owner === answerOwner(proxy) && (
          <div className="flex items-start justify-between gap-2">
            <p role="status" className="text-sm" data-testid="guardian-only-answer">{guardianAnswer.text}</p>
            <button type="button" className="btn btn-blue-ghost-sm" onClick={() => setGuardianAnswer(undefined)}>Dismiss</button>
          </div>
        )}
        <div className="ahr-family-actions">
          {proxy.tierUnresolved === true && (
            <p className="ahr-family-note">
              Your access to {subjectLabel}&rsquo;s account is still being set up. Check back in a minute.
            </p>
          )}
          {proxy.careTier === "assist-only" && proxy.tierUnresolved !== true && (
            <p className="ahr-family-note">
              {/* Assist-only reads; it books nothing and fills in no forms (related-persons/_index.md). */}
              You can see {subjectLabel}&rsquo;s record, but not book or fill in forms for them.
              {proxy.tierReducedForProofing ? (
                <>
                  {" "}They gave you more access than this. It starts once you finish verifying your identity, because full access lets you act on their record.
                </>
              ) : null}
            </p>
          )}
            {proxy.careTier === "scheduling-forms" && proxy.tierReducedForProofing === true && (
              <p className="ahr-family-note">
                You can still book visits and fill in forms for {subjectLabel}. Verify your identity to use full caregiver access.
              </p>
            )}
          {proxy.tierReducedForProofing === true && proxy.tierUnresolved !== true && <CaregiverVerifyAction />}
          {proxy.careTier === "assist-only" && proxy.allowBillingView === true && (
            <PersonAction
              icon={Receipt}
              label={proxy.allowBillingPay === true ? "Pay their invoices" : "See their invoices"}
              sub="Opens only their invoices. Anything you do is recorded as you, acting for them."
              onClick={() => handleSwitchIn(proxy, "billing")}
            />
          )}
          {proxy.careTier === "assist-only" && proxy.allowMessaging === true && (
            <PersonAction
              icon={MessageSquare}
              label="Message their providers"
              sub="Opens only their messages. Anything you send is recorded as you, acting for them."
              onClick={() => handleSwitchIn(proxy, "messaging")}
            />
          )}
          {/* Every tier reads (relatedPersonAuthorityMatrix allows GET at assist-only); the pages inside
            * hide the writes this tier lacks. */}
          {proxy.careTier === "assist-only" && (
            <PersonAction
              icon={ScanEye}
              label="View their record"
              sub="You can look but not change anything. What you open is recorded as you, acting for them."
              onClick={() => handleSwitchIn(proxy)}
            />
          )}
          {proxy.careTier === "assist-only" ? null : (
            <PersonAction
              icon={ArrowLeftRight}
              label="Switch into their account"
              sub="You see their record. Anything you do is recorded as you, acting for them."
              onClick={() => handleSwitchIn(proxy)}
            />
          )}
          {/* An existing login offers only a retained activation's Check; a fresh action requires a confirmed absence. */}
          {proxy.callerIsGuardian === true && (
            <ActivateChildDialog
              hasLogin={hasLogin !== false}
              confirmEligible={confirmGuardian(proxy)}
              onSettled={(text) => setGuardianAnswer({ owner: answerOwner(proxy), text })}
              childPatientId={proxy.subjectPatientId}
              guardianLinkId={proxy.relatedPersonId}
              childName={subjectLabel}
              onActivated={() => refetchUntilHasLogin(proxy.subjectPatientId)}
              renderTrigger={(open, checking) => mayActAsGuardian(proxy) && (
                <PersonAction
                  icon={HandHeart}
                  label={checking ? 'Check login setup' : 'Give them their own login'}
                  sub={checking ? 'Finish setting up their login with the email you first used.' : 'They sign in themselves. You keep access until they turn 18.'}
                  onClick={() => { setGuardianAnswer(undefined); open(); }}
                />
              )}
            />
          )}
          {/* Co-guardianship is a minor-child concept, offered only to a confirmed guardian of that child. */}
          {proxy.subjectIsMinor === true && mayActAsGuardian(proxy) && (
            <PersonAction
              icon={UserRoundPlus}
              label="Invite a co-guardian"
              sub="Another adult who can act for this child."
              onClick={() => {
                setGuardianAnswer(undefined);
                setInviteFor({ proxy, viewer: viewerEpoch() });
              }}
            />
          )}
          {/* From 16 until 18, the server asks for the teen's own contact details so the account can
            * transfer cleanly; `refetch` clears the prompt once it stops asking. */}
          {proxy.subjectNeedsTakeoverContact === true && (
            <TakeoverContactPrompt
              childPatientId={proxy.subjectPatientId}
              childName={subjectLabel}
              onCompleted={refetch}
            />
          )}
        </div>
      </>
    );
  };

  return withInvite(
    <div className="ahr-family-panes">
      {proxies.some(proxy => proxy.tierReducedForProofing === true) && <RefreshAfterVerification reread={rereadQuietly} />}
      <div>
        {acceptedLine}
        <div className="ahr-family-list">
          {proxies.map((proxy) => {
            const { relationshipLine, subjectLabel } = proxyLabels(proxy);
            const selected = wide && shownProxy?.relatedPersonId === proxy.relatedPersonId;
            // No action of its own on the row: a name that can shrink and a mark cannot overflow at 390.
            return (
              <div
                key={proxy.relatedPersonId}
                role="button"
                tabIndex={0}
                aria-current={selected ? "true" : undefined}
                onClick={() => openRow(proxy)}
                onKeyDown={(event: React.KeyboardEvent) => {
                  if (event.key !== 'Enter' && event.key !== ' ') return;
                  event.preventDefault();
                  openRow(proxy);
                }}
                className="ahr-list-card ahr-family-row"
              >
                <PersonAvatar name={subjectLabel} tone={proxy.careTier === "full-proxy" ? "full" : undefined} />
                <span className="ahr-family-row-text">
                  <span className="ahr-family-row-name">{subjectLabel}</span>
                  {relationshipLine && <span className="ahr-family-row-rel">{relationshipLine}</span>}
                </span>
                <SquareArrowRight className="ahr-family-enter" aria-hidden="true" />
              </div>
            );
          })}
        </div>
        <AddDependentDialog
          onCreated={announceAddedChild}
          renderTrigger={(open) => <AddRow label="Add a child" onClick={open} />}
        />
      </div>

      {wide && shownProxy && (
        <div className="ahr-family-pane ak-card ak-card--panel" aria-label={proxyLabels(shownProxy).subjectLabel} key={shownProxy.relatedPersonId}>
          {proxyDetail(shownProxy)}
        </div>
      )}

      <Dialog
        open={!wide && openProxy !== null}
        onOpenChange={(next) => {
          if (!next) setOpenProxy(null);
        }}
      >
        <DialogContent className="ahr-family-sheet" showCloseButton={false} key={openProxy?.relatedPersonId}>
          <DialogTitle className="sr-only">{openProxy ? proxyLabels(openProxy).subjectLabel : ""}</DialogTitle>
          <DialogDescription className="sr-only">What you can do for them</DialogDescription>
          {openProxy && proxyDetail(openProxy)}
        </DialogContent>
      </Dialog>

      <ConfirmActAsDialog
        open={showConfirm}
        target={selectedTarget}
        onOpenChange={setShowConfirm}
      />
    </div>
  );
};

const RelatedPersonsPage = ({ isRoot = false }: { isRoot?: boolean }) => {
  const { userRole, USER_ROLES, actingAs } = useAuthServiceContext();
  const isPatient = userRole === USER_ROLES.PATIENT;
  // Adding someone here grants a third person access the helper may not hold themselves; the matrix allows
  // it at full access only.
  const { proxies: myProxies, listAnswered: myListAnswered } = useMyProxies();
  const actingTier = actingAs
    ? proxyStanding(myProxies, actingAs.relatedPersonId, myListAnswered)
    : undefined;
  const mayManage = isPatient && (!actingAs || mayManageRelatedPersonsAsProxy(actingTier));
  const mayManagePerson = (person?: RelatedPerson | null) => mayManage && !guardianKeepsGrant(person);

  /**
 * Which direction the patient is looking at. Outbound first because it is the one with an action -
 * a parent lands here to switch into a child's account, and the inbound list is a thing they check
 * rather than a thing they do.
 *
 * Tabs only where there are two of them: the outbound half is gated on `isPatient`, so a clinician
 * reading this page through the chart has one direction and keeps the plain stacked layout.
 */
  const showDirectionTabs = isRoot && isPatient;
  const inviteLabel = showDirectionTabs ? "Invite a caregiver" : "Invite someone";
  const [direction, setDirection] = useState<RelatedDirection>("outbound");
  const { patientState } = usePatientServiceContext();
  const subjectIsMinor = isMinorPatient(patientState);
  const actingProxy = actingAs && myProxies.find((proxy) => proxy.relatedPersonId === actingAs.relatedPersonId
    && proxy.subjectPatientId === actingAs.subjectPatientId);
  const switchedIntoChild = actingProxy?.subjectIsMinor
    ?? Boolean(actingAs && patientState?.id === actingAs.subjectPatientId && subjectIsMinor);
  const mayEditPersonDetails = (person?: RelatedPerson | null) => {
    const switchedInLink = actingAs && person?.id && person.id !== actingAs.relatedPersonId
      && person.patient?.reference === `Patient/${actingAs.subjectPatientId}`;
    const detailsReadOnly = switchedInLink && (coGuardianDetailsReadOnly(person)
      || (switchedIntoChild && hasRecordedGuardianship(person)));
    return mayManagePerson(person) && !detailsReadOnly;
  };
  const { createReferenceObject, transformToCodeableConcept } =
    useFhirServiceContext();
  const {
    cachedForPatientId: relatedPersonsOwner,
    inviteRelatedPerson,
    updateRelatedPerson,
    fetchRelatedPerson,
    fetchRelatedPersonIdentity,
    deleteRelatedPerson,
    transformToFhirRelatedPerson,
    transformFromFhirRelatedPerson,
    relatedPersonsList: rawRelatedPersonsList,
    fetchRelatedPersonsWithPolling,
  } = useRelatedPersonServiceContext();
  // The cache outlives a change of patient: read only the patient on screen.
  const relatedPersonsGuard = patientCacheGuard(relatedPersonsOwner, patientState?.id);
  const relatedPersonsList = relatedPersonsGuard.list(rawRelatedPersonsList);
  const { putAuthority, getAuthorities } = useRelatedPersonAuthorityService();

  const { loading, error, refused } = useFhirRelatedPersons();

  const { owner: familyOwner, live: isLiveFamilyOwner } = useListOwner(patientState?.id);
  // Opening the phone sheet transfers the read for this link. Keep its last confirmed first-sign-in answer.
  const confirmedJoins = useMemo(() => new Map<string, boolean>(), [familyOwner]);
  const [selection, setSelection] = useState<{ owner: ListOwner; person: RelatedPerson } | null>(null);
  const selectedRelatedPerson = selection?.owner === familyOwner && relatedPersonsGuard.owned ? selection.person : null;
  const setSelectedRelatedPerson = useCallback((next: SetStateAction<RelatedPerson | null>) => {
    if (!isLiveFamilyOwner(familyOwner)) return;
    setSelection(previous => {
      if (!isLiveFamilyOwner(familyOwner)) return previous;
      const person = typeof next === "function" ? next(previous?.owner === familyOwner ? previous.person : null) : next;
      return person ? { owner: familyOwner, person } : null;
    });
  }, [familyOwner, isLiveFamilyOwner]);
  const [showDisplaySheet, setShowDisplaySheet] = useState<boolean>(false);
  // The person sheet shows their details, or what they may do.
  const [sheetView, setSheetView] = useState<"details" | "permissions" | "activity">("details");
  // Beside the list, their activity opens over the page.
  const [activityOpen, setActivityOpen] = useState(false);
  // Remove duplicates from the list based on ID
  const uniqueRelatedPersonsList = relatedPersonsList.reduce(
    (acc: RelatedPerson[], current) => {
      const x = acc.find((item) => item.id === current.id);
      if (!x) {
        return acc.concat([current]);
      } else {
        return acc;
      }
    },
    [],
  );

  // From a tablet up the first person is open beside the list; on a phone only the one tapped.
  const wide = useWideFamilyLayout();
  const shownPerson = showDirectionTabs && wide
    ? uniqueRelatedPersonsList.find((person) => person.id === selectedRelatedPerson?.id) ?? uniqueRelatedPersonsList[0] ?? null
    : selectedRelatedPerson;

  // The grants list and first-sign-in refresh belong to the patient's own view.
  const ownerReadsGrants = mayManage && !actingAs;
  const [grants, setGrants] = useState<AuthorityGrant[] | null>(null);
  const shownIdentity = useRelatedPersonIdentity(
    !showDirectionTabs || direction === "inbound" ? shownPerson?.id : undefined,
    shownPerson?.name,
    {
      followFirstSignIn: ownerReadsGrants && inviteAnswerOf(shownPerson) === "accepted" && !endedFor(grants, shownPerson?.id),
      confirmedJoins,
      rereadOnReturn: ownerReadsGrants,
    },
  );
  const {
    name: selectedName,
    proofingStatus: shownProofing,
    loading: shownIdentityLoading,
    failed: shownIdentityFailed,
    joined: shownJoined,
  } = shownIdentity;

  // Each row's tier comes from the patient's own grants; unread grants leave the rows without one.
  // The grants list is the owner's alone: a switched-in helper never reads it, and an answer that
  // lands after switching in is dropped.
  // Whether the list says what it knows of every link (a server that reports `complete`), so an absent link is unknown.
  const [grantsReportStates, setGrantsReportStates] = useState(false);
  const grantsRead = useRef(0);
  // `owned`: a read made by a reread with a deadline publishes only while that reread still admits it.
  const loadGrants = useCallback(async (owned?: { signal?: AbortSignal; admit: () => boolean }) => {
    const read = ++grantsRead.current;
    if (!ownerReadsGrants) {
      setGrants(null);
      return;
    }
    const publishes = () => read === grantsRead.current && (!owned || owned.admit());
    try {
      const { grants: next, complete } = await getAuthorities(owned?.signal);
      if (publishes()) {
        setGrants(next ?? []);
        setGrantsReportStates(complete !== undefined);
      }
    } catch (err) {
      console.error("Failed to load care access grants:", err);
      if (publishes()) setGrants(null);
    }
  }, [getAuthorities, ownerReadsGrants]);
  useEffect(() => {
    void loadGrants();
  }, [loadGrants, relatedPersonsList.length]);
  // An open invitation is answered in the other person's session. While one is shown, the owner's list and grants
  // are read again on return and on a bounded schedule, so the card moves on without a reload. For the patient's
  // own list only: the reread is scoped to the patient on screen, and its newest read wins.
  const waitingOnAnInvitation = ownerReadsGrants && !!patientState
    && relatedPersonsList.some((person) => inviteAnswerOf(person) === "pending");
  const ownerScopeRef = useRef({ owner: ownerReadsGrants, patientId: patientState?.id });
  ownerScopeRef.current = { owner: ownerReadsGrants, patientId: patientState?.id };
  const familyLifetime = useLifetime();
  useRereadWhileInvited(waitingOnAnInvitation, async (stillCurrent, signal) => {
    if (!patientState) return;
    // The owner, patient and viewer this reread is for. The list read publishes only as the newest for this
    // patient (the service's cache owner); the owner-only grants read is not even started for anyone else.
    const alive = familyLifetime();
    const patientId = patientState.id;
    const sameOwner = () => stillCurrent() && alive()
      && ownerScopeRef.current.owner && ownerScopeRef.current.patientId === patientId;
    await fetchRelatedPersonsWithPolling(patientState, true, { signal, admit: sameOwner });
    if (!sameOwner()) return;
    await loadGrants({ signal, admit: sameOwner });
  });
  // Only a grant in force is shown as what they may do; one still being decided or unreadable is not.
  const grantFor = (relatedPersonId?: string) =>
    grants?.find((grant) => grant.relatedPersonId === relatedPersonId && isCurrentGrant(grant));
  // The tier a row says: see `tierShownFor`. What this session's invite wrote never stands over the server's answer.
  const tierShownFor = (relatedPersonId?: string): AuthorityTier | undefined =>
    tierShownForGrants(grants, grantsReportStates, relatedPersonId, relatedPersonId ? written[relatedPersonId]?.tier : undefined);
  // What this session's invites wrote. The list grows before the grant is written, so the first
  // grants read can miss it; the card and row show this until a read has it.
  const [written, setWritten] = useState<Record<string, CareAccessState>>({});
  const holdWritten = (relatedPersonId: string | undefined, tier: AuthorityTier, chosen?: InviteGrants) => {
    if (!relatedPersonId) return;
    setWritten((current) => ({ ...current, [relatedPersonId]: writtenAuthorityState(tier, chosen) }));
    void loadGrants();
  };
  const [showAddEditModal, setShowAddEditModal] = useState<boolean>(false);
  const [editingRelatedPerson, setEditingRelatedPerson] =
    useState<RelatedPerson | null>(null);
  const [submitting, setSubmitting] = useState(false);
  // Why the last save from this opening of the dialog was not made, said inside it.
  const [saveProblem, setSaveProblem] = useState<FamilySaveProblem | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [photo, setPhoto] = useState<Attachment | undefined>();
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [loadingRelatedPerson, setLoadingRelatedPerson] = useState(false);
  // Close an open editor when the viewer or the grant changes and their details become read-only.
  const editingBlocked = Boolean(editingRelatedPerson?.id) && !mayEditPersonDetails(
    relatedPersonsList.find((person) => person.id === editingRelatedPerson?.id) ?? editingRelatedPerson,
  );
  useEffect(() => {
    if (!editingBlocked) return;
    setShowAddEditModal(false);
    setShowDeleteModal(false);
    setEditingRelatedPerson(null);
  }, [editingBlocked]);
  // An ended guardianship has no access left to end, so its details can still be edited but it offers no removal; a
  // confirmation already open when the grants say it ended closes.
  const editingEnded = Boolean(editingRelatedPerson?.id) && endedFor(grants, editingRelatedPerson?.id);
  useEffect(() => {
    if (editingEnded) setShowDeleteModal(false);
  }, [editingEnded]);
  // The link, then its access. Once the link exists, a retry re-sends only the access the server did not confirm
  // (a full resubmit would mint a duplicate link), and an access decision that ended here creates nothing again.
  // Each opening of the dialog is its own. Shared with RelatedPersonModal.tsx / EditRelatedPersonPage.tsx.
  const invite = useInviteAuthority(putAuthority);
  // A new opening of the dialog (or its close): no retry, decision or busy state of an earlier one carries over.
  const resetInviteForm = () => {
    invite.reset();
    setSubmitting(false);
    setSaveProblem(null);
  };
  // What the server said about each new link's email, kept by link so a retry of its access reports the same answer.
  // Only the opening and viewer that sent the create keep its answer: a retired one never overwrites a newer one's.
  const mailByLink = useRef(new Map<string, InvitationMail | undefined>());
  useEffect(() => onViewerChange(() => mailByLink.current.clear()), []);
  const createRelatedPersonFor = useCallback((stillCurrent: () => boolean) => async (payload: Record<string, unknown>) => {
    const { relatedPerson, mail } = await inviteRelatedPerson(payload);
    if (relatedPerson?.id && stillCurrent()) mailByLink.current.set(relatedPerson.id, mail);
    return relatedPerson;
  }, [inviteRelatedPerson]);
  // Another viewer, practice or acted-as link: the dialog is usable again, whatever an earlier viewer left running,
  // and says nothing about that viewer's save.
  useEffect(() => onViewerChange(() => {
    setSubmitting(false);
    setSaveProblem(null);
    // What this viewer's invites wrote is theirs to be shown, never another person's.
    setWritten({});
  }), []);

  const isNew = !editingRelatedPerson;

  const methods = useForm({
    defaultValues: {
      email: "",
      active: true,
      gender: "",
      birthDate: "",
      tier: "assist-only",
      allowMessaging: false,
      allowBillingView: false,
      allowBillingPay: false,
      name: [
        {
          family: "",
          given: [""],
          prefix: ["none"],
          suffix: ["none"],
          use: "official",
        },
      ],
      relationship: [],
      communication: [],
      identifier: [],
      address: [],
      telecom: [],
    },
  });

  const { handleSubmit, reset, setValue } = methods;

  // Improved form initialization function
  const initForm = (relatedPerson: RelatedPerson) => {
    const { photo: relatedPersonPhoto, formData } =
      transformFromFhirRelatedPerson(relatedPerson);

    // Ensure arrays have at least empty values to prevent validation errors
    const cleanedFormData = {
      ...formData,
      name: formData.name?.map((name: HumanName | undefined) => ({
        ...name,
        prefix: [(name?.prefix?.filter((p: string) => p && p.trim() !== "")?.[0]) || "none"],
        suffix: [(name?.suffix?.filter((s: string) => s && s.trim() !== "")?.[0]) || "none"],
        given: name?.given?.filter((g: string) => g && g.trim() !== "") || [""],
        family: name?.family || "",
        use: name?.use || "official",
      })) || [
        {
          family: "",
          given: [""],
          prefix: ["none"],
          suffix: ["none"],
          use: "official",
        },
      ],
    };

    // Reset the form with cleaned data
    reset(cleanedFormData);

    // Explicitly set individual fields that might be missing
    if (formData.birthDate) {
      setValue("birthDate", formData.birthDate);
    }

    if (formData.gender) {
      setValue("gender", formData.gender);
    }

    // Handle prefix and suffix specifically
    if (formData.name && formData.name[0]) {
      setValue("name.0.prefix.0", formData.name[0].prefix?.[0] || "none");
      setValue("name.0.suffix.0", formData.name[0].suffix?.[0] || "none");
    }

    setPhoto(relatedPersonPhoto);
  };

  useFhirRelatedPersonBroadcast();
  useFhirRelatedPersonTargetedBroadcast({
    relatedPerson: selectedRelatedPerson || undefined,
    isOpen: showDisplaySheet,
    onUpdate: (updatedRelatedPerson) => {
      setSelectedRelatedPerson(updatedRelatedPerson);
      if (editingRelatedPerson?.id === updatedRelatedPerson.id) {
        setEditingRelatedPerson(updatedRelatedPerson);
        initForm(updatedRelatedPerson);
      }
    },
    onDelete: () => {
      setShowDisplaySheet(false);
      setSelectedRelatedPerson(null);
      setEditingRelatedPerson(null);
    },
  });

  const viewRelatedPerson = (relatedPerson: RelatedPerson) => {
    setSelectedRelatedPerson(relatedPerson);
    setSheetView("details");
    setShowDisplaySheet(true);
  };

  // Improved edit click handler
  const handleEditClick = async (
    event: React.MouseEvent,
    relatedPerson: RelatedPerson,
  ) => {
    event.stopPropagation();
    if (!mayEditPersonDetails(relatedPerson)) return;

    // First set the editing person and open modal
    setEditingRelatedPerson(relatedPerson);
    resetInviteForm();
    const current = invite.begin();
    setShowAddEditModal(true);
    setLoadingRelatedPerson(true);

    try {
      // Fetch the latest data
      const fetchedRelatedPerson = await fetchRelatedPerson(
        relatedPerson.id as string,
      );

      const identity = fetchedRelatedPerson.name?.length ? undefined : await fetchRelatedPersonIdentity(relatedPerson.id as string);
      if (!current()) return;
      // The editable label belongs to this link; the helper's own account name is the initial value.
      initForm({ ...fetchedRelatedPerson, name: fetchedRelatedPerson.name ?? identity?.name });

      // Update the editing person with fetched data
      setEditingRelatedPerson(fetchedRelatedPerson);
    } catch (err) {
      if (!current()) return;
      console.error("Error loading related person:", err);
      toast.error("We could not load their details. Try again.", {
        position: "top-right",
      });
    } finally {
      if (current()) setLoadingRelatedPerson(false);
    }
  };

  const handleAddClick = () => {
    setEditingRelatedPerson(null);
    resetInviteForm();
    reset({
      email: "",
      active: true,
      gender: "",
      birthDate: "",
      tier: "assist-only",
      allowMessaging: false,
      allowBillingView: false,
      allowBillingPay: false,
      name: [
        {
          family: "",
          given: [""],
          prefix: ["none"],
          suffix: ["none"],
          use: "official",
        },
      ],
      relationship: [],
      communication: [],
      identifier: [],
      address: [],
      telecom: [],
    });
    setPhoto(undefined);
    setShowAddEditModal(true);
  };

  const onSubmit = async (data: any) => {
    if (editingBlocked) return;
    if (!patientState) {
      toast.error("We could not tell whose account this is. Reload the page.", {
        position: "top-right",
      });
      return;
    }

    // Everything this submit does later belongs to this opening of the dialog only.
    const current = invite.begin();
    setSubmitting(true);
    setSaveProblem(null);

    try {
      // Extract all the fields from the form data
      const { email } = data;

      // Get name information
      const nameData = data.name && data.name[0] ? data.name[0] : {};
      const firstname =
        nameData.given && nameData.given[0] ? nameData.given[0] : "";
      const lastname = nameData.family || "";

      const relationship = data.relationship || [];
      const tier: AuthorityTier = (data.tier as AuthorityTier) || "assist-only";
      // The Separately grants chosen on the patient's invitation, written with the tier.
      const grants: InviteGrants | undefined = isPatient
        ? { allowMessaging: data.allowMessaging === true, allowBillingView: data.allowBillingView === true, allowBillingPay: data.allowBillingPay === true }
        : undefined;

      if (isNew) {
        // Validate required fields for creation
        if (!email || !email.trim()) {
          toast.error("Email is required.", {
            position: "top-right",
          });
          setSubmitting(false);
          return;
        }

        if (!firstname || !firstname.trim()) {
          toast.error("First name is required.", {
            position: "top-right",
          });
          setSubmitting(false);
          return;
        }

        if (!lastname || !lastname.trim()) {
          toast.error("Last name is required.", {
            position: "top-right",
          });
          setSubmitting(false);
          return;
        }

        if (!relationship || relationship.length === 0) {
          toast.error("Relationship is required.", {
            position: "top-right",
          });
          setSubmitting(false);
          return;
        }

        // Create the thin-link RelatedPerson (minimum capture - no demographics), then apply the
        // chosen F1 tier via the separate authority endpoint.
        const retrying = !!invite.pending;
        const step = await invite.submit(
            {
              email: email.trim(),
              firstname: firstname.trim(),
              lastname: lastname.trim(),
              tier,
              grants,
              relationship: transformToCodeableConcept(relationship) as any,
              patient: createReferenceObject(
                "Patient",
                patientState.id as string,
                formatFhirHumanName(patientState.name),
              ),
              ...(photo && { photo }),
            },
            createRelatedPersonFor(current),
            current,
        );
        // Closed, reopened or another viewer meanwhile: nothing here is about the dialog now on screen.
        if (step.kind === "gone") return;
        if (step.kind === "retry") {
          // The link exists; its access was not confirmed, so the same access is offered again.
          toast.error(step.message, { position: "top-right" });
          setSaveProblem({ kind: "failed", message: step.message });
          return;
        }
        if (step.kind === "review") {
          // The link exists; this access decision is over. Nothing more is sent from here, and the person's
          // card shows what is in force. Nothing this form chose is shown as written.
          toast.error(step.message, { position: "top-right" });
          resetInviteForm();
          setShowAddEditModal(false);
          void loadGrants();
          return;
        }
        holdWritten(step.relatedPerson.id, tier, grants);

        const mail = step.relatedPerson.id ? mailByLink.current.get(step.relatedPerson.id) : undefined;
        const notice = invitationMailNotice(mail, retrying ? "them" : firstname.trim());
        toast[notice.tone](`${notice.text} ${INVITATION_SENT_DETAIL}`, { position: "top-right" });
        setShowAddEditModal(false);
      } else {
        // For update, we still need to transform to FHIR format
        const normalizedData = {
          ...data,
          name: data.name?.map((n: HumanName) => ({
            ...n,
            prefix: (n.prefix || []).filter((p: string) => p && p !== "none"),
            suffix: (n.suffix || []).filter((s: string) => s && s !== "none"),
          })),
        };
        const saved = await updateRelatedPerson({
          id: editingRelatedPerson?.id,
          ...transformToFhirRelatedPerson(normalizedData, patientState, photo),
        });
        if (!current()) return;
        setSelectedRelatedPerson(previous => previous?.id === saved.id ? saved : previous);
        setEditingRelatedPerson(previous => previous?.id === saved.id ? saved : previous);

        toast.success(FAMILY_SAVED, {
          position: "top-right",
        });
        setShowAddEditModal(false);

        // After successful update, refresh the list data without page reload
        setTimeout(() => {
          window.dispatchEvent(new CustomEvent("relatedPersonUpdated"));
        }, 100);
      }
    } catch (error: unknown) {
      if (!current()) return;
      console.error(
        `Error ${isNew ? "creating" : "updating"} related person:`,
        error,
      );
      console.error("Failed to update contact:", error);
      toast.error(familySaveFailure(error, isNew), { position: "top-right" });
      // The dialog stays open with what was entered, and says why here.
      setSaveProblem(familySaveProblem(error, isNew));
    } finally {
      if (current()) setSubmitting(false);
    }
  };

  const handleDeleteRelatedPerson = async () => {
    if (!editingRelatedPerson || actingAs || editingBlocked || editingEnded) return;

    setDeleting(true);
    try {
      await deleteRelatedPerson(editingRelatedPerson);
      setShowDeleteModal(false);
      setShowAddEditModal(false);
      setEditingRelatedPerson(null);

      // After successful delete, refresh the list data without page reload
      toast.success("Person removed.", {
        position: "top-right",
      });
      setTimeout(() => {
        window.dispatchEvent(new CustomEvent("relatedPersonDeleted"));
      }, 100);
    } catch (error) {
      console.error("Failed to delete related person:", error);
      toast.error("We could not remove this person. Try again.", {
        position: "top-right",
      });
    } finally {
      setDeleting(false);
    }
  };

  const handlePhotoChange = (newPhoto: Attachment | undefined) => {
    setPhoto(newPhoto);
  };

  const renderContent = () => {
    // Who they are to me, what they may do, and whether their identity is verified.
    const personSub = (person: RelatedPerson, withTier: boolean) => {
      const relationship = person.relationship?.[0]?.text
        ? person.relationship[0].text.charAt(0).toUpperCase() + person.relationship[0].text.slice(1)
        : "";
      const grant = grantFor(person.id);
      return [
        relationship,
        withTier && grant ? TIER_LABELS[grant.tier] : "",
        person.id === shownPerson?.id && !shownIdentityLoading && shownProofing === "verified" ? "identity verified" : "",
      ].filter(Boolean).join(" · ");
    };
    // Only ever the shown person's own answer: the hook says loading until it has read THIS id.
    const shownDisplayName = shownIdentityLoading || shownIdentityFailed ? "" : formatFhirHumanName(selectedName, { emptyText: "" });
    // The phone sheet says the tier in the line; beside the list the choices below say it.
    const personHead = (person: RelatedPerson, withTier = !wide) => {
      const pending = person.id !== shownPerson?.id || shownIdentityLoading;
      const name = pending
        ? "Loading their name…"
        : shownIdentityFailed
          ? "We could not load their name"
          : shownDisplayName || person.relationship?.[0]?.text || "No name given";
      const grant = grantFor(person.id);
      const photo = person.photo?.[0];
      return (
        <PersonHead
          name={name}
          sub={personSub(person, withTier)}
          avatar={
            <PersonAvatar
              name={pending || shownIdentityFailed ? "" : name}
              photoUrl={scannedPhotoSrc(photo)}
              tone={personTone(person, grant?.tier, !!grant && !pending && shouldShowPendingProofingBadge(grant.tier, shownProofing, subjectIsMinor))}
            />
          }
          aside={mayEditPersonDetails(person) ? (
            <button
              type="button"
              className="ahr-family-edit"
              onClick={(event) => {
                if (!wide) setShowDisplaySheet(false);
                void handleEditClick(event, person);
              }}
            >
              <UserRoundPen aria-hidden="true" />Edit{" "}<span className="sr-only">their details</span>
            </button>
          ) : undefined}
        />
      );
    };
    // Without the right to manage, the person's details are all there is to show.
    const readOnlyDetails = (person: RelatedPerson) => (
      <>
        {guardianKeepsGrant(person) && <p className="care-access-sub">{GUARDIAN_KEEPS_GRANT_MESSAGE}</p>}
        <FhirRelatedPersonDisplay
          relatedPerson={person}
          setShowDisplaySheet={setShowDisplaySheet}
          selectedRelatedPerson={person}
        />
      </>
    );
    const activityView = (person: RelatedPerson) => (
      <section className="ahr-family-activity-view" aria-label="Their activity on your record">
        <p className="care-access-title">Their activity on your record</p>
        <p className="care-access-sub">{shownDisplayName || "This person"}</p>
        {person.id && <PersonActivity key={person.id} relatedPersonId={person.id} />}
      </section>
    );
    const closePerson = () => {
      setShowDisplaySheet(false);
      setSelectedRelatedPerson(null);
    };

    const inboundList = (
      <div className={showDirectionTabs ? "ahr-family-panes" : undefined}>
        <div>
          <div className="ahr-family-list">
            {uniqueRelatedPersonsList.map((relatedPerson: RelatedPerson) => (
              <RelatedPersonRow
                key={relatedPerson.id}
                relatedPerson={relatedPerson}
                onSelect={viewRelatedPerson}
                subjectIsMinor={subjectIsMinor}
                tier={tierShownFor(relatedPerson.id)}
                ended={endedFor(grants, relatedPerson.id)}
                selected={showDirectionTabs && wide && shownPerson?.id === relatedPerson.id}
                identity={shownPerson?.id === relatedPerson.id ? shownIdentity : undefined}
                followFirstSignIn={ownerReadsGrants}
                rereadOnReturn={ownerReadsGrants}
                confirmedJoins={confirmedJoins}
                schedulingFormsDuringProofing={grantFor(relatedPerson.id)?.schedulingFormsDuringProofing}
              />
            ))}
          </div>
          {showDirectionTabs && mayManage && (
            <AddRow label={inviteLabel} onClick={handleAddClick} testId="invite-someone" />
          )}
        </div>
        {showDirectionTabs && wide && shownPerson && (
          <div className="ahr-family-pane ak-card ak-card--panel" aria-label="The person open" key={shownPerson.id}>
            {personHead(shownPerson)}
            {mayManagePerson(shownPerson) ? (
              <CareAccess
                subjectIsMinor={subjectIsMinor}
                actingAs={actingAs}
                key={shownPerson.id}
                relatedPerson={shownPerson}
                written={shownPerson.id ? written[shownPerson.id] : undefined}
                showHead={false}
                onSaved={() => void loadGrants()}
                secondaryAction={
                  <InboundAccessActions
                    variant="button"
                    relatedPerson={shownPerson}
                    joined={shownJoined}
                    displayName={shownDisplayName || "this person"}
                    grant={grantFor(shownPerson.id)}
                    ended={endedFor(grants, shownPerson.id)}
                    permissionsReadOnly={Boolean(actingAs)}
                    onRevoked={closePerson}
                  />
                }
              />
            ) : readOnlyDetails(shownPerson)}
            {mayManage && (
              <div className="ahr-family-actions ahr-family-pane-more">
                <PersonAction icon={ScanEye} label="Their activity on your record" onClick={() => setActivityOpen(true)} />
              </div>
            )}
            <Dialog open={activityOpen} onOpenChange={setActivityOpen}>
              <DialogContent className="ahr-family-sheet ahr-family-sheet--page">
                <DialogTitle className="sr-only">Their activity on your record</DialogTitle>
                <DialogDescription className="sr-only">What they opened or changed, and when.</DialogDescription>
                {activityOpen && activityView(shownPerson)}
              </DialogContent>
            </Dialog>
          </div>
        )}
      </div>
    );

    return (
      <>
        {/* OUTBOUND - "Accounts I can access": the other patients this person holds a proxy grant over,
            who they can switch INTO. Gated on `isPatient`, the current account's own role, so it never
            renders for staff reading a patient's related persons; useMyProxies mirrors the same gate. */}
        {isPatient && (!showDirectionTabs || direction === "outbound") && (
          <section aria-label="People I help">
            {!showDirectionTabs && (<div>
              <h3 className="ak-section-title">People I help</h3>
              <p className="text-sm text-secondary">
                Accounts of people you help. You can switch into them.
              </p>
            </div>)}
            {actingAs ? <OwnAccountOnly subjectName={actingAs.subjectName} /> : (
              <>
                <MyProxiesSection />
                <details className="mt-3 text-sm">
                  <summary className="ak-link cursor-pointer">Help an adult</summary>
                  <p className="mt-2">Ask them to open Family &amp; caregivers in their own account and select Invite a caregiver.</p>
                </details>
              </>
            )}
          </section>
        )}

        {/* INBOUND - "people who can access my account". The pending-invitation surface lives in the app
            chrome (RelatedPersonInvitationNotice, on every screen); do not re-add it here, or one
            invitation gets two surfaces and two answers. */}
        {(!showDirectionTabs || direction === "inbound") && (<>
        {!showDirectionTabs && (<h3 className="ak-section-title mb-2">{isPatient ? "People who can access my account" : "People who can access this patient's account"}</h3>)}
        {/* Staff on a minor's chart record an adult's in-person guardian declaration; the server decides who may. */}
        {!isPatient && subjectIsMinor && patientState?.id && (
          <div className="mb-2 flex justify-end">
            <RecordGuardianDialog
              key={patientState.id}
              childPatientId={patientState.id}
              childName={[patientState.name?.[0]?.given?.[0], patientState.name?.[0]?.family].filter(Boolean).join(" ") || "this patient"}
              onRecorded={() => { void fetchRelatedPersonsWithPolling(patientState, true); }}
            />
          </div>
        )}
        {isPatient && !mayManage && (
          <p className="text-sm text-muted-foreground mb-2" data-testid="proxy-cannot-manage-related">
            {describeProxyCannotManageRelatedPersons(actingAs?.subjectName)}
          </p>
        )}

        {loading ? (
          <div className="ahr-family-list">
            {[...Array(3)].map((_, i) => (
              <Skeleton key={i} className="h-14 w-full rounded" />
            ))}
          </div>
        ) : error && refused ? (
          // Refused, so neither empty nor worth retrying: access to this list is the server's to decide.
          <p role="status" className="text-sm text-muted-foreground" data-testid="related-persons-refused">
            {isPatient
              ? "You don't have access to see who can access this account."
              : "You don't have access to see who can access this patient's account."}
          </p>
        ) : error ? (
          <div className="flex flex-col items-center font-normal justify-center p-8 text-center space-y-5">
            <Users className="h-16 w-16 text-secondary mt-6" />
            <div>
              <h3 className="ak-section-title mb-3">
                We could not load this list
              </h3>
              <p className="text-muted-foreground">Try again later.</p>
            </div>
            <Button
              className="cursor-pointer bg-primary rounded p-2 text-white hover:bg-primary/80 px-4"
              onClick={() => window.location.reload()}
            >
              Retry
            </Button>
          </div>
        ) : !loading && uniqueRelatedPersonsList.length === 0 ? (
          /* The shared empty state, branched on audience: this list has the patient's own mount and the
             chart a clinician opens. Guarded by `!loading`, so it cannot speak for an unanswered list. */
          <EmptyState
            icon={Users}
            title={isPatient ? "Nobody added yet" : "No family members or caregivers added yet"}
            description={
              isPatient
                ? "Add family members or caregivers who help with your care or whom a practice should contact."
                : "Add the people involved in this patient's care so their details stay up to date."
            }
            action={mayManage ? (
              <div className="flex flex-wrap justify-center items-center gap-2">
                <Button className="bg-primary" onClick={handleAddClick}>
                  <Plus /> {inviteLabel}
                </Button>
                <NobodyToAdd />
              </div>
            ) : undefined}
            data-testid="related-persons-empty"
          />
        ) : inboundList}</>)}

        {/* A person on a phone: who they are, then what can be done about them, over the list. */}
        {showDirectionTabs && (
          <Dialog open={!wide && showDisplaySheet && !!selectedRelatedPerson} onOpenChange={setShowDisplaySheet}>
            <DialogContent
              key={selectedRelatedPerson?.id}
              className={sheetView === "details" ? "ahr-family-sheet" : "ahr-family-sheet ahr-family-sheet--page"}
              showCloseButton={sheetView !== "details"}
            >
              {selectedRelatedPerson && mayManage && sheetView === "activity" ? (
                <>
                  <DialogTitle className="sr-only">Their activity on your record</DialogTitle>
                  <DialogDescription className="sr-only">What they opened or changed, and when.</DialogDescription>
                  {activityView(selectedRelatedPerson)}
                </>
              ) : selectedRelatedPerson && mayManagePerson(selectedRelatedPerson) && sheetView === "permissions" ? (
                <>
                  <DialogTitle className="sr-only">{actingAs ? "View permissions" : "Update permissions"}</DialogTitle>
                  <DialogDescription className="sr-only">What this person may do for this account.</DialogDescription>
                  <CareAccess
                    subjectIsMinor={subjectIsMinor}
                    actingAs={actingAs}
                    key={selectedRelatedPerson.id}
                    relatedPerson={selectedRelatedPerson}
                    written={selectedRelatedPerson.id ? written[selectedRelatedPerson.id] : undefined}
                    onSaved={() => {
                      void loadGrants();
                      setSheetView("details");
                    }}
                  />
                </>
              ) : selectedRelatedPerson ? (
                <>
                  <DialogTitle className="sr-only">{shownDisplayName || "This person"}</DialogTitle>
                  <DialogDescription className="sr-only">What you can do about their access.</DialogDescription>
                  {personHead(selectedRelatedPerson)}
                  <div className="ahr-family-actions">
                    {mayManage ? (
                      <InboundAccessActions
                        relatedPerson={selectedRelatedPerson}
                        joined={selectedRelatedPerson.id === shownPerson?.id ? shownJoined : undefined}
                        displayName={shownDisplayName || "this person"}
                        grant={grantFor(selectedRelatedPerson.id)}
                        ended={endedFor(grants, selectedRelatedPerson.id)}
                        onUpdatePermissions={() => setSheetView("permissions")}
                        permissionsReadOnly={Boolean(actingAs)}
                        onShowActivity={() => setSheetView("activity")}
                        onRevoked={closePerson}
                      />
                    ) : readOnlyDetails(selectedRelatedPerson)}
                  </div>
                </>
              ) : null}
            </DialogContent>
          </Dialog>
        )}

        {/* Sheet component for displaying Related Person details */}
        {!showDirectionTabs && (
        <Sheet open={showDisplaySheet && !!selectedRelatedPerson} onOpenChange={setShowDisplaySheet}>
          <SheetContent className="ak-panel gap-0 sm:max-w-none" side="right">
            {mayManagePerson(selectedRelatedPerson) && selectedRelatedPerson && sheetView === "permissions" ? (
              <>
                {/* Radix needs a title; the section below names the person visibly. */}
                <SheetHeader className="sr-only">
                  <SheetTitle>{actingAs ? "View permissions" : "Update permissions"}</SheetTitle>
                  <SheetDescription>What this person may do for this account.</SheetDescription>
                </SheetHeader>
                <div className="ak-overlay__body flex-1">
                  <CareAccess
                    subjectIsMinor={subjectIsMinor}
                    actingAs={actingAs}
                    key={selectedRelatedPerson.id}
                    relatedPerson={selectedRelatedPerson}
                    written={selectedRelatedPerson.id ? written[selectedRelatedPerson.id] : undefined}
                    onSaved={() => {
                      void loadGrants();
                      setSheetView("details");
                    }}
                  />
                </div>
              </>
            ) : (
              <>
                <SheetHeader className="ak-overlay__header">
                  <SheetTitle>{isPatient ? "Their details" : "Family member or caregiver"}</SheetTitle>
                  <SheetDescription className="sr-only">Who this person is and what they may do.</SheetDescription>
                </SheetHeader>
                {/* The details are the body, not the header's description: a description is drawn small and muted. */}
                <div className="ak-overlay__body flex-1">
                {selectedRelatedPerson && (
                  <FhirRelatedPersonDisplay
                    relatedPerson={selectedRelatedPerson}
                    setShowDisplaySheet={setShowDisplaySheet}
                    handleEditClick={mayEditPersonDetails(selectedRelatedPerson) ? handleEditClick : undefined}
                    selectedRelatedPerson={selectedRelatedPerson}
                  />
                )}
                {mayManage && selectedRelatedPerson && (
                  <div className="mt-4">
                    <InboundAccessActions
                      relatedPerson={selectedRelatedPerson}
                      joined={selectedRelatedPerson.id === shownPerson?.id ? shownJoined : undefined}
                      displayName={formatFhirHumanName(selectedName, { emptyText: "" }) || "this person"}
                      grant={grantFor(selectedRelatedPerson.id)}
                      ended={endedFor(grants, selectedRelatedPerson.id)}
                      onUpdatePermissions={() => setSheetView("permissions")}
                      permissionsReadOnly={Boolean(actingAs)}
                      onRevoked={() => {
                        setShowDisplaySheet(false);
                        setSelectedRelatedPerson(null);
                      }}
                    />
                  </div>
                )}
                </div>
              </>
            )}
          </SheetContent>
        </Sheet>
        )}

        {/* Add/Edit Modal */}
        <Dialog
          open={showAddEditModal}
          onOpenChange={(open) => {
            setShowAddEditModal(open);
            if (!open) resetInviteForm();
          }}
        >
          <DialogContent className={isPatient && isNew ? "ahr-family-invite-dialog w-full sm:max-w-md max-h-[90vh] overflow-y-auto" : "sm:max-w-3xl max-h-[90vh] overflow-y-auto lg:p-6 md:p-6 p-3"}>
            <DialogHeader>
              <DialogTitle>
                {editingRelatedPerson
                  ? "Edit their details"
                  : (isPatient ? inviteLabel : "Add a family member or caregiver")}
              </DialogTitle>
              {isPatient && isNew && (
                <DialogDescription>They’ll receive an email explaining how to sign in and use the access you choose.</DialogDescription>
              )}
            </DialogHeader>

            {loadingRelatedPerson ? (
              <div className="flex justify-center items-center py-20">
                <AppSpinner />
              </div>
            ) : (
              <FormProvider {...methods}>
                <form onSubmit={handleSubmit(onSubmit)}>
                  <FhirRelatedPerson
                    elevated={false}
                    disabled={submitting}
                    isNew={isNew}
                    photo={photo}
                    onPhotoChange={handlePhotoChange}
                    patientVoice={isPatient && isNew}
                  />

                  {saveProblem && (
                    <p role="alert" data-problem={saveProblem.kind} className="mt-4 text-sm text-destructive">
                      {saveProblem.message}
                    </p>
                  )}

                  <div className="flex justify-end gap-2 mt-6">
                    {editingRelatedPerson && !actingAs && !editingEnded && (
                      <Button
                        type="button"
                        variant="destructive"
                        onClick={() => setShowDeleteModal(true)}
                        disabled={submitting}
                      >
                        Delete
                      </Button>
                    )}
                    {/* The patient's invite has no Cancel: the dialog's X already closes it. */}
                    {!(isPatient && isNew) && (
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => {
                          resetInviteForm();
                          setShowAddEditModal(false);
                        }}
                        disabled={submitting}
                      >
                        Cancel
                      </Button>
                    )}
                    <Button type="submit" className={isPatient && isNew ? "btn btn-green" : "btn btn-blue"} disabled={submitting}>
                      {submitting
                        ? "Saving..."
                        : invite.pending
                        ? "Retry"
                        : editingRelatedPerson
                        ? "Update"
                        : isPatient
                        ? "Send invitation"
                        : "Create"}
                    </Button>
                  </div>
                </form>
              </FormProvider>
            )}

            {/* Delete Confirmation Dialog */}
            <Dialog open={showDeleteModal && !actingAs && !editingEnded} onOpenChange={setShowDeleteModal}>
              <DialogContent className="sm:max-w-md lg:p-6 md:p-6 p-3">
                <DialogHeader className="text-start">
                  <DialogTitle>{isPatient ? "Remove this person" : "Remove this person"}</DialogTitle>
                  <DialogDescription>
                    {isPatient
                      ? "They will no longer be listed on your record, and any access you gave them ends. This cannot be undone."
                      : "Remove this person? Any access they had ends. This cannot be undone."}
                  </DialogDescription>
                </DialogHeader>
                <div className="flex justify-end gap-2 mt-4">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setShowDeleteModal(false)}
                  >
                    Cancel
                  </Button>
                  <Button
                    type="button"
                    variant="destructive"
                    onClick={handleDeleteRelatedPerson}
                  >
                    {deleting ? "Deleting..." : "Delete"}
                  </Button>
                </div>
              </DialogContent>
            </Dialog>
          </DialogContent>
        </Dialog>
      </>
    );
  };

  if (isRoot) {
    return (
      <div className="ahr-family-page">
        <div className="ahr-family-pagehead">
          <div className="ahr-family-titles">
            {/* The deck goes straight from the title to the tabs; the line under it stays by Spencer's
                2026-09-05 ruling ("go ahead and add them back in for now"). */}
            <h1 className="ahr-view-title ahr-family-title">Family &amp; caregivers</h1>
            <p className="ak-page-title__sub">
              People connected to your care and emergency support.
            </p>
          </div>
          {/* Two directions that must never blur, so two tabs rather than two stacked sections. Patient
              mount only: on the staff chart there is one direction, and a lone tab is worse than a stack. */}
          {showDirectionTabs && (
            <Tabs value={direction} onValueChange={(value) => setDirection(value as RelatedDirection)}>
              <TabsList variant="line" className="ahr-family-tabs">
                <TabsTrigger value="outbound">People I help</TabsTrigger>
                <TabsTrigger value="inbound">{actingAs ? "People who help them" : "People who help me"}</TabsTrigger>
              </TabsList>
            </Tabs>
          )}
          {showDirectionTabs && direction === "outbound" && mayManage && !actingAs && (
            <Button type="button" onClick={() => {
              setDirection("inbound");
              handleAddClick();
            }}>
              <Plus /> {inviteLabel}
            </Button>
          )}
        </div>
        {renderContent()}
      </div>
    );
  }

  return <div>{renderContent()}</div>;
};

export default RelatedPersonsPage;
