import { useCallback } from "react";
import { useHttpService } from "../services/HttpService.tsx";
import { environment } from "../environments/environment.ts";
import type { OutsideRead, ReadElsewhere } from "./useDiagnosticOrderQueue.ts";

/** Another Akashic practice this one is connected to for reading its studies. */
export interface ImagingReader {
  readerId: string;
  reader?: string;
}

/** A study another practice has asked this one to read, not yet answered. */
export interface ReadRequest {
  requestId: string;
  from?: string;
  test?: string;
  modality?: string;
  accession?: string;
  patientName?: string;
  patientBirthDate?: string;
  /** Why it was ordered, in the orderer's words. */
  question?: string;
  sentAt?: string;
}

export const useImagingReadHandoff = () => {
  const { get, post, delete: del } = useHttpService();

  const listReaders = useCallback(async () => {
    const response = await get<{ readers?: ImagingReader[] }>(`${environment.fhirClinicalApi}/imaging-reader`);
    return response?.readers ?? [];
  }, [get]);

  const sendForReading = useCallback(
    (orderId: string, readerId: string) =>
      post<{ orderId: string; route: ReadElsewhere & { readerId: string } }>(
        `${environment.fhirClinicalApi}/diagnostic-order/${orderId}/read-elsewhere`,
        { readerId },
      ),
    [post],
  );

  // A reader that is not on Akashic: recorded, never delivered by this call.
  const sendForOutsideRead = useCallback(
    (orderId: string, outside: { reader: string; npi?: string; contact?: string; method: OutsideRead["method"]; note?: string }) =>
      post<{ outsideRead: OutsideRead }>(`${environment.fhirClinicalApi}/diagnostic-order/${orderId}/read-outside`, outside),
    [post],
  );

  const confirmOutsideRead = useCallback(
    (orderId: string, answer: { outcome: "received" | "not-received"; note?: string }) =>
      post<{ outsideRead: OutsideRead }>(`${environment.fhirClinicalApi}/diagnostic-order/${orderId}/read-outside-confirmation`, answer),
    [post],
  );

  const listReadRequests = useCallback(async () => {
    const response = await get<{ requests?: ReadRequest[] }>(`${environment.fhirClinicalApi}/read-request`);
    return response?.requests ?? [];
  }, [get]);

  const accept = useCallback(
    (requestId: string) =>
      post<{ requestId?: string; readerOrderId?: string }>(`${environment.fhirClinicalApi}/read-request/${requestId}/accept`, {}),
    [post],
  );

  const decline = useCallback(
    (requestId: string, reason: string) =>
      post(`${environment.fhirClinicalApi}/read-request/${requestId}/decline`, { reason }),
    [post],
  );

  const addReader = useCallback(
    (npi: string) => post<ImagingReader>(`${environment.fhirClinicalApi}/imaging-reader`, { npi }),
    [post],
  );

  const removeReader = useCallback(
    (readerId: string) => del(`${environment.fhirClinicalApi}/imaging-reader/${encodeURIComponent(readerId)}`),
    [del],
  );

  return { listReaders, addReader, removeReader, sendForReading, sendForOutsideRead, confirmOutsideRead, listReadRequests, accept, decline };
};
