import { useState } from "react";
import { OverlayActions } from "../../../components/ui/overlay-actions";
import { useDirtyReport } from "../../../hooks/useDirtyReport";
import { ClipboardPlus, Plus } from "lucide-react";
import { useAuthServiceContext } from "../../../services/AuthService";
import { useSerializedOrganizationSave } from "../../../hooks/useSerializedOrganizationSave";
import { useServiceCategories } from "../../../config/serviceCategories";
import { PRACTICE_TYPE_SYSTEM } from "../../../utils/staffRoleCatalog";
import {
  ORGANIZATION_SERVICES_REVIEWED_EXTENSION_URL,
  practiceCategoryCodes,
} from "../../../utils/practiceSetupSteps";
import { describeWriteFailure } from "../../../utils/fetchFailureMessage";
import { ComboboxControl } from "../../../components/ui/combobox-control";
import { DismissibleAlert } from "../../../components/ui/dismissible-alert";
import { Spinner } from "../../../components/ui/spinner";
import PracticeDoor from "./PracticeDoor";

type PracticeCategoriesStepProps = {
  onDone: () => void;
  onOpenServices?: () => void;
  onDirtyChange?: (dirty: boolean) => void;
};

// admin-v2 setup step 4. Categories are the practice types on the Organization, the same codes the
// service editor and staff roles are scoped by. Each one saves as it is added; Done adding categories
// records that the list is complete, which one saved category cannot say on its own.
const PracticeCategoriesStep = ({ onDone, onDirtyChange, onOpenServices }: PracticeCategoriesStepProps) => {
  const { currentOrganization } = useAuthServiceContext();
  const save = useSerializedOrganizationSave();
  const { categories, loading, error: loadError } = useServiceCategories();

  const [picked, setPicked] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();

  const savedCodes = practiceCategoryCodes(currentOrganization);
  const labelOf = (code: string) => categories.find((c) => c.code === code)?.display ?? code;
  const options = categories
    .filter((c) => !savedCodes.includes(c.code))
    .map((c) => ({ label: c.display, value: c.code }));
  const showPicker = savedCodes.length === 0 || picking;

  useDirtyReport(picked !== null, onDirtyChange);

  const addCategory = async () => {
    if (!picked) return;
    const code = picked;
    const display = labelOf(code);
    setSaving(true);
    setError(undefined);
    try {
      await save((org) => ({
        ...org,
        type: [
          ...(org.type ?? []),
          { coding: [{ system: PRACTICE_TYPE_SYSTEM, code, display }], text: display },
        ],
      }));
      setPicked(null);
      setPicking(false);
    } catch (err) {
      setError(describeWriteFailure(err, `${display} could not be added`));
    } finally {
      setSaving(false);
    }
  };

  const finish = async () => {
    setSaving(true);
    setError(undefined);
    try {
      await save((org) => ({
        ...org,
        extension: [
          ...(org.extension ?? []).filter((e) => e.url !== ORGANIZATION_SERVICES_REVIEWED_EXTENSION_URL),
          { url: ORGANIZATION_SERVICES_REVIEWED_EXTENSION_URL, valueBoolean: true },
        ],
      }));
      onDone();
    } catch (err) {
      setError(describeWriteFailure(err, "Your services could not be marked as reviewed"));
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="flex min-h-36 items-center justify-center gap-2 text-sm text-muted-foreground">
        <Spinner />
        Loading service categories
      </div>
    );
  }

  if (loadError) {
    return (
      <DismissibleAlert status="error">
        Service categories could not be loaded. Nothing has changed; try again in a moment.
      </DismissibleAlert>
    );
  }

  // Flex gaps, not space-y: the sheet zeroes paragraph margins (index.css sheet-content p), which is what
  // ran the two closing sentences together.
  return (
    <div className="flex flex-col gap-4">
      <p className="ak-page-title__sub">
        {savedCodes.length === 0
          ? "Which types of care does your practice offer? Add every applicable top-level category."
          : "Include all top-level service categories your practice offers."}
      </p>
      <p className="ak-page-title__sub">After adding categories, set up named services and add each service to a clinician’s schedule.</p>
      {onOpenServices && <PracticeDoor icon={<ClipboardPlus />} title="Your services" detail="Names, prices and booking settings" onOpen={onOpenServices} />}
      {error && (
        <DismissibleAlert status="error" onDismiss={() => setError(undefined)}>
          {error}
        </DismissibleAlert>
      )}
      {savedCodes.length > 0 && (
        <div className="grid gap-1">
          {savedCodes.map((code) => (
            <PracticeDoor key={code} icon={<ClipboardPlus />} title={labelOf(code)} detail="Practice service category" />
          ))}
        </div>
      )}
      {showPicker ? (
        <div className="space-y-3">
          <ComboboxControl
            label="Service category"
            help="Choose from the shared service-category list."
            options={options}
            value={picked}
            onChange={(value) => setPicked(value ?? null)}
            placeholder="Search service categories"
            disabled={saving}
          />
          <div className="flex justify-end">
            <button
              type="button"
              className={`btn btn-green${saving && picked ? " btn-busy" : ""}`}
              onClick={addCategory}
              disabled={saving || !picked}
            >
              <Plus />
              Add category
            </button>
          </div>
        </div>
      ) : (
        <div>
          <button type="button" className="btn btn-blue" onClick={() => setPicking(true)} disabled={saving}>
            Add another category
          </button>
        </div>
      )}
      {savedCodes.length > 0 && (
        <div className="flex flex-col gap-3.5">
          <p className="ak-page-title__sub">When all your categories are listed, choose Done adding categories.</p>
          <OverlayActions className="flex justify-end">
            <button
              type="button"
              className={`btn btn-green${saving && !picked ? " btn-busy" : ""}`}
              onClick={finish}
              disabled={saving || picked !== null}
            >
              Done adding categories
            </button>
          </OverlayActions>
        </div>
      )}
    </div>
  );
};

export default PracticeCategoriesStep;
