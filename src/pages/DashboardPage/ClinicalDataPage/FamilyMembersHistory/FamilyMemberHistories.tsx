import { useProxyCannotAddToRecord } from '../../../../hooks/useProxyCannotAddToRecord';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import clsx from 'clsx';
import { Pencil, Plus, Users, X } from 'lucide-react';
import { FamilyMemberHistory } from 'fhir/r4';
import { toast } from 'sonner';
import AppSpinner from '../../../../components/AppSpinner/AppSpinner';
import { EmptyState } from '../../../../components/ui/empty-state';
import { ResourceListStatus } from '../../../../components/ui/resource-list-status';
import { useFhirClinicalLists, useFhirFamilyMemberHistories, useFhirFamilyMemberHistoryBroadcast } from '../../../../hooks';
import { useAuthServiceContext, useListServiceContext, usePatientServiceContext } from '../../../../services';
import { describeWriteFailure } from '../../../../utils/fetchFailureMessage';
import {
    conditionName,
    conditionOnset,
    conditionOutcome,
    familyHistoryLifeLine,
    familyHistoryReasons,
    familyHistoryRowLabel,
    noteTexts,
    relativeName,
} from './familyHistoryWords';
import './FamilyMemberHistories.css';
import { SourcePractice } from '../../../../components/ui/source-practice';
import { RecordPracticeNote, recordPracticeId, useRecordPracticeView, useRetireOnPracticeChange } from '../../../../contexts/RecordPracticeContext';

/** One relative opened: the person, why it is on file, the conditions, then notes. */
const FamilyHistoryDetail = ({ record, onClose }: { record: FamilyMemberHistory; onClose: () => void }) => {
    const lifeLine = familyHistoryLifeLine(record);
    const reasons = familyHistoryReasons(record);
    const notes = noteTexts(record.note);
    const conditions = record.condition ?? [];

    return (
        <section className="ahr-fh-sheet" aria-label={relativeName(record)}>
            <div className="ahr-fh-sheet-head">
                <h3 className="ahr-fh-sheet-title">{relativeName(record)}</h3>
                {/* The way back on a phone, where the relative opens over the list. */}
                <button type="button" className="ahr-fh-close" onClick={onClose} aria-label="Back to family health history">
                    <X className="size-[18px]" aria-hidden="true" />
                </button>
            </div>
            <div className="ahr-fh-sheet-body">
                {lifeLine && <p className="ahr-fh-sub">{lifeLine}</p>}

                {reasons.length > 0 && (
                    <>
                        <h4 className="ahr-fh-sec-label">Why this is on file</h4>
                        {reasons.map((reason) => <p key={reason} className="ahr-fh-p">{reason}</p>)}
                    </>
                )}

                <h4 className="ahr-fh-sec-label">Conditions</h4>
                {conditions.length === 0 ? (
                    <EmptyState size="compact" title="No conditions recorded" />
                ) : (
                    conditions.map((condition, index) => {
                        const onset = conditionOnset(condition);
                        const outcome = conditionOutcome(condition);
                        return (
                            <div key={index} className="ahr-fh-condition">
                                <p className="ahr-fh-condition-name">{conditionName(condition)}</p>
                                {onset && (
                                    <p className="ahr-fh-field"><span className="ahr-fh-k">Onset</span><span className="ahr-fh-v">{onset}</span></p>
                                )}
                                {outcome && (
                                    <p className="ahr-fh-field"><span className="ahr-fh-k">Outcome</span><span className="ahr-fh-v">{outcome}</span></p>
                                )}
                                {condition.contributedToDeath && <p className="ahr-fh-note">Contributed to their death.</p>}
                                {noteTexts(condition.note).map((text) => <p key={text} className="ahr-fh-note">{text}</p>)}
                            </div>
                        );
                    })
                )}

                {notes.length > 0 && (
                    <>
                        <h4 className="ahr-fh-sec-label">Notes</h4>
                        {notes.map((text) => <p key={text} className="ahr-fh-p">{text}</p>)}
                    </>
                )}
            </div>
        </section>
    );
};

