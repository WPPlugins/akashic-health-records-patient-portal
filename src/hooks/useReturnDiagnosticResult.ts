import { useCallback } from "react";
import { useHttpService } from "../services/HttpService.tsx";
import { environment } from "../environments/environment.ts";
import type { RequisitionPdf } from "./useSendOutDiagnosticOrder.ts";
import type { VersionDelivery } from "./useDiagnosticResult.ts";

/** Sending a released result back to a practice that ordered it on paper and has no login here. */
const ORDER_API = environment.fhirBaseApi;

export const useReturnDiagnosticResult = () => {
  const { get, post } = useHttpService();

  const resultPage = useCallback(
    (orderId: string) => get<RequisitionPdf>(`${ORDER_API}/diagnostic-order/${orderId}/result-report`),
    [get],
  );

  const faxResult = useCallback(
    (orderId: string, toNumber: string) =>
      post<unknown>(`${ORDER_API}/diagnostic-order/${orderId}/result-fax`, { toNumber: toNumber.trim() }),
    [post],
  );

  // Recorded only once somebody has evidence it arrived; printing or faxing alone is not delivery.
  const recordDelivery = useCallback(
    (orderId: string, evidence: { version: number; recipient: string; reference?: string }) =>
      post<{ currentVersion: number; deliveries: VersionDelivery[] }>(
        `${ORDER_API}/diagnostic-order/${orderId}/result-delivery`,
        { ...evidence, outcome: "delivered", method: "fax" },
      ),
    [post],
  );

  // An Akashic sender: files the same result on their order again and records this attempt.
  const returnAgain = useCallback(
    (orderId: string) =>
      post<{ returned: { outcome: "delivered" | "failed"; version: number; at?: string; reason?: { code: string; text: string } } }>(
        `${ORDER_API}/diagnostic-order/${orderId}/akashic-return`,
        {},
      ),
    [post],
  );

  return { resultPage, faxResult, recordDelivery, returnAgain };
};
