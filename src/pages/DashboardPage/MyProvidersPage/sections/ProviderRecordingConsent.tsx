import { useEffect, useRef, useState } from "react";
import { Button } from "../../../../components/ui/button.tsx";
import { useScribeServiceContext } from "../../../../services/ScribeService.tsx";
import { useAuthServiceContext } from "../../../../services/AuthService.tsx";
import { HttpError } from "../../../../services/HttpService.tsx";

export const ProviderRecordingConsent = ({ orgId }: { orgId: string }) => {
  const { currentUser, actingAs } = useAuthServiceContext();
  const fhir = currentUser?.fhir;
  const patientId = actingAs?.subjectPatientId ?? (fhir?.resourceType === "Patient" ? fhir.id : undefined);
  if (!patientId) return null;
  return <RecordingConsent key={`${orgId}:${patientId}:${actingAs?.relatedPersonId ?? 'self'}`} orgId={orgId} patientId={patientId} />;
};

const RecordingConsent = ({ orgId, patientId }: { orgId: string; patientId: string }) => {
  const { getConsent, recordConsent } = useScribeServiceContext();
  const [permitted, setPermitted] = useState<boolean | null>(null);
  const [failure, setFailure] = useState<'forbidden' | 'read' | 'save' | null>(null);
  const [loading, setLoading] = useState(true);
  const [retry, setRetry] = useState(0);
  const [busy, setBusy] = useState(false);
  const writing = useRef(false);
  const mounted = useRef(false);

  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => {
    let current = true;
    setLoading(true);
    setFailure(null);
    getConsent(patientId, undefined, orgId).then(status => {
      if (!current) return;
      setPermitted(status.governedBy === 'none' ? null : status.permitted);
      setLoading(false);
    }, error => {
      if (!current) return;
      setFailure(error instanceof HttpError && error.status === 403 ? 'forbidden' : 'read');
      setLoading(false);
    });
    return () => { current = false; };
  }, [getConsent, patientId, orgId, retry]);

  const decide = async (decision: 'permit' | 'deny') => {
    if (writing.current || loading || failure === 'forbidden' || failure === 'read') return;
    writing.current = true;
    setBusy(true);
    try {
      await recordConsent({ decision }, orgId);
      if (!mounted.current) return;
      // Search may still show the old answer after a successful write.
      setPermitted(decision === 'permit');
      setFailure(null);
    } catch (error) {
      if (mounted.current) setFailure(error instanceof HttpError && error.status === 403 ? 'forbidden' : 'save');
    } finally {
      writing.current = false;
      if (mounted.current) setBusy(false);
    }
  };

  return <div className="py-3">
    <p className="text-sm font-medium">Recording visits to help write the note</p>
    {loading ? <p role="status">Checking recording permission...</p> : failure === 'forbidden' ?
      <p role="alert">You are not allowed to view or change recording permission for this account. Ask the patient or the practice for help.</p> : failure === 'read' ? <>
        <p role="alert">We could not check recording permission. Try again before making a change.</p>
        <Button onClick={() => setRetry(value => value + 1)}>Try again</Button>
      </> : <>
        {failure === 'save' && <p role="alert">We could not confirm your change. Your last confirmed answer is shown below. You can try the same choice again.</p>}
        <p className="text-sm text-secondary">
          {permitted === null && 'Nobody has asked you about this yet.'}
          {permitted === true && 'You have agreed that this practice may record your visits.'}
          {permitted === false && 'You have said this practice may not record your visits.'}
        </p>
        <div className="mt-2 flex gap-2">
          {permitted !== true ? <Button className="btn btn-blue" disabled={busy} onClick={() => void decide('permit')}>Allow recording</Button> :
            <Button className="btn btn-red" disabled={busy} onClick={() => void decide('deny')}>Withdraw</Button>}
        </div>
      </>}
  </div>;
};
