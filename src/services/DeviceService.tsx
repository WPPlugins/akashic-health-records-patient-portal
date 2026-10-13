import { isHeld, overlayHeldBundle, refersToPatient, writtenSince } from '../utils/writeThroughHold';
import { useState, useCallback, createContext, useContext, ReactNode, useEffect, useRef } from 'react';
import {
    Bundle,
    Device,
    Patient,
    CodeableConcept,
    Reference,
    DeviceUdiCarrier
} from 'fhir/r4';
import { environment } from '../environments/environment.ts';
import { useFhirServiceContext } from './FhirService.tsx';
import { useHttpService } from './HttpService.tsx';
import { formatFhirHumanName } from '../utils/fhirHumanName.tsx';
import { usePatientServiceContext } from './PatientService.tsx';
import { formatFhirCodeableConcept } from '../utils/fhirCodeableConcept.tsx';
import { applyArchive, isArchived, type ArchiveReason } from '../utils/archivedResource';
import { statusLabel } from '../utils/fhirStatusVocabulary';
import { fetchAllPagesAsBundle } from '../utils/fetchAllPagesAsBundle';
import { searchPageSize } from '../utils/pageSizeOverride';
import { useCacheOwner } from '../utils/cacheOwner';

const API_URL = environment.fhirBaseApi;

