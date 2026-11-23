import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { ChevronRight, CreditCard, FileText, Mail, Scale, Share2, ShieldCheck, TriangleAlert, UsersRound, Wallet } from "lucide-react";
import { useAuthServiceContext } from "../../../services/AuthService";
import { useStaffPermissionServiceContext } from "../../../services/StaffPermissionService";
import { useBillingContext } from "../../../services/BillingContext";
import { useFhirPractitioners } from "../../../hooks";
import { useBAAService, type BaaRecord } from "../../../services/BAAService";
import { useOrganizationOwnerService, type OwnerState } from "../../../services/OrganizationOwnerService";
import { useOrganizationContractorsService, type OrganizationContractorRow } from "../../../services/OrganizationContractorsService";
import OrganizationOwnerNotice from "../../../components/OrganizationOwnerNotice/OrganizationOwnerNotice";
import { useOwnerCandidates } from "../../../components/OrganizationOwnerNotice/useOwnerCandidates";
import { referencesPractitioner } from "../../../components/OrganizationOwnerNotice/ownerReference";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "../../../components/ui/sheet";
import { formatFhirHumanName } from "../../../utils/fhirHumanName";
import { practiceTimeZoneOf } from "../../../utils/practiceTimezone";
import { chargeDay } from "../../SubscriptionPage/chargeDate";
import { formatDayMonthYear } from "../../../utils/dateUtils";
import ContractorAccessSection from "./ContractorAccessSection";
import AgencyAutopaySection, { autopayStatus } from "./AgencyAutopaySection";
import Part2DeclarationSection from "./Part2DeclarationSection";
import { useContractorAutopayService, type AutopayPage } from "../../../services/ContractorAutopayService";
import { isSaveRetired, useSaveScope } from "../../../utils/saveOperation";
import { isAutopayOperationId, autopayHolder, readAutopayHold, writeAutopayHold, newAutopayOperationId } from "../../../utils/autopaySetup";
import PracticeClosureStatus from "./PracticeClosure/PracticeClosureStatus";
import { PRACTICE_CLOSURE_PATH } from "./PracticeClosure/closureText";
import { isUnderClosure, usePracticeClosure } from "../../../services/PracticeClosureService";
import { readOperatingScope } from "../../../utils/operatingScope";
import "./PracticeAccountPage.css";
import WordPressConnectionSection from './WordPressConnectionSection';
import CampaignSendingDomainSection from "./CampaignSendingDomainSection";
import StaffInvitationSenderSection from "./StaffInvitationSenderSection";

type Panel = "agency" | "owner" | "autopay" | "part2" | "wordpress";

const formatMoney = (cents: number) =>
  new Intl.NumberFormat(undefined, { style: "currency", currency: "USD" }).format(cents / 100);
// The card on file, or nothing when the server sent no usable detail.
const cardLabel = (method: { brand: string; last4: string; label: string } | null) =>
  method?.label?.trim() || (method?.last4 ? `${method.brand ? `${method.brand} ` : "Card "}ending ${method.last4}` : undefined);

// admin-v2 .acctrow: one account destination on the shared list card, its icon at the left and the
// chevron at the right. A row that opens nothing (a status that could not be read) draws no chevron.
const AccountRow = ({ icon: Icon, title, details, onOpen }: {
  icon: typeof FileText;
  title: string;
  details: (string | undefined)[];
  onOpen?: () => void;
}) => {
  const body = (
    <>
      <Icon className="practice-account__icon" aria-hidden />
      <span className="flex min-w-0 flex-1 flex-col gap-[3px]">
        <span className="ak-card__title ak-card__title--lead">{title}</span>
        {details.filter(Boolean).map((detail) => <span key={detail} className="ak-card__description">{detail}</span>)}
      </span>
      {onOpen && <ChevronRight className="ak-chev" aria-hidden />}
    </>
  );
  const layout = "ak-row min-h-16 w-full items-start gap-[14px] text-left";
  return onOpen
    ? <button type="button" className={layout} onClick={onOpen}>{body}</button>
    : <div className={layout}>{body}</div>;
};

