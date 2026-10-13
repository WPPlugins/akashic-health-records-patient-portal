import React, { useState, useEffect, useCallback } from 'react';
import { Flex, FlexItem } from '../components/ui/flex';
import { DismissibleAlert } from '../components/ui/dismissible-alert';
import { Modal } from '../components/ui/wp-modal-shim';
import { useForm, FormProvider } from 'react-hook-form';
import { Observation } from 'fhir/r4';
import {
    useObservationServiceContext,
    usePatientServiceContext
} from '../services';
import { FhirObservation } from '../components';
import { useFhirObservationTargetedBroadcast } from '../hooks';
import { describeWriteFailure } from '../utils/fetchFailureMessage';
import { invalidSubmitMessage } from '../utils/forms/invalidSubmitMessage';
import { toLocalDateTimeInput } from '../utils/dateUtils';

interface ObservationModalProps {
    isOpen: boolean;
    onClose: () => void;
    observation?: Observation;
    onSuccess?: (observation: Observation) => void;
    onError?: (error: string) => void;
    title?: string;
}

export const ObservationModal: React.FC<ObservationModalProps> = ({
                                                                      isOpen,
                                                                      onClose,
                                                                      observation,
                                                                      onSuccess,
                                                                      onError,
                                                                      title
                                                                  }) => {
    const { patientState, encounterState } = usePatientServiceContext();
    const {
        transformToFhirObservation,
        transformFromFhirObservation,
        createObservation,
        updateObservation,
        // US Core Observation Profiles
        usCoreAverageBloodPressureProfile,
        usCoreCareExperiencePreferenceProfile,
        usCoreObservationAdiDocumentationProfile,
        usCoreObservationLabProfile,
        usCoreObservationOccupationProfile,
        usCoreObservationPregnancyintentProfile,
        usCoreObservationPregnancystatusProfile,
        usCoreObservationScreeningAssessmentProfile,
        usCoreObservationSexualOrientationProfile,
        usCoreSimpleObservationProfile,
        usCoreSmokingstatusProfile,
        usCoreTreatmentInterventionPreferenceProfile,
        // Vital Signs
        usCoreVitalSignsProfile,
        usCoreBloodPressureProfile,
        usCorePediatricMmiForAgeProfile,
        pediatricWeightForHeightProfile,
        usCoreBmiProfile,
        usCoreBodyHeightProfile,
        usCoreBodyTemperatureProfile,
        usCoreBodyWeightProfile,
        usCoreHeadCircumferenceProfile,
        usCoreHeartRateProfile,
        usCorePulseOximetryProfile,
        usCoreRespiratoryRateProfile,
        headOccipitalFrontalCircumferencePercentileProfile
    } = useObservationServiceContext();

    const [submitting, setSubmitting] = useState(false);
    const [success, setSuccess] = useState<string | undefined>();
    const [error, setError] = useState<string | undefined>();
    const [observationProfile, setObservationProfile] = useState<string>();

    const isNew = !observation;
    const modalTitle = title || `${isNew ? 'Create' : 'Edit'} Observation`;

    const baseObservation = {
        identifier: [],
        basedOn: [],
        partOf: [],
        status: '',
        category: [],
        code: null,
        focus: [],
        encounter: null,
        // A new observation starts at now: the server refuses a vital sign with no time taken.
        effectiveType: 'dateTime',
        effectiveDateTime: toLocalDateTimeInput(new Date()),
        effectiveTiming: null,
        effectiveInstant: '',
        issued: '',
        performer: [],
        valueType: '',
        valueQuantity: null,
        valueCodeableConcept: null,
        valueString: '',
        valueBoolean: false,
        valueInteger: 0,
        valueRange: { low: null, high: null },
        valueRatio: null,
        valueSampledData: null,
        valueTime: '',
        valueDateTime: '',
        dataAbsentReason: null,
        interpretation: [],
        note: [],
        bodySite: null,
        method: null,
        specimen: null,
        device: null,
        referenceRange: [],
        hasMember: [],
        derivedFrom: [],
        component: []
    };

    const methods = useForm({
        defaultValues: {}
    });

    const { handleSubmit, reset } = methods;

    // A REFUSED CLICK SAYS SO WHERE IT HAPPENED. The button is in the modal header, above a form that
    // can be several screens tall, and react-hook-form reports each problem inline beside its field -
    // so somebody scrolled past the first card saw nothing change at all. This fills the error slot
    // this modal already has, at the top of the form, next to the button they pressed.
    const onInvalid = (errors: unknown) => setError(invalidSubmitMessage(errors));

    useEffect(() => {
        if (observationProfile === 'us-core-average-blood-pressure') {
            if (isNew) {
                reset({ ...baseObservation, ...usCoreAverageBloodPressureProfile });
            }
        } else if (observationProfile === 'us-core-care-experience-preference') {
            if (isNew) {
                reset({ ...baseObservation, ...usCoreCareExperiencePreferenceProfile });
            }
        } else if (observationProfile === 'us-core-observation-adi-documentation') {
            if (isNew) {
                reset({ ...baseObservation, ...usCoreObservationAdiDocumentationProfile });
            }
        } else if (observationProfile === 'us-core-observation-lab') {
            if (isNew) {
                reset({ ...baseObservation, ...usCoreObservationLabProfile });
            }
        } else if (observationProfile === 'us-core-observation-occupation') {
            if (isNew) {
                reset({ ...baseObservation, ...usCoreObservationOccupationProfile });
            }
        } else if (observationProfile === 'us-core-observation-pregnancyintent') {
            if (isNew) {
                reset({ ...baseObservation, ...usCoreObservationPregnancyintentProfile });
            }
        } else if (observationProfile === 'us-core-observation-pregnancystatus') {
            if (isNew) {
                reset({ ...baseObservation, ...usCoreObservationPregnancystatusProfile });
            }
        } else if (observationProfile === 'us-core-observation-screening-assessment') {
            if (isNew) {
                reset({ ...baseObservation, ...usCoreObservationScreeningAssessmentProfile });
            }
        } else if (observationProfile === 'us-core-observation-sexual-orientation') {
            if (isNew) {
                reset({ ...baseObservation, ...usCoreObservationSexualOrientationProfile });
            }
        } else if (observationProfile === 'us-core-smokingstatus') {
            if (isNew) {
                reset({ ...baseObservation, ...usCoreSmokingstatusProfile });
            }
        } else if (observationProfile === 'us-core-treatment-intervention-preference') {
            if (isNew) {
                reset({ ...baseObservation, ...usCoreTreatmentInterventionPreferenceProfile });
            }
        } else if (observationProfile === 'us-core-vital-signs') {
            if (isNew) {
                reset({ ...baseObservation, ...usCoreVitalSignsProfile });
            }
        } else if (observationProfile === 'pediatric-bmi-for-age') {
            if (isNew) {
                reset({ ...baseObservation, ...usCorePediatricMmiForAgeProfile });
            }
        } else if (observationProfile === 'pediatric-weight-for-height') {
            if (isNew) {
                reset({ ...baseObservation, ...pediatricWeightForHeightProfile });
            }
        } else if (observationProfile === 'us-core-blood-pressure') {
            if (isNew) {
                reset({ ...baseObservation, ...usCoreBloodPressureProfile });
            }
        } else if (observationProfile === 'us-core-bmi') {
            if (isNew) {
                reset({ ...baseObservation, ...usCoreBmiProfile });
            }
        } else if (observationProfile === 'us-core-body-height') {
            if (isNew) {
                reset({ ...baseObservation, ...usCoreBodyHeightProfile });
            }
        } else if (observationProfile === 'us-core-body-temperature') {
            if (isNew) {
                reset({ ...baseObservation, ...usCoreBodyTemperatureProfile });
            }
        } else if (observationProfile === 'us-core-body-weight') {
            if (isNew) {
                reset({ ...baseObservation, ...usCoreBodyWeightProfile });
            }
        } else if (observationProfile === 'us-core-head-circumference') {
            if (isNew) {
                reset({ ...baseObservation, ...usCoreHeadCircumferenceProfile });
            }
        } else if (observationProfile === 'us-core-heart-rate') {
            if (isNew) {
                reset({ ...baseObservation, ...usCoreHeartRateProfile });
            }
        } else if (observationProfile === 'us-core-pulse-oximetry') {
            if (isNew) {
                reset({ ...baseObservation, ...usCorePulseOximetryProfile });
            }
        } else if (observationProfile === 'us-core-respiratory-rate') {
            if (isNew) {
                reset({ ...baseObservation, ...usCoreRespiratoryRateProfile });
            }
        } else if (observationProfile === 'head-occipital-frontal-circumference-percentile') {
            if (isNew) {
                reset({ ...baseObservation, ...headOccipitalFrontalCircumferencePercentileProfile });
            }
        }
    }, [observationProfile, reset]);

    const init = useCallback((observation: Observation) => {
        const formData = transformFromFhirObservation(observation);
        reset(formData);
        setObservationProfile(formData.observationProfileSlug);
    }, [transformFromFhirObservation, reset]);

    useFhirObservationTargetedBroadcast({
        observation,
        isOpen,
        onUpdate: init,
        onDelete: onClose
    });

    useEffect(() => {
        if (observation) {
            init(observation);
        }
    }, [observation, init]);

    const onSubmit = async (data: any) => {
        if (!patientState) {
            const errorMsg = 'Patient information is missing. Please try again.';
            setError(errorMsg);
            onError?.(errorMsg);
            return;
        }

        setSubmitting(true);
        setSuccess(undefined);
        setError(undefined);

        try {
            let result: Observation;

            if (isNew) {
                result = await createObservation(transformToFhirObservation(data, patientState, encounterState));
            } else {
                result = await updateObservation({
                    id: observation?.id,
                    ...transformToFhirObservation(data)
                // Every edit names the version it was made on. Today's callers open this modal only to create.
                }, observation?.meta?.versionId);
            }

            const successMsg = `Observation ${isNew ? 'created' : 'updated'} successfully.`;
            setSuccess(successMsg);
            onSuccess?.(result);

            setTimeout(() => {
                setSuccess(undefined);
                onClose();
            }, 1500);
        } catch (err: any) {
            console.error(`Error ${isNew ? 'creating' : 'updating'} observation:`, err);
            const errorMsg = describeWriteFailure(err, `Failed to ${isNew ? 'create' : 'update'} observation`);
            setError(errorMsg);
            onError?.(errorMsg);
        } finally {
            setSubmitting(false);
        }
    };

    if (!isOpen) return null;

    return (
        <Modal
            title={modalTitle}
            onRequestClose={onClose}
            size="large"
            style={{ maxWidth: '900px' }}
            headerActions={[
                <Flex justify="end">
                    <FlexItem>
                        <button
                            type="button"
                            className={`btn btn-green${submitting ? ' btn-busy' : ''}`}
                            onClick={handleSubmit(onSubmit, onInvalid)}
                            disabled={submitting || (isNew && !observationProfile)}
                        >
                            {isNew ? 'Create' : 'Update'}
                        </button>
                    </FlexItem>
                </Flex>
            ]}
        >
            <FormProvider {...methods}>
                <form>
                    {success && (
                        <DismissibleAlert status="success" onDismiss={() => setSuccess(undefined)} className="mb-4">
                            {success}
                        </DismissibleAlert>
                    )}

                    {error && (
                        <DismissibleAlert status="error" onDismiss={() => setError(undefined)} className="mb-4">
                            {error}
                        </DismissibleAlert>
                    )}

                    <div style={{ paddingBottom: 16 }}>
                        <FhirObservation isNew={isNew}
                                         observationProfile={observationProfile}
                                         onObservationProfileSelect={(profile: string) => setObservationProfile(profile)}
                                         elevated={false}
                                         disabled={submitting}
                                         enableInlineActions={false}/>
                    </div>
                </form>
            </FormProvider>
        </Modal>
    );
};
