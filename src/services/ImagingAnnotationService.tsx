import { useCallback } from 'react';
import { environment } from '../environments/environment.ts';
import { useHttpService } from './HttpService.tsx';
import type { StoredAnnotationState } from '../components/DicomViewport/annotationKeying.ts';

// apiUrl, NOT fhirClinicalApi, AND NOT fhirFoundationApi. `/R4/imaging/*` - including this
// annotations route - is declared only in api.yaml, on the gateway that resolves to
// environment.apiUrl. That is the same base ImagingFrameService.tsx and ImagingUploadService.tsx
// already use for the other /R4/imaging/* routes.
//
// environment.fhirClinicalApi is a DIFFERENT gateway (03-fhir-clinical.yaml) serving FHIR resource
// types such as ImagingStudy; it declares no imaging path at all.
//
// environment.fhirFoundationApi is a THIRD gateway (01-fhir-foundation.yaml) serving
// DocumentReference - the resource type the SERVER stores annotations as, in HealthLake. That is
// irrelevant to the client: this service never talks FHIR directly, it talks the imaging routes,
// and the server is what translates to/from DocumentReference. Do not let "annotations are stored
// as a DocumentReference" pull this onto fhirFoundationApi.
//
// Pointing at either wrong gateway does not fail like a wrong host: API Gateway returns
// 403 {"message":"Missing Authentication Token"} for an unmatched resource BEFORE the authorizer
// runs, which reads exactly like an auth failure. This precise mistake has shipped before and
// survived a long review chain, because the symptom does not point at the cause.
//
// Already ends in /R4 - do not append another.
const API_URL = environment.apiUrl;

const annotationsUrl = (studyId: string): string =>
    `${API_URL}/imaging/annotations?study=${encodeURIComponent(studyId)}`;

// The GET route wraps its payload as `{ annotations }`. `annotations` is `null` on a
// practitioner's first open of a study - the normal case, not an error - and otherwise the
// StoredAnnotationState document that annotationKeying.ts's toStored/fromStored round-trip
// through. Left as `unknown` rather than narrowed here: fromStored already validates defensively
// (corrupt/wrong-version/absent all resolve to an empty result without throwing), so duplicating
// that shape-checking here would only rot out of sync with it.
interface FetchAnnotationsResponse {
    annotations: unknown;
}

export const useImagingAnnotationService = () => {
    const { get, put } = useHttpService();

    const fetchAnnotations = useCallback(async (studyId: string): Promise<unknown> => {
        const response = await get<FetchAnnotationsResponse>(annotationsUrl(studyId));
        return response.annotations;
    }, [get]);

    // The server derives author, subject and type itself from the caller's identity and the
    // `study` query parameter - send nothing else in the body. `state` is the StoredAnnotationState
    // annotationKeying.ts's toStored produced; the response body carries nothing this caller needs.
    const saveAnnotations = useCallback(async (studyId: string, state: StoredAnnotationState): Promise<void> => {
        await put<unknown>(annotationsUrl(studyId), state);
    }, [put]);

    return { fetchAnnotations, saveAnnotations };
};
