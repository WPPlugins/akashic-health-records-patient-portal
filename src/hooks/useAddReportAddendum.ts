import { useCallback } from "react";
import { useHttpService } from "../services/HttpService.tsx";
import { environment } from "../environments/environment.ts";
import { normaliseAddendum, type ReportAddendum, type WireAddendum } from "../utils/reportAddendum";

/**
 * Something seen after the report was signed, added beside it.
 *
 * A SIGNED REPORT IS NEVER EDITED. Somebody has already read it and acted on it -- that is what
 * signing is for -- so the words they read stay exactly as they were and the new ones go next to them.
 *
 * THE SERVER RETURNS EVERY ADDENDUM ON THE REPORT, not just the one written, so the screen shows the
 * sequence without re-reading the report to find out what is now on it.
 */

export interface AddedAddendum {
  orderId?: string;
  reportId?: string;
  status?: string;
  addenda: ReportAddendum[];
  /** How the amended version went back, where it goes back to another Akashic practice. */
  returned?: { outcome: string; version: number; at?: string };
}

const ORDER_API = environment.fhirBaseApi;

export const useAddReportAddendum = () => {
  const { post } = useHttpService();

  return useCallback(
    async (orderId: string, text: string): Promise<AddedAddendum> => {
      const saved = await post<{ orderId?: string; reportId?: string; status?: string; addenda?: WireAddendum[]; returned?: AddedAddendum["returned"] }>(
        `${ORDER_API}/diagnostic-order/${orderId}/addendum`,
        { text: text.trim() },
      );

      return { ...saved, addenda: (saved.addenda ?? []).map(normaliseAddendum) };
    },
    [post],
  );
};
