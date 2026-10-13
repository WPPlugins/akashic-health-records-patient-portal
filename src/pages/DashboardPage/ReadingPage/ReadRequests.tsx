import { useCallback, useEffect, useState } from "react";
import { AlertCircle } from "lucide-react";
import { Card, CardContent } from "../../../components/ui/card.tsx";
import { Alert, AlertDescription } from "../../../components/ui/alert.tsx";
import { Badge } from "../../../components/ui/badge.tsx";
import { Button } from "../../../components/ui/button.tsx";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../../components/ui/dialog.tsx";
import { Input } from "../../../components/ui/input.tsx";
import { Label } from "../../../components/ui/label.tsx";
import { useImagingReadHandoff, type ReadRequest } from "../../../hooks/useImagingReadHandoff.ts";
import { relayServerFailure } from "../../../utils/fetchFailureMessage";
import { formatDate, formatDateTime } from "../../../utils/dateUtils";
import { SEP } from "../DiagnosticOrdersPage/ImagingWorklist.tsx";

// STUDIES OTHER PRACTICES HAVE ASKED THIS ONE TO READ. The patient is shown as the sender recorded them,
// so the reader can check the name before accepting; accepting puts the study on "To read".

const ReadRequests = ({ onAccepted }: { onAccepted: (readerOrderId?: string) => void }) => {
  const { listReadRequests, accept, decline } = useImagingReadHandoff();
  const [requests, setRequests] = useState<ReadRequest[]>([]);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState<string>();
  const [declining, setDeclining] = useState<ReadRequest>();
  const [reason, setReason] = useState("");
  const [declineError, setDeclineError] = useState<string>();

  const load = useCallback(async () => {
    try {
      setRequests(await listReadRequests());
    } catch (failure) {
      console.error("Error loading read requests:", failure);
      // Unanswered (no status) or no such route: a server without read handoff has sent this practice
      // nothing, and the reading list stands without it. Any answer the server did give is shown.
      const status = (failure as { status?: number } | undefined)?.status;
      if (status === undefined || status === 404) return;
      setError(relayServerFailure(failure, "Could not load the studies other practices sent to be read."));
    }
  }, [listReadRequests]);

  useEffect(() => { void load(); }, [load]);

  const onAccept = async (request: ReadRequest) => {
    setBusy(request.requestId);
    setError(undefined);
    try {
      const accepted = await accept(request.requestId);
      await load();
      onAccepted(accepted?.readerOrderId);
    } catch (failure) {
      console.error("Error accepting the read request:", failure);
      setError(relayServerFailure(failure, "The study could not be accepted. Please try again."));
    } finally {
      setBusy(undefined);
    }
  };

  const onDecline = async () => {
    if (!declining) return;
    setBusy(declining.requestId);
    setDeclineError(undefined);
    try {
      await decline(declining.requestId, reason.trim());
      setDeclining(undefined);
      await load();
    } catch (failure) {
      console.error("Error declining the read request:", failure);
      setDeclineError(relayServerFailure(failure, "The study could not be declined. Please try again."));
    } finally {
      setBusy(undefined);
    }
  };

  // Drawn only when there is something to answer: most practices are never sent a study.
  if (!requests.length && !error) return null;

  return (
    <Card>
      <CardContent className="pt-6">
        <h3 className="reading-section-title">
          <span className="reading-count" aria-hidden="true">{requests.length}</span>
          Asked to read
        </h3>
        {error && (
          <Alert variant="destructive">
            <AlertCircle className="h-4 w-4" />
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        {requests.map((request) => (
          <div key={request.requestId} className="reading-row">
            <div className="reading-row-lead">
              {request.accession ? <span className="reading-accession">{request.accession}</span> : null}
              <span className="reading-test">{request.test ?? "Study not named"}</span>
              {request.modality ? <Badge variant="outline">{request.modality}</Badge> : null}
            </div>
            <p className="reading-row-detail">
              {[
                "From " + (request.from ?? "another practice"),
                (request.patientName ?? "Patient not named") + (request.patientBirthDate ? ", born " + formatDate(request.patientBirthDate) : ""),
                request.sentAt ? "Sent " + formatDateTime(request.sentAt) : undefined,
              ].filter(Boolean).join(SEP)}
            </p>
            {request.question ? <p className="reading-row-detail">Why it was ordered: {request.question}</p> : null}
            <div className="reading-row-actions">
              <Button size="sm" className="btn btn-blue" disabled={Boolean(busy)} onClick={() => void onAccept(request)}>
                Accept
              </Button>
              <Button
                size="sm"
                className="btn btn-red-ghost"
                disabled={Boolean(busy)}
                onClick={() => { setReason(""); setDeclineError(undefined); setDeclining(request); }}
              >
                Decline
              </Button>
            </div>
          </div>
        ))}
      </CardContent>

      {declining ? (
        <Dialog open onOpenChange={(open) => { if (!open && !busy) setDeclining(undefined); }}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Decline this study</DialogTitle>
              <DialogDescription>
                {[declining.test ?? "This study", "from " + (declining.from ?? "another practice")].join(SEP)}. They can send it elsewhere.
              </DialogDescription>
            </DialogHeader>
            {declineError && (
              <Alert variant="destructive">
                <AlertCircle className="h-4 w-4" />
                <AlertDescription>{declineError}</AlertDescription>
              </Alert>
            )}
            <div className="space-y-2">
              <Label htmlFor="decline-reason">Why it cannot be read here</Label>
              <Input id="decline-reason" value={reason} disabled={Boolean(busy)} onChange={(e) => setReason(e.target.value)} />
            </div>
            <DialogFooter>
              <Button className="btn btn-red" disabled={Boolean(busy) || !reason.trim()} onClick={() => void onDecline()}>
                Decline
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : null}
    </Card>
  );
};

export default ReadRequests;
