import { useEffect, useRef, useState } from "react";
import { Loader2, Paperclip, X } from "lucide-react";
import type { Attachment } from "fhir/r4";
import { Button } from "../../../../components/ui/button.tsx";
import { DismissibleAlert } from "../../../../components/ui/dismissible-alert.tsx";
import { relayServerFailure } from "../../../../utils/fetchFailureMessage";
import { usePhotoUploadService } from "../../../../services/PhotoUploadService.tsx";
import {
    questionnaireFileAnswer,
    questionnaireFileRejection,
} from "../../../../utils/questionnaireFileAnswer";
import "./LabReportField.css";
import { SaveRetiredError, isSaveRetired, useSaveScope, type SaveOperation } from "../../../../utils/saveOperation";

// THE LABORATORY'S OWN REPORT, for a test that was sent out and came back on paper.
//
// UPLOADED ON SELECTION, NOT ON SUBMIT. The result screen replaces itself with a success panel once
// the result files, so an upload started at submit would have nowhere to report a failure to. Choosing
// the file settles the upload; filing the result then carries a key that already exists.
//
// THE ORDER IS NAMED, NOT THE PATIENT. This screen has no patient id by design - the lab queue
// withholds it - so the upload says which order it is filing against and the server reads the patient
// from that order. The client cannot name the wrong one because it names none.
//
// REFUSED BEFORE THE NETWORK CALL, in words rather than as a presign rejection nobody can act on.

const NOT_SENT = "That file could not be sent. Please try again.";

interface Props {
    orderId?: string;
    report?: Attachment;
    onChange: (report: Attachment | undefined) => void;
    disabled?: boolean;
    /** Rechecked when a file picker returns, before starting its upload. */
    mayAttach?: () => boolean;
    /** Told while a chosen file is still uploading, so the result is not saved without it. */
    onAttachingChange?: (attaching: boolean) => void;
}

const LabReportField = ({ orderId, report, onChange, disabled, mayAttach, onAttachingChange }: Props) => {
    const { uploadDocument } = usePhotoUploadService();
    const input = useRef<HTMLInputElement>(null);
    const [uploading, setUploading] = useState(false);
    const [error, setError] = useState<string>();
    // Each upload is an attempt. A newer choice, another order or leaving the screen retires it, and a
    // retired attempt's answer attaches nothing, shows no error and releases no hold it no longer owns.
    const attempt = useRef(0);
    const holding = useRef(false);
    const currentUpload = useRef<SaveOperation>();
    const attaching = useRef(onAttachingChange);
    attaching.current = onAttachingChange;
    const admission = useRef({ disabled, mayAttach });
    admission.current = { disabled, mayAttach };
    const mayUpload = () => !admission.current.disabled && admission.current.mayAttach?.() !== false;
    const uploads = useSaveScope(mayUpload() ? orderId : undefined, () => {
        attempt.current += 1;
        setUploading(false);
        setError(undefined);
        if (holding.current) {
            holding.current = false;
            attaching.current?.(false);
        }
    });
    useEffect(() => () => {
        attempt.current += 1;
        currentUpload.current?.retire();
        setUploading(false);
        if (holding.current) {
            holding.current = false;
            attaching.current?.(false);
        }
    }, [orderId]);

    const choose = async (event: React.ChangeEvent<HTMLInputElement>) => {
        if (!mayUpload()) return;
        const file = event.target.files?.[0];
        // Cleared first, so choosing the same file again after a failure still fires a change.
        if (event.target.value) event.target.value = "";
        if (!file) return;

        const rejection = questionnaireFileRejection(file);
        if (rejection) {
            setError(rejection);
            return;
        }

        const mine = ++attempt.current;
        currentUpload.current?.retire();
        const upload = uploads.start();
        currentUpload.current = upload;
        holding.current = true;
        setUploading(true);
        attaching.current?.(true);
        setError(undefined);
        try {
            const { key } = await uploadDocument(file, undefined, {
                uploadType: "lab-report",
                orderId,
                transport: {
                    signal: upload.transport.signal,
                    admit: () => {
                        upload.admit();
                        if (attempt.current !== mine || !mayUpload()) {
                            upload.retire();
                            throw new SaveRetiredError();
                        }
                    },
                },
            });
            if (attempt.current !== mine || !mayUpload() || !upload.belongs()) return;
            upload.admit();
            onChange(questionnaireFileAnswer({ key, file }));
        } catch (uploadError) {
            if (isSaveRetired(uploadError) || !upload.belongs() || attempt.current !== mine || !mayUpload()) return;
            console.error("Failed to attach the laboratory report:", uploadError);
            // A refusal for the order (it cannot take a result yet) is the server's sentence, which says
            // what to do; sending the same file again would be refused the same way.
            const status = (uploadError as { status?: unknown } | null)?.status;
            setError(status === 409 || status === 503
                ? relayServerFailure(uploadError, NOT_SENT)
                : NOT_SENT);
        } finally {
            if (attempt.current === mine) {
                holding.current = false;
                setUploading(false);
                attaching.current?.(false);
            }
            upload.retire();
        }
    };

    return (
        <div className="lab-report-field">
            {error ? (
                <DismissibleAlert status="error">{error}</DismissibleAlert>
            ) : null}

            {report ? (
                <div className="lab-report-chosen">
                    <Paperclip className="h-4 w-4" />
                    <span className="lab-report-name">{report.title ?? "The laboratory report"}</span>
                    <Button
                        className="btn btn-blue-ghost"
                        aria-label="Remove the report"
                        disabled={disabled || uploading}
                        onClick={() => onChange(undefined)}
                    >
                        <X className="h-4 w-4" />
                    </Button>
                </div>
            ) : (
                <>
                    <input
                        ref={input}
                        type="file"
                        className="lab-report-input"
                        aria-label="The laboratory report"
                        accept="application/pdf,image/jpeg,image/png,image/webp,image/heic,image/heif"
                        disabled={disabled || uploading}
                        onChange={(event) => void choose(event)}
                    />
                    <Button
                        className="btn btn-blue-ghost"
                        disabled={disabled || uploading}
                        onClick={() => input.current?.click()}
                    >
                        {uploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Paperclip className="h-4 w-4" />}
                        {uploading ? "Attaching…" : "Attach the laboratory report"}
                    </Button>
                </>
            )}
            {uploading ? (
                <p className="ak-field-help" role="status">Saving waits until the report has attached.</p>
            ) : null}
        </div>
    );
};

export default LabReportField;
