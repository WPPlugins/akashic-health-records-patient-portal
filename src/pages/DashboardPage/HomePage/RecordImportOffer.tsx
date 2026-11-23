import { useEffect, useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { useAuthServiceContext } from "../../../services";
import { authSessionId, credentials } from "../../../services/authStorage";
import { usePatientConnectionsService } from "../../../services/PatientConnectionsService.tsx";
import type { RecordsIssuerOffer } from "../../../services/RecordsConnectionsService.tsx";
import { environment } from "../../../environments/environment";
import { personalConnectionAttempts, sessionOriginOf } from "../../../utils/connectionReturn";
import { isSaveRetired, useSaveScope } from "../../../utils/saveOperation";
import { systemName } from "../RecordsPage/connectionWords.ts";
import { accountOfAccessToken, putOffRecordImportOffer, recordImportOfferKey, recordImportOfferPutOff } from "./recordImportOfferMarker.ts";

export const CONNECTIONS_PATH = "/dashboard/my-records/connections";
const RETURN_PATH = "/dashboard/my-records/connections/return";

/** What is known of the patient's own connections: none open, all open ones connected, one underway, or a list that did not say. */
type Recovery = "loading" | "none" | "connected" | "underway" | "unresolved";
type Issuers = { state: "loading" } | { state: "failed" } | { state: "ready"; issuers: RecordsIssuerOffer };

// Only navigates: the patient starts any connection on Connections, so nothing here authorizes or imports.
// New choices need the patient's own connections read to the end with none open; a further page or a failed
// read proves nothing, so it routes to Connections too. Issuer discovery is a separate read whose failure
// never hides recovery.
const RecordImportOffer = ({ onLater }: { onLater: () => void }) => {
  const navigate = useNavigate();
  const { currentUser } = useAuthServiceContext();
  const me = currentUser?.fhir?.resourceType === "Patient" && currentUser.fhir.id ? "Patient/" + currentUser.fhir.id : undefined;
  const { listPatientIssuers, personalConnectionsPage } = usePatientConnectionsService({ personal: true });
  // A change of viewer or sign-in retires every read started for the one before.
  const owner = (me ?? "") + "|" + (authSessionId() ?? "") + "|" + environment.sessionPortal + "|" + window.location.origin;
  const lives = useSaveScope(owner);
  const [recovery, setRecovery] = useState<Recovery>("loading");
  const [connectedTo, setConnectedTo] = useState<string[]>([]);
  const [listing, setListing] = useState<Issuers>({ state: "loading" });
  const [tries, setTries] = useState(0);

  useEffect(() => {
    if (!me) return;
    // An attempt this sign-in started is known without asking anyone.
    const owned = startedHere(me);
    setRecovery(owned ? "underway" : "loading");
    setListing({ state: "loading" });
    const life = lives.start();
    const scope = { admit: life.admit, signal: life.transport.signal, organizationId: "" };
    void (async () => {
      try {
        const [issuers, page] = await life.step(() => Promise.allSettled([listPatientIssuers(scope), personalConnectionsPage(scope)]));
        if (!life.belongs()) return;
        setListing(issuers.status === "fulfilled" ? { state: "ready", issuers: issuers.value } : { state: "failed" });
        const open = page.status === "fulfilled" ? page.value.connections.filter((row) => row.status !== "disconnected") : [];
        // A finished connect leaves this tab's start marker behind, so every open row connected outranks it.
        if (open.length && open.every((row) => row.status === "connected")) {
          setConnectedTo([...new Set(open.map(systemName))]);
          setRecovery("connected");
          return;
        }
        if (owned) return;
        if (page.status === "rejected") setRecovery("unresolved");
        else if (open.length) setRecovery("underway");
        else setRecovery(page.value.cursor ? "unresolved" : "none");
      } catch (failure) {
        if (isSaveRetired(failure) || !life.belongs()) return;
        setListing({ state: "failed" });
        if (!owned) setRecovery("unresolved");
      }
    })();
    return () => life.retire();
  }, [me, owner, tries, lives, listPatientIssuers, personalConnectionsPage]);

  // Directory health systems (such as Epic sites) are not in the plain issuer list; Connections searches them by name.
  const findable = listing.state === "ready" && listing.issuers.catalogue === "available";
  const toConnections = (
    <button type="button" className="btn btn-blue" onClick={() => navigate(CONNECTIONS_PATH)}>
      Go to your connections
    </button>
  );

  return (
    <section
      aria-label="Bring your records into Akashic"
      className="mb-3 rounded-lg bg-card border border-border border-l-4 border-l-secondary px-3 py-2 sm:px-4 sm:py-3"
    >
      <h2 className="ak-section-title">Bring your records into Akashic</h2>
      <p className="mt-1 text-[13px] leading-snug text-ink-muted">
        If you use another health system's patient portal, you can bring the records it shares into Akashic. You sign
        in with that portal and choose to allow access. You do not need an account there to use Akashic.
      </p>

      {(recovery === "loading" || (recovery === "none" && listing.state === "loading")) && (
        <p className="mt-2 text-[13px] text-ink-muted">Checking which health systems you can connect…</p>
      )}
      {recovery === "connected" && (
        <p className="mt-2 text-[13px]">
          You are connected to {connectedTo.join(", ")}. See your records and add another health system in your connections.
        </p>
      )}
      {recovery === "underway" && (
        <p className="mt-2 text-[13px]">You started connecting a health system. Finish it in your connections.</p>
      )}
      {recovery === "unresolved" && (
        <p className="mt-2 text-[13px]">We could not check all your connections. Open your connections before adding another.</p>
      )}
      {recovery !== "loading" && listing.state === "failed" && (
        <p className="mt-2 text-[13px]" role="status">We could not load the health systems you can connect.</p>
      )}
      {recovery === "none" && findable && (
        <p className="mt-2 text-[13px]">Search for your hospital or health system by name to connect it.</p>
      )}
      {recovery === "none" && listing.state === "ready" && listing.issuers.length === 0 && !findable && (
        <p className="mt-2 text-[13px]">No health system can be connected yet.</p>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-2">
        {(recovery === "connected" || recovery === "underway" || recovery === "unresolved") && toConnections}
        {recovery === "none" && findable && (
          <button type="button" className="btn btn-blue" onClick={() => navigate(CONNECTIONS_PATH)}>
            Find your health system
          </button>
        )}
        {recovery === "none" && listing.state === "ready" && listing.issuers.map((issuer) => (
          <button
            key={issuer.issuerId}
            type="button"
            className="btn btn-blue"
            aria-label={"Choose " + systemName(issuer) + " in your connections"}
            onClick={() => navigate(CONNECTIONS_PATH)}
          >
            {systemName(issuer)}
          </button>
        ))}
        {recovery !== "loading" && listing.state === "failed" && (
          <button type="button" className="btn btn-blue-tonal" onClick={() => setTries((n) => n + 1)}>
            Try again
          </button>
        )}
        <button type="button" className="btn btn-blue-tonal" onClick={onLater}>
          {recovery === "connected" ? "Hide this" : "Do this later"}
        </button>
      </div>
    </section>
  );

  function startedHere(actor: string): boolean {
    const view = credentials().current();
    const epoch = authSessionId();
    const sessionOrigin = view.state === "signed-in" ? sessionOriginOf(view.session.tuple.accessToken) : undefined;
    if (view.state !== "signed-in" || !epoch || !sessionOrigin) return false;
    return personalConnectionAttempts({
      scope: { kind: "personal", patientId: actor.slice("Patient/".length) }, actor, epoch, sessionOrigin,
      portal: environment.sessionPortal, clientId: view.session.tuple.clientId,
      returnOrigin: window.location.origin, returnPath: RETURN_PATH,
    }).length > 0;
  }
};

/**
 * The slot's records occupant: the offer, unless this account put it off here, or no account can be read to key
 * that to - then whatever the slot would otherwise hold.
 */
export const RecordImportOfferSlot = ({ otherwise }: { otherwise: ReactNode }) => {
  const { currentUser } = useAuthServiceContext();
  const patientId = currentUser?.fhir?.resourceType === "Patient" ? currentUser.fhir.id : undefined;
  const view = credentials().current();
  const account = view.state === "signed-in" ? accountOfAccessToken(view.session.tuple.accessToken) : undefined;
  const key = patientId && account
    ? recordImportOfferKey({ account, patientId, portal: environment.sessionPortal, origin: window.location.origin })
    : undefined;
  const [putOffFor, setPutOffFor] = useState<string>();
  if (!key || putOffFor === key || recordImportOfferPutOff(key)) return <>{otherwise}</>;
  return <RecordImportOffer onLater={() => { putOffRecordImportOffer(key); setPutOffFor(key); }} />;
};

export default RecordImportOffer;
