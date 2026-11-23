import { useProxyCannotAddToRecord } from '../../../../../../hooks/useProxyCannotAddToRecord';
import React, { useState, useEffect, useCallback } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { DismissibleAlert } from '../../../../../../components/ui/dismissible-alert';
import { useForm, FormProvider } from 'react-hook-form';
import { FamilyMemberHistory } from 'fhir/r4';
import { Check, FileText } from 'lucide-react';
import {
    useFamilyMemberHistoryServiceContext,
    usePatientServiceContext
} from '../../../../../../services';
import { AppHeader, AppSpinner, FhirFamilyMemberHistory, HistoryNavigator, ProfileLayoutContainer, ScrollableTab } from '../../../../../../components';
import { useFhirFamilyMemberHistoryTargetedBroadcast } from '../../../../../../hooks';
import { useArchive } from '../../../../../../hooks/useArchive';
import ArchiveConfirmModal from '../../../../../../components/ArchiveConfirmModal/ArchiveConfirmModal';
import { describeWriteFailure } from '../../../../../../utils/fetchFailureMessage';
import { describeProxyCannotAddToRecord } from '../../../../../../utils/proxyFormAuthority';
import './EditFamilyMemberHistoryPage.css';
import { patientCacheGuard } from '../../../../../../utils/cacheOwner';

