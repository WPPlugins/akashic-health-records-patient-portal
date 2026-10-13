import { useEffect, useState } from "react";
import { useHttpService } from "../services/HttpService.tsx";
import { environment } from "../environments/environment.ts";
import { relayServerFailure } from "../utils/fetchFailureMessage";

export interface EnteredResult {
  status?: "preliminary" | "final";
  measurements: { name?: string; value?: string; unit?: string; flag?: string }[];
  findings?: string;
  /** The line a reader acts on; absent on a report written before findings and impression were split. */
  impression?: string;
  addenda?: { text?: string; at?: string; by?: string }[];
  /** Present only when somebody was rung about a critical finding at release. */
  criticalFinding?: { told?: string; how?: string; at?: string };
  // One entry per report version; absent with deliveriesUnavailable when the evidence could not be read.
  deliveries?: VersionDelivery[];
  deliveriesUnavailable?: boolean;
  // This test's control position; unknown means the record could not be read, never that it passed.
  /** "outside" is a test another laboratory performed; this bench’s controls say nothing about it. */
  qualityControl?: { outcome: "pass" | "fail" | "none" | "unknown" | "outside"; openFailure?: boolean; ranAt?: string; performer?: string };
}

export interface ResultDelivery {
  outcome: "delivered" | "failed" | "unconfirmed";
  recipient?: string;
  method?: string;
  reference?: string;
  at?: string;
  /** Why an attempt was not filed, as the server wrote it for the laboratory. */
  reason?: { code: string; text: string };
}

export interface VersionDelivery {
  version: number;
  delivery?: ResultDelivery;
}

export const RESULT_UNREADABLE = "The entered result could not be read. Nothing can be released until it is.";

/** What was entered on one order, read for review before release. */
export const useDiagnosticResult = (orderId?: string) => {
  const { get } = useHttpService();
  const [result, setResult] = useState<EnteredResult>();
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!orderId) return undefined;
    let live = true;
    setLoading(true);
    setError(undefined);
    setResult(undefined);
    get<EnteredResult>(`${environment.fhirBaseApi}/diagnostic-order/${orderId}/result`)
      .then((read) => { if (live) setResult({ ...read, measurements: read?.measurements ?? [] }); })
      .catch((failure) => { if (live) setError(relayServerFailure(failure, RESULT_UNREADABLE)); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [get, orderId]);

  return { result, error, loading };
};
