import { useEffect, useRef, useState } from "react";
import { AlertCircle, ArrowLeft, Loader2 } from "lucide-react";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../../../components/ui/dialog";
import { Alert, AlertDescription } from "../../../../components/ui/alert";
import { Button } from "../../../../components/ui/button";
import { Input } from "../../../../components/ui/input";
import { Textarea } from "../../../../components/ui/textarea";
import ReferralDirectorySearch, {
  type ReferralTarget,
} from "../../../../components/ReferralDirectorySearch/ReferralDirectorySearch";
import { useReferralWorkbenchService } from "../../../../services/ReferralWorkbenchService";
import { usePatientServiceContext } from "../../../../services";
import { OwnEntryQuestion } from '../../../../components/ui/own-entry-question';
import { useOrderPlacement, ORDER_NOT_CONFIRMED, orderOutcomeUnknown } from '../../../../hooks/useOrderPlacement';
import { isSaveRetired } from '../../../../utils/saveOperation';
import { relayServerFailure } from "../../../../utils/fetchFailureMessage";
import DiagnosisPicker from "../../../../components/DiagnosisPicker/DiagnosisPicker";
import type { IValueSet } from "../../../../services";
import { contactFromDirectoryLocation } from "../../../../utils/patientReferrals";

/**
 * - WHERE A PRACTITIONER PLACES A REFERRAL. The first step of the outbound half, and the one
 * thing nothing in the product could do: the send paths, the queue and the directory all existed, and
 * **no screen anywhere POSTed a `ServiceRequest`.**
 *
 * IT IS A PRACTITIONER SURFACE AND MUST STAY ONE. `POST /R4/ServiceRequest` allows `[PRACTITIONERS]`
 * alone while the queue routes beside it also allow Admins and Receptionists - *"the practitioner places
 * the order; staff executes. Two actions, two people."* Mounting this in the coordinator workspace
 * would 403 for that workspace's only audience.
 *
 * WHY THE CHART RATHER THAN THE ENCOUNTER, traced rather than assumed (the card asked for exactly
 * this): a practitioner refers **from a visit and between visits**, and only the chart covers both. The
 * encounter surface has no ordering area at all - it is notes, the scribe and the visit lifecycle - so
 * building here reuses the section where the other request-family resources already live (Care Plans,
 * Nutrition Orders, Vision Prescriptions) instead of inventing an orders area inside a visit.
 */

export type PlaceReferralDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  patientId: string;
  patientName?: string;
  /** Carries the id the server minted, so the chart can read that one record rather than search for it. */
  onPlaced: (placedOrderId?: string) => void;
};

