import { useEffect, useState } from "react";
import { OverlayActions } from "../ui/overlay-actions";
import { useDirtyReport } from "../../hooks/useDirtyReport";
import { useAuthServiceContext } from "../../services/AuthService";
import { useOrganizationServiceContext } from "../../services/OrganizationService";
import { usePracticeAddressApi } from "../../services/practiceAddressApi";
import { usePracticeAddressCheck } from "../../hooks/usePracticeAddressCheck";
import { isAddressReady, normalizeAddressLabel } from "../../utils/practiceAddress";
import { relayServerFailure } from "../../utils/fetchFailureMessage";
import { DismissibleAlert } from "../ui/dismissible-alert";
import { Spinner } from "../ui/spinner";
import PracticeAddressField from "./PracticeAddressField";
import PracticeAddressConfirm from "./PracticeAddressConfirm";
import "./PracticeAddress.css";
import { PracticeAddressHeld } from "./PracticeAddressHeld";

type PracticeAddressPanelProps = {
  onSaved: (hostname: string) => void;
  // Lets a host sheet title each view as the deck does.
  onViewChange?: (view: View) => void;
  onContinue?: () => void;
  onDirtyChange?: (dirty: boolean) => void;
};

export type View = "choose" | "confirm" | "saved";

// A practice founded before addresses existed claims one here, before the five setup steps. The
// claim is atomic on the server; a conflict returns to editing and an unknown outcome is read back
// before anything is retried.
const PracticeAddressPanel = ({ onSaved, onViewChange, onContinue, onDirtyChange }: PracticeAddressPanelProps) => {
  const { currentOrganization } = useAuthServiceContext();
  const { claimPracticeHostname, fetchMyPracticeHostname } = useOrganizationServiceContext();
  const { recommendAddress } = usePracticeAddressApi();

  const [view, setView] = useState<View>("choose");
  const [value, setValue] = useState("");
  const [suggestion, setSuggestion] = useState<string>();
  const [hostname, setHostname] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const { check, retry } = usePracticeAddressCheck(value, view === "choose");
  useEffect(() => onViewChange?.(view), [view, onViewChange]);

  useEffect(() => {
    let cancelled = false;
    void recommendAddress(currentOrganization?.name ?? "").then((label) => {
      if (cancelled || !label) return;
      setSuggestion(label);
      setValue((current) => current || label);
    });
    return () => {
      cancelled = true;
    };
  }, [currentOrganization?.name, recommendAddress]);

  const dirty = view !== "saved" && normalizeAddressLabel(value) !== (suggestion ?? "");
  useDirtyReport(dirty, onDirtyChange);

  const saved = (name: string) => {
    setHostname(name);
    setView("saved");
    onSaved(name);
  };

  const claim = async () => {
    const label = normalizeAddressLabel(value);
    setBusy(true);
    setError(undefined);
    try {
      const result = await claimPracticeHostname(label);
      saved(result.hostname);
    } catch (err) {
      const status = (err as { status?: unknown } | null)?.status;
      try {
        const held = await fetchMyPracticeHostname();
        if (held.claimed && held.hostname) {
          saved(held.hostname);
          return;
        }
        if (status === 409) {
          setView("choose");
          setError(relayServerFailure(err, "That address is no longer available. Choose another name."));
          retry();
          return;
        }
        setError("The address was not saved. Nothing was claimed; try again.");
      } catch {
        setError("We could not confirm whether the address was saved. Check again before retrying.");
      }
    } finally {
      setBusy(false);
    }
  };

  if (view === "saved" && hostname) {
    return (
      <div className="space-y-4">
        <PracticeAddressHeld hostname={hostname} />
        {onContinue && (
          <>
            <p className="ak-body">Your address is saved. Continue to set up your practice.</p>
            <OverlayActions className="flex justify-end">
              <button type="button" className="btn btn-blue" onClick={onContinue}>
                Continue to Practice setup
              </button>
            </OverlayActions>
          </>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {error && (
        <DismissibleAlert status="error" onDismiss={() => setError(undefined)}>
          {error}
        </DismissibleAlert>
      )}
      {view === "confirm" ? (
        <PracticeAddressConfirm
          label={normalizeAddressLabel(value)}
          busy={busy}
          onEdit={() => setView("choose")}
          onSave={() => void claim()}
        />
      ) : (
        <>
          <PracticeAddressField
            value={value}
            onChange={setValue}
            check={check}
            suggested={Boolean(suggestion) && normalizeAddressLabel(value) === suggestion}
            onRetry={retry}
          >
            {/* Read-only here: the name is set in Identity; the deck draws it as a field above the address. */}
            <div>
              <label htmlFor="practice-address-name" className="ak-label mb-1 block">Practice name</label>
              {currentOrganization?.name ? (
                <input id="practice-address-name" className="ak-field" value={currentOrganization.name} readOnly />
              ) : (
                <Spinner />
              )}
            </div>
          </PracticeAddressField>
          <OverlayActions className="flex justify-end">
            <button
              type="button"
              className="btn btn-blue"
              onClick={() => setView("confirm")}
              disabled={!isAddressReady(value, check)}
            >
              Review address
            </button>
          </OverlayActions>
        </>
      )}
    </div>
  );
};

export default PracticeAddressPanel;
