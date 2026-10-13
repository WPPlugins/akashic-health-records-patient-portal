import { useState, useEffect, useCallback, useRef } from 'react';
import { Item, ItemGroup } from "../../../../components/ui/item-group";
import type { ChangeEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { Icon } from "../../../../components/ui/icon";
import { DismissibleAlert } from '../../../../components/ui/dismissible-alert';
import { Flex, FlexItem, FlexBlock } from '../../../../components/ui/flex';
import { Text } from '../../../../components/ui/text';
//: Spacer comes from the ui folder, not WordPress. A branch predating that conversion once
// reinstated the WordPress import - see the guard in
// components/ui/__tests__/sweptComponentsStayConverted.test.ts, which now fails if that recurs.
//
// The wording above deliberately says "the ui folder" rather than writing that path with a trailing
// star. The original comment wrote the star, and a slash-star sequence inside a line comment opens a
// PHANTOM BLOCK COMMENT for any tool that strips comments with a naive regex: it ran to the next real
// block-comment terminator, swallowing 15,058 characters of this file - including two of the three
// live Button sites below - so own remaining-work counter under-reported for weeks. The
// scanners now track comment state properly, but there is no reason to leave the tripwire lying here
// for the next one. (Which is also why this paragraph spells the sequence out in words.)
import { Spacer } from '../../../../components/ui/spacer';
import { patientCacheGuard } from '../../../../utils/cacheOwner';
import { Upload, ImageIcon as image } from 'lucide-react';
import { Annotation, Coding, ImagingStudy } from 'fhir/r4';
import { useImagingStudyServiceContext, useImagingUploadService, usePatientServiceContext } from '../../../../services';
import { AppSpinner } from '../../../../components';
import { formatDate } from '../../../../utils/dateUtils.ts';
import './ImagingStudies.css';
import { relayServerFailure } from '../../../../utils/fetchFailureMessage';
import { SourcePractice } from '../../../../components/ui/source-practice';

// ImagingStudy.modality is Coding[] - one acquisition-modality code per series present on the
// study - unlike Media.modality, which is a single CodeableConcept. formatFhirCodeableConcept
// doesn't apply here, so this stays local rather than forcing the shared helper to handle both shapes.
const formatModality = (modality?: Coding[]): string => {
    if (!modality || modality.length === 0) {
        return '';
    }

    return modality
        .map(coding => coding.display || coding.code || '')
        .filter(Boolean)
        .join(', ');
};

const formatNotes = (note?: Annotation[]): string => {
    if (!note || note.length === 0) {
        return '';
    }

    return note.map(entry => entry.text).filter(Boolean).join(' • ');
};

interface UploadProgress {
    done: number;
    total: number;
}

// `status` distinguishes a genuine failure (re-upload needed) from the "still processing" outcome
// below - both render in a Notice, but a benign "give it a moment" message has no business looking
// like a warning.
interface UploadNotice {
    status: 'warning' | 'info';
    message: string;
}

const ImagingStudies = () => {
    const navigate = useNavigate();
    const { patientState } = usePatientServiceContext();
    const {
        fetchImagingStudyListWithPolling,
        imagingStudyBundle: cachedImagingStudyBundle,
        imagingStudyList: cachedImagingStudyList,
        cachedForPatientId,
        shouldReload,
        setShouldReload
    } = useImagingStudyServiceContext();
    const { uploadStudy, uploadStudyFromZip, reconcileImport } = useImagingUploadService();

    const [reading, setLoading] = useState(false);
    // A failure belongs to the patient whose read failed, and only the latest read may settle the page.
    const [failedRead, setFailedRead] = useState<{ patientId?: string; message: string } | null>(null);
    const latestRead = useRef(0);
    const failure = failedRead && failedRead.patientId === patientState?.id ? failedRead.message : null;
    const failed = failure !== null;
    // The cache outlives a change of patient: show only the patient asked about.
    const guard = patientCacheGuard(cachedForPatientId, patientState?.id);
    const imagingStudyBundle = guard.bundle(cachedImagingStudyBundle, null);
    const imagingStudyList = guard.list(cachedImagingStudyList);
    const loading = guard.loading(reading, failed);
    const [uploading, setUploading] = useState(false);
    const [uploadProgress, setUploadProgress] = useState<UploadProgress | null>(null);
    const [uploadNotice, setUploadNotice] = useState<UploadNotice | null>(null);

    const folderInputRef = useRef<HTMLInputElement>(null);
    const zipInputRef = useRef<HTMLInputElement>(null);

    // minCount: 0 here, NEVER the default (1) - this is the mount/shouldReload load, not the
    // post-upload one. `fetchImagingStudyListWithPolling`'s minCount defaults to 1, which was designed
    // for the upload flow's "did a NEW study land" check, not "does this patient have ANY studies at
    // all." For a patient with zero studies - every patient, at launch - a minCount-1 poll never finds
    // one and burns all 20 retries at 3s: a ~57s spinner and 20 PHI-access AuditEvents before showing
    // "No imaging studies found." minCount: 0 treats the very first read (empty or not) as sufficient,
    // so this call always resolves in exactly one request. Do NOT touch the post-upload call in
    // runUpload below - that one's `baseline + 1` is a separate, deliberate fix for a different bug.
    const loadData = useCallback(async () => {
        if (!patientState) {
            return;
        }

        const read = ++latestRead.current;
        setLoading(true);
        setFailedRead(null);

        try {
            await fetchImagingStudyListWithPolling(patientState, false, 0);
        } catch (error) {
            console.error('Failed to load imaging studies:', error);
            if (read === latestRead.current) {
                setFailedRead({
                    patientId: patientState.id,
                    message: relayServerFailure(error, 'Could not load imaging studies. Try again.'),
                });
            }
        } finally {
            if (read === latestRead.current) {
                setLoading(false);
            }

            if (shouldReload) {
                setShouldReload(false);
            }
        }
    }, [patientState, shouldReload, fetchImagingStudyListWithPolling, setShouldReload]);

    // A new patient, or leaving the page, retires whatever read is still out.
    useEffect(() => {
        setLoading(false);
        return () => {
            latestRead.current++;
        };
    }, [patientState?.id]);

    useEffect(() => {
        if (!imagingStudyBundle || shouldReload) {
            loadData();
        }
    }, [loadData, imagingStudyBundle, shouldReload]);

    // `baseline` MUST be read here, before `uploadFn()` runs - never recomputed afterward.
    // fetchImagingStudyListWithPolling's minCount defaults to 1, which is WRONG for this call site:
    // it would report "found" on the very first read for any patient who already has a prior study,
    // even though the study just uploaded hasn't landed in HealthLake yet. Polling with
    // baseline + 1 is what makes "found" mean "the new study landed," not "some study, possibly
    // old, exists." See ImagingStudyService.tsx's block comment above `found` for the full story.
    const runUpload = useCallback(async (uploadFn: () => Promise<{ importJobId: string }>) => {
        if (!patientState?.id) {
            return;
        }

        const baseline = imagingStudyList.length;
        const patientId = patientState.id;

        setUploading(true);
        setUploadNotice(null);
        setUploadProgress(null);

        try {
            const { importJobId } = await uploadFn();
            let bundle = await fetchImagingStudyListWithPolling(patientState, true, baseline + 1);

            if ((bundle.entry ?? []).length < baseline + 1) {
                // The poll exhausted its retries without finding the new study - HealthImaging's own
                // EventBridge delivery for the import-completion event is "best effort," so a dropped
                // event is exactly what leaves this poll empty-handed even though the upload itself
                // succeeded. Reconcile is the documented recovery path (POST.../reconcile); a failure
                // here (e.g. the import job genuinely isn't COMPLETED yet) is not a NEW error to
                // surface - either way, the "still processing" notice below already covers it.
                try {
                    await reconcileImport(importJobId, patientId);
                } catch {
                    // Swallowed deliberately — see comment above.
                }

                bundle = await fetchImagingStudyListWithPolling(patientState, true, baseline + 1);

                if ((bundle.entry ?? []).length < baseline + 1) {
                    // Deliberately distinct from the catch-block message below, and NOT a warning:
                    // the upload DID succeed (files are in S3, the import job ran) - telling the user
                    // to re-upload an already-stored study would create a duplicate. This only means
                    // HealthLake hasn't reflected it yet.
                    setUploadNotice({
                        status: 'info',
                        message: 'Your study was uploaded successfully and is still being processed. It will appear in the list shortly.'
                    });
                }
            }
        } catch (error) {
            // uploadStudy/uploadStudyFromZip already unwrap a 409 from startImport into a plain
            // Error carrying the server's own message (nothing was imported, re-upload the study) -
            // that message is exactly what belongs in the warning below, verbatim.
            setUploadNotice({
                status: 'warning',
                message: relayServerFailure(error, 'Upload failed. Please try again.')
            });
        } finally {
            setUploading(false);
        }
    }, [patientState, imagingStudyList, fetchImagingStudyListWithPolling, reconcileImport]);

    const handleFolderChange = (event: ChangeEvent<HTMLInputElement>) => {
        const input = event.target;
        const files = input.files ? Array.from(input.files) : [];
        input.value = '';

        if (files.length === 0 || !patientState?.id) {
            return;
        }

        const patientId = patientState.id;
        runUpload(() => uploadStudy(files, patientId, (done, total) => setUploadProgress({ done, total })));
    };

    const handleZipChange = (event: ChangeEvent<HTMLInputElement>) => {
        const input = event.target;
        const file = input.files?.[0] ?? null;
        input.value = '';

        if (!file || !patientState?.id) {
            return;
        }

        const patientId = patientState.id;
        runUpload(() => uploadStudyFromZip(file, patientId, (done, total) => setUploadProgress({ done, total })));
    };

    return (
        <div>
            <Flex align="center" justify="space-between">
                <FlexItem/>
                {patientState && (
                    <FlexItem>
                        <Flex gap={3} align="center">
                            <FlexItem>
                                <button type="button"
                                        className="btn btn-blue-ghost"
                                        disabled={uploading}
                                        onClick={() => folderInputRef.current?.click()}>
                                    <Upload />
                                    Upload Folder
                                </button>
                                <input ref={folderInputRef}
                                       type="file"
                                       aria-label="Upload folder"
                                       // webkitdirectory/directory are non-standard, browser-only attributes used
                                       // for folder selection - not part of React's InputHTMLAttributes typings,
                                       // but Chrome/Edge/Firefox all honor them for picking a whole folder.
                                       webkitdirectory=""
                                       directory=""
                                       multiple
                                       hidden
                                       disabled={uploading}
                                       onChange={handleFolderChange}/>
                            </FlexItem>
                            <FlexItem>
                                <button type="button"
                                        className="btn btn-blue-ghost"
                                        disabled={uploading}
                                        onClick={() => zipInputRef.current?.click()}>
                                    <Upload />
                                    Upload ZIP
                                </button>
                                <input ref={zipInputRef}
                                       type="file"
                                       aria-label="Upload ZIP"
                                       accept=".zip"
                                       hidden
                                       disabled={uploading}
                                       onChange={handleZipChange}/>
                            </FlexItem>
                            {uploading && (
                                <FlexItem>
                                    <Text className="imaging-studies-upload-progress">
                                        {uploadProgress
                                            ? `${uploadProgress.done} / ${uploadProgress.total}`
                                            : 'Uploading…'}
                                    </Text>
                                </FlexItem>
                            )}
                        </Flex>
                    </FlexItem>
                )}
            </Flex>
            <Spacer margin="8"/>

            {uploadNotice && (
                <>
                    <DismissibleAlert status={uploadNotice.status} onDismiss={() => setUploadNotice(null)}>
                        {uploadNotice.message}
                    </DismissibleAlert>
                    <Spacer margin="8"/>
                </>
            )}

            {!loading && failure && (
                <>
                    <DismissibleAlert status="error">{failure}</DismissibleAlert>
                    <Spacer margin="8"/>
                </>
            )}

            {!loading && !failed && imagingStudyList.length === 0 && (
                <DismissibleAlert status="info">
                    No imaging studies found.
                </DismissibleAlert>
            )}

            {loading ? (
                <AppSpinner/>
            ) : (
                imagingStudyList.length !== 0 && (
                    <ItemGroup isBordered isSeparated isRounded size="large">
                        {imagingStudyList.map((study: ImagingStudy) => {
                            const modalityText = formatModality(study.modality);
                            const studyDate = study.started ? formatDate(study.started) : '';
                            const noteText = formatNotes(study.note);

                            return (
                                <Item key={study.id}>
                                    <Flex>
                                        <FlexItem>
                                            <Icon icon={image}
                                                  size={24}
                                                  className="imaging-studies-item-icon"/>
                                        </FlexItem>
                                        <FlexBlock>
                                            <Flex align="center" justify="space-between">
                                                <FlexItem>
                                                    <Text className="imaging-studies-item-title">
                                                        {modalityText || 'Imaging Study'}
                                                    </Text>
                                                    {studyDate && (
                                                        <Text variant="muted">
                                                            {` [${studyDate}]`}
                                                        </Text>
                                                    )}
                                                </FlexItem>
                                                <FlexItem>
                                                    {/*
                                                      Series and instance counts are shown prominently on purpose. The partial-upload guard in startImport
                                                      catches an interrupted transfer, but it compares against a CLIENT-SUPPLIED count and so cannot catch a
                                                      user who selected the wrong subset of a folder. A clinician who can see "2 series, 300 instances" can
                                                      sanity-check that against what they expect the study to contain. This display IS part of the safety
                                                      story, not decoration.
                                                    */}
                                                    <Text className="imaging-studies-item-counts">
                                                        {`${study.numberOfSeries ?? 0} series, ${study.numberOfInstances ?? 0} instances`}
                                                    </Text>
                                                </FlexItem>
                                            </Flex>
                                            {noteText && (
                                                <Text variant="muted" className="imaging-studies-item-note">
                                                    {noteText}
                                                </Text>
                                            )}
                                            <Text variant="muted" className="imaging-studies-item-note"><SourcePractice resource={study} /></Text>
                                        </FlexBlock>
                                        <FlexItem>
                                            <button type="button"
                                                    className="btn btn-blue-ghost-sm"
                                                    onClick={() => navigate(study.id as string)}>
                                                View
                                            </button>
                                        </FlexItem>
                                    </Flex>
                                </Item>
                            );
                        })}
                    </ItemGroup>
                )
            )}
        </div>
    );
};

export default ImagingStudies;
