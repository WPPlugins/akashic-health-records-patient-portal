import { useEffect, useRef } from "react";
import type { ServiceRequest } from "fhir/r4";
import { TriangleAlert } from "lucide-react";
import { RowPriority, RowStatus } from "../../../../components/ui/row-meta";
import { Button } from "../../../../components/ui/button";
import { CardContent } from "../../../../components/ui/card";
import { LabReports } from "../../../../components/LabReports/LabReports";
import { ReportAddenda } from "../../../../components/LabReports/ReportAddenda";
import { SignedReportText } from "../../../../components/LabReports/SignedReportText";
import { resultAllowsReview, type OrderResultDetail } from "../../../../hooks/useOrderLabReports.ts";
import { referencedId } from "../../../../utils/fhirReferencedId";
import { qualityControlAtRelease, qualityControlNotice } from "../../../../utils/qualityControlNotice";
import { formatDateTime } from "../../../../utils/dateUtils";
import { openOrderRefusal, specimenRefusal } from "../../../../utils/orderRefusal";
import { ARCHIVE_REASON_LABELS, isArchived, readArchiveDetail } from "../../../../utils/archivedResource";
import {
  canWithdrawDiagnosticOrder,
  DIAGNOSTIC_ORDER_STATE_LABELS,
  type DiagnosticOrderState,
} from "../../../../utils/diagnosticOrderQueue";
import {
  describeReviewPending,
  describeReviewSignature,
  mayMarkReviewed,
  orderingPractitionerReference,
  readDiagnosticOrderReview,
} from "../../../../utils/diagnosticOrderReview";

/**
 * One ordered test, as the clinician who ordered it sees it.
 *
 * ITS OWN FILE BECAUSE IT IS DRAWN IN TWO PLACES. A test ordered on its own is a card; a test ordered
 * with others is a line inside the panel's card. The controls and the wording have to be identical in
 * both -- `Mark reviewed` cannot be undone, and a row that behaves differently depending on how it was
 * ordered is the kind of difference somebody acts on without noticing.
 *
 * THE CARD IS THE CALLER'S. A panel draws one card around several of these; a single order draws one
 * around one. Nesting cards would put a border inside a border for nothing.
 */

const LABORATORY_CODE = "108252007";
const IMAGING_CODE = "363679005";

/** The category is the discriminator, the same one the server branches on. */
const kindOf = (order: ServiceRequest): "laboratory" | "imaging" | undefined => {
  for (const category of order.category ?? []) {
    for (const coding of category.coding ?? []) {
      if (coding.system !== "http://snomed.info/sct") continue;
      if (coding.code === LABORATORY_CODE) return "laboratory";
      if (coding.code === IMAGING_CODE) return "imaging";
    }
  }
  return undefined;
};

export interface DiagnosticOrderRowProps {
  order: ServiceRequest;
  state?: DiagnosticOrderState;
  result?: OrderResultDetail;
  callerPractitionerId?: string;
  /** Which order is one press from being acknowledged, and which is mid-flight. */
  confirming?: string;
  reviewing?: string;
  onConfirm: (orderId: string) => void;
  onReview: (orderId: string) => void;
  onWithdraw: (order: ServiceRequest) => void;
  /** This is the order a "Result to review" link opened. */
  opened?: boolean;
}

