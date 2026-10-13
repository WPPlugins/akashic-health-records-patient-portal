import { useState } from "react";
import type { Location, Organization } from "fhir/r4";
import { ToggleControl } from "../../../../components/ui/toggle-control";
import { useAuthServiceContext } from "../../../../services/AuthService";
import { useOrganizationServiceContext } from "../../../../services/OrganizationService";
import { usesPhysicalRooming, withPhysicalRooming } from "../../../../utils/practiceRooming";

type Props = { organization: Organization; locations: Location[]; canManage: boolean };

// Whether this practice rooms patients. Unset follows its rooms; turning it off keeps every room.
export const PracticeRoomingSwitch = ({ organization, locations, canManage }: Props) => {
  const { setWpOrganization } = useAuthServiceContext();
  const { updateOrganization } = useOrganizationServiceContext();
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);

  if (!canManage) return null;

  const save = async (rooming: boolean) => {
    setSaving(true);
    setFailed(false);
    try {
      setWpOrganization(await updateOrganization(withPhysicalRooming(organization, rooming)));
    } catch {
      setFailed(true);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="px-2 space-y-1">
      <ToggleControl
        label="We room patients in exam rooms"
        help="When this is off, nobody is asked to put a patient in a room; they are marked ready instead. The rooms below are kept."
        checked={usesPhysicalRooming(organization, locations)}
        onChange={(checked) => void save(checked)}
        disabled={saving}
      />
      {failed && (
        <p role="alert" className="ak-field-error">This was not saved. Nothing has changed; try again.</p>
      )}
    </div>
  );
};

export default PracticeRoomingSwitch;
