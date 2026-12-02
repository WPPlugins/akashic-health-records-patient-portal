import { useState, type CSSProperties, type ReactNode } from "react";
import { Check, ChevronDown } from "lucide-react";
import type { SetupStep, SetupStepId } from "../../../utils/practiceSetupSteps";
import { COLLAPSED_VALUE, collapsedFromStored } from "../../../components/OrgOnboarding/onboardingCollapse";

type StepCopy = { todo: string; todoDetail?: string; next: string; hint: string; done: string };

export const SETUP_STEP_COPY: Record<SetupStepId, StepCopy> = {
  owner: {
    todo: "Nominate your practice owner",
    todoDetail: "The person who holds this practice's account.",
    next: "nominate your practice owner",
    hint: "the person who holds this practice's account and its agreements.",
    done: "Practice owner confirmed",
  },
  msa: {
    todo: "Accept the Master Subscription Agreement",
    todoDetail: "Your practice owner accepts it before the first Business Associate Agreement.",
    next: "accept the Master Subscription Agreement",
    hint: "your practice owner accepts it before the Business Associate Agreement.",
    done: "Master Subscription Agreement accepted",
  },
  baa: {
    todo: "Sign your Business Associate Agreement",
    todoDetail: "Required before patients can use your portal.",
    next: "sign your Business Associate Agreement",
    hint: "it is required before patients can use your portal.",
    done: "Business Associate Agreement signed",
  },
  part2: {
    todo: "Record your Part 2 program status",
    todoDetail: "Required for setup. You can keep seeing patients while you complete this step.",
    next: "record your Part 2 program status",
    hint: "say whether your practice runs a program covered by the Part 2 privacy rule.",
    done: "Part 2 program status recorded",
  },
  location: {
    todo: "Add your practice's primary location",
    next: "add your practice's primary location",
    hint: "its name, address and the time zone your schedules run on.",
    done: "Primary location added",
  },
  contact: {
    todo: "Add practice contact information",
    todoDetail: "General phone and email · both required.",
    next: "add practice contact information",
    hint: "enter the general phone and email patients should use, not your personal account details.",
    done: "Practice contact information added",
  },
  services: {
    todo: "Add your services",
    todoDetail: "Choose Done adding categories to complete this step. Each clinician's services and hours come next.",
    next: "add your services",
    hint: "every top-level category of care your practice offers.",
    done: "Service categories added",
  },
  clinician: {
    todo: "Set up your first clinician",
    todoDetail: "Invite them or add yourself. After they accept, give them a seat, services and working hours.",
    next: "set up your first clinician",
    hint: "they accept, then a seat, services and availability so patients can book them.",
    done: "First clinician ready",
  },
  coordinator: {
    todo: "Say who works your incoming referrals",
    todoDetail: "Give somebody the Referral Coordinator role. Staff who receive referrals are free.",
    next: "say who works your incoming referrals",
    hint: "they receive incoming referrals and are the referring practice's contact.",
    done: "Referral coordinator assigned",
  },
  routing: {
    todo: "Choose where referrals land",
    todoDetail: "Your front desk or the referral workspace.",
    next: "choose where referrals land",
    hint: "until you choose, a practice referring a patient to you falls back to a fax.",
    done: "Referral destination chosen",
  },
};

// The admin-v2 "Agency setup" frame: the agency is setting up somebody else's practice.
export const AGENCY_STEP_COPY: Partial<Record<SetupStepId, Partial<StepCopy>>> = {
  owner: {
    todo: "Name who will own this practice",
    todoDetail:
      "The practice has no owner until the person you name accepts by email. Your Platform Manager access stays the same.",
    next: "name who will own this practice",
    hint: "you name them; they say yes from the email we send them.",
  },
  baa: { todo: "Sign the Business Associate Agreement", next: "sign the Business Associate Agreement" },
  location: { todo: "Add their primary location", next: "add their primary location" },
  services: { todo: "Add their services", next: "add their services" },
  clinician: { todo: "Invite their first clinician", next: "invite their first clinician" },
};

export const setupStepCopy = (id: SetupStepId, agency: boolean): StepCopy =>
  agency ? { ...SETUP_STEP_COPY[id], ...AGENCY_STEP_COPY[id] } : SETUP_STEP_COPY[id];

const STEP_COUNT_WORDS: Record<number, string> = { 4: "four", 5: "five", 6: "six", 7: "seven", 8: "eight" };

type PracticeSetupGuideProps = {
  agency: boolean;
  steps: SetupStep[];
  doneDetail: Partial<Record<SetupStepId, string>>;
  doneTitle?: Partial<Record<SetupStepId, string>>;
  /** Replaces a step's to-do wording while it waits on somebody else, e.g. a pending invitee. */
  todoTitle?: Partial<Record<SetupStepId, string>>;
  todoDetail?: Partial<Record<SetupStepId, string>>;
  unavailableTitle?: Partial<Record<SetupStepId, string>>;
  /** Replaces the footer line when the guide has something more specific to say. */
  laterNote?: string;
  /** What an unreadable step says when the server has said why the practice is shut. */
  unavailableDetail?: string;
  onOpenStep: (id: SetupStepId) => void;
  /** The seam to the patient-facing half of setup (admin-v2 hats), under the steps and not counted in them. */
  patientPagesStep?: ReactNode;
  optionalStep?: ReactNode;
  /** One person's fold at one practice, from `onboardingCollapseKey`. */
  collapseKey: string;
};