export const useDeviceService = () => {
    const { get, post, put, delete: del } = useHttpService();
    const { patientState } = usePatientServiceContext();
    const {
        transformToCodeableConcept,
        transformFromCodeableConcept,
        createReferenceObject,
        formatDate,
        unpackBundle,
        transformToIdentifier,
        transformFromIdentifier,
        extractReferenceId
    } = useFhirServiceContext();

    const [devicesList, setDevicesList] = useState<Device[]>([]);
    const [shouldReload, setShouldReload] = useState<boolean>(false);
    const [lastUpserted, setLastUpserted] = useState<string | null | undefined>(null);
    const [unsaved, setUnsaved] = useState<boolean>(false);

    const [devicesBundle, setDevicesBundle] = useState<Bundle<Device> | null>(null);
    const devicesBundleRef = useRef<Bundle<Device> | null>(null);
    const lastFetchTimeRef = useRef<number>(0);

    useEffect(() => {
        devicesBundleRef.current = devicesBundle;
    }, [devicesBundle]);

    // WHOSE RECORDS ARE THESE? The reset below fires only when there is NO patient, which moving
    // between two charts never is - so the previous patient's bundle survived the switch and was
    // served as a cache hit, with no request and nothing on screen to say the list was not theirs.
    const cacheOwner = useCacheOwner('Device', () => {
        setLastUpserted(null);
        setDevicesBundle(null);
        setDevicesList([]);
        lastFetchTimeRef.current = 0;
    });

    useEffect(() => {
        if (!patientState) {
            setDevicesBundle(null);
            setDevicesList([]);
            lastFetchTimeRef.current = 0;
            cacheOwner.release();
        }
    }, [patientState, cacheOwner.release]);

    const fetchDevices = useCallback(async (patient: Patient): Promise<Bundle<Device>> => {
        return overlayHeldBundle('Device', await fetchAllPagesAsBundle<Device>((pageParam) => {
            let params = new URLSearchParams();

            params.append('_count', searchPageSize('100'));
            params.append('patient', patient.id as string);
            if (pageParam) params.set('page', pageParam);

            return get<Bundle<Device>>(`${API_URL}/Device?${params.toString()}`);
        }), (resource) => refersToPatient(resource, patient.id)) as Bundle<Device>;
    }, [get]);

    const fetchDevicesWithPolling = useCallback(async (patient: Patient, forceReload = false): Promise<Bundle<Device>> => {
        const now = Date.now();
        const cacheAge = now - lastFetchTimeRef.current;
        const cacheFresh = cacheAge < 5 * 60 * 1000;

        // cacheOwner.isFor is the load-bearing clause: a fresh bundle belonging to the PREVIOUS
        // patient satisfies every other condition here and would be returned as a hit.
        //
        // The freshness clause reads the REF, not the bundle state beside it. That distinction cost a
        // card: this callback is a useCallback whose dependencies do not include the bundle, so the
        // state it closes over is from whichever render last rebuilt it and can be arbitrarily old.
        // Reading it made the cache miss on lists it was holding, and - in the narrow window where the
        // closure held a real bundle and state had moved on - answer with the older of the two.
        if (!forceReload && !shouldReload && !writtenSince('Device', lastFetchTimeRef.current) && devicesBundleRef.current && cacheFresh && cacheOwner.isCurrentFor(patient.id)) {
            return devicesBundleRef.current;
        }

        const operation = cacheOwner.begin();

        let retries = 10;
        const delay = 3000;
        let found = false;
        let bundle: Bundle<Device> | null = null;
        let entries: Device[];

        do {
            bundle = await fetchDevices(patient);
            entries = unpackBundle(bundle);
            found = lastUpserted ? entries.some(e => e.id === lastUpserted) || isHeld('Device', lastUpserted) : true;

            if (!found) {
                await new Promise(resolve => setTimeout(resolve, delay));
            }
            retries--;
        } while (!found && retries > 0 && cacheOwner.publishes(operation));


        if (!cacheOwner.publishes(operation)) return cacheOwner.answerFor(operation, bundle);
        setDevicesBundle(bundle);
        setDevicesList(entries.filter((r) => !isArchived(r)));
        setLastUpserted(null);
        setShouldReload(false);
        lastFetchTimeRef.current = now;
        // Stamped WITH the data, never before it - on a throw the owner must still name the list
        // that is actually in state.
        cacheOwner.claim(patient.id, operation);

        return bundle;
    }, [fetchDevices, unpackBundle, lastUpserted, shouldReload]);

    const fetchDevice = useCallback(async (id: string): Promise<Device> => {
        const cachedDevice = cacheOwner.isCurrent(cacheOwner.claimed) ? devicesList.find(device => device.id === id) : undefined;
        if (cachedDevice) {
            return cachedDevice;
        }

        return get<Device>(`${API_URL}/Device/${id}`);
    }, [get, devicesList]);

    const fetchDeviceHistory = useCallback(async (id: string): Promise<Bundle<Device>> => {
        return get<Bundle<Device>>(`${API_URL}/Device/${id}/_history`);
    }, [get]);

    const createDevice = useCallback(async (device: Device): Promise<Device> => {
        let params = new URLSearchParams();

        params.append('patient', extractReferenceId(device.patient) as string);

        return post<Device>(`${API_URL}/Device?${params.toString()}`, device);
    }, [post, extractReferenceId]);

    const updateDevice = useCallback(async (device: Device): Promise<Device> => {
        return put<Device>(`${API_URL}/Device/${device.id}`, device);
    }, [put]);

    const deleteDevice = useCallback(async (device: Device): Promise<Device> => {
        return del<Device>(`${API_URL}/Device/${device.id}`);
    }, [del]);

    const archiveDevice = useCallback(async (device: Device, reason: ArchiveReason, note?: string): Promise<Device> => {
        return put<Device>(`${API_URL}/Device/${device.id}`, applyArchive(device, reason, note));
    }, [put]);

    const transformToFhirDevice = useCallback((item: any, patient: Patient): Device => {
        const {
            status,
            statusReason,
            type,
            deviceName,
            manufacturer,
            distinctIdentifier,
            modelNumber,
            partNumber,
            serialNumber,
            lotNumber,
            expirationDate,
            manufactureDate,
            udiCarrier,
            note,
            meta,
            identifier
        } = item;

        const patientReference: Reference = createReferenceObject('Patient', patient.id as string, formatFhirHumanName(patient.name));
        const usCoreImplantableDevice: string = 'http://hl7.org/fhir/us/core/StructureDefinition/us-core-implantable-device';

        const transformedUdiCarrier = udiCarrier.map((udi: DeviceUdiCarrier) => {
            const deviceUdiCarrier: DeviceUdiCarrier = {
                  ...(udi.deviceIdentifier && { deviceIdentifier: udi.deviceIdentifier }),
                  ...(udi.carrierHRF && { carrierHRF: udi.carrierHRF }),
                  ...(udi.entryType && { entryType: udi.entryType })
            };

            if (Object.keys(deviceUdiCarrier).length !== 0) {
                return deviceUdiCarrier
            }

            return null;
        }).filter(Boolean);

        const device: Device = {
            resourceType: 'Device',
            patient: patientReference,
            meta: { ...meta, profile: [usCoreImplantableDevice] },
            ...(status && { status: status }),
            ...(statusReason && statusReason.length !== 0 && { statusReason: transformToCodeableConcept(statusReason) }),
            ...(type && { type: transformToCodeableConcept(type) as CodeableConcept }),
            ...(deviceName && deviceName.length !== 0 && { deviceName: deviceName }),
            ...(manufacturer && { manufacturer: manufacturer }),
            ...(distinctIdentifier && { distinctIdentifier: distinctIdentifier }),
            ...(modelNumber && { modelNumber: modelNumber }),
            ...(partNumber && { partNumber: partNumber }),
            ...(serialNumber && { serialNumber: serialNumber }),
            ...(lotNumber && { lotNumber: lotNumber }),
            ...(expirationDate && { expirationDate: formatDate(expirationDate) }),
            ...(manufactureDate && { manufactureDate: formatDate(manufactureDate) }),
            ...(transformedUdiCarrier && transformedUdiCarrier.length !== 0 && { udiCarrier: transformedUdiCarrier }),
            ...(note && note.length !== 0 && { note: note }),
            ...(identifier && identifier.length !== 0 && { identifier: transformToIdentifier(identifier) })
        };

        return device;
    }, [createReferenceObject, transformToCodeableConcept, formatDate, transformToIdentifier]);

    const transformFromFhirDevice = useCallback((device: Device): any => {
        const {
            status,
            statusReason,
            type,
            deviceName,
            manufacturer,
            distinctIdentifier,
            modelNumber,
            partNumber,
            serialNumber,
            lotNumber,
            expirationDate,
            manufactureDate,
            udiCarrier,
            note,
            meta,
            identifier
        } = device;

        const formData = {
            meta: meta,
            status: status,
            statusReason: transformFromCodeableConcept(statusReason),
            type: transformFromCodeableConcept(type),
            deviceName: deviceName ?? [],
            manufacturer: manufacturer ?? '',
            distinctIdentifier: distinctIdentifier ?? '',
            modelNumber: modelNumber ?? '',
            partNumber: partNumber ?? '',
            serialNumber: serialNumber ?? '',
            lotNumber: lotNumber ?? '',
            expirationDate: expirationDate ?? '',
            manufactureDate: manufactureDate ?? '',
            udiCarrier: udiCarrier ?? [],
            note: note ?? [],
            identifier: transformFromIdentifier(identifier ?? []),
        };

        return formData;
    }, [transformFromCodeableConcept, transformFromIdentifier]);

    const getDeviceDisplay = (device: Device): string => {
        if (!device) {
            return 'Unknown Device';
        }

        let deviceName = 'Unknown Device';
        if (device.deviceName && device.deviceName.length > 0) {
            const primaryName = device.deviceName.find(name => name.type === 'user-friendly-name') ||
                device.deviceName.find(name => name.type === 'model-name') ||
                device.deviceName[0];
            deviceName = primaryName.name;
        } else if (device.type) {
            deviceName = formatFhirCodeableConcept(device.type);
        }

        // - the human label, never the code. `statusLabel` returns `undefined` for a code we
        // have no words for, and this omits the status entirely in that case rather than falling back to
        // the raw value - the fallback IS the defect. `utils/fhirStatusVocabulary.ts`
        const statusText = statusLabel(device.status);
        const status = statusText ? ` · ${statusText}` : '';

        let dateSuffix = '';
        if (device.expirationDate) {
            dateSuffix = ` (Expires: ${formatDate(device.expirationDate)})`;
        } else if (device.manufactureDate) {
            dateSuffix = ` (Mfg: ${formatDate(device.manufactureDate)})`;
        }

        return `${deviceName}${status}${dateSuffix}`;
    };

    return {
        devicesBundle,
        // WHO THE CACHED LIST IS FOR, so a consumer can ask whether it belongs to the patient on
        // screen rather than trusting an app-wide context with no patient in its name.
        cachedForPatientId: cacheOwner.ownerId,
        devicesList,
        setDevicesList,
        shouldReload,
        setShouldReload,
        lastUpserted,
        setLastUpserted,
        unsaved,
        setUnsaved,

        fetchDevices,
        fetchDevicesWithPolling,
        fetchDevice,
        fetchDeviceHistory,
        createDevice,
        updateDevice,
        deleteDevice,
        archiveDevice,

        transformToFhirDevice,
        transformFromFhirDevice,
        getDeviceDisplay
    };
};

const DeviceServiceContext = createContext<ReturnType<typeof useDeviceService> | undefined>(undefined);

export const DeviceServiceProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
    const deviceService = useDeviceService();

    return (
        <DeviceServiceContext.Provider value={deviceService}>
            {children}
        </DeviceServiceContext.Provider>
    );
};

export const useDeviceServiceContext = () => {
    const context = useContext(DeviceServiceContext);

    if (context === undefined) {
        throw new Error('useDeviceServiceContext must be used within a DeviceServiceProvider');
    }

    return context;
};