const FamilyMemberHistories = () => {
    const navigate = useNavigate();
    const { userRole, USER_ROLES } = useAuthServiceContext();
    // Patients and the people who act for them read about their own family; staff read about the patient's.
    const readsForSelf = [USER_ROLES.PATIENT, USER_ROLES.RELATED_PERSON].includes(userRole as string);
    const { loading, error, clearError, familyMemberHistoriesList, attempted } = useFhirFamilyMemberHistories();
    const { patientState } = usePatientServiceContext();
    const { confirmNoKnownFamilyHistory } = useListServiceContext();
    const { hasConfirmedNoKnownFamilyHistory } = useFhirClinicalLists();
    const [confirmingNoKnownFamilyHistory, setConfirmingNoKnownFamilyHistory] = useState<boolean>(false);
    // The relative the patient opened. Read back from the list, so an update or removal reaches it.
    const [openId, setOpenId] = useState<string | null>(null);
    // The record's practice context: its own relatives under a named practice; the empty state speaks for the whole record.
    const practiceView = useRecordPracticeView(familyMemberHistoriesList, recordPracticeId);
    useRetireOnPracticeChange(() => { setOpenId(null); });

    useFhirFamilyMemberHistoryBroadcast();

    const opened = practiceView.shown.find((record) => record.id === openId);
    // With room for two panes the first relative shows beside the list until another is chosen.
    const shown = opened ?? practiceView.shown[0];

    const proxyCannotAdd = useProxyCannotAddToRecord();
    const canEdit = !proxyCannotAdd && Boolean(userRole && [USER_ROLES.PATIENT, USER_ROLES.RELATED_PERSON, USER_ROLES.PRACTITIONER].includes(userRole as string));

    const editFamilyMemberHistory = (record: FamilyMemberHistory) => navigate(record.id as string, { relative: 'route' });

    const confirmNoFamilyHistory = async () => {
        if (!patientState) {
            toast.error('We could not tell whose record this is. Reload the page and try again.');
            return;
        }

        setConfirmingNoKnownFamilyHistory(true);

        try {
            await confirmNoKnownFamilyHistory(patientState);
            toast.success('Recorded that you have no known family history.');
        } catch (failure) {
            console.error('Failed to record no known family history:', failure);
            toast.error(describeWriteFailure(failure, 'Unable to record no known family history'));
        } finally {
            setConfirmingNoKnownFamilyHistory(false);
        }
    };

    const isEmpty = attempted && !loading && !error && familyMemberHistoriesList.length === 0;

    return (
        <div className={clsx('ahr-fh', opened && 'ahr-fh--open')}>
            <div className="ahr-fh-intro">
                {/* Says whose history this is: a patient can read "family health history" as their own. */}
                <p className="ahr-fh-lede">{readsForSelf
                    ? "What runs in your family, as your practices have recorded it."
                    : "What runs in the patient's family, as their practices have recorded it."}</p>
                {canEdit && (
                    <button type="button" className="btn btn-blue" onClick={() => navigate('new', { relative: 'route' })}>
                        <Plus />
                        Add
                    </button>
                )}
            </div>

            <ResourceListStatus
                loading={loading}
                error={error}
                isEmpty={familyMemberHistoriesList.length === 0}
                attempted={attempted}
                resourceLabel="family history records"
                onDismissError={clearError}
            />

            {isEmpty && (
                <div className="ahr-fh-empty">
                    {/* Once the patient has answered, the empty state is their answer, said once. */}
                    {hasConfirmedNoKnownFamilyHistory ? (
                        <EmptyState
                            icon={Users}
                            title="No known family history"
                            description={readsForSelf
                                ? "You recorded no known family conditions. If you learn of one, add the relative here."
                                : "The patient recorded no known family conditions. If you learn of one, add the relative here."}
                        />
                    ) : (
                        <EmptyState
                            icon={Users}
                            title="Nothing recorded yet"
                            description={readsForSelf
                                ? "A clinician can record your family history during a visit, and you can add to it. It helps your care team decide what to screen for."
                                : "Record the patient's family history during a visit; the patient can add to it. It helps decide what to screen for."}
                        />
                    )}
                    {!hasConfirmedNoKnownFamilyHistory && canEdit && (
                        <div className="flex justify-center">
                            <button
                                type="button"
                                className={`btn btn-blue-ghost${confirmingNoKnownFamilyHistory ? ' btn-busy' : ''}`}
                                onClick={confirmNoFamilyHistory}
                                disabled={confirmingNoKnownFamilyHistory}
                            >
                                No known family history
                            </button>
                        </div>
                    )}
                </div>
            )}

            {/* A first load is a spinner, never an empty state. */}
            {loading && familyMemberHistoriesList.length === 0 && <AppSpinner />}
            <RecordPracticeNote view={practiceView} />
            {practiceView.shown.length > 0 && (
                <div className="ahr-fh-panes">
                    <ul className="ahr-fh-list ahr-list-stack" aria-label="Relatives">
                        {practiceView.shown.map((record) => (
                            <li
                                key={record.id}
                                className={clsx(
                                    'ahr-list-card ahr-fh-row',
                                    record === opened && 'ahr-list-card--on',
                                    !opened && record === shown && 'ahr-fh-row--lead',
                                )}
                            >
                                <button
                                    type="button"
                                    className="ahr-fh-open"
                                    aria-current={record === opened ? 'true' : undefined}
                                    onClick={() => setOpenId(record.id ?? null)}
                                >
                                    <span className="ahr-list-card-title">{familyHistoryRowLabel(record)}</span>
                                    <SourcePractice resource={record} />
                                </button>
                                {canEdit && (
                                    <button
                                        type="button"
                                        className="ahr-fh-edit"
                                        aria-label={`Edit ${relativeName(record)}`}
                                        onClick={() => editFamilyMemberHistory(record)}
                                    >
                                        <Pencil aria-hidden="true" />
                                    </button>
                                )}
                            </li>
                        ))}
                    </ul>

                    {shown && (
                        <div className="ahr-fh-detail">
                            <FamilyHistoryDetail record={shown} onClose={() => setOpenId(null)} />
                        </div>
                    )}
                </div>
            )}
        </div>
    );
};

export default FamilyMemberHistories;
