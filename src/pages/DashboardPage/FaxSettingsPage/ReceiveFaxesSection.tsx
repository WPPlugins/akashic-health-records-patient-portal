import { useCallback, useEffect, useState } from "react";
import { useOrganizationServiceContext, type SinchFaxService } from "../../../services";
import { Input } from "../../../components/ui/input.tsx";
import { Alert, AlertDescription } from "../../../components/ui/alert.tsx";
import { RadioGroup, RadioGroupItem } from "../../../components/ui/radio-group.tsx";
import { relayServerFailure } from "../../../utils/fetchFailureMessage";
import type { OrganizationFaxSettings } from "../../../utils/organizationFaxSettings";

// - RECEIVE faxes on the practice's own Sinch number (inbound fax, stage 2).
//
// THE SERVER DECIDES, THIS SCREEN ASKS. PUT /R4/fax-settings `step: 'services'` reports each of the
// practice's Sinch services and whether its incoming webhook is free, already this practice's, or taken
// by something else; a save with `receive` runs the setup and answers active, pending, refused or failed.
// Every answer but "active" is shown in the server's own words, because the server is the one that knows
// what Sinch said.
//
// ⛔ A TAKEN SERVICE CANNOT BE CHOSEN. Setting its webhook would cut off whatever receives there now, and
// Sinch masks what it stores, so it could never be put back. The server refuses it too; the radio being
// disabled just means nobody has to be told that after pressing a button.
//
// No deck draws this section (Captain, 2026-10-07): it reuses the Faxing card's own label, help and
// radio treatment, so it reads as the second half of the same page.

const WEBHOOK_STATE: Record<SinchFaxService["webhook"], string> = {
  free: "Nothing receives faxes here yet.",
  ours: "Receiving faxes here.",
  taken: "Already sends incoming faxes elsewhere.",
};

type Answer =
  | { kind: "active"; faxNumber: string }
  | { kind: "notice" | "problem"; message: string };

interface Props {
  /** The saved from-number. Sent back on the save, because a save without one clears it. */
  fromNumber?: string;
  onSaved: (settings: OrganizationFaxSettings) => void;
}

const ReceiveFaxesSection = ({ fromNumber, onSaved }: Props) => {
  const { listSinchFaxServices, updateFaxSettings } = useOrganizationServiceContext();
  const [services, setServices] = useState<SinchFaxService[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [serviceId, setServiceId] = useState("");
  const [faxNumber, setFaxNumber] = useState("");
  const [busy, setBusy] = useState(false);
  const [answer, setAnswer] = useState<Answer | null>(null);

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      const result = await listSinchFaxServices();
      setServices(result?.services ?? []);
    } catch (err) {
      setLoadError(relayServerFailure(err, "Your Sinch fax services could not be listed."));
    }
  }, [listSinchFaxServices]);

  useEffect(() => { void load(); }, [load]);

  const switchOn = async () => {
    setBusy(true);
    setAnswer(null);
    try {
      const result = await updateFaxSettings({
        vendorId: "sinch",
        ...(fromNumber ? { fromNumber } : {}),
        receive: { serviceId, faxNumber: faxNumber.trim() },
      });
      if (result?.settings) onSaved(result.settings as OrganizationFaxSettings);
      const receiving = result?.receiving;
      if (receiving?.status === "active") {
        setAnswer({ kind: "active", faxNumber: receiving.faxNumber });
        void load();
      } else if (receiving) {
        setAnswer({ kind: receiving.status === "pending" ? "notice" : "problem", message: receiving.message });
      }
    } catch (err) {
      setAnswer({ kind: "problem", message: relayServerFailure(err, "Receiving could not be switched on.") });
    } finally {
      setBusy(false);
    }
  };

  const ready = serviceId !== "" && faxNumber.trim() !== "" && !busy;

  return (
    <section className="ak-card ak-card--panel space-y-4" aria-labelledby="fax-receive-title">
      <div className="space-y-1">
        <h2 id="fax-receive-title" className="ak-section-title">Receive faxes</h2>
        <p className="ak-field-help">
          Faxes sent to your Sinch number arrive in Referrals, held until a scan finds them safe to open.
        </p>
      </div>

      {loadError && (
        <Alert variant="destructive">
          <AlertDescription>{loadError}</AlertDescription>
        </Alert>
      )}
      {!loadError && services === null && <p className="ak-field-help">Loading your Sinch fax services…</p>}
      {services !== null && services.length === 0 && (
        <p className="ak-field-help">Your Sinch project has no fax services yet. Add one in your Sinch dashboard first.</p>
      )}

      {services !== null && services.length > 0 && (
        <>
          <fieldset className="space-y-2">
            <legend className="ak-label">Which Sinch fax service should receive?</legend>
            <RadioGroup value={serviceId} onValueChange={(next) => { setServiceId(next); setAnswer(null); }} className="gap-2">
              {services.map((service) => (
                <label
                  key={service.serviceId}
                  htmlFor={`fax-receive-service-${service.serviceId}`}
                  className="grid grid-cols-[auto_1fr] items-start gap-x-2"
                >
                  <RadioGroupItem
                    id={`fax-receive-service-${service.serviceId}`}
                    value={service.serviceId}
                    disabled={service.webhook === "taken"}
                    className="mt-0.5"
                  />
                  <span className="ak-label">
                    {(service.name || service.serviceId) + (service.defaultForProject ? " (default)" : "")}
                  </span>
                  <span className="ak-field-help col-start-2 block">{WEBHOOK_STATE[service.webhook]}</span>
                </label>
              ))}
            </RadioGroup>
          </fieldset>

          <div className="space-y-1.5">
            <label className="ak-label block" htmlFor="fax-receive-number">
              Number to receive on
            </label>
            <Input
              id="fax-receive-number"
              type="tel"
              value={faxNumber}
              onChange={(e) => { setFaxNumber(e.target.value); setAnswer(null); }}
              placeholder="A number on that service, such as +12015550100"
              autoComplete="off"
            />
          </div>

          {answer?.kind === "active" && (
            <Alert>
              <AlertDescription>
                {`Receiving faxes on ${answer.faxNumber}. They arrive in Referrals, held until a scan finds them safe to open.`}
              </AlertDescription>
            </Alert>
          )}
          {answer && answer.kind !== "active" && (
            <Alert variant={answer.kind === "problem" ? "destructive" : "default"}>
              <AlertDescription>{answer.message}</AlertDescription>
            </Alert>
          )}

          <div className="flex justify-end">
            <button type="button" className="btn btn-blue" disabled={!ready} onClick={() => void switchOn()}>
              Switch on receiving
            </button>
          </div>
        </>
      )}
    </section>
  );
};

export default ReceiveFaxesSection;
