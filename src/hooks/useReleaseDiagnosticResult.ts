import { useCallback } from "react";
import { useHttpService } from "../services/HttpService.tsx";
import { environment } from "../environments/environment.ts";

/**
 * Releasing a result: the act that makes it the patient's.
 *
 * NOTHING CALLED THIS ROUTE UNTIL NOW, which is the gap rather than a detail. Entry deliberately
 * leaves the report `preliminary` and the order where it was, so a typed result reaches nobody until
 * somebody releases it -- and no screen offered that, so every result ever entered stayed preliminary
 * and no patient could see one.
 *
 * A PERSON RELEASES AND A RULES ENGINE DOES NOT. That is the ruling the whole result path is built
 * on, so this is a deliberate press rather than something that happens when values look normal.
 *
 * A CRITICAL FINDING IS SPOKEN, NOT QUEUED, and this is the moment it is recorded: the only one where
 * somebody knows the finding is critical and is still at the screen. It is optional because most
 * results are not critical, and the server writes it in the same act as the signature.
 */

export const CRITICAL_FINDING_CHANNELS = [
  { value: "telephone", label: "By telephone" },
  { value: "in-person", label: "In person" },
  { value: "secure-message", label: "By secure message" },
] as const;

export type CriticalFindingChannel = (typeof CRITICAL_FINDING_CHANNELS)[number]["value"];

export interface CriticalFindingRequest {
  /** Who was told, as the person releasing names them. It may be a covering clinician at 2am. */
  told: string;
  how: CriticalFindingChannel;
  /** When the call was made, which is before the signature rather than at it. */
  toldAt?: string;
  /** Whether they repeated the finding back. Recorded either way, because absence is a fact too. */
  readBack?: boolean;
  note?: string;
}

export interface ReleasedResult {
  orderId?: string;
  reportId?: string;
  state?: string;
  releasedAt?: string;
  /** What became of the electronic return to an Akashic sender, apart from the release itself. */
  returned?: { outcome: string; version?: number; at?: string };
}

const ORDER_API = environment.fhirBaseApi;

export const useReleaseDiagnosticResult = () => {
  const { post } = useHttpService();

  return useCallback(
    (orderId: string, criticalFinding?: CriticalFindingRequest) =>
      post<ReleasedResult>(
        `${ORDER_API}/diagnostic-order/${orderId}/release`,
        criticalFinding
          ? {
            criticalFinding: {
              told: criticalFinding.told.trim(),
              how: criticalFinding.how,
              readBack: criticalFinding.readBack === true,
              ...(criticalFinding.toldAt ? { toldAt: criticalFinding.toldAt } : {}),
              ...(criticalFinding.note?.trim() ? { note: criticalFinding.note.trim() } : {}),
            },
          }
          : {},
      ),
    [post],
  );
};
