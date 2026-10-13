import { useRef, useState } from "react";
import { AlertCircle, Upload } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../../components/ui/dialog.tsx";
import { Button } from "../../../components/ui/button.tsx";
import { Alert, AlertDescription } from "../../../components/ui/alert.tsx";
import type { DiagnosticOrderQueueRow } from "../../../hooks/useDiagnosticOrderQueue.ts";
import { useImagingUploadService, type ReconcileAnswer } from "../../../services/ImagingUploadService.tsx";
import { relayServerFailure } from "../../../utils/fetchFailureMessage";
import "./RecordRefusalDialog.css";

type ImageCount = { studies: number; instances: number };

const POLL_ATTEMPTS = 10;
const POLL_DELAY_MS = 3000;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const imagesLine = ({ instances }: ImageCount) =>
  instances + (instances === 1 ? " image" : " images") + " filed against this order.";

/**
 * Files a performed study against its order; the server finds the patient from the order. The import
 * finishes out of band, so the dialog waits for the count, reconciles a job whose completion event was
 * dropped, and otherwise says the study is still being filed rather than inviting a second upload.
 */
const UploadOrderImagesDialog = ({
  row,
  onClose,
  onImported,
  recount,
  pollDelayMs = POLL_DELAY_MS,
}: {
  row?: DiagnosticOrderQueueRow;
  onClose: () => void;
  onImported: (row: DiagnosticOrderQueueRow) => void;
  recount: (orderId: string) => Promise<ImageCount | undefined>;
  pollDelayMs?: number;
}) => {
  const { uploadStudy, uploadStudyFromZip, reconcileImport } = useImagingUploadService();
  const folderInput = useRef<HTMLInputElement>(null);
  const zipInput = useRef<HTMLInputElement>(null);
  const [progress, setProgress] = useState<{ done: number; total: number }>();
  const [phase, setPhase] = useState<"choose" | "uploading" | "filing" | "filed" | "processing">("choose");
  const [filed, setFiled] = useState<ImageCount>();
  const [error, setError] = useState<string>();

  if (!row?.orderId) return null;
  const orderId = row.orderId;
  const target = { orderId };
  const onProgress = (done: number, total: number) => setProgress({ done, total });

  const waitForImages = async (): Promise<ImageCount | undefined> => {
    for (let attempt = 1; attempt <= POLL_ATTEMPTS; attempt++) {
      try {
        const count = await recount(orderId);
        if (count?.instances) return count;
      } catch {
        // A failed read is one more attempt, not a verdict on the upload.
      }
      if (attempt < POLL_ATTEMPTS) await sleep(pollDelayMs);
    }
    return undefined;
  };

  const run = async (upload: () => Promise<{ importJobId: string }>) => {
    setPhase("uploading");
    setError(undefined);
    setProgress(undefined);
    let importJobId: string;
    try {
      ({ importJobId } = await upload());
    } catch (failure) {
      setError(relayServerFailure(failure, "The images were not uploaded. Nothing was filed against this order."));
      setPhase("choose");
      return;
    }

    onImported(row);
    setPhase("filing");
    let count = await waitForImages();
    if (!count) {
      let answer: ReconcileAnswer | undefined;
      try {
        answer = await reconcileImport(importJobId, target);
      } catch {
        // A job still running refuses to reconcile; the notice below covers it either way.
      }
      // Images already filed on another order will never count here, so waiting would only say "still filing".
      if (typeof answer === "object" && answer?.alreadyFiled) {
        setError(answer.alreadyFiled);
        setPhase("choose");
        return;
      }
      count = await waitForImages();
    }
    setFiled(count);
    setPhase(count ? "filed" : "processing");
  };

  const onFolder = (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    event.target.value = "";
    if (files.length) void run(() => uploadStudy(files, target, onProgress));
  };

  const onZip = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (file) void run(() => uploadStudyFromZip(file, target, onProgress));
  };

  const uploading = phase === "uploading";
  const status = {
    choose: undefined,
    uploading: progress ? "Uploading " + progress.done + " of " + progress.total : "Reading the files...",
    filing: "Uploaded. Waiting for the study to be filed against this order...",
    filed: filed ? imagesLine(filed) : undefined,
    processing: "Uploaded. The study is still being filed, and its image count will appear on the order shortly. Do not upload it again.",
  }[phase];

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !uploading) onClose(); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Upload images</DialogTitle>
          <DialogDescription>
            {[row.test ?? "This study", row.patientDisplay].filter(Boolean).join(" \u00b7 ")}
          </DialogDescription>
        </DialogHeader>

        {error && (
          <Alert variant="destructive">
            <AlertCircle className="h-4 w-4" />
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}

        <div className="refusal-form">
          {phase === "choose" ? (
            <p className="ak-field-help">
              Choose the study folder, or a ZIP of it. Only DICOM files are sent; anything else on the disc is left out.
            </p>
          ) : null}
          {status ? <p className="ak-status-line" role="status">{status}</p> : null}
          <input ref={folderInput} type="file" aria-label="Study folder" hidden multiple
            // Folder selection is browser-only and absent from the React input typings.
            {...{ webkitdirectory: "", directory: "" }}
            disabled={phase !== "choose"} onChange={onFolder} />
          <input ref={zipInput} type="file" aria-label="Study ZIP" accept=".zip" hidden disabled={phase !== "choose"} onChange={onZip} />
        </div>

        <DialogFooter>
          {phase === "choose" || uploading ? (
            <>
              <Button className="btn btn-blue-ghost" disabled={uploading} onClick={() => zipInput.current?.click()}>
                <Upload className="h-4 w-4" />
                Upload ZIP
              </Button>
              <Button className="btn btn-blue" disabled={uploading} onClick={() => folderInput.current?.click()}>
                <Upload className="h-4 w-4" />
                Upload folder
              </Button>
            </>
          ) : (
            <Button className="btn btn-blue" onClick={onClose}>Done</Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default UploadOrderImagesDialog;
