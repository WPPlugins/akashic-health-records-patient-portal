import { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { Loader2 } from "lucide-react";

import {
  useAssistantService,
  type AssistantDestinationLink,
} from "../../services/AssistantService.tsx";
import { useAuthServiceContext, useStaffPermissionServiceContext } from "../../services";
import { readPracticeSetupHints } from "../../utils/practiceSetupHints";
import { Input } from "../ui/input.tsx";
import { SquareArrowRightEnter } from "../ui/square-arrow-right-enter.tsx";
import { useSetupNudge } from "./useSetupNudge.ts";
import "./AssistantPanel.css";
import { SupportTicketForm, type SupportTicketState } from "./SupportTicketForm.tsx";
import type { SupportTicketOutcome, SupportTicketRequest } from "./supportTicketRequest.ts";
import { PatientSupportTicketForm } from "./PatientSupportTicketForm.tsx";
import { isPatientExperience } from "../../utils/mountContext.ts";
import { doorFor } from "../../pages/DashboardPage/HomePage/patientHomeDoors";
import { assistantSubject, useAssistantConversation, type AssistantConversation, type Turn } from "./useAssistantConversation.ts";
import { useAssistantSetupHints } from "./useAssistantSetupHints";
import { forThisViewer, ownedRead } from "../../utils/ownedRead";
import { onViewerChange } from "../../utils/writeThroughHold";

/**
 * The assistant's conversation, rendered inside the setup & help widget., slices 4 and 5.
 *
 * IT IS THE WIDGET'S `children` AND NOTHING ELSE, which is what built the container for:
 * *"the same surface later becomes the in-product assistant... it renders a MODE and a HEADLINE handed to
 * it."* No new chrome, no second floating thing, and the phone/collapse/z-order rules already settled
 * there are inherited rather than re-decided.
 *
 * WHAT THIS COMPONENT MAY AND MAY NOT DO
 *
 * **It never composes an answer.** The prose and the destinations both come from the server, which
 * grounded them against what this caller can reach. A client that appended "you might also try..." would
 * be adding an ungrounded suggestion to a grounded answer, and the reader cannot tell them apart.
 * **It renders links only from `destinations`.** The server discards any completion whose prose
 * contains a path, so there is never a URL in the text to linkify - and building one here would be
 * putting back exactly what the server threw away.
 * **A destination may carry a visit the server resolved**, and this composes the route for it - route
 * shapes are the client's to know. The model never wrote that id: it chose a numbered entry from facts
 * the server had already fetched, so there is nothing here it could have invented.
 */

/** Kept small on purpose: this is a help widget, not a chat product. */
const MAX_TURNS = 6;

/**
 * Where a destination goes, including the one visit the server may have resolved.
 *
 * Only the record destination takes a visit. A visitId arriving on anything else is ignored rather than
 * appended, because `/dashboard/my-appointments/visit/x` is not a route and would land on nothing.
 */
export const destinationHref = (destination: AssistantDestinationLink): string => {
  const visitId = destination.params?.visitId;

  return visitId && destination.id === 'patient-record'
    ? `${destination.path}/visit/${encodeURIComponent(visitId)}`
    : destination.path;
};

export interface AssistantPanelProps {
  /**
 * Opens the support-ticket form. Optional on purpose: the escalation link renders only when this
 * is supplied, so the panel can never offer an action it cannot carry out.
 */
  onSubmitTicket?: () => void;
  /**
   * What this assistant is helping the reader USE, in their own words - "the patient portal", "the
   * front desk", "your admin workspace". Only the empty state reads it.
   *
   * Defaulted rather than required so no caller is broken by it, and the default is decided by the
   * MOUNT rather than by a role: a patient is never told they are in a "workspace", which is a word
   * that means nothing on their side of the product.
   */
  workspaceLabel?: string;
  /** Held by the mount so the conversation outlives a closed panel; alone, the panel keeps its own. */
  store?: AssistantConversation;
  /** A page's help request and prefill reference; consumed once and never over an open draft. */
  ticketRequest?: Pick<SupportTicketRequest, "reference" | "opening">;
  /** The viewer and practice the request was made for; a reference filled in for one is dropped when it changes. */
  requestOwner?: string;
  /** Reports what the panel opened so the mount stops holding the request. */
  onTicketRequestTaken?: (outcome: Exclude<SupportTicketOutcome, "refused">, opening: string) => void;
}

export const AssistantPanel = ({
  onSubmitTicket,
  store,
  ticketRequest,
  requestOwner,
  onTicketRequestTaken,
  workspaceLabel = isPatientExperience() ? "the patient portal" : "this workspace",
}: AssistantPanelProps = {}) => {
  const { ask } = useAssistantService();
  const readSetupHints = useAssistantSetupHints();
  const { canManage } = useStaffPermissionServiceContext();
  const pending = useRef(new Set<AbortController>());
  useEffect(() => {
    const cancel = () => pending.current.forEach((controller) => controller.abort());
    const unsubscribe = onViewerChange(cancel);
    return () => { unsubscribe(); cancel(); };
  }, []);
  const navigate = useNavigate();
  const location = useLocation();
  const inputRef = useRef<HTMLInputElement>(null);
  const transcriptRef = useRef<HTMLDivElement>(null);
  /*
   * WHICH VIEW THE PANEL IS SHOWING. Spencer, 2026-09-08: "when you click 'or submit a support
   * ticket' it just displays the support ticket form in the ai assistant overlay."
   *
   * State, not a route: the panel is a layer over whatever page the reader was on, and navigating
   * would take away the screen they are trying to get help with. Going back restores the
   * conversation because the transcript was never unmounted.
   */
  const { nudge, probe: probeSetup } = useSetupNudge();

  // A conversation belongs to its page; the mount holds it so closing the panel keeps it.
  const local = useAssistantConversation(assistantSubject(location), requestOwner);
  const { conversation, update, isLive } = store ?? local;
  const { turns, draft, asking, showingTicket, supportTicket } = conversation;
  const setDraft = (value: string) => update(() => ({ draft: value }));
  const setShowingTicket = (value: boolean) => update(() => ({ showingTicket: value }));

  // An open draft may hold unsent words, so a request never replaces it; either outcome consumes the request.
  const requestedOpening = ticketRequest?.opening;
  useEffect(() => {
    if (!ticketRequest) return;
    if (supportTicket?.reference) {
      setShowingTicket(true);
      onTicketRequestTaken?.("existing-receipt", ticketRequest.opening);
      return;
    }
    const hasDraft = Boolean(showingTicket || supportTicket?.subject || supportTicket?.body);
    const reference = ticketRequest.reference;
    update(() => ({
      showingTicket: true,
      supportTicket: hasDraft ? supportTicket : reference ? {
        subject: "Help with an invitation that is on hold",
        body: `Reference: ${reference}\n\n`,
      } : undefined,
    }));
    onTicketRequestTaken?.(hasDraft ? "existing-draft" : "filled", ticketRequest.opening);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- one take per opening, read as it arrives
  }, [requestedOpening]);

  const { currentOrganization, currentUser } = useAuthServiceContext();
  const practiceName = currentOrganization?.name?.trim() ?? "";
  // The crumb row already names the current page; read it once the route has rendered.
  const [pageTitle, setPageTitle] = useState("");
  useEffect(() => {
    const crumbRow = document.querySelector("[data-akashic-crumb-actions]")?.parentElement;
    setPageTitle(crumbRow?.querySelector("[data-slot=breadcrumb-page]")?.textContent?.trim() ?? "");
  }, [location.pathname, location.hash]);

  /*
   * THE NEWEST EXCHANGE IS THE ONE YOU CAME BACK FOR, so the transcript holds its bottom rather than
   * its top. It runs on `asking` as well as on the turn count: an answer arriving replaces
   * "Thinking..." with prose several lines longer, which pushes the bottom down after the turn
   * itself was added.
   */
  useEffect(() => {
    const transcript = transcriptRef.current;
    if (transcript) transcript.scrollTop = transcript.scrollHeight;
  }, [turns, asking]);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const question = draft.trim();
    if (!question || asking) return;

    // The question is shown immediately, before the answer exists - otherwise the widget looks frozen
    // for the length of a model call and people press the button again.
    const askedFor = conversation.id;
    const ownsQuestion = forThisViewer(() => isLive(askedFor));
    update((current) => ({ draft: "", asking: true, turns: [...current.turns, { question }].slice(-MAX_TURNS) }));

    try {
      const reply = await ownedRead(async (request) => {
        const setupHints = await readSetupHints(request);
        request.admit();
        const practiceSetupSteps = canManage("organization") ? readPracticeSetupHints(currentOrganization?.id) : undefined;
        const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
        return ask({ question, page: routeOf(location.pathname + location.hash), setupHints, practiceSetupSteps, timeZone }, request);
      }, { deadlineMs: 35000, owns: ownsQuestion, track: pending.current });
      if (!ownsQuestion()) return;
      update((current) => ({ turns: replaceLast(current.turns, { question, reply }) }), askedFor);
      // AFTER THE ANSWER, AND ONLY AFTER ONE ARRIVED. Nothing about somebody's setup is worth saying to
      // a person still waiting to hear whether we could answer them at all - and a nudge under a failed
      // request reads as a change of subject away from the thing that just broke.
      if (currentUser?.fhir?.resourceType === "Patient") void probeSetup();
    } catch {
      if (!ownsQuestion()) return;
      // The server already turns every failure it can see into a refusal, so reaching here means the
      // request itself did not complete. Saying so plainly beats a spinner that never resolves.
      update((current) => ({ turns: replaceLast(current.turns, { question, failed: true }) }), askedFor);
    } finally {
      if (ownsQuestion()) {
        update(() => ({ asking: false }), askedFor);
        inputRef.current?.focus();
      }
    }
  };

  const openDestination = (destination: AssistantDestinationLink) => {
    navigate(destinationHref(destination));
  };

  if (showingTicket) {
    /* Two forms on two sets of routes, chosen here rather than by a flag inside one of them - a
       patient's ticket is keyed on their account and a practice's on the practice, and this branch
       is what keeps one component from ever holding both. The question the assistant just failed to
       answer is the one support needs, so neither form makes the reader retype it. */
    const ticketProps = {
      onBack: () => {
        update((current) => ({
          showingTicket: false,
          supportTicket: current.supportTicket?.reference ? undefined : current.supportTicket,
        }));
      },
      workspace: workspaceLabel,
      lastQuestion: turns[turns.length - 1]?.question,
    };

    return isPatientExperience() ? (
      <PatientSupportTicketForm {...ticketProps} pageName={doorFor(location.pathname)?.label ?? "Patient portal"} />
    ) : (
      <SupportTicketForm
        {...ticketProps}
        route={location.pathname + location.hash}
        state={supportTicket ?? { subject: "", body: "" }}
        updateTicket={(change: Partial<SupportTicketState>) => update((current) => ({
          supportTicket: { subject: "", body: "", ...current.supportTicket, ...change },
        }))}
      />
    );
  }

  return (
    <div className="ahr-assistant-body flex min-h-0 flex-1 flex-col">
      {(practiceName || pageTitle) && (
        <p className="ak-field-help ahr-assistant-context">
          {practiceName}
          {practiceName && pageTitle && <> &middot; </>}
          {pageTitle}
        </p>
      )}

      <div
        ref={transcriptRef}
        className={`ahr-assistant-scroll${turns.length === 0 ? " ahr-assistant-scroll--empty" : ""} thin-scrollbar flex min-h-0 flex-1 flex-col overflow-y-auto`}
      >
        {turns.length === 0 && (
          <p className="ak-empty">Ask where something is in {workspaceLabel} or how to do it.</p>
        )}

        {/* One transcript block per exchange, as the assistant deck draws it: the question, then the answer. */}
        {turns.map((turn, index) => (
          <div key={`${index}-${turn.question}`} className="ahr-assistant-answer">
            <p><strong>You asked:</strong> {turn.question}</p>

            <div>
              <strong>Assistant:</strong>{" "}
              {turn.failed && "I could not reach the assistant just now. Please try again in a moment."}
              {!turn.failed && !turn.reply && (
                <span className="ahr-assistant-thinking">
                  <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                  Thinking&hellip;
                </span>
              )}
              {turn.reply && (
                <>
                  <span className="whitespace-pre-line">{turn.reply.answer}</span>
                  {/* A refusal carries no destinations, so nothing reads as a suggestion under one. */}
                  {turn.reply.destinations.length > 0 && (
                    <ul className="ahr-assistant-links">
                      {turn.reply.destinations.map((destination) => (
                        <li key={destination.id}>
                          <button type="button" className="ak-link text-left" onClick={() => openDestination(destination)}>
                            <SquareArrowRightEnter className="size-3.5 shrink-0" aria-hidden="true" />
                            {destination.label}
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </>
              )}
            </div>
          </div>
        ))}

        {/* The setup nudge is chosen from a closed set, never composed, and follows an answer. */}
        {currentUser?.fhir?.resourceType === "Patient" && nudge && turns.some((turn) => turn.reply) && (
          <p className="ak-field-help ahr-assistant-nudge">
            {nudge.text}{" "}
            <button type="button" className="ak-link" onClick={() => navigate(nudge.route)}>
              Finish this
            </button>
          </p>
        )}
      </div>

      <form onSubmit={submit} className="ahr-assistant-ask shrink-0">
        <Input
          ref={inputRef}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          placeholder="What do you need help with?"
          aria-label="Ask the assistant"
        />
        <div className="ahr-assistant-actions">
          <button type="submit" className="btn btn-green" disabled={asking || draft.trim().length === 0}>
            Ask
          </button>
        </div>
        <button
          type="button"
          className="ak-link ahr-assistant-contact"
          onClick={() => (onSubmitTicket ? onSubmitTicket() : setShowingTicket(true))}
        >
          Submit a Support Ticket
        </button>
      </form>
    </div>
  );
};

/**
 * The current route, as a plain path.
 *
 * THE HASH IS STRIPPED BACK TO A ROUTE AND NOTHING ELSE TRAVELS. The dashboard is hash-routed, so
 * `location.pathname` alone is the WordPress page rather than the screen the reader is looking at - but
 * a raw hash can also carry a query string, and a query string is where a search term, an email address
 * or a patient name ends up. Take the path, drop everything after it.
 * The server refuses anything that is not route-shaped, so this is the client half of one rule rather
 * than the only enforcement of it.
 */
export const routeOf = (href: string): string | undefined => {
  const hash = href.indexOf("#");
  const raw = hash === -1 ? href : href.slice(hash + 1);
  const path = raw.split(/[?&]/)[0];
  return path.startsWith("/") ? path : undefined;
};

const replaceLast = (turns: Turn[], turn: Turn): Turn[] => [...turns.slice(0, -1), turn];

export default AssistantPanel;