export const DiagnosticOrderRow = ({
  order,
  state,
  result,
  callerPractitionerId,
  confirming,
  reviewing,
  onConfirm,
  onReview,
  onWithdraw,
  opened = false,
}: DiagnosticOrderRowProps) => {
  // The order a "Result to review" link named: brought into view and marked, nothing more. Reviewing stays a press.
  const openedRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (opened) openedRef.current?.scrollIntoView?.({ block: "center" });
  }, [opened]);
  const withdrawn = isArchived(order);
  // Why it went, when the order carries it. The reason is the clinician's own answer.
  const withdrawal = withdrawn ? readArchiveDetail(order) : undefined;
  // A refused order is still "sent" on the machine; the clinician who ordered it has to see it stopped.
  const refusal = withdrawn ? undefined : openOrderRefusal(order);
  // Until a result is in, a refused tube is why nothing has come back.
  const tubeRefused = withdrawn || state === "resulted" || state === "reviewed" ? undefined : specimenRefusal(order);
  const signature = readDiagnosticOrderReview(order);
  const mine = mayMarkReviewed(order, callerPractitionerId);
  const reviewable = resultAllowsReview(result);
  const patientId = referencedId(order.subject?.reference, "Patient");
  // Said only when the released report carries a stamped position that is not a current pass, and said as at release.
  const qualityNotice = result?.qualityControl && qualityControlNotice(result.qualityControl, order.code?.text)
    ? qualityControlAtRelease(result.qualityControl, order.code?.text) : undefined;
  const placedHere = Boolean(callerPractitionerId)
    && orderingPractitionerReference(order) === `Practitioner/${callerPractitionerId}`;

  return (
    <div
      ref={openedRef}
      data-testid={opened ? "opened-order" : undefined}
      aria-current={opened ? "true" : undefined}
      className={opened ? "rounded-md border border-primary bg-[var(--blue-soft)]" : undefined}
    >
        <CardContent className="flex flex-wrap items-start justify-between gap-3 pt-6">
          <div className="min-w-0">
            <p className="ahr-list-card-title">{order.code?.text ?? "Test not named"}</p>
            {/* WHEN IT WAS ORDERED, WITH THE TIME, and the time is the point rather than
                decoration.

                WALKED 2026-09-14: this patient carried two rows reading "CBC panel - Blood by
                Automated count · Lab test · Result received · Mark reviewed", byte-identical,
                one placed weeks ago and one an hour earlier. `Mark reviewed` cannot be undone
                and the state machine only moves forward, so acknowledging the wrong one drops
                a real result off the clinician's worklist while the record says somebody read
                it. The walker could not tell which row was which and pressed neither.

                A DATE ALONE WOULD NOT HAVE SEPARATED THEM. Two of the same test on one day is
                what a serial measurement IS - before and after treatment, a recheck - and it
                is when getting it wrong matters most. The time is what makes the row unique.

                NOTHING NEW IS FETCHED. `authoredOn` is already on every order this row is
                handed; twelve of the fourteen on that patient carry it. The two that do not
                say so rather than rendering a gap, because a row that goes quiet about when it
                was ordered is the same problem in a smaller font. */}
            <p className="text-sm text-muted-foreground">
              {kindOf(order) === "imaging" ? "Imaging" : "Lab test"}
              {order.encounter ? " — ordered at a visit" : ""}
              {" · "}
              {order.authoredOn
                ? `Placed ${formatDateTime(order.authoredOn)}`
                : "Date placed not recorded"}
              {refusal?.reason && <span>{" · "}{refusal.reason}</span>}
              {tubeRefused && (
                <span>
                  {" · "}
                  {`Sample refused: ${tubeRefused.reason ?? "reason not recorded"}`}
                  {tubeRefused.redraw ? ". A new sample was asked for." : ". The order was cancelled."}
                </span>
              )}
              {withdrawal && (
                <span>
                  {" · "}
                  {`Withdrawn: ${ARCHIVE_REASON_LABELS[withdrawal.reason]}`}
                  {withdrawal.note?.trim() ? ` — ${withdrawal.note.trim()}` : ""}
                </span>
              )}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <RowPriority priority={order.priority} />
            {/* A state nobody stamped is its own thing, not a blank: an order this system does not
                recognise is one somebody has to look at. */}
            {/* OUTLINE, NOT SECONDARY. In this product's light theme `--secondary` is a mid-dark
                fill (L 0.44) while `--secondary-foreground` is still shadcn's near-black (L 0.205),
                which was meant for a light fill -- so a secondary badge renders dark on dark and
                the state cannot be read. The referral screen's state pill uses outline for the
                same reason. */}
            {/* WITHDRAWN IS NOT A STATE ON THE MACHINE, and deliberately so: the machine only
                moves forward, and adding a terminal state to it would mean every reader of every
                queue had to learn one. The status on the resource carries it, which is what FHIR
                has the word for, and it is read here through the same helper every other archived
                resource is read through. */}
            {refusal ? (
              <RowStatus tone="danger">
                <TriangleAlert className="inline h-3.5 w-3.5 align-[-2px]" aria-hidden="true" /> Order refused
              </RowStatus>
            ) : tubeRefused && state === "collected" ? (
              <RowStatus tone="attention">Sample refused</RowStatus>
            ) : <RowStatus tone={withdrawn ? "ended" : "plain"}>
              {withdrawn
                ? "Withdrawn"
                : state
                  ? DIAGNOSTIC_ORDER_STATE_LABELS[state]
                  : "Not tracked"}
            </RowStatus>}

            {/* ONLY ON A RESULT THAT IS IN, and only here. `reviewed` answers "has anybody looked
                at this?", which is a question about a result rather than about an order -- so it
                is offered when there is something to have looked at, and never from the staff
                queue, where the server refuses it to anybody without the practitioner role. */}
            {/* ONLY WHILE IT CAN STILL BE TAKEN BACK. Past `ordered` a specimen exists or a
                study happened, and the server refuses - so offering it there would be a button
                whose only outcome is a 409. The refusal still renders if the state is stale, which
                is why the error below relays the server's own sentence. Only the clinician who
                placed it is offered it, which is all the server allows. */}
            {canWithdrawDiagnosticOrder(state, withdrawn, placedHere) && order.id && (
              <Button
                size="sm"
                className="btn btn-blue-ghost"
                onClick={() => onWithdraw(order)}
              >
                Withdraw
              </Button>
            )}


            {state === "resulted" && order.id && mine && reviewable && (
              <Button
                size="sm"
                className={confirming === order.id ? "btn btn-blue" : "btn btn-blue-ghost"}
                disabled={reviewing === order.id}
                onClick={() =>
                  confirming === order.id
                    ? onReview(order.id as string)
                    : onConfirm(order.id as string)
                }
              >
                {reviewing === order.id
                  ? "Marking…"
                  : confirming === order.id
                    ? "Confirm — this cannot be undone"
                    : "Mark reviewed"}
              </Button>
            )}

            {state === "resulted" && mine && !reviewable && !result?.checking && (
              <p className="text-sm text-muted-foreground">You can mark this reviewed when the full result is visible.</p>
            )}

            {state === "resulted" && !mine && (
              <p className="text-sm text-muted-foreground">{describeReviewPending(order)}</p>
            )}
          </div>
        </CardContent>

        {/* WHAT WAS MEASURED, where the result is reviewed: each value under the name it was recorded with, its
            range and flag as recorded. Nothing here marks it reviewed. */}
        {result?.denied && (
          <CardContent className="pt-0">
            <p className="text-sm text-destructive" role="alert">You do not have access to this result.</p>
          </CardContent>
        )}
        {result?.checking && (
          <CardContent className="pt-0">
            <p className="text-sm text-muted-foreground" role="status">Checking the result…</p>
          </CardContent>
        )}
        {result?.unproven && (
          <CardContent className="pt-0">
            <p className="text-sm text-destructive" role="alert">The report filed on this order could not be confirmed.</p>
          </CardContent>
        )}
        {result?.unavailable && (
          <CardContent className="pt-0">
            <p className="text-sm text-destructive" role="alert">This result could not be loaded just now. Reload the page to try again.</p>
          </CardContent>
        )}
        {result?.withheld && (
          <CardContent className="pt-0">
            <p className="text-sm text-muted-foreground" data-testid="order-result-withheld">{result.withheld}</p>
          </CardContent>
        )}
        {Boolean(result?.values?.length || result?.valuesUnread || result?.valuesDenied || result?.valuesUnproven || result?.valuesWithdrawn || result?.valuesCancelled) && (
          <CardContent className="pt-0">
            {result?.values && result.values.length > 0 && (
              <ul className="space-y-1 text-sm" aria-label="Result values">
                {result.values.map((line) => (
                  <li key={line.id}>
                    <span className="font-medium">{line.label}</span>{" "}
                    <span>{line.value}</span>
                    {line.range && <span className="text-muted-foreground"> · {line.range}</span>}
                    {line.interpretation && <span> · {line.interpretation}</span>}
                    {line.changedHere && <span className="text-muted-foreground" data-testid="order-value-changed-here"> · {line.changedHere}</span>}
                  </li>
                ))}
              </ul>
            )}
            {result?.valuesDenied ? (
              <p className="text-sm text-destructive" role="alert">
                {result.valuesDenied === 1 ? "1 value is not available to you" : `${result.valuesDenied} values are not available to you`}.
              </p>
            ) : null}
            {result?.valuesUnproven ? (
              <p className="text-sm text-destructive" role="alert">
                {result.valuesUnproven === 1 ? "1 value does not match this result and is not shown" : result.valuesUnproven + " values do not match this result and are not shown"}.
              </p>
            ) : null}
            {result?.valuesUnread ? (
              <p className="text-sm text-destructive" role="alert">
                {result.valuesUnread === 1 ? "1 value could not be loaded" : `${result.valuesUnread} values could not be loaded`}. Reload the page to try again.
              </p>
            ) : null}
            {result?.valuesWithdrawn ? (
              <p className="text-sm text-muted-foreground">
                {result.valuesWithdrawn === 1 ? "1 value was withdrawn" : `${result.valuesWithdrawn} values were withdrawn`}.
              </p>
            ) : null}
            {result?.valuesCancelled ? (
              <p className="text-sm text-muted-foreground">
                {result.valuesCancelled === 1 ? "1 value was cancelled" : `${result.valuesCancelled} values were cancelled`}.
              </p>
            ) : null}
          </CardContent>
        )}

        {qualityNotice && (
          <CardContent className="pt-0">
            <p className="text-sm" role="status" data-testid="released-quality-control">{qualityNotice}</p>
          </CardContent>
        )}

        {/* THE SIGNED WORDS BEFORE ANYTHING ADDED TO THEM: an addendum is read against the report it
            sits beside, so a row that listed only the addendum left it answering nothing. */}
        {result?.signed && (
          <CardContent className="pt-0">
            <SignedReportText signed={result.signed} />
          </CardContent>
        )}

        {result?.studies && result.studies.length > 0 && patientId && (
          <CardContent className="pt-0">
            <p className="text-sm">
              Images:{" "}
              {result.studies.map((studyId) => (
                <a key={studyId} className="ak-link" href={`#/dashboard/patients/${patientId}/diagnostics/imaging-studies/${studyId}`}>
                  View images
                </a>
              ))}
            </p>
          </CardContent>
        )}

        {result && result.reports.length > 0 && (
          <CardContent className="pt-0">
            <LabReports reports={result.reports} />
          </CardContent>
        )}

        {/* AFTER THE SIGNED WORDS, because that is where they were written. A reader who saw the
            report before an addendum existed saw something still true; this is what changed since. */}
        {result && result.addenda.length > 0 && (
          <CardContent className="pt-0">
            <ReportAddenda addenda={result.addenda} />
          </CardContent>
        )}

        {state === "reviewed" && signature && (
          <CardContent className="pt-0">
            <p className="text-sm text-muted-foreground">{describeReviewSignature(signature)}</p>
          </CardContent>
        )}
    </div>
  );
};

export default DiagnosticOrderRow;
