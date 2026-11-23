import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Card } from "../../../../components/ui/card";
import { initialsOf } from "../../../../components/ui/org-badge";
import { useAuthServiceContext } from "../../../../services/AuthService";
import {
  usePracticeClosureService, type ClosureRead, type PlanQuote, type RestoreState,
} from "../../../../services/PracticeClosureService";
import { onViewerChange, viewerEpoch } from "../../../../utils/writeThroughHold";
import { CLOSURE_CARD, NOTICE_TONE, counted, formatBillingDate, formatDay, formatMoney } from "./closureText";
import "./PracticeClosure.css";

interface Outcome {
  tone: "stop" | "wait" | "done";
  title: string;
  text: string;
  support?: boolean;
}

export const BILLING_LINK_PENDING = "The practice is reopened on its paid plan, but its billing record is still"
  + " being updated. That finishes on its own within a few minutes; nothing more will be charged.";

// Only for answers that refused before anything was sent for this attempt.
const STILL_CLOSED = "Nothing was sent for this attempt and the practice is still closed. Try again.";
const REOPEN_OUTCOMES: Record<string, Outcome> = {
  "payment-pending": {
    tone: "wait",
    title: "Waiting on the payment",
    text: "The previous plan is waiting on its payment, so the practice is still closed. It reopens once that"
      + " payment goes through.",
  },
  "restore-unconfirmed": {
    tone: "stop",
    title: "The billing result is not confirmed",
    text: "The billing result is not confirmed. The practice is still closed. Check this attempt again or contact"
      + " support.",
    support: true,
  },
  "plan-not-restored": {
    tone: "stop",
    title: "The previous plan could not be restored",
    text: "The practice is still closed. Check the payment method and try again.",
  },
  "plan-unavailable": {
    tone: "stop",
    title: "Part of the previous plan is no longer sold",
    text: "It has no current price to confirm in its place. Nothing was charged and the practice is still"
      + " closed. Contact Akashic support to restore it.",
    support: true,
  },
  "still-closing": {
    tone: "wait",
    title: "Still closing",
    text: "The practice can be reopened once its closure has finished.",
  },
  "restore-in-progress": {
    tone: "wait",
    title: "Still being confirmed",
    text: "A reopen attempt for this practice is still being confirmed, so the practice is still closed. Check"
      + " this attempt again in a few minutes.",
  },
  "needs-resolution": {
    tone: "stop",
    title: "This reopen needs Akashic support",
    text: "The billing result of this attempt needs a person to resolve it. The practice is still closed."
      + " Contact Akashic support.",
    support: true,
  },
  "reopen-not-finished": {
    tone: "stop",
    title: "Reopening has not finished",
    text: "The previous plan is restored, but the practice has not finished reopening. Try again to finish;"
      + " nothing will be charged again.",
  },
  "reopen-not-started": { tone: "stop", title: "Reopening did not start", text: STILL_CLOSED },
  "quote-unavailable": { tone: "stop", title: "We could not load the current price", text: STILL_CLOSED },
  "billing-unavailable": {
    tone: "stop",
    title: "Billing could not be checked",
    text: "The result of the last attempt could not be checked, so it is not confirmed. The practice is still"
      + " closed. Check this attempt again later.",
  },
  conflict: { tone: "stop", title: "The practice changed while you were reopening it", text: STILL_CLOSED },
  "not-the-owner": {
    tone: "stop",
    title: "Only the owner can reopen this practice",
    text: "The practice stays closed until its owner reopens it.",
  },
};
const PRICE_CHANGED: Outcome = {
  tone: "wait",
  title: "The price changed",
  text: "The current price moved since it was shown. Review the new total before confirming.",
};
const UNCONFIRMED: Outcome = {
  tone: "stop",
  title: "Reopening could not be confirmed",
  text: "There was no answer about this attempt. Check this attempt again before doing anything else.",
};

/** Answers and saved states that leave an attempt unresolved: it can only be checked again, never confirmed anew. */
const HELD_CODES = new Set(["restore-unconfirmed", "restore-in-progress", "payment-pending", "billing-unavailable"]);
const HELD_STATES: Record<RestoreState, string | undefined> = {
  "in-progress": "restore-in-progress",
  unconfirmed: "restore-unconfirmed",
  "needs-resolution": "needs-resolution",
  "payment-pending": "payment-pending",
  "not-sent": undefined,
  paid: undefined,
};
const NOT_RESUMED: Outcome = {
  tone: "stop",
  title: "Closing could not be resumed",
  text: "Cancelling its appointments has not started again. Try again.",
};

