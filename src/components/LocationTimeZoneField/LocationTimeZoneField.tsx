import { RotateCw } from "lucide-react";
import { candidatesOf, needsPicker, orderZoneOptions, type ZoneCheck } from "../../utils/locationTimeZoneCheck";
import { ComboboxControl } from "../ui/combobox-control";
import { Button } from "../ui/button";
import { Spinner } from "../ui/spinner";
import { timeZoneDisplayName } from "../../utils/practiceTimezone";
import { FieldError } from "../ui/field";

type LocationTimeZoneFieldProps = {
  id: string;
  check: ZoneCheck;
  options: { label: string; value: string }[];
  help: string;
  error?: string;
  disabled?: boolean;
  onCorrect: (timeZone: string) => void;
  onRetry: () => void;
};

const US_ZONES = [
  ["America/New_York", "Eastern Time (New York)"],
  ["America/Chicago", "Central Time (Chicago)"],
  ["America/Denver", "Mountain Time (Denver)"],
  ["America/Phoenix", "Arizona Time (Phoenix)"],
  ["America/Los_Angeles", "Pacific Time (Los Angeles)"],
  ["America/Anchorage", "Alaska Time (Anchorage)"],
  ["Pacific/Honolulu", "Hawaii Time (Honolulu)"],
] as const;
const US_ZONE_LABELS = new Map<string, string>(US_ZONES);
const usZones = US_ZONES.map(([zone]) => zone);

const zoneLabel = (zone: string, label?: string) => {
  const familiar = US_ZONE_LABELS.get(zone);
  if (familiar) return familiar;
  if (label && label !== zone) return label;
  const [region, ...place] = zone.split("/");
  return place.length ? `${place.reverse().join(", ").replace(/_/g, " ")} (${region.replace(/_/g, " ")})` : zone;
};

const NOTICE: Partial<Record<ZoneCheck["state"], string>> = {
  ambiguous: "This address could be in more than one time zone. Choose the right one.",
  unverified: "We could not match this address, so its time zone was not looked up. Choose it below.",
  failed: "The time zone could not be looked up just now. Choose it below, or try again.",
};

// A location's time zone, derived from its address (Spencer, 2026-09-23). The derived zone is shown
// for confirmation; the picker appears only when the address is ambiguous, unmatched, the lookup
// failed, or the admin chooses to change it.
const LocationTimeZoneField = ({
  id,
  check,
  options,
  help,
  error,
  disabled,
  onCorrect,
  onRetry,
}: LocationTimeZoneFieldProps) => {
  const labelOf = (zone: string) => {
    const label = options.find((o) => o.value === zone)?.label;
    return US_ZONE_LABELS.get(zone) ?? (label && label !== zone ? label : timeZoneDisplayName(zone));
  };
  const notice = NOTICE[check.state];
  const preferred = [...new Set([...candidatesOf(check), ...usZones])];
  const preferredCount = options.filter((option) => preferred.includes(option.value)).length;

  return (
    <div className="space-y-2">
      <span className="ak-label block">Time zone</span>
      {check.state === "unchecked" && (
        <div className="ak-field-help">We look this up once the address is complete.</div>
      )}
      {check.state === "checking" && (
        <div className="ak-field-help flex items-center gap-2" role="status">
          <Spinner />
          Looking up the time zone
        </div>
      )}
      {check.state === "derived" && (
        <div className="ak-body flex flex-wrap items-baseline gap-x-3" role="status">
          <span>
            <span className="font-medium">{labelOf(check.timeZone)}</span>
            {check.address && <span className="text-muted-foreground"> · from {check.address}</span>}
          </span>
          <Button type="button" variant="link" size="sm" className="h-auto p-0" disabled={disabled} onClick={() => onCorrect(check.timeZone)}>
            <span className="text-primary">Change</span>
          </Button>
        </div>
      )}
      {notice && (
        <div className="ak-body flex flex-wrap items-center gap-x-3 text-amber-ink" role="status">
          {notice}
          {check.state === "failed" && (
            <Button type="button" variant="link" size="sm" className="h-auto p-0" disabled={disabled} onClick={onRetry}>
              <RotateCw className="text-primary" />
          <span className="text-primary">Try again</span>
            </Button>
          )}
        </div>
      )}
      {needsPicker(check) && (
        <ComboboxControl
          id={id}
          label="Time zone"
          hideLabelFromVision
          options={orderZoneOptions(options, preferred).map(({ value, label }) => ({ value, label: zoneLabel(value, label) }))}
          unfilteredOptionLimit={preferredCount || undefined}
          help={preferredCount > 0 && preferredCount < options.length ? "Type a city or region to find more time zones." : undefined}
          value={check.state === "corrected" ? check.timeZone : null}
          onChange={(zone) => zone && onCorrect(zone)}
          placeholder="Start typing a city or region"
          disabled={disabled}
        />
      )}
      {error && <FieldError>{error}</FieldError>}
      <div className="ak-field-help">{help}</div>
    </div>
  );
};

export default LocationTimeZoneField;