// The owner banner is static; ownership that needs action keeps the owner notice at the top.
const PracticeAccountPage = () => {
  const navigate = useNavigate();
  const { currentOrganization, currentUser, USER_ROLES, actingAs, actingAsSessionRef } = useAuthServiceContext();
  const receivingOnly = readOperatingScope(currentOrganization) === "receiving";
  const { activeWorkspace, canManage, canView, permissionsSettled } = useStaffPermissionServiceContext();
  const billing = useBillingContext();
  const { practitionersList } = useFhirPractitioners();
  const { getBaa } = useBAAService();
  const { fetchOwner } = useOrganizationOwnerService();
  const { listContractors } = useOrganizationContractorsService();
  const { listArrangements } = useContractorAutopayService();

  const canManageOrganization = canManage("organization");
  const isAdminWorkspace = activeWorkspace === USER_ROLES.ADMIN;
  const practitionerId = currentUser?.fhir?.resourceType === "Practitioner" ? currentUser.fhir.id : undefined;
  const isViewer = (reference: string | undefined) => referencesPractitioner(reference, practitionerId);

  const [owner, setOwner] = useState<OwnerState | "checking" | undefined>("checking");

  const [baaRecord, setBaaRecord] = useState<BaaRecord | "checking" | undefined>("checking");
  const [contractors, setContractors] = useState<OrganizationContractorRow[] | "checking" | undefined>("checking");
  const [panel, setPanel] = useState<Panel | null>(null);
  // A billing warning may link straight to contractor access; it opens once, and only where that row is offered.
  const [searchParams, setSearchParams] = useSearchParams();
  const askedFor = searchParams.get("panel");
  const linkedPanel: Panel | null = askedFor === "agency" || askedFor === "part2" ? askedFor : null;
  const openedFromLink = useRef(false);
  useEffect(() => {
    if (openedFromLink.current || !linkedPanel || !isAdminWorkspace) return;
    openedFromLink.current = true;
    setPanel(linkedPanel);
  }, [linkedPanel, isAdminWorkspace]);
  const settingsViewer = `${currentUser?.fhir?.resourceType}/${currentUser?.fhir?.id}|${actingAs?.relatedPersonId ?? ""}|${actingAsSessionRef?.current ?? ""}`;
  const autopayOwner = JSON.stringify([currentOrganization?.id, settingsViewer, isAdminWorkspace, canManageOrganization]);
  const autopayScope = useSaveScope(autopayOwner);
  const [autopayRead, setAutopayRead] = useState<{ owner: string; page?: AutopayPage; checking: boolean }>({ owner: autopayOwner, checking: true });
  const autopayPage = autopayRead.owner === autopayOwner ? autopayRead.page : undefined;
  const arrangements = autopayRead.owner !== autopayOwner || autopayRead.checking ? "checking" : autopayPage?.arrangements;
  const [autopayRefresh, setAutopayRefresh] = useState(0);
  const [autopayReadingMore, setAutopayReadingMore] = useState(false);
  const autopayCursors = useRef(new Set<string>());
  const { view: closure, reload: reloadClosure } = usePracticeClosure(currentOrganization?.id);
  const [closureNotice, setClosureNotice] = useState<{ organizationId?: string; text: string }>();
  const closureRead = typeof closure === "string" ? undefined : closure;
  const underClosure = closureRead ? isUnderClosure(closureRead) : false;
  const emailSetupOrgId = permissionsSettled && isAdminWorkspace && canManageOrganization && !underClosure
    ? currentOrganization?.id
    : undefined;
  const emailSetupOpen = Boolean(emailSetupOrgId) && askedFor === "email";
  const activePanel = emailSetupOpen ? "email" : panel;
  const closePanel = (open: boolean) => {
    if (open) return;
    setPanel(null);
    if (emailSetupOpen) {
      const next = new URLSearchParams(searchParams);
      next.delete("panel");
      setSearchParams(next, { replace: true });
    }
  };
  const noticeFor = currentOrganization?.id;
  const onReopened = (notice: string) => {
    setClosureNotice({ organizationId: noticeFor, text: notice });
    reloadClosure();
    void billing.refreshBilling();
  };

  const ownerState = owner === "checking" ? undefined : owner;
  const viewerIsOwner = isViewer(ownerState?.ownerPractitionerId);
  const canReadBaa = canManageOrganization || viewerIsOwner === true;

  useEffect(() => {
    if (!currentOrganization?.id) return;
    let active = true;
    // A re-read keeps the last answer on screen until the new one arrives.
    fetchOwner(currentOrganization.id)
      .then((state) => active && setOwner(state))
      .catch(() => active && setOwner(undefined));
    return () => {
      active = false;
    };
  }, [currentOrganization?.id, fetchOwner]);

  // The notice reports every ownership change it makes, including a handover.
  const onOwnerStateChange = useCallback((state: OwnerState | undefined) => {
    if (state) setOwner(state);
  }, []);

  useEffect(() => {
    if (!canReadBaa) return;
    let active = true;
    setBaaRecord("checking");
    getBaa()
      .then((record) => active && setBaaRecord(record))
      .catch(() => active && setBaaRecord(undefined));
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canReadBaa, currentOrganization?.id]);

  useEffect(() => {
    if (!isAdminWorkspace) return;
    let active = true;
    setContractors("checking");
    listContractors()
      .then(({ contractors: rows }) => active && setContractors(rows))
      .catch(() => active && setContractors(undefined));
    return () => {
      active = false;
    };
  }, [isAdminWorkspace, listContractors, currentOrganization?.id, panel]);

  useEffect(() => {
    const organizationId = currentOrganization?.id;
    if (!isAdminWorkspace || !canManageOrganization || !organizationId) return;
    const operation = autopayScope.start();
    setAutopayRead({ owner: autopayOwner, checking: true });
    setAutopayReadingMore(false);
    autopayCursors.current.clear();
    listArrangements({ ...operation.transport, organizationId })
      .then((page) => { operation.admit(); if (page.nextCursor) autopayCursors.current.add(page.nextCursor); setAutopayRead({ owner: autopayOwner, page, checking: false }); })
      .catch((failure) => { if (operation.belongs() && !isSaveRetired(failure)) setAutopayRead({ owner: autopayOwner, checking: false }); });
    return () => operation.retire();
  }, [autopayOwner, isAdminWorkspace, listArrangements, currentOrganization?.id, autopayRefresh, autopayScope]);

  const readMoreAutopay = async () => {
    const organizationId = currentOrganization?.id;
    if (!isAdminWorkspace || !canManageOrganization || !organizationId || !autopayPage?.nextCursor || autopayReadingMore) return;
    const operation = autopayScope.start();
    const original = autopayPage;
    setAutopayReadingMore(true);
    try {
      const next = await operation.step(() => listArrangements({ ...operation.transport, organizationId }, original.nextCursor));
      operation.admit();
      if ((next.nextCursor && autopayCursors.current.has(next.nextCursor)) || next.arrangements.some((row) => original.arrangements.some((prior) => prior.contractorId === row.contractorId && JSON.stringify(prior) !== JSON.stringify(row)))) throw new Error("The auto-pay list could not be completed.");
      if (next.nextCursor) autopayCursors.current.add(next.nextCursor);
      setAutopayRead({ owner: autopayOwner, checking: false, page: { ...next, arrangements: [...original.arrangements, ...next.arrangements.filter((row) => !original.arrangements.some((prior) => prior.contractorId === row.contractorId))] } });
    } catch {
      if (operation.belongs()) setAutopayRead({ owner: autopayOwner, checking: false, page: { ...original, complete: false } });
    } finally { if (operation.belongs()) setAutopayReadingMore(false); operation.retire(); }
  };

  useEffect(() => {
    if ((!isAdminWorkspace || !canManageOrganization) && panel === "autopay") setPanel(null);
  }, [isAdminWorkspace, canManageOrganization, panel]);

  useEffect(() => {
    const returnedOperation = searchParams.get("autopayOperation");
    const contractorId = searchParams.get("autopayContractor");
    if (!isAdminWorkspace || !currentOrganization?.id || !isAutopayOperationId(returnedOperation) || !contractorId) return;
    const row = autopayPage?.arrangements.find((entry) => entry.contractorId === contractorId && entry.setup?.operationId === returnedOperation);
    if (!row) return;
    const holder = autopayHolder(settingsViewer, currentOrganization.id, contractorId);
    if (!readAutopayHold(holder)) writeAutopayHold(holder, { operationId: returnedOperation, opening: newAutopayOperationId(), attempt: newAutopayOperationId(), sent: true });
    setPanel("autopay");
  }, [searchParams, settingsViewer, currentOrganization?.id, isAdminWorkspace, autopayPage]);

  const ownerNeedsAttention = Boolean(
    ownerState && (ownerState.needsOwner || isViewer(ownerState.pendingTransferToPractitionerId)),
  );
  const ownerPicker = useOwnerCandidates(practitionersList, undefined, canManage("staff") && (ownerNeedsAttention || panel === "owner"), currentOrganization?.id);

  const nameOf = (reference: string | undefined) => {
    const id = reference?.split("/").pop();
    const found = practitionersList.find((entry) => entry.practitioner.id === id)?.practitioner.name?.[0];
    return found ? formatFhirHumanName(found) : undefined;
  };

  // A custom agreement awaiting counter-signature arrives in `pending`, beside whatever is in force.
  const baaAwaitingCountersign =
    baaRecord !== "checking" && baaRecord !== undefined && (Boolean(baaRecord.pending) || baaRecord.status === "pending");

  const baaSummary =
    baaRecord === "checking"
      ? "Checking…"
      : baaRecord === undefined
        ? "BAA status unavailable."
        : baaRecord.currentUnconfirmed
          ? "Your signature is recorded; the agreement now in force could not be confirmed."
        : baaRecord.status === "active"
          ? `Signed${baaRecord.signedAt ? ` ${formatDayMonthYear(baaRecord.signedAt)}` : ""}${baaRecord.signedBy?.name ? ` by ${baaRecord.signedBy.name}${baaRecord.signedBy.title ? `, ${baaRecord.signedBy.title}` : ""}` : ""}.${baaAwaitingCountersign ? " A replacement is waiting for our counter-signature." : ""}`
          : baaAwaitingCountersign
            ? "Waiting for our counter-signature."
            : "Not yet signed.";

  const subscription = billing.subscription;
  // Billing is the practice's, so its dates are the practice's calendar days, as on the Subscription page.
  const practiceZone = practiceTimeZoneOf(currentOrganization) ?? undefined;
  const subscriptionFacts = subscription
    ? [
        `${formatMoney(subscription.monthlyTotalCents)}/month`,
        subscription.cancelAtPeriodEnd
          ? subscription.paidThrough ? `paid through ${formatDayMonthYear(chargeDay(subscription.paidThrough, subscription.paidThroughInstant, practiceZone))}, will not renew` : "will not renew"
          : subscription.nextChargeAt ? `next charge ${formatDayMonthYear(chargeDay(subscription.nextChargeAt, subscription.nextChargeInstant, practiceZone))}` : undefined,
        cardLabel(subscription.paymentMethod),
      ].filter(Boolean).join(" · ") + "."
    : undefined;

  const activeAgencies = Array.isArray(contractors) ? contractors.filter((c) => !c.revokedAt) : [];
  const agencySummary =
    contractors === "checking"
      ? "Checking…"
      : contractors === undefined
        ? "Contractor access could not be checked."
        : activeAgencies.length === 0
          ? "No contractor currently has access. Review access history or authorize a contractor."
          : `${activeAgencies.map((c) => c.name || "A contractor").join(", ")} ${activeAgencies.length === 1 ? "has" : "have"} platform manager access.`;

  const ownerName = nameOf(ownerState?.ownerPractitionerId);
  const ownerSince = ownerState?.acceptedAt ? formatDayMonthYear(ownerState.acceptedAt) : undefined;
  const ownerSummary =
    owner === "checking"
      ? "Checking…"
      : owner === undefined
        ? "Ownership could not be checked."
        : ownerState?.needsOwner
          ? "This practice has no owner yet."
          : [
              ownerName && ownerSince
                ? `${ownerName} · owner since ${ownerSince}.`
                : ownerName ? `${ownerName} owns this practice.` : viewerIsOwner ? "You own this practice." : "This practice has an owner.",
              ownerState?.pendingTransferToPractitionerId
                ? `The owner stays the same until ${nameOf(ownerState.pendingTransferToPractitionerId) ?? "the nominated person"} accepts.`
                : undefined,
            ].filter(Boolean).join(" ");

  return (
    <div className="practice-account">
      <div>
        <h1 className="ak-page-title">Practice account</h1>
        <p className="ak-page-title__sub">Manage your agreement, subscription, ownership and contractor access.</p>
      </div>

      <div className="ak-page-body">
      {closureNotice && closureNotice.organizationId === currentOrganization?.id && (
        <div className="ak-notice ak-notice--success" role="status">
          <span className="ak-notice__description">{closureNotice.text}</span>
        </div>
      )}

      {underClosure && closureRead ? (
        <PracticeClosureStatus
          key={`${currentOrganization?.id}:${closureRead.closure?.status}:${closureRead.closure?.closedAt}`}
          read={closureRead}
          organizationId={currentOrganization?.id ?? ""}
          practiceName={closureRead.preview?.practiceName ?? currentOrganization?.name ?? "This practice"}
          onReopened={onReopened}
          onChanged={reloadClosure}
          timeZone={practiceTimeZoneOf(currentOrganization)}
        />
      ) : ownerNeedsAttention ? (
        <OrganizationOwnerNotice
          organizationId={currentOrganization?.id}
          canNominate={canManageOrganization}
          candidates={ownerPicker.candidates}
          onOwnerStateChange={onOwnerStateChange}
        />
      ) : viewerIsOwner ? (
        <div className="ak-card ak-card--panel ak-card--muted ak-card--flat flex items-start gap-3">
          <ShieldCheck className="practice-account__icon" aria-hidden />
          <div className="flex min-w-0 flex-col gap-[3px]">
            <p className="ak-card__title ak-card__title--lead">You own this practice</p>
            <p className="ak-card__description">Only the practice owner can transfer ownership or close this practice.</p>
          </div>
        </div>
      ) : null}

      {!underClosure && (
      <div className="ak-card ak-card--panel">
        <AccountRow icon={FileText} title="Business Associate Agreement" details={[baaSummary]} onOpen={() => navigate("../baa", { relative: "path" })} />
        {!receivingOnly && (
          <AccountRow
            icon={CreditCard}
            title="Subscription"
            details={[subscriptionFacts, "View your plan, clinician seats and add-ons."]}
            onOpen={() => navigate("/dashboard/subscription")}
          />
        )}
        {isAdminWorkspace && <AccountRow icon={UsersRound} title="Contractor access" details={[agencySummary]} onOpen={() => setPanel("agency")} />}
        {emailSetupOrgId && (
          <AccountRow
            icon={Mail}
            title="Email setup"
            details={["Set up and verify your practice’s email domain."]}
            onOpen={() => {
              const next = new URLSearchParams(searchParams);
              next.set("panel", "email");
              setSearchParams(next);
            }}
          />
        )}
        {isAdminWorkspace && canManageOrganization && currentOrganization?.id && <AccountRow icon={Share2} title="Connect WordPress" details={["Connect a website to this practice for public forms and portals."]} onOpen={() => setPanel("wordpress")} />}
        {isAdminWorkspace && Array.isArray(arrangements) && arrangements.length > 0 && (
          <AccountRow
            icon={Wallet}
            title="Contractor auto-pay"
            details={arrangements.map((row) => (row.contractorName || "Your contractor") + ": " + autopayStatus(row) + ".")}
            onOpen={() => setPanel("autopay")}
          />
        )}
        {isAdminWorkspace && (arrangements === undefined || autopayPage?.complete === false) && (
          <AccountRow icon={Wallet} title="Contractor auto-pay" details={["We could not check contractor auto-pay. Try again."]} onOpen={() => setPanel("autopay")} />
        )}
        <AccountRow icon={Share2} title="Practice owner" details={[ownerSummary]} onOpen={() => setPanel("owner")} />
        {/* Admins only, as the route admits: the practice's own declaration, opened and read fresh each time. */}
        {isAdminWorkspace && currentOrganization?.id && (
          <AccountRow
            icon={Scale}
            title="Part 2 program status"
            details={["Does your practice run a substance use disorder program covered by the federal privacy rule called Part 2?"]}
            onOpen={() => setPanel("part2")}
          />
        )}
        {closureRead?.isOwner ? (
          <AccountRow
            icon={TriangleAlert}
            title="Close this practice"
            details={[
              "Deactivate and archive this practice. Review the consequences before confirming.",
              "Patient records are preserved; the owner can reopen the practice.",
            ]}
            onOpen={() => navigate(PRACTICE_CLOSURE_PATH)}
          />
        ) : closure === "denied" || closure === "failed" ? (
          <AccountRow
            icon={TriangleAlert}
            title="Close this practice"
            details={[closure === "denied"
              ? "Closure status is not available to you."
              : "Whether this practice can be closed could not be checked."]}
          />
        ) : null}
      </div>
      )}
      </div>

      <Sheet open={activePanel !== null} onOpenChange={closePanel}>
        <SheetContent className="ak-panel gap-0 sm:max-w-none">
          <SheetHeader className="ak-overlay__header">
            <SheetTitle>{activePanel === "email" ? "Email setup" : activePanel === "wordpress" ? "Connect WordPress" : activePanel === "agency" ? "Contractor access" : activePanel === "autopay" ? "Contractor auto-pay" : activePanel === "part2" ? "Part 2 program status" : "Practice owner"}</SheetTitle>
            <SheetDescription>
              {activePanel === "email" ? "Verify the domain your practice sends email from." : activePanel === "wordpress" ? "Use your existing practice on your WordPress website." : activePanel === "agency"
                ? "Who from an outside contractor can manage this practice."
                : activePanel === "autopay"
                  ? "What your contractor may charge for its services, and the card it uses."
                  : activePanel === "part2"
                  ? "Whether this practice's programs are covered by 42 CFR Part 2."
                  : "The one person nobody else can remove from this practice's account."}
            </SheetDescription>
          </SheetHeader>
          <div className="ak-overlay__body flex-1">
          {activePanel === "email" && emailSetupOrgId && (
            <div key={JSON.stringify([emailSetupOrgId, settingsViewer])} className="space-y-5">
              <CampaignSendingDomainSection />
              <StaffInvitationSenderSection />
              <StaffInvitationSenderSection patientReminders />
              {canView("campaigns") && (
                <Link className="btn btn-blue-ghost" to="/dashboard/campaigns/sending-domain#mailing-address">
                  Campaign mailing address
                </Link>
              )}
            </div>
          )}
          {activePanel === "wordpress" && isAdminWorkspace && canManageOrganization && currentOrganization?.id && (
            <WordPressConnectionSection key={currentOrganization.id} organizationId={currentOrganization.id} />
          )}
          {activePanel === "agency" && (
            <ContractorAccessSection key={`${currentOrganization?.id ?? ""}|${currentUser?.fhir?.resourceType}/${currentUser?.fhir?.id}`} organizationId={currentOrganization?.id} viewerIsOwner={viewerIsOwner} onRowsRead={setContractors} />
          )}
          {activePanel === "autopay" && isAdminWorkspace && currentOrganization?.id && (
            <div className="flex flex-col gap-3">
              {Array.isArray(arrangements) && <AgencyAutopaySection key={autopayOwner} arrangements={arrangements} organizationId={currentOrganization.id} viewerId={settingsViewer} canManage={isAdminWorkspace && canManageOrganization && Boolean(currentUser?.fhir?.id)} mayAccept={autopayPage?.complete === true} />}
              {arrangements === "checking" && <p role="status">Checking contractor auto-pay…</p>}
              {(arrangements === undefined || autopayPage?.complete === false) && <p role="status">We could not fully check contractor auto-pay.</p>}
              {autopayPage?.nextCursor && <button type="button" disabled={autopayReadingMore} onClick={() => void readMoreAutopay()}>Check remaining setups</button>}
              <button type="button" onClick={() => setAutopayRefresh((value) => value + 1)}>Check contractor auto-pay</button>
            </div>
          )}
          {activePanel === "part2" && isAdminWorkspace && currentOrganization?.id && (
            <Part2DeclarationSection key={currentOrganization.id} organizationId={currentOrganization.id} />
          )}
          {activePanel === "owner" && (
            <OrganizationOwnerNotice
              organizationId={currentOrganization?.id}
              canNominate={canManageOrganization}
              candidates={ownerPicker.candidates}
              onOwnerStateChange={onOwnerStateChange}
            />
          )}
          </div>
        </SheetContent>
      </Sheet>
    </div>
  );
};

export default PracticeAccountPage;