// Closing's progress is not counted exactly (see ClosureRecord.progress), so it is said without numbers.
const PROCESSING = "Processing appointment cancellations and patient notices.";
const UNREACHED = "Some patients could not be sent a notice the way they chose, or chose no way to be told.";

const OutcomeBox = ({ outcome, onSupport }: { outcome: Outcome; onSupport: () => void }) => (
  <div className={NOTICE_TONE[outcome.tone]} role={outcome.tone === "stop" ? "alert" : "status"}>
    <div className="ak-notice__description flex flex-col items-start gap-1.5">
      <span className="ak-notice__title">{outcome.title}</span>
      <span>{outcome.text}</span>
      {outcome.support && (
        <button type="button" className="btn btn-blue-ghost-sm" onClick={onSupport}>
          Contact Akashic support
        </button>
      )}
    </div>
  </div>
);

const QuoteSummary = ({ quote, paidThrough, timeZone }: { quote: PlanQuote; paidThrough?: string | null; timeZone: string | null }) => {
  const money = (amount: number) => formatMoney(amount, quote.currency);
  const each = (amount: number | null, interval?: string) =>
    `${amount === null ? "a price set by quantity" : money(amount)}${interval ? ` per ${interval}` : ""}`;
  const due = quote.charged === "renewal"
    ? `Due when the current paid period ends${paidThrough ? ` on ${formatBillingDate(paidThrough, timeZone)}` : ""}`
    : "Charged when you confirm";
  return (
    <div className="practice-closure__quote">
      <p className="ak-field-help"><b>Previous plan and add-ons</b></p>
      <ul>
        {quote.items.map((item, index) => (
          <li key={`${item.price}-${index}`} className="ak-field-help practice-closure__quote-row">
            {item.usage ? (
              <span>{item.name ? `${item.name}: ` : ""}Billed on use at {each(item.unitAmount, item.interval)}</span>
            ) : (
              <span>{item.name ? `${item.name}: ` : ""}{item.quantity.toLocaleString()} &times; {each(item.unitAmount, item.interval)}</span>
            )}
            <span>
              {item.usage ? "Not in this total" : item.unitAmount === null ? "In the total" : money(item.unitAmount * item.quantity)}
            </span>
          </li>
        ))}
      </ul>
      {quote.discount > 0 && (
        <div className="ak-field-help practice-closure__quote-row"><span>Discount</span><span>&minus;{money(quote.discount)}</span></div>
      )}
      {quote.tax > 0 && (
        <div className="ak-field-help practice-closure__quote-row"><span>Tax</span><span>{money(quote.tax)}</span></div>
      )}
      <div className="ak-field-help practice-closure__quote-row practice-closure__quote-total">
        <span>{due}</span>
        <span>{money(quote.total)}</span>
      </div>
      {quote.excludesUsage && (
        <p className="ak-field-help">
          Lines billed on use are charged for what is used, so they are not in this total.
        </p>
      )}
      {quote.renewalDiscountPending && (
        <p className="ak-field-help">
          Your contractor&apos;s volume discount is set when the renewal is drafted, so it is not in this total.
        </p>
      )}
      {quote.payer === "contractor" && (
        <p className="ak-field-help">
          Your contractor pays for this plan and keeps paying for it once the practice reopens; this charge is
          theirs, not yours.
        </p>
      )}
    </div>
  );
};

interface Props {
  read: ClosureRead;
  organizationId: string;
  practiceName: string;
  onReopened: (notice: string) => void;
  onChanged: () => void;
  timeZone: string | null;
  logoUrl?: string;
  /** The Owner's account while closed shows the plan and the reopen, without the closure band. */
  surface?: "closure" | "account";
}

/** Where a closure stands. Only the Owner is offered anything to do; everyone else sees status. */
const SMALLEST_USABLE_IMAGE = 8;

