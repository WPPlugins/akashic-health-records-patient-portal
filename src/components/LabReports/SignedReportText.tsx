import type { SignedReport } from "../../hooks/useOrderLabReports";
import { formatDateTime } from "../../utils/dateUtils";

/** A signed report's own words and who signed them, as the ordering clinician reads them on the order. */
export const SignedReportText = ({ signed }: { signed: SignedReport }) => (
  <div className="space-y-1 text-sm">
    {signed.findings && <p>{signed.findings}</p>}
    {signed.impression && (
      <p>
        <span className="font-medium">Impression: </span>
        {signed.impression}
      </p>
    )}
    <p className="text-muted-foreground">
      {["Signed by " + (signed.by ?? "a reader not recorded"), signed.at ? formatDateTime(signed.at) : undefined]
        .filter(Boolean)
        .join(" · ")}
    </p>
  </div>
);
