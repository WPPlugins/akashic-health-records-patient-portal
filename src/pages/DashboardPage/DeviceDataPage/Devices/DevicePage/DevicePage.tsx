import React, { useCallback, useState, useEffect } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { DismissibleAlert } from '../../../../../components/ui/dismissible-alert';
import { Spacer } from '../../../../../components/ui/spacer';
import { useForm, FormProvider } from 'react-hook-form';
import { Device } from 'fhir/r4';
import { Check, FileText } from 'lucide-react';
import { useDeviceServiceContext, usePatientServiceContext } from '../../../../../services';
import { AppHeader, AppSpinner, ProfileLayoutContainer, ScrollableTab, HistoryNavigator, FhirDevice } from '../../../../../components';
import { useFhirDeviceTargetedBroadcast } from '../../../../../hooks';
import { useArchive } from '../../../../../hooks/useArchive';
import ArchiveConfirmModal from '../../../../../components/ArchiveConfirmModal/ArchiveConfirmModal';
import { describeWriteFailure } from '../../../../../utils/fetchFailureMessage';
import { useProxyCannotAddToRecord } from '../../../../../hooks/useProxyCannotAddToRecord';
import { describeProxyCannotAddToRecord } from '../../../../../utils/proxyFormAuthority';

const EditDevicePage: React.FC = () => {
    const { deviceId } = useParams<{ deviceId: string }>();
    const proxyCannotAdd = useProxyCannotAddToRecord();
    const navigate = useNavigate();
    const { patientState } = usePatientServiceContext();
    const {
        fetchDevice,
        transformToFhirDevice,
        transformFromFhirDevice,
        createDevice,
        updateDevice,
        archiveDevice,
        devicesList
    } = useDeviceServiceContext();

    const [loading, setLoading] = useState(false);
    const [submitting, setSubmitting] = useState(false);
    const [success, setSuccess] = useState<string | undefined>();
    const [error, setError] = useState<string | undefined>();
    const [device, setDevice] = useState<Device | undefined>();

    const archive = useArchive((reason, note) => archiveDevice(device!, reason, note));
    useEffect(() => { if (proxyCannotAdd) archive.close(); }, [proxyCannotAdd, archive.close]);

    const isNew = deviceId === 'new';
    const spacerMargin = '24px';

    const methods = useForm({
        defaultValues: {
            status: '',
            type: null,
            deviceName: [],
            manufacturer: '',
            modelNumber: '',
            serialNumber: '',
            lotNumber: '',
            expirationDate: '',
            udiCarrier: [],
            note: [],
            identifier: []
        }
    });

    const { handleSubmit, reset } = methods;

    const init = useCallback((device: Device) => {
        reset(transformFromFhirDevice(device));
        setDevice(device);
    }, [transformFromFhirDevice]);

    useFhirDeviceTargetedBroadcast({
        device,
        deviceId,
        onUpdate: init,
        onDelete: () => navigate('..', { relative: 'path' })
    });

    useEffect(() => {
        const loadDevice = async () => {
            if (isNew || device) return;

            const foundDevice = devicesList?.find(d => d.id === deviceId);

            if (foundDevice) {
                init(foundDevice);
                return;
            }

            setLoading(true);

            try {
                const fetchedDevice = await fetchDevice(deviceId as string);
                init(fetchedDevice);
            } catch (err) {
                console.error('Error loading device:', err);
                setError('Could not load device. Try again.');
            } finally {
                setLoading(false);
            }
        };
        loadDevice();
    }, [device, devicesList, deviceId, fetchDevice, init]);

    const onSubmit = async (data: any) => {
        if (proxyCannotAdd) return;
        if (!patientState) {
            setError('Patient information is missing. Please try again.');
            return;
        }
        setSubmitting(true);
        setSuccess(undefined);
        setError(undefined);

        try {
            if (isNew) {
                await createDevice(transformToFhirDevice(data, patientState));

                navigate('..', { relative: 'path' });
            } else {
                await updateDevice({ id: device?.id, ...transformToFhirDevice(data, patientState) });
            }

            setSuccess(`Device ${isNew ? 'created' : 'updated'} successfully.`);
            setTimeout(() => setSuccess(undefined), 3_000);
        } catch (err: any) {
            console.error(`Error ${isNew ? 'creating' : 'updating'} device:`, err);
            setError(describeWriteFailure(err, `Failed to ${isNew ? 'create' : 'update'} device`));
        } finally {
            setSubmitting(false);
        }
    };

    if (loading) {
        return <AppSpinner/>;
    }

    return (
        <HistoryNavigator<Device> resourceType="Device" resourceId={deviceId || ''}>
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

                            {!proxyCannotAdd && (
                            <button
                                className={`btn btn-green${submitting ? ' btn-busy' : ''}`}
                                disabled={submitting}
                                type="submit"
                            >
                                <Check />
                                Save
                            </button>
                            )}

                            {!isNew && !proxyCannotAdd && (
                                <button type="button"
                                        className="btn btn-green"
                                        onClick={archive.open}>
                                    Archive
                                </button>
                            )}
                        </AppHeader>

                        {proxyCannotAdd && <p className="p-2 text-sm">{describeProxyCannotAddToRecord(undefined)}</p>}

                        {success && (
                            <>
                                <DismissibleAlert status="success" onDismiss={() => setSuccess(undefined)}>
                                    {success}
                                </DismissibleAlert>

                                <Spacer margin={spacerMargin}/>
                            </>
                        )}

                        {error && (
                            <>
                                <DismissibleAlert status="error" onDismiss={() => setError(undefined)}>
                                    <div style={{ whiteSpace: 'pre-line' }}>{error}</div>
                                </DismissibleAlert>

                                <Spacer margin={spacerMargin}/>
                            </>
                        )}

                        <ScrollableTab>
                            <ProfileLayoutContainer>
                                <FhirDevice elevated={true}
                                            disabled={submitting}/>
                            </ProfileLayoutContainer>
                        </ScrollableTab>

                        <ArchiveConfirmModal
                            open={archive.isOpen && !proxyCannotAdd}
                            onOpenChange={(o) => { if (!o) archive.close(); }}
                            resourceLabel="Device"
                            submitting={archive.submitting}
                            error={archive.error}
                            onConfirm={async (reason, note) => {
                                if (!proxyCannotAdd && await archive.submit(reason, note)) {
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

export default EditDevicePage;
