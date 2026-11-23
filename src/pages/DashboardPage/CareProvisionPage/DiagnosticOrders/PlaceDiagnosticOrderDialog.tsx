import { useEffect, useRef, useState } from "react";
import type { ServiceRequest } from "fhir/r4";
import { AlertCircle } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../../../components/ui/dialog.tsx";
import { Alert, AlertDescription } from "../../../../components/ui/alert.tsx";
import { Button } from "../../../../components/ui/button.tsx";
import { Input } from "../../../../components/ui/input.tsx";
import { Label } from "../../../../components/ui/label.tsx";
import LabTestPicker, { type LabTestChoice } from "../../../../components/LabTestPicker/LabTestPicker";
import DiagnosisPicker from "../../../../components/DiagnosisPicker/DiagnosisPicker";
import type { IValueSet } from "../../../../services";
import { ORDER_VISIT_UNAVAILABLE, useOrderEncounter } from "../../../../hooks/useOrderEncounterId";
import { usePlaceDiagnosticOrder, type DiagnosticOrderPriority } from "../../../../hooks/usePlaceDiagnosticOrder.ts";
import { usePlaceDiagnosticPanel, UnconfirmedDiagnosticPanelError, type PlacedDiagnosticPanel } from "../../../../hooks/usePlaceDiagnosticPanel.ts";
import type { DiagnosticOrderKind } from "../../../../utils/diagnosticOrderQueue.ts";
import { OwnEntryQuestion } from '../../../../components/ui/own-entry-question';
import { useOrderPlacement, ORDER_NOT_CONFIRMED, orderOutcomeUnknown } from '../../../../hooks/useOrderPlacement';
import { relayServerFailure } from "../../../../utils/fetchFailureMessage";
import { isSaveRetired, isSaveTimedOut } from "../../../../utils/saveOperation";

/**
 * A PRACTITIONER PLACES A LAB ORDER, and this is a practitioner surface.
 *
 * `POST /R4/ServiceRequest` allows `[PRACTITIONERS]` and carries no permission section, deliberately:
 * ordering a test is a clinical judgement, and a practice must not be able to hand it to somebody
 * else with a permission toggle. The `diagnostics` section governs the WORK that follows -- the
 * queue, collection, despatch, recording what came back -- and none of that is on this screen.
 *
 * TWO QUESTIONS, ASKED IN ORDER. What to order comes out of a search; why, and how urgently, come out
 * of the practitioner's head. Showing every field at once beside a search that has not been run gets
 * a worse answer to each -- the referral dialog next door records the same reasoning.
 *
 * SEVERAL TESTS ARE ONE ACT WHEN THEY ARE ORDERED TOGETHER. A panel goes to its own route, which
 * writes the parent that holds the components together; one test still goes to the single-order route,
 * because a group of one would put a panel heading on a single row for nothing. The screen decides by
 * counting, so nobody is asked which kind of act they are performing.
 *
 * WHY AND HOW URGENTLY ARE ASKED ONCE FOR THE WHOLE PANEL. One draw, one diagnosis, one urgency --
 * asking three times would be three chances to disagree with yourself, and the server writes the
 * answer onto every component anyway because medical necessity is claimed per test.
 */

const KINDS: { value: DiagnosticOrderKind; label: string }[] = [
  { value: "laboratory", label: "Lab test" },
  { value: "imaging", label: "Imaging" },
];

const PRIORITIES: { value: DiagnosticOrderPriority; label: string }[] = [
  { value: "routine", label: "Routine" },
  { value: "urgent", label: "Urgent" },
  { value: "stat", label: "Immediately (STAT)" },
];

/**
 * Two chosen tests are the same test when they name the same coded thing, or the same words when
 * neither is coded. An uncoded choice cannot be compared to a coded one, so it is not: they may be the
 * same test and the screen cannot know it.
 */
const sameTest = (a: LabTestChoice, b: LabTestChoice) => (a.coding && b.coding
    ? a.coding.system === b.coding.system && a.coding.code === b.coding.code
    : !a.coding && !b.coding && a.text.trim() === b.text.trim());

export const UNCONFIRMED_ORDER_MESSAGE =
  "We could not confirm this order was placed. It may already be on this patient's list, and a new "
  + "order can take a moment to appear there. Check before ordering again.";

export type PlaceDiagnosticOrderDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  patientId: string;
  patientName?: string;
  encounterId?: string;
  initialTest?: LabTestChoice & { kind: DiagnosticOrderKind };
  initialTestSearch?: string;
  /** Every order the act placed - one for a single test, several for a panel. */
  onPlaced: (created: ServiceRequest[]) => void;
  /** Placing failed without an answer from the server, so the order may exist after all. */
  onUnconfirmed?: () => void;
  /** Whether this opening is still the one on screen: same viewer, practice and patient, not since reopened. */
  owns?: () => boolean;
};

export const PlaceDiagnosticOrderDialog = ({
  open,
  onOpenChange,
  patientId,
  patientName,
  encounterId: visitId,
  initialTest,
  initialTestSearch,
  onPlaced,
  onUnconfirmed,
  owns = () => true,
}: PlaceDiagnosticOrderDialogProps) => {
  const placeDiagnosticOrder = usePlaceDiagnosticOrder();
  const placeDiagnosticPanel = usePlaceDiagnosticPanel();
  const { encounterId, visitUnavailable } = useOrderEncounter(patientId, visitId);
  const placement = useOrderPlacement('diagnostic', patientId, encounterId, open && !visitUnavailable, owns);

  /**
   * WHICH KIND, ASKED FIRST, because it changes everything after it: the category the server
   * discriminates on, the state machine the order runs on, and the steps staff are later offered.
   * Defaulting silently would be how a chest X-ray ends up asking somebody to collect a specimen.
   */
  const [kind, setKind] = useState<DiagnosticOrderKind | null>(initialTest?.kind ?? null);
  /** In the order they were chosen, which is the order the panel lists them in. */
  const [chosen, setChosen] = useState<LabTestChoice[]>(initialTest ? [initialTest] : []);
  /** The picker is up: either nothing is chosen yet, or somebody asked to add another. */
  const [adding, setAdding] = useState(false);
  const [panelName, setPanelName] = useState("");
  const [priority, setPriority] = useState<DiagnosticOrderPriority>("routine");
  const [reason, setReason] = useState("");
  const [diagnosis, setDiagnosis] = useState<IValueSet | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [panelOutcome, setPanelOutcome] = useState<PlacedDiagnosticPanel>();

  const reset = () => {
    placement.ownEntry.clear();
    setBusy(false);
    setKind(initialTest?.kind ?? null);
    setChosen(initialTest ? [initialTest] : []);
    setAdding(false);
    setPanelName("");
    setPriority("routine");
    setReason("");
    setDiagnosis(null);
    setError(null);
    setPanelOutcome(undefined);
  };
  const resetDraft = useRef(reset);
  resetDraft.current = reset;
  useEffect(() => { resetDraft.current(); }, [placement.owner, open, visitUnavailable]);


  // Chosen twice is chosen once. The picker can return the same test from a second search, and two
  // identical rows in a panel are two orders nobody can tell apart on the bench.
  const add = (test: LabTestChoice) => {
    setChosen((held) => (held.some((each) => sameTest(each, test)) ? held : [...held, test]));
    setAdding(false);
  };

  const showPanelOutcome = (panel: PlacedDiagnosticPanel) => {
    const orders = panel.orders ?? [];
    if (orders.length) onPlaced(orders);
    setPanelOutcome(panel);
    setError(null);
    if (panel.unconfirmed?.length) onUnconfirmed?.();
    else { setChosen([]); setAdding(false); }
  };

  const place = async () => {
    if (!chosen.length || !kind || busy || placement.held || placement.paused || visitUnavailable) return;

    setBusy(true);
    setError(null);
    setPanelOutcome(undefined);
    try {
      let partial: PlacedDiagnosticPanel | undefined;
      // Bounded like any save: a preparation that never settles, or an answer past the deadline, ends as unconfirmed.
      const created = await placement.place(async (transport, source) => {
        if (chosen.length > 1) {
          const panel = await placeDiagnosticPanel({
            patientId,
            kind,
            name: panelName,
            tests: chosen.map((test) => ({ text: test.text, coding: test.coding })),
            encounterId,
            priority,
            reason: reason.trim() || undefined,
            diagnosis: diagnosis ?? undefined,
          }, transport, source);
          if (panel.refused?.length) partial = panel;
          return panel.orders ?? [];
        }
        return [await placeDiagnosticOrder({
          patientId,
          kind,
          testText: chosen[0].text,
          coding: chosen[0].coding,
          encounterId,
          priority,
          reason: reason.trim() || undefined,
          diagnosis: diagnosis ?? undefined,
        }, transport, source)];
      });
      if (!placement.isCurrent()) return;
      if (partial) { showPanelOutcome(partial); return; }
      reset();
      onOpenChange(false);
      onPlaced(created);
    } catch (failure: unknown) {
      if (isSaveRetired(failure) || !placement.isCurrent()) return;
      if (failure instanceof UnconfirmedDiagnosticPanelError) { showPanelOutcome(failure.result); return; }
      // NEVER CLOSES ON FAILURE. A practitioner who saw it vanish would believe the test was
      // ordered, and nobody downstream would draw a specimen for an order that does not exist.
      if (orderOutcomeUnknown(failure)) {
        // Nothing answered, so the order may exist. Saying otherwise invites the second press
        // that makes a duplicate.
        setError(UNCONFIRMED_ORDER_MESSAGE);
        onUnconfirmed?.();
      } else {
        setError(isSaveTimedOut(failure) ? failure.message : relayServerFailure(failure, "That order could not be placed. Nothing was ordered."));
      }
    } finally {
      if (placement.isCurrent()) setBusy(false);
    }
  };

  return (
    // Not dismissed while a placement is unresolved: its outcome is told here, and a reopening is never its own.
    <Dialog open={open} onOpenChange={(next) => { if (!next && busy) return; if (!next) reset(); onOpenChange(next); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Order a test or study</DialogTitle>
          <DialogDescription>
            {patientName ? `For ${patientName}.` : "For this patient."}{" "}
            {visitUnavailable ? "" : encounterId
              ? "This order will be recorded against the current visit."
              : "This order is not attached to a visit."}
          </DialogDescription>
        </DialogHeader>

        {visitUnavailable && <Alert variant="destructive"><AlertDescription>{ORDER_VISIT_UNAVAILABLE}</AlertDescription></Alert>}
        {placement.held && !busy && !error && !panelOutcome && <Alert variant="destructive"><AlertDescription>{ORDER_NOT_CONFIRMED}</AlertDescription></Alert>}
        {panelOutcome && <Alert variant="destructive"><AlertDescription className="space-y-2">
          {!!panelOutcome.orders?.length && <div><p>Ordered</p><ul className="list-disc pl-5">
            {panelOutcome.orders.map(order => <li key={order.id}>{order.code?.text ?? 'Test'}</li>)}
          </ul></div>}
          {!!panelOutcome.refused?.length && <div><p>Not ordered</p><ul className="list-disc pl-5">
            {panelOutcome.refused.map((test, index) => <li key={index}>{test.test}</li>)}
          </ul></div>}
          {!!panelOutcome.unconfirmed?.length && <div><p>Could not confirm</p><ul className="list-disc pl-5">
            {panelOutcome.unconfirmed.map((test, index) => <li key={index}>{test.test}</li>)}
          </ul></div>}
          <p>{panelOutcome.unconfirmed?.length ? ORDER_NOT_CONFIRMED : 'Choose only the tests not ordered if you want to try again.'}</p>
        </AlertDescription></Alert>}
        {error && (
          <Alert variant="destructive">
            <AlertCircle className="h-4 w-4" />
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}

        {!chosen.length || adding ? (
          <div className="space-y-4">
            <div className="space-y-2">
              <Label>What kind of order</Label>
              <div className="flex gap-2">
                {KINDS.map((option) => (
                  <Button
                    key={option.value}
                    type="button"
                    size="sm"
                    // THE `.btn` CLASSES, NOT THE VARIANT PROPS. Every `.btn*` rule is scoped to the
                    // app root and carries this product's look; the shadcn variants alone leave a
                    // selected and an unselected button all but identical on screen, which is a
                    // choice nobody can see they have made.
                    className={kind === option.value ? "btn btn-blue" : "btn btn-blue-ghost"}
                    aria-pressed={kind === option.value}
                    // LOCKED ONCE A TEST IS CHOSEN. A panel goes to the server under ONE kind, so a
                    // chooser still live while adding a second test could file an imaging study as
                    // a laboratory order.
                    disabled={busy || chosen.length > 0}
                    onClick={() => setKind(option.value)}
                  >
                    {option.label}
                  </Button>
                ))}
              </div>
            </div>
            {/* The search stays off until a kind is chosen, so say why. */}
            {!kind && <p className="text-xs text-ink-muted">Choose Lab test or Imaging to start searching.</p>}
            <LabTestPicker onChoose={add} disabled={busy || !kind} kind={kind ?? undefined}
              initialQuery={chosen.length === 0 ? initialTestSearch : undefined} />
            {/* Only while adding to something already chosen. There is nothing to go back to before
                the first test, and a Cancel that looks like a Back is its own confusion. */}
            {chosen.length > 0 && (
              <Button className="btn btn-blue-ghost" size="sm" disabled={busy} onClick={() => setAdding(false)}>
                Back to the order
              </Button>
            )}
          </div>
        ) : (
          <div className="space-y-4">
            {/* WHICH KIND, STILL SAID AFTER THE CHOICE IS MADE. An ultrasound reached the laboratory
                bench once because nothing on this screen named the kind once a test was picked, and
                by this point the chooser above is locked -- so this line is the only thing saying
                it. One line rather than one per row: a panel goes as a single kind. */}
            <p className="text-sm font-medium">{kind === "imaging" ? "Imaging" : "Lab test"}</p>
            <div className="space-y-2">
              {chosen.map((test) => (
                <div
                  key={test.coding ? `${test.coding.system}|${test.coding.code}` : test.text}
                  className="flex items-start justify-between gap-3 rounded-md border p-3"
                >
                  <div className="min-w-0">
                    <p className="truncate font-medium">{test.text}</p>
                    {/* Said plainly rather than left blank. An uncoded order is legitimate -- the
                        lookup may be down -- but whoever reads it later should know a result cannot
                        be matched back to it automatically. */}
                    <p className="text-sm text-muted-foreground">
                      {test.coding ? test.coding.code : "Added by name. You may need to link results to this order."}
                    </p>
                  </div>
                  <Button
                    className="btn btn-red-ghost"
                    size="sm"
                    disabled={busy}
                    onClick={() => setChosen((held) => held.filter((each) => each !== test))}
                  >
                    Remove
                  </Button>
                </div>
              ))}
              <Button className="btn btn-blue-ghost" size="sm" disabled={busy} onClick={() => setAdding(true)}>
                Add another test
              </Button>
            </div>

            {/* ONLY WHEN THERE IS A PANEL TO NAME. One test is an order and has nothing to call
                itself; the name is what a chart shows over the group instead of counting it. */}
            {chosen.length > 1 && (
              <div className="space-y-2">
                <Label htmlFor="lab-panel-name">Panel name (optional)</Label>
                <Input
                  id="lab-panel-name"
                  value={panelName}
                  disabled={busy}
                  placeholder="Lipid panel"
                  onChange={(event) => setPanelName(event.target.value)}
                />
              </div>
            )}

            <div className="space-y-2">
              <Label>How urgent</Label>
              <div className="flex gap-2">
                {PRIORITIES.map((option) => (
                  <Button
                    key={option.value}
                    type="button"
                    size="sm"
                    className={priority === option.value ? "btn btn-blue" : "btn btn-blue-ghost"}
                    aria-pressed={priority === option.value}
                    disabled={busy}
                    onClick={() => setPriority(option.value)}
                  >
                    {option.label}
                  </Button>
                ))}
              </div>
            </div>

            <div className="space-y-2">
              <Label>Diagnosis (optional)</Label>
              <DiagnosisPicker value={diagnosis} onChange={setDiagnosis} disabled={busy} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="lab-order-reason">Why (optional)</Label>
              <Input
                id="lab-order-reason"
                value={reason}
                disabled={busy}
                placeholder="What question is this test answering?"
                onChange={(event) => setReason(event.target.value)}
              />
            </div>
          </div>
        )}

        {placement.ownEntry.asks && <OwnEntryQuestion name="diagnostic-order-own-entry"
          value={placement.ownEntry.source} onChange={placement.ownEntry.setSource} editing={false} disabled={busy || placement.held} />}
        <DialogFooter>
          <Button className="btn btn-red-ghost" disabled={busy} onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button className="btn btn-blue" disabled={!chosen.length || !kind || adding || busy || placement.held || placement.paused || visitUnavailable} onClick={place}>
            {busy
              ? "Ordering…"
              : chosen.length > 1
                ? `Place ${chosen.length} tests`
                : "Place order"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default PlaceDiagnosticOrderDialog;