const PracticeClosureStatus = ({ read, organizationId, practiceName, onReopened, onChanged, timeZone, logoUrl, surface = "closure" }: Props) => {
  const navigate = useNavigate();
  const { closePractice, reopenPractice, retryInsuranceRefund, checkInsuranceRefund } = usePracticeClosureService();
  const { actingAsSessionRef } = useAuthServiceContext();
  // Only an acting-as session moves this; a context that keeps none never changes it.
  const session = () => actingAsSessionRef?.current ?? 0;
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<Outcome>();
  const [refundError, setRefundError] = useState<string>();
  const [quote, setQuote] = useState<{ plan: PlanQuote; paidThrough?: string | null }>();
  const [logoFailed, setLogoFailed] = useState(false);
  // Set by an answer that left the attempt unresolved, until a check or a fresh read says otherwise.
  const [held, setHeld] = useState(false);
  // A late answer for another practice, viewer, acting-as session or opening, or after this view is gone, must
  // not change what this one shows. The opening counter retires every earlier attempt at once: a fresh one, a
  // practice change, a live viewer change, or an unmount each move it past whatever token an in-flight call holds.
  const current = useRef({ organizationId, alive: true, opening: 0 });
  useEffect(() => {
    current.current.organizationId = organizationId;
    current.current.opening += 1;
  }, [organizationId]);
  useEffect(() => {
    const view = current.current;
    view.alive = true;
    // Retires synchronously on the live viewer epoch's own change, never waiting on this view's rerender. A retired
    // request no longer holds the view busy; its answer still never publishes.
    const unsubscribe = onViewerChange(() => {
      view.opening += 1;
      if (view.alive) setBusy(false);
    });
    return () => {
      view.alive = false;
      view.opening += 1;
      unsubscribe();
    };
  }, []);
  type Opening = { organizationId: string; opening: number; epoch: number; session: number };
  const openAttempt = (): Opening => {
    current.current.opening += 1;
    return {
      organizationId,
      opening: current.current.opening,
      epoch: viewerEpoch(),
      session: session(),
    };
  };
  const isCurrent = (attempt: Opening): boolean =>
    current.current.alive
    && current.current.opening === attempt.opening
    && current.current.organizationId === attempt.organizationId
    && viewerEpoch() === attempt.epoch
    && session() === attempt.session;
  // Held by the request itself: a token or proof wait that outlasts its opening never goes on to send for it.
  const admitFor = (attempt: Opening) => () => {
    if (!isCurrent(attempt)) throw new Error("This close or reopen belongs to an opening that has since been retired.");
  };
  // Busy is released by the latest opening only, even one retired by a session change, so the view never sticks.
  const release = (attempt: Opening) => {
    if (current.current.alive && current.current.opening === attempt.opening) setBusy(false);
  };
  const closure = read.closure;
  const totals = closure?.totals;
  const closing = closure?.status === "closing";
  const closedOn = closure?.closedAt ? formatDay(closure.closedAt) : undefined;
  const paidThrough = closure?.billing?.paidThrough;
  const support = () => navigate("/dashboard/support");

  if (!read.isOwner) {
    return (
      <Card className={`${CLOSURE_CARD} space-y-2`} role="status">
        <h2 className="ak-section-title">{practiceName} is {closing ? "closing" : "closed"}</h2>
        <p>
          {closedOn ? `The owner closed it on ${closedOn}. ` : ""}Everything it held is archived; nothing is deleted.
        </p>
        {closing && <p>{PROCESSING}</p>}
        <p>This workspace is unavailable while the practice is closed. Only the practice owner can open it again.</p>
      </Card>
    );
  }

  const resume = async () => {
    const attempt = openAttempt();
    setBusy(true);
    setOutcome(undefined);
    try {
      const result = await closePractice(
        attempt.organizationId, practiceName, closure?.acknowledgedAppointments ?? 0, { admit: admitFor(attempt) },
      );
      if (!isCurrent(attempt)) return;
      if (result.status === 200 || result.status === 202) onChanged();
      else setOutcome(NOT_RESUMED);
    } catch {
      if (!isCurrent(attempt)) return;
      setOutcome(NOT_RESUMED);
      onChanged();
    } finally {
      release(attempt);
    }
  };

  const reopen = async (confirmedTotal?: number) => {
    const attempt = openAttempt();
    setBusy(true);
    setOutcome(undefined);
    try {
      const result = await reopenPractice(attempt.organizationId, confirmedTotal, { admit: admitFor(attempt) });
      if (!isCurrent(attempt)) return;
      const unresolved = HELD_CODES.has(result.code ?? "");
      setHeld(unresolved);
      if (unresolved) setQuote(undefined);
      if (result.code === "confirm-plan" && result.plan) {
        // Asked again after confirming means the price moved.
        if (confirmedTotal !== undefined) setOutcome(PRICE_CHANGED);
        setQuote({ plan: result.plan, paidThrough: result.paidThrough ?? paidThrough });
      } else if (result.status === 200) {
        onReopened(`${practiceName} is open again. Cancelled appointments stay cancelled.`);
      } else if (result.code === "billing-link-pending") {
        onReopened(BILLING_LINK_PENDING);
      } else if (result.code === "not-closed") {
        onChanged();
      } else {
        const refusal = REOPEN_OUTCOMES[result.code ?? ""]
          ?? (result.status === 403 ? REOPEN_OUTCOMES["not-the-owner"] : undefined);
        setOutcome(refusal ?? UNCONFIRMED);
        // An answer this page cannot place may still have reopened it; the closure read says which. An unresolved
        // attempt is read again too, so the saved state, not this answer, decides what is offered next.
        if (!refusal || unresolved) onChanged();
      }
    } catch {
      if (!isCurrent(attempt)) return;
      setHeld(true);
      setQuote(undefined);
      setOutcome(UNCONFIRMED);
      onChanged();
    } finally {
      release(attempt);
    }
  };

  const retryRefund = async () => {
    const refund = read.insuranceRefund;
    if (busy || (refund !== "failed" && refund !== "pending")) return;
    const unverified = refund === "failed" ? "The refund could not be verified. Check its status before retrying."
      : "We could not check the refund. Try again in a few minutes.";
    const attempt = openAttempt();
    setBusy(true);
    setRefundError(undefined);
    try {
      const act = refund === "failed" ? retryInsuranceRefund : checkInsuranceRefund;
      const result = await act(attempt.organizationId, { admit: admitFor(attempt) });
      if (isCurrent(attempt) && result.status !== 202 && result.status !== 409) setRefundError(unverified);
    } catch {
      if (isCurrent(attempt)) setRefundError(unverified);
    } finally {
      if (isCurrent(attempt)) onChanged();
      release(attempt);
    }
  };

  const refundDetails = read.insuranceRefund && (
    <section className="space-y-2" aria-label="Insurance funding refund">
      <h2 className="ak-section-title">Insurance funding refund</h2>
      <p role="status">{{ failed: "The refund failed. You can retry it here.", pending: "The refund is pending.",
        unavailable: "We could not load the refund status." }[read.insuranceRefund]}</p>
      {refundError && <p role="alert">{refundError}</p>}
      <button type="button" className="btn btn-blue-sm" disabled={busy}
        onClick={read.insuranceRefund === "unavailable" ? onChanged : retryRefund}>
        {{ failed: "Retry insurance refund", pending: "Check refund status", unavailable: "Check again" }[read.insuranceRefund]}
      </button>
    </section>
  );

  const byYou = <>Closed by you{closedOn ? ` on ${closedOn}` : ""} &middot; archived, nothing deleted</>;

  if (closing) {
    const planNotStopped = closure?.billing?.state === "failed";
    const stalled = planNotStopped || closure?.run?.state === "needs-retry";
    return (
      <Card className={`${CLOSURE_CARD} space-y-3`}>
        <div>
          <h2 className="ak-section-title">Closing {practiceName}</h2>
          <p className="ak-field-help">{byYou}</p>
        </div>
        <p>{PROCESSING}</p>
        {closure?.acknowledgedAppointments !== undefined && (
          <p className="ak-field-help">
            {`You confirmed ${counted(closure.acknowledgedAppointments, "appointment", "appointments")} before closing.`}
          </p>
        )}
        {totals && totals.unresolved > 0 && <p>{UNREACHED}</p>}
        {stalled && (
          <div className={NOTICE_TONE.stop} role="alert">
            <div className="ak-notice__description flex flex-col items-start gap-1.5">
              <span className="ak-notice__title">
                {planNotStopped ? "The plan has not been stopped from renewing yet" : "Some steps need checking"}
              </span>
              <button type="button" className="btn btn-blue-sm" disabled={busy} onClick={resume}>
                Resume closing
              </button>
            </div>
          </div>
        )}
        {outcome && <OutcomeBox outcome={outcome} onSupport={support} />}
        {refundDetails}
        <p className="ak-field-help">You can reopen the practice once closing has finished.</p>
      </Card>
    );
  }

  const hasPlan = closure?.billing?.state === "ending";
  const cancelled = (closure?.acknowledgedAppointments ?? 0) > 0 || (totals?.cancelled ?? 0) > 0;
  const savedHeld = closure?.status === "closed" && closure.restore ? HELD_STATES[closure.restore.state] : undefined;
  const checkOnly = hasPlan && (held || savedHeld !== undefined);
  const shown = outcome ?? (savedHeld ? REOPEN_OUTCOMES[savedHeld] : undefined);
  return (
    <>
      {surface === "account" ? (
        <>
          <div className="practice-closure__idtext">
            <h1 className="ak-page-title">Practice account</h1>
            <p className="practice-closure__idsub">{practiceName} is closed · only you can see this</p>
          </div>
          <Card className={CLOSURE_CARD}>
            <div className="practice-closure__field">
              <h2 className="ak-section-title">Plan</h2>
              <p className="ak-field-help">
                {!hasPlan
                  ? "No paid plan to restore. Reopening charges nothing."
                  : paidThrough
                    ? `Paid through ${formatBillingDate(paidThrough, timeZone)}. The plan does not renew while the practice is closed.`
                    : "The plan does not renew while the practice is closed."}
              </p>
            </div>
          </Card>
        </>
      ) : (
        <>
          <div className="practice-closure__idband">
            {/* The header's practice mark: its logo on the disc, else its initials. */}
            <span className="ak-org-mark ak-org-mark--lg">
              {logoUrl && !logoFailed ? (
                <img
                  src={logoUrl}
                  alt={practiceName}
                  onError={() => setLogoFailed(true)}
                  // A logo too small to show anything counts as none, as in the frame header: Tab Close stores
                  // a 1x1 red PNG, which drew a blank red disc where admin-v2 draws the initials.
                  onLoad={(event) => {
                    const { naturalWidth, naturalHeight } = event.currentTarget;
                    if (naturalWidth < SMALLEST_USABLE_IMAGE || naturalHeight < SMALLEST_USABLE_IMAGE) setLogoFailed(true);
                  }}
                />
              ) : (
                <span aria-hidden="true">{initialsOf(practiceName)}</span>
              )}
            </span>
            <div className="practice-closure__idtext">
              <h1 className="ak-page-title">{practiceName}</h1>
              <p className="practice-closure__idsub">{byYou}</p>
            </div>
          </div>
          <div className="practice-closure__closed">
            <div className="ak-notice">
              {/* One description, so the bold leads stay in the notice's one text run. */}
              <span className="ak-notice__description">
                <b>This practice is closed.</b> It takes no bookings, sends nothing, and its staff have no workspace here.
                Everything it held is archived and unchanged.
                <b className="practice-closure__line">You can open it again, and you are the only person who can.</b>
              </span>
            </div>
          </div>
        </>
      )}
      {totals && totals.unresolved > 0 && <p className="ak-field-help">{UNREACHED}</p>}
      {refundDetails && <Card className={CLOSURE_CARD}>{refundDetails}</Card>}
      <Card className={CLOSURE_CARD}>
        <div className="practice-closure__field">
          <h2 className="ak-section-title">Open {practiceName} again</h2>
          <p className="ak-field-help">
            Staff get their workspaces back and the practice appears to patients again.
            {hasPlan && " Your previous plan, seats and add-ons are ready to restore; review the current price before confirming paid billing."}
            {cancelled && (
              <>
                {" "}
                <b>Cancelled appointments are not restored</b>
                ; email notices were attempted where addresses were available, and patients would have to book again.
              </>
            )}
          </p>
          {surface !== "account" && hasPlan && paidThrough && (
            <p className="ak-field-help">
              {`The paid period runs through ${formatBillingDate(paidThrough, timeZone)}; the plan does not renew while the practice is closed.`}
            </p>
          )}
          {quote && <QuoteSummary quote={quote.plan} paidThrough={quote.paidThrough} timeZone={timeZone} />}
          {shown && <OutcomeBox outcome={shown} onSupport={support} />}
          <div className="practice-closure__actions">
            {checkOnly ? (
              <button type="button" className="btn btn-green" disabled={busy} onClick={() => reopen()}>
                Check this attempt again
              </button>
            ) : hasPlan && !quote ? (
              <button type="button" className="btn btn-green" disabled={busy} onClick={() => reopen()}>
                Review the current price
              </button>
            ) : (
              <button type="button" className="btn btn-green" disabled={busy} onClick={() => reopen(quote?.plan.total)}>
                {quote ? "Confirm plan and reopen" : `Reopen ${practiceName}`}
              </button>
            )}
          </div>
        </div>
      </Card>
      <div className="practice-closure__recovery">
        <h2 className="ak-caption">If you cannot</h2>
      </div>
      <Card className={CLOSURE_CARD}>
        <p className="ak-body">
          Unable to reopen the practice?{" "}
          <Link className="ak-link" to="/dashboard/support">Contact Akashic support</Link> for help
          recovering access and reopening it.
        </p>
      </Card>
    </>
  );
};

export default PracticeClosureStatus;