// admin-v2 "Finish setting up". Progress counts only steps whose data the server has confirmed;
// a step that could not be read says so instead of counting either way.
const PracticeSetupGuide = ({ agency, steps, doneDetail, doneTitle, todoTitle, todoDetail, unavailableTitle, laterNote, unavailableDetail, onOpenStep, patientPagesStep, optionalStep, collapseKey }: PracticeSetupGuideProps) => {
  const copyOf = (id: SetupStepId) => setupStepCopy(id, agency);
  const [expanded, setExpanded] = useState(() => {
    try {
      return !collapsedFromStored(window.localStorage.getItem(collapseKey));
    } catch {
      return true;
    }
  });
  const toggle = () => {
    setExpanded((open) => {
      try {
        window.localStorage.setItem(collapseKey, open ? COLLAPSED_VALUE : "false");
      } catch {
        // Unsaved, the fold still applies here; it is only forgotten on the next visit.
      }
      return !open;
    });
  };
  const done = steps.filter((s) => s.state === "done").length;
  const next = steps.find((s) => s.state !== "done");

  // While a practice has no owner its staff reads are refused (the owner gate), so "could not check" sent the
  // admin to retry when what the practice needs is an owner (B6, 2026-09-30).
  const ownerless = steps.some((s) => s.id === "owner" && s.state === "todo");

  const detailOf = (step: SetupStep) => {
    if (step.state === "done") return doneDetail[step.id];
    if (step.state === "checking") return "Checking…";
    if (step.state === "unavailable") {
      if (unavailableDetail) return unavailableDetail;
      return ownerless
        ? "Waiting for an owner. This can be set up once someone owns the practice."
        : "Status unavailable. We could not check this just now.";
    }
    return todoDetail?.[step.id] ?? copyOf(step.id).todoDetail;
  };

  return (
    <section className="ak-card ak-card--panel ak-card--rule practice-setup" aria-label="Practice setup">
      <button
        type="button"
        className="practice-setup__head"
        aria-expanded={expanded}
        onClick={toggle}
      >
        <span className="ak-card__title">
          Finish setting up · {done} of {steps.length} done
        </span>
        <ChevronDown
          aria-hidden
          className={`practice-setup__toggle size-4${expanded ? " practice-setup__toggle--open" : ""}`}
        />
      </button>
      <div
        className="ak-progress practice-setup__meter"
        role="progressbar"
        aria-label="Setup progress"
        aria-valuemin={0}
        aria-valuemax={steps.length}
        aria-valuenow={done}
      >
        <span className="ak-progress__fill" style={{ "--ak-progress-value": `${Math.round((done / steps.length) * 100)}%` } as CSSProperties} />
      </div>
      {!expanded && next && (
        <div className="practice-setup__next">
          Next: <span className="practice-setup__next-step">{next.state === "unavailable" ? unavailableTitle?.[next.id] ?? copyOf(next.id).next : copyOf(next.id).next}</span>
          {" — "}
          {next.state === "unavailable" && unavailableTitle?.[next.id] ? detailOf(next) : copyOf(next.id).hint}
        </div>
      )}
      {expanded && (
        <>
          <ol className="practice-setup__steps">
            {steps.map((step, index) => {
              const isDone = step.state === "done";
              const detail = detailOf(step);
              return (
                <li key={step.id}>
                  <button
                    type="button"
                    className={`practice-setup__step${isDone ? " practice-setup__step--done" : ""}${step.state === "unavailable" ? " practice-setup__step--attention" : ""}`}
                    disabled={isDone || step.state === "checking"}
                    onClick={() => onOpenStep(step.id)}
                  >
                    <span className={`practice-setup__marker${isDone ? " practice-setup__marker--done" : ""}`} aria-hidden>
                      {isDone ? <Check className="size-3" /> : index + 1}
                    </span>
                    <span className="practice-setup__step-body">
                      <span className="practice-setup__step-title">
                        {isDone ? doneTitle?.[step.id] ?? copyOf(step.id).done
                          : (step.state === "unavailable" ? unavailableTitle?.[step.id] : undefined) ?? todoTitle?.[step.id] ?? copyOf(step.id).todo}
                      </span>
                      {detail && <span className="practice-setup__step-detail">{detail}</span>}
                    </span>
                  </button>
                </li>
              );
            })}
          </ol>
          {patientPagesStep}
          {optionalStep}
          {/* The deck's first visit names the count; once a step is done, the footer drops it. */}
          <div className="practice-setup__later">
            {laterNote ?? (done === 0
              ? `You can add your logo and the rest of your staff later — complete these ${STEP_COUNT_WORDS[steps.length] ?? steps.length} steps to prepare for appointments.`
              : "You can add your logo and the rest of your staff later.")}
          </div>
        </>
      )}
    </section>
  );
};

export default PracticeSetupGuide;
