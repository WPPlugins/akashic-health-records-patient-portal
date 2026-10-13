import React, { useRef, useState } from 'react';
import { CheckboxControl } from "../../../../components/ui/checkbox-control";
import { TextControl } from "../../../../components/ui/text-control";
import { DismissibleAlert } from '../../../../components/ui/dismissible-alert';
import { Flex, FlexItem } from '../../../../components/ui/flex';
import { Spacer } from '../../../../components/ui/spacer';
import { Modal } from '../../../../components/ui/wp-modal-shim';
import { useAuthServiceContext } from '../../../../services/AuthService';
import {
    BAA_SIGNING_ATTESTATION,
    BaaRecord,
    UploadBaaRequest,
    useBAAService,
} from '../../../../services/BAAService.tsx';
import { relayServerFailure } from '../../../../utils/fetchFailureMessage';
import { formatPhoneNumber } from '../../../../utils/phoneNumber';

interface BaaUploadModalProps {
    onClose: () => void;
    onUploaded: (record: BaaRecord) => void;
    /**
     * Whether an agreement is already in force for this practice.
     *
     * IT CHANGES WHAT IS TRUE, not the tone. A practice replacing a live agreement keeps its portal
     * throughout; a practice with no agreement is waiting on this one to get a portal at all. One
     * sentence cannot be true for both, and the wrong one is worse than vague: told their portal
     * "will be activated once the review is complete", a practice whose portal is already serving
     * patients reads a threat.
     */
    agreementInForce: boolean;
}

const BaaUploadModal: React.FC<BaaUploadModalProps> = ({ onClose, onUploaded, agreementInForce }) => {
    const { wpOrganization } = useAuthServiceContext();
    const { requestUpload, uploadToS3, getBaa, withdrawPendingBaa } = useBAAService();

    const orgPhone = formatPhoneNumber(wpOrganization.current?.telecom?.find((t) => t.system === 'phone')?.value ?? '');
    const fileInputRef = useRef<HTMLInputElement>(null);

    const [form, setForm] = useState<Omit<UploadBaaRequest, 'fileName' | 'signingAttestation'>>({
        signerName: '',
        signerTitle: '',
        orgName: wpOrganization.current?.name ?? '',
        orgAddress: '',
        orgPhone,
    });
    const [selectedFile, setSelectedFile] = useState<File | null>(null);
    const [checkedAuth, setCheckedAuth] = useState(false);
    const [isUploading, setIsUploading] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0] ?? null;
        if (file && file.type !== 'application/pdf') {
            setError('Only PDF files are accepted.');
            setSelectedFile(null);
            return;
        }
        setSelectedFile(file);
        setError(null);
    };

    const handleUpload = async () => {
        if (!form.signerName || !form.signerTitle || !form.orgName || !form.orgAddress || !form.orgPhone) {
            setError('All fields are required.');
            return;
        }
        if (!selectedFile) {
            setError('Please select a PDF file to upload.');
            return;
        }
        if (!checkedAuth) {
            setError('You must confirm you are authorized to submit this agreement.');
            return;
        }

        setIsUploading(true);
        setError(null);

        try {
            const { uploadUrl } = await requestUpload({
                ...form,
                fileName: selectedFile.name,
                // The checkbox above is the claim, and this is what carries it off the browser. A tick
                // that never leaves the page is not an attestation -- there is not even a stored true.
                // The server writes its own copy of this version's wording onto the agreement, so the
                // evidence is exactly the sentence that was displayed.
                signingAttestation: { statementVersion: BAA_SIGNING_ATTESTATION.version },
            });
            try {
                await uploadToS3(uploadUrl, selectedFile);
            } catch (transferError: unknown) {
                // The server records the submission when it hands out the upload address, before the
                // file exists. A file that never arrives would leave a submission with no document:
                // shown to the practice as awaiting review, queued for Akashic, and refused at
                // counter-signature as "missing from storage". Withdrawing it keeps "Upload failed"
                // true. If the withdrawal fails too, pressing Submit again replaces the submission.
                await withdrawPendingBaa().catch(() => undefined);
                throw transferError;
            }
            const record = await getBaa();
            onUploaded(record);
        } catch (e: unknown) {
            setError(relayServerFailure(e, 'Upload failed. Please try again.'));
        } finally {
            setIsUploading(false);
        }
    };

    const set = (field: keyof typeof form) => (value: string) =>
        setForm((prev) => ({ ...prev, [field]: value }));

    return (
        <Modal
            title="Upload Custom BAA"
            onRequestClose={onClose}
            size="medium"
            headerActions={[
                <Flex key="upload-actions" justify="end">
                    <FlexItem>
                        {/* Cancel removed: the Modal's onRequestClose IS `onClose`, the same
                            function reference this called. */}
                        <button
                            type="button"
                            className={`btn btn-green${isUploading ? ' btn-busy' : ''}`}
                            onClick={handleUpload}
                            disabled={isUploading || !checkedAuth || !selectedFile}
                        >
                            Submit for Review
                        </button>
                    </FlexItem>
                </Flex>,
            ]}
        >
            <div className="space-y-4 pb-4">
                {error && (
                    <>
                        <DismissibleAlert status="error" onDismiss={() => setError(null)}>
                            {error}
                        </DismissibleAlert>
                        <Spacer margin="2" />
                    </>
                )}

                <p className="text-sm text-secondary">
                    Upload your organization&apos;s own Business Associate Agreement. Akashic will
                    review and counter-sign it.{' '}
                    {agreementInForce
                        // The same promise the replace screen made a click earlier and the pending
                        // notice repeats a click later. Three screens, one sentence.
                        ? 'Your current agreement stays in force while we review, so your patient portal keeps working throughout.'
                        : 'Your patient portal will be activated once the review is complete.'}
                </p>

                <TextControl
                    label="Authorized signer full name"
                    value={form.signerName}
                    onChange={set('signerName')}
                    disabled={isUploading}
                />
                <TextControl
                    label="Signer title / role"
                    value={form.signerTitle}
                    onChange={set('signerTitle')}
                    disabled={isUploading}
                />
                <TextControl
                    label="Organization legal name"
                    value={form.orgName}
                    onChange={set('orgName')}
                    disabled={isUploading}
                />
                <TextControl
                    label="Organization address"
                    value={form.orgAddress}
                    onChange={set('orgAddress')}
                    disabled={isUploading}
                />
                <TextControl
                    label="Organization phone"
                    value={form.orgPhone}
                    onChange={set('orgPhone')}
                    disabled={isUploading}
                />

                <div>
                    <label className="block text-sm font-medium mb-1">BAA document (PDF)</label>
                    <input
                        ref={fileInputRef}
                        type="file"
                        accept="application/pdf"
                        onChange={handleFileChange}
                        disabled={isUploading}
                        className="block w-full text-sm"
                    />
                    {selectedFile && (
                        <p className="text-xs text-secondary mt-1">{selectedFile.name}</p>
                    )}
                </div>

                <CheckboxControl
                    label={BAA_SIGNING_ATTESTATION.text}
                    checked={checkedAuth}
                    onChange={setCheckedAuth}
                    disabled={isUploading}
                />
            </div>
        </Modal>
    );
};

export default BaaUploadModal;