export const PlaceReferralDialog = ({
  open,
  onOpenChange,
  patientId,
  patientName,
  onPlaced,
}: PlaceReferralDialogProps) => {
  const { placeReferral } = useReferralWorkbenchService();
  // STEP 4 - the visit this referral came out of. `encounterState` is set in exactly two
  // places: entering a visit from the clinician queue, and the chart mounted INSIDE an encounter route.
  const { encounterState } = usePatientServiceContext();
  const placement = useOrderPlacement('referral', patientId, encounterState?.id, open);

  /**
 * The chosen destination, or `null` while the practitioner is still searching.
 *
 * TWO STEPS RATHER THAN ONE FORM, because the two questions are answered from different places: who
 * should see this patient comes out of a registry search, and why comes out of the practitioner's head.
 * Showing an empty reason box beside a search that has not been run yet asks both at once and gets a
 * worse answer to each.
 */
  const [target, setTarget] = useState<ReferralTarget | null>(null);
  /** Set when the registry could not answer and the practitioner typed the practice themselves. */
  const [manualName, setManualName] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [diagnosis, setDiagnosis] = useState<IValueSet | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reset = () => {
    placement.ownEntry.clear();
    setTarget(null);
    setManualName(null);
    setReason("");
    setDiagnosis(null);
    setNote("");
    setBusy(false);
    setError(null);
  };
  const resetDraft = useRef(reset);
  resetDraft.current = reset;
  useEffect(() => { resetDraft.current(); }, [placement.owner, open]);


  const close = (next: boolean) => {
    if (!next) reset();
    onOpenChange(next);
  };

  /**
 * Who the referral is addressed to, as one string.
 *
 * THE PRACTITIONER'S NAME IS APPENDED, NOT SUBSTITUTED. A referral addressed to a named person is
 * still addressed to their practice - the receiving org triages internally and the named clinician may
 * be away. `ReferralDirectorySearch` already treats "refer to this organization" as a first-class
 * ending rather than a failed practitioner search, and this preserves that.
 */
  const destination = (): string | undefined => {
    if (manualName?.trim()) return manualName.trim();
    if (!target) return undefined;

    return target.practitioner
      ? `${target.practitioner.name} — ${target.organization.name}`
      : target.organization.name;
  };

  /**
 * The ORGANISATION's NPI, even when a practitioner was chosen.
 *
 * The shared referral-contact book is keyed on the organisation deliberately - "so three practices
 * referring to one health system do not create three records". What it holds is how to REACH a place:
 * the fax number, the preferred method, which desk referrals go to. That is a property of the
 * organisation, not of the person named on the letter.
 *
 * UNDEFINED FOR A HAND-TYPED RECIPIENT, and that path must never break. The manual name exists for
 * when the registry cannot answer, so there is no NPI to have.
 */
  const destinationNpi = (): string | undefined => {
    if (manualName?.trim()) return undefined;
    return target?.organization.npi;
  };

  const place = async () => {
    const toDisplay = destination();
    if (!toDisplay || busy || placement.held) return;

    setBusy(true);
    setError(undefined as unknown as null);
    try {
      // THE RETURNED ID IS THE POINT, AND IT USED TO BE DISCARDED. The server mints it and the
      // chart's list is a SEARCH, which cannot see the new order for minutes. Handing the id back
      // lets the chart read that one record directly instead of asking a question with no answer yet.
      const placed = await placement.place((transport, source) => placeReferral({
        patientId,
        toDisplay,
        toNpi: destinationNpi(),
        toContact: manualName?.trim()
          ? undefined
          : contactFromDirectoryLocation(target?.location ?? target?.practitioner?.location ?? target?.organization.location),
        // The one link that cannot be recovered later: *"ordered at this visit"* is what puts a
        // referral into the visit container that produced it, and a referral placed on the DAY of a
        // visit is not evidence it came out of one.
        // Undefined here is CORRECT and ordinary - a referral placed from a chart opened directly did
        // not come out of a visit, and stamping one would be a lie the container would then repeat.
        encounterId: encounterState?.id,
        diagnosis: diagnosis ?? undefined,
        reason: reason.trim() || undefined,
        note: note.trim() || undefined,
      }, transport, source));
      if (!placement.isCurrent()) return;
      reset();
      onOpenChange(false);
      onPlaced(placed?.id);
    } catch (failure: unknown) {
      if (isSaveRetired(failure) || !placement.isCurrent()) return;
      // Never closes on failure: a practitioner who saw it vanish would believe the referral was
      // placed, and nobody downstream would ever chase a referral that does not exist.
      setError(
        orderOutcomeUnknown(failure) ? ORDER_NOT_CONFIRMED : relayServerFailure(failure, "That referral could not be placed. Nothing was sent."),
      );
    } finally {
      if (placement.isCurrent()) setBusy(false);
    }
  };

  const chosen = destination();

  return (
    <Dialog open={open} onOpenChange={close}>
      {/*
        A directory search returns as many organizations as the registry has, so this dialog has to
        bound its own height. Without it the results list grew past the viewport and the footer landed
        over the FIRST result - the one a practitioner reaches for - while every other row stayed
        clickable, so the search read as broken rather than as needing a scroll.

        Capping the dialog was not enough on its own, and the reason is the grid. DialogContent lays
        its header, body and footer out as three auto rows; give the container a max-height and the
        grid compresses the middle row BELOW its content rather than letting the row scroll, so the
        body kept its full-height children inside a short box and they painted straight over the
        footer. Measured: the body ended at 407 and its last row ran 407 to 494, with the footer at
        423 to 459 and the hit test landing on the footer.

        So the BODY scrolls, not the dialog. min-h-0 is the half that is easy to miss - a grid item
        will not shrink below its content without it, which is what let the row escape in the first
        place. Header and footer then stay put, which is also what a long result list wants.
      */}
      <DialogContent className="grid max-h-[90vh] w-full max-w-2xl grid-rows-[auto_minmax(0,1fr)_auto]">
        <DialogHeader>
          <DialogTitle>Refer this patient</DialogTitle>
          <DialogDescription>
            {patientName
              ? `Find the practice or specialist ${patientName} should see.`
              : "Find the practice or specialist this patient should see."}
          </DialogDescription>
        </DialogHeader>

        <div className="min-h-0 overflow-y-auto">
        {!chosen ? (
          /* THE CONTROL THAT TRAVELS FROM AND MUST SURVIVE THIS MOUNT: the directory badges
 organizations already on Akashic and must NEVER be REORDERED by it. Ranking specialists by
 our own adoption is steering a clinical referral on a commercial basis. Nothing here sorts,
 filters or re-groups what the component returns - it is rendered exactly as given. */
          <ReferralDirectorySearch
            onSelect={setTarget}
            onEnterManually={() => setManualName("")}
            // A practice missing from the registry is not a reason to refuse the referral.
            manualOnNoMatch
          />
        ) : (
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-3 rounded-md border border-border px-3 py-2">
              <div className="min-w-0">
                <p className="text-xs text-secondary">Referring to</p>
                <p className="truncate text-sm font-medium">{chosen}</p>
              </div>
              {/* ⭐ Changing your mind is one click, not a cancel-and-start-again. A practitioner who
                  picked the wrong branch of a group practice should not lose the reason they typed. */}
              <Button variant="ghost" size="sm" onClick={() => { setTarget(null); setManualName(null); }}>
                <ArrowLeft className="mr-1 h-4 w-4" aria-hidden="true" />
                Change
              </Button>
            </div>

            {/* THE CODE AND THE WORDS, IN THAT ORDER AND BOTH OPTIONAL. reasonCode is a coded
                field and always was; a referral carrying only free text left its coding empty, which is
                the one shape the record model refuses - free text sits beside a code, never instead of
                it. The coordinator's queue reads the coding when there are no words, which is what made
                a coded-only referral show a blank reason there. */}
            <div>
              {/* A SPAN AND NOT A LABEL, because the control below already carries its own
                  aria-label - the picker is a search box plus a result list, and a label
                  element bound to nothing is a promise to a screen reader that is not kept. */}
              <span className="block text-sm font-medium">Diagnosis (optional)</span>
              <DiagnosisPicker value={diagnosis} onChange={setDiagnosis} disabled={busy} />
            </div>

            <div>
              <label className="block text-sm font-medium" htmlFor="place-referral-reason">
                Reason for referral
              </label>
              <Textarea
                id="place-referral-reason"
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                placeholder="What you want them to see the patient for"
                rows={3}
              />
            </div>

            <div>
              <label className="block text-sm font-medium" htmlFor="place-referral-note">
                Anything else
              </label>
              <Textarea
                id="place-referral-note"
                value={note}
                onChange={(event) => setNote(event.target.value)}
                placeholder="Optional — anything the receiving practice should know"
                rows={2}
              />
            </div>

            {/* ⚠️ SAYS WHAT PLACING ACTUALLY DOES, because it is easy to read as "sent". It creates the
                order; a coordinator still has to get it there — by fax, in-system or a phone call — and
                that is a separate person's work by design. A practitioner who believed this sent it would
                stop wondering why the patient never heard anything. */}
            <p className="text-sm text-secondary">
              This places the referral on {patientName ?? "the patient"}&apos;s record and puts it in your
              practice&apos;s outbound queue. Your referral coordinator sends it from there.
            </p>
          </div>
        )}

        {manualName !== null && !target && (
          <div>
            <label className="block text-sm font-medium" htmlFor="place-referral-manual">
              Practice name
            </label>
            {/* ⭐ THE REGISTRY IS NOT ALLOWED TO BLOCK A REFERRAL. NPPES is a third party and is
                incomplete; a practitioner who knows where the patient should go must be able to say so. */}
            <Input
              id="place-referral-manual"
              value={manualName}
              onChange={(event) => setManualName(event.target.value)}
              placeholder="The practice you are referring to"
            />
          </div>
        )}

        {placement.held && !busy && !error && <Alert variant="destructive"><AlertDescription>{ORDER_NOT_CONFIRMED}</AlertDescription></Alert>}
        {error && (
          <Alert variant="destructive">
            <AlertCircle className="h-4 w-4" />
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}

        </div>

        {placement.ownEntry.asks && <OwnEntryQuestion name="referral-own-entry"
          value={placement.ownEntry.source} onChange={placement.ownEntry.setSource} editing={false} disabled={busy || placement.held} />}
        <DialogFooter>
          <Button variant="ghost" onClick={() => close(false)} disabled={busy}>
            Cancel
          </Button>
          {/* ⛔ Disabled until a destination exists. A referral addressed to nobody is not a referral, and
              the queue row would read "No recipient chosen yet" forever. */}
          {/* A house btn class on the shared <Button> is a silent no-op: the id-scoped rule in
              index.css strips the primitive's fill, so bg-primary computed transparent here and the
              affirmative drew as body text, identical to Cancel beside it. Plain button + btn-blue is
              the pattern this codebase already uses for exactly this reason. */}
          <button
            type="button"
            className="btn btn-blue"
            onClick={() => void place()}
            disabled={busy || !chosen || placement.held}
          >
            {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Place referral
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default PlaceReferralDialog;