export const EditFamilyMemberHistoryPage: React.FC = () => {
    const navigate = useNavigate();
    const { familyHistoryId } = useParams<{ familyHistoryId: string }>();
    const { patientState } = usePatientServiceContext();
    const {
        cachedForPatientId: familyMemberHistoriesOwner,
        fetchFamilyMemberHistory,
        transformToFhirFamilyMemberHistory,
        transformFromFhirFamilyMemberHistory,
        createFamilyMemberHistory,
        updateFamilyMemberHistory,
        archiveFamilyMemberHistory,
        familyMemberHistoriesList: rawFamilyMemberHistoriesList,
    } = useFamilyMemberHistoryServiceContext();
    // The cache outlives a change of patient: read only the patient on screen.
    const familyMemberHistoriesGuard = patientCacheGuard(familyMemberHistoriesOwner, patientState?.id);
    const familyMemberHistoriesList = familyMemberHistoriesGuard.list(rawFamilyMemberHistoriesList);

    const [loading, setLoading] = useState(false);
    const [submitting, setSubmitting] = useState(false);
    const [success, setSuccess] = useState<string | undefined>();
    const [error, setError] = useState<string | undefined>();
    const [familyMemberHistory, setFamilyMemberHistory] = useState<FamilyMemberHistory | undefined>();

    const archive = useArchive((reason, note) => archiveFamilyMemberHistory(familyMemberHistory!, reason, note));

    const isNew = familyHistoryId === 'new';

    const methods = useForm({
        defaultValues: {
            name: '',
            relationship: null,
            gender: '',
            bornDate: '',
            ageType: '',
            ageAge: null,
            bornType: '',
            deceasedBoolean: false,
            deceasedDate: '',
            deceasedAge: null,
            deceasedType: '',
            reasonCode: [],
            note: [],
            condition: []
        }
    });

    const { handleSubmit, reset } = methods;
    const proxyCannotAdd = useProxyCannotAddToRecord();

    const init = useCallback((familyMemberHistory: FamilyMemberHistory) => {
        reset(transformFromFhirFamilyMemberHistory(familyMemberHistory));
        setFamilyMemberHistory(familyMemberHistory);
    }, [transformFromFhirFamilyMemberHistory, reset]);

    useFhirFamilyMemberHistoryTargetedBroadcast({
        familyMemberHistory,
        familyHistoryId,
        onUpdate: init,
        onDelete: () => navigate('..', { relative: 'path' })
    });

    useEffect(() => {
        const loadFamilyMemberHistory = async () => {
            if (isNew || familyMemberHistory) return;

            const foundFamilyMemberHistory = familyMemberHistoriesList?.find(fmh => fmh.id === familyHistoryId);

            if (foundFamilyMemberHistory) {
                init(foundFamilyMemberHistory);
                return;
            }

            setLoading(true);

            try {
                const fetchedFamilyMemberHistory = await fetchFamilyMemberHistory(familyHistoryId as string);
                init(fetchedFamilyMemberHistory);
            } catch (err) {
                console.error('Error loading family member history:', err);
                setError('Could not load this relative. Please try again.');
            } finally {
                setLoading(false);
            }
        };

        loadFamilyMemberHistory();
    }, [familyMemberHistory, familyMemberHistoriesList, familyHistoryId, fetchFamilyMemberHistory, init]);

    const onSubmit = async (data: any) => {
        if (!patientState) {
            setError('Patient information is missing. Please try again.');
            return;
        }

        setSubmitting(true);
        setSuccess(undefined);
        setError(undefined);

        try {
            if (isNew) {
                await createFamilyMemberHistory(transformToFhirFamilyMemberHistory(data, patientState));

                navigate('..', { relative: 'path' });
            } else {
                await updateFamilyMemberHistory({
                    id: familyMemberHistory?.id,
                    ...transformToFhirFamilyMemberHistory(data, patientState)
                });
            }

            setSuccess(isNew ? 'Added to your family health history.' : 'Saved.');
            setTimeout(() => setSuccess(undefined), 3_000);
        } catch (err: any) {
            console.error(`Error ${isNew ? 'creating' : 'updating'} family member history:`, err);
            setError(describeWriteFailure(err, `Could not ${isNew ? 'add' : 'save'} this relative`));
        } finally {
            setSubmitting(false);
        }
    };

    if (loading) {
        return <AppSpinner/>;
    }

    if (proxyCannotAdd) {
        return <p className="p-4 text-sm">{describeProxyCannotAddToRecord(undefined)}</p>;
    }

    return (
        <HistoryNavigator<FamilyMemberHistory> resourceType="FamilyMemberHistory" resourceId={familyHistoryId || ''}>
            {(showHistory) => (
                <FormProvider {...methods}>

                    <form onSubmit={handleSubmit(onSubmit)}>
                        <AppHeader showBackButton={true}>

                            {!isNew && (
                                <button
                                    type="button"
                                    className="btn btn-blue"
                                    disabled={submitting}
                                    onClick={showHistory}
                                >
                                    <FileText />
                                    History
                                </button>
                            )}

                            <button
                                className={`btn btn-green${submitting ? ' btn-busy' : ''}`}
                                disabled={submitting}
                                type="submit"
                            >
                                <Check />
                                Save
                            </button>

                            {!isNew && (
                                <button type="button"
                                        className="btn btn-green"
                                        onClick={archive.open}>
                                    Archive
                                </button>
                            )}
                        </AppHeader>

                        {success && (
                            <DismissibleAlert status="success" className="ahr-fmh-page-alert" onDismiss={() => setSuccess(undefined)}>
                                {success}
                            </DismissibleAlert>
                        )}

                        {error && (
                            <DismissibleAlert status="error" className="ahr-fmh-page-alert" onDismiss={() => setError(undefined)}>
                                <div className="whitespace-pre-line">{error}</div>
                            </DismissibleAlert>
                        )}

                        <ScrollableTab>
                            <ProfileLayoutContainer>
                                <FhirFamilyMemberHistory elevated={true}
                                                         disabled={submitting}/>
                            </ProfileLayoutContainer>
                        </ScrollableTab>

                        <ArchiveConfirmModal
                            open={archive.isOpen}
                            onOpenChange={(o) => { if (!o) archive.close(); }}
                            resourceLabel="this relative"
                            submitting={archive.submitting}
                            error={archive.error}
                            onConfirm={async (reason, note) => {
                                if (await archive.submit(reason, note)) {
                                    navigate('..', { relative: 'path' });
                                }
                            }}
                        />
                    </form>
                </FormProvider>
            )}
        </HistoryNavigator>
    );
};

export default EditFamilyMemberHistoryPage;
