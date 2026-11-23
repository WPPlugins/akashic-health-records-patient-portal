import React, { useState, useEffect } from 'react';
import { TextareaControl } from "../ui/textarea-control";
import { Card, CardHeader, CardBody, CardDivider } from '../ui/wp-card';
import { Elevation } from '../ui/elevation';
import { InputControl } from '../ui/input-control';
import { Divider } from '../ui/divider';
import { DismissibleAlert } from '../ui/dismissible-alert';
import { Heading } from '../ui/heading';
import { Flex, FlexItem } from '../ui/flex';
import { Spacer } from '../ui/spacer';
import { TabPanel } from '../ui/tab-panel';
import { Disabled } from '../ui/disabled';
import { DropdownMenu, DropdownMenuItem } from '../ui/dropdown-menu';
import { useFormContext, Controller, useFieldArray } from 'react-hook-form';
import { IValueSet, useAppointmentServiceContext, useAuthServiceContext, useEncounterServiceContext, useLocationServiceContext, usePatientServiceContext, useValueSetServiceContext } from '../../services';
import {
    FhirAge,
    FhirAnnotation,
    FhirCodeableConcept,
    FhirPeriod,
    FhirRange,
    FhirReference,
    FhirReferenceCollection,
    FhirValueSetSearch,
    TypeSelector
} from '../../components';
import {
    useFhirClinicalImpressions,
    useFhirConditionBroadcast,
    useFhirConditions,
    useFhirEncounters,
    useFhirObservations
} from '../../hooks';
import { PlusCircle, Trash2 } from 'lucide-react';
import { ChartBar } from 'lucide-react';
import { Encounter, FhirResource, Organization } from 'fhir/r4';
import DiagnosisPicker from '../DiagnosisPicker/DiagnosisPicker';
import { billingPickerValue, ICD10_CM_SYSTEM, isVisitDiagnosisCategory, SNOMED_SYSTEM, VISIT_DIAGNOSIS_PROFILE, resolveVisitBillingEdition } from '../../utils/visitBillingDiagnosis';
import { useInsuranceBillingEntitlement } from '../../hooks/useInsuranceBillingEntitlement';
import { isSearchTruncated } from '../../utils/fetchAllPagesAsBundle';
import { isAsOfIncomplete, isServedAtCutoff } from '../../utils/searchTruncation';
import { mayMissRecentWrite } from '../../utils/recentWritesUnresolved';
import { plainConditionCategories } from '../../utils/conditionCategoryWords';
import { Button } from '../ui/button';
import './FhirCondition.css';

const StageAssessmentReferences: React.FC<{ index: number; disabled: boolean; enableInlineActions: boolean; }> = ({ index, disabled, enableInlineActions = true }) => {
    const { control } = useFormContext();
    const itemReferenceFieldArray = useFieldArray({ control, name: `stage.${index}.assessment` });

    const { observationsList } = useFhirObservations();
    const { clinicalImpressionsList } = useFhirClinicalImpressions();

    return (
        <FhirReferenceCollection label="Related assessment"
                                 references={itemReferenceFieldArray}
                                 context={`stage.${index}.assessment`}
                                 referenceTypes={[
                                     { name: 'Assessment', key: 'ClinicalImpression' },
                                     { name: 'Reading or result', key: 'Observation' }
                                 ]}
                                 getReferenceList={(referenceType: string): FhirResource[] => {
                                     switch (referenceType) {
                                         case 'ClinicalImpression':
                                             return clinicalImpressionsList;
                                         case 'Observation':
                                             return observationsList;
                                         default:
                                             return [];
                                     }
                                 }}
                                 required={false}
                                 disabled={disabled}
                                 multiple={true}
                                 enableInlineActions={enableInlineActions}/>
    );
};

interface FhirConditionProps {
    isNew: boolean;
    conditionProfile: string | undefined;
    onConditionProfileSelect: (conditionProfile: string) => void;
    elevated?: boolean;
    disabled?: boolean;
    enableInlineActions?: boolean;
    visitEncounter?: Encounter;
}

export const FhirCondition: React.FC<FhirConditionProps> = ({ conditionProfile, onConditionProfileSelect, isNew, elevated = true, disabled = false, enableInlineActions = true, visitEncounter }) => {
    const { control, watch } = useFormContext();
    const { fetchValueSet, valueSetUrls } = useValueSetServiceContext();
    const { userRole, USER_ROLES, currentUser, currentOrganization, actingAs } = useAuthServiceContext();
    const { encounterState, patientState } = usePatientServiceContext();
    const { readEncounter } = useEncounterServiceContext();
    const { fetchLocations } = useLocationServiceContext();
    const { fetchAppointment } = useAppointmentServiceContext();
    const [billingClock, setBillingClock] = useState<{
        visitKey: string;
        organization: Organization;
        edition?: string;
        unavailable?: boolean;
    }>();
    const isPatientRole = [USER_ROLES.PATIENT, USER_ROLES.RELATED_PERSON].includes(userRole as string);

    const [loading, setLoading] = useState(false);
    const [isCategoryMutable, setIsCategoryMutable] = useState<boolean>(false);
    const [categoryCodes, setCategoryCodes] = useState<IValueSet[]>([]);

    // value sets
    const [conditionClinical, setConditionClinical] = useState<IValueSet[]>([]);
    const [conditionVerStatus, setConditionVerStatus] = useState<IValueSet[]>([]);
    const [conditionCategory, setConditionCategory] = useState<IValueSet[]>([]);
    const [conditionSeverity, setConditionSeverity] = useState<IValueSet[]>([]);
    const [usCoreProblemOrHealthConcern, setUsCoreProblemOrHealthConcern] = useState<IValueSet[]>([]);

    const spacerMargin = '24px';

    useFhirConditions();
    useFhirConditionBroadcast();
    const { encountersList } = useFhirEncounters();

    const clinicalDiagnosis: IValueSet | null = watch('code');
    const category: IValueSet[] | undefined = watch('category');
    const encounterReference: string | undefined = watch('encounter')?.reference;
    const encounterId = /^Encounter\/([A-Za-z0-9.-]{1,64})$/.exec(encounterReference ?? '')?.[1];
    const billingEnabled = useInsuranceBillingEntitlement(currentOrganization?.id ?? null);
    const canEditVisitBilling = userRole === USER_ROLES.PRACTITIONER
        && currentUser?.fhir?.resourceType === 'Practitioner' && !actingAs && Boolean(currentOrganization?.id)
        && (conditionProfile === VISIT_DIAGNOSIS_PROFILE || category?.some(isVisitDiagnosisCategory))
        && clinicalDiagnosis?.system === SNOMED_SYSTEM && Boolean(clinicalDiagnosis.code);
    const recorded = billingPickerValue(watch('visitBillingCode'), clinicalDiagnosis?.code ?? '', encounterReference);
    const billingVisitId = billingEnabled && canEditVisitBilling && patientState?.id && encounterId !== '.' && encounterId !== '..'
        ? encounterId : undefined;
    const visitKey = billingVisitId ? JSON.stringify([
        billingVisitId, patientState?.id,
        visitEncounter?.id === billingVisitId ? visitEncounter?.meta?.versionId : undefined,
        encounterState?.id === billingVisitId ? encounterState?.meta?.versionId : undefined,
        encountersList.find(visit => visit.id === billingVisitId)?.meta?.versionId,
    ]) : undefined;
    const currentBillingClock = billingClock?.visitKey === visitKey && billingClock?.organization === currentOrganization ? billingClock : undefined;
    const billingEdition = currentBillingClock?.edition;

    useEffect(() => {
        if (!billingVisitId || !visitKey || !patientState?.id || !currentOrganization) return;
        let cancelled = false;
        const ignoreMissing = async <T,>(read: Promise<T>): Promise<T | undefined> => {
            try {
                return await read;
            } catch (error) {
                if ((error as { status?: number } | undefined)?.status === 404) return undefined;
                throw error;
            }
        };
        const resolveClock = async () => {
            const visit = await readEncounter(billingVisitId);
            if (visit?.resourceType !== 'Encounter' || visit.id !== billingVisitId
                || visit.subject?.reference !== 'Patient/' + patientState.id) throw new Error('Visit date unavailable');
            if (cancelled) return undefined;
            const readLocations = async (id?: string) => {
                const bundle = id ? await fetchLocations(currentOrganization, id) : await fetchLocations(currentOrganization);
                if (bundle.resourceType !== 'Bundle' || bundle.type !== 'searchset' || isSearchTruncated(bundle)
                    || isAsOfIncomplete(bundle) || isServedAtCutoff(bundle) || mayMissRecentWrite(bundle)
                    || bundle.link?.some(link => link.relation === 'next')) {
                    throw new Error('Practice Location list incomplete');
                }
                return (bundle.entry ?? []).map(({ resource }) => {
                    if (resource?.resourceType !== 'Location' || !resource.id) throw new Error('Practice Location list unreadable');
                    return resource;
                });
            };
            return resolveVisitBillingEdition(visit, currentOrganization,
                async id => (await readLocations(id)).find(location => location.id === id),
                id => ignoreMissing(fetchAppointment(id, true)),
                readLocations,
            );
        };
        void resolveClock().then(edition => {
            if (!cancelled) setBillingClock({ visitKey, organization: currentOrganization, edition });
        }).catch(() => {
            if (!cancelled) setBillingClock({ visitKey, organization: currentOrganization, unavailable: true });
        });
        return () => { cancelled = true; };
    }, [billingVisitId, visitKey, patientState?.id, currentOrganization, readEncounter, fetchLocations, fetchAppointment]);

    const onsetType = watch('onsetType');
    const abatementType = watch('abatementType');
    const stageFieldArray = useFieldArray({ control, name: 'stage' });
    const evidenceFieldArray = useFieldArray({ control, name: 'evidence' });

    useEffect(() => {
        const loadValueSets = async () => {
            setLoading(true);
            try {
                const [
                    conditionClinicalValueSet,
                    conditionVerStatusValueSet,
                    conditionSeverityValueSet,
                    conditionCategoryValueSet,
                    usCoreProblemOrHealthConcernValueSet
                ] = await Promise.all([
                    fetchValueSet(valueSetUrls.conditionClinical),
                    fetchValueSet(valueSetUrls.conditionVerStatus),
                    fetchValueSet(valueSetUrls.conditionSeverity),
                    fetchValueSet(valueSetUrls.conditionCategory),
                    fetchValueSet(valueSetUrls.usCoreProblemOrHealthConcern)
                ]);

                setConditionClinical(conditionClinicalValueSet);
                setConditionVerStatus(conditionVerStatusValueSet);
                setConditionSeverity(conditionSeverityValueSet);
                setConditionCategory(conditionCategoryValueSet);
                setUsCoreProblemOrHealthConcern(usCoreProblemOrHealthConcernValueSet);
            } catch (err) {
                console.error('Error loading value sets:', err);
            } finally {
                setLoading(false);
            }
        };

        loadValueSets();
    }, [fetchValueSet, valueSetUrls]);

    useEffect(() => {
        if (conditionProfile === 'us-core-condition-encounter-diagnosis') {
            setIsCategoryMutable(false);
            setCategoryCodes(plainConditionCategories(conditionCategory));
        } else if (conditionProfile === 'us-core-condition-problems-health-concerns') {
            setIsCategoryMutable(true);
            setCategoryCodes(plainConditionCategories(usCoreProblemOrHealthConcern));
        }
    }, [conditionProfile, conditionCategory, usCoreProblemOrHealthConcern]);

    const addStage = () => {
        stageFieldArray.append({
            type: null,
            summary: null,
            assessment: []
        });
    };

    const removeStage = (index: number) => {
        stageFieldArray.remove(index);
    };

    const addEvidence = () => {
        evidenceFieldArray.append({
            code: []
        });
    };

    const removeEvidence = (index: number) => {
        evidenceFieldArray.remove(index);
    };

    const getSelectedConditionProfile = () => {
        switch (conditionProfile) {
            case 'us-core-condition-encounter-diagnosis':
                return 'Diagnosis for this visit';
            case 'us-core-condition-problems-health-concerns':
                return 'Ongoing problem or health concern';
        }

        return '';
    };

    return (
        <Card style={elevated ? { boxShadow: 'none' } : {}}>
            {elevated && <Elevation value={5}/>}
            <CardHeader>
                <Flex wrap>
                    <FlexItem>
                        <Heading level={5}>
                            {conditionProfile ? getSelectedConditionProfile() : 'New diagnosis'}
                        </Heading>
                    </FlexItem>
                    <FlexItem>
                        {/* Radix closes the menu on select, so WP's manual onClose() is gone. */}
                        {isNew && (
                            <DropdownMenu icon={<ChartBar className="size-4" aria-hidden="true"/>}
                                          text="Condition type"
                                          label="Condition type">
                                <DropdownMenuItem
                                    onSelect={() => onConditionProfileSelect('us-core-condition-encounter-diagnosis')}>
                                    Diagnosis for this visit
                                </DropdownMenuItem>
                                <DropdownMenuItem
                                    onSelect={() => onConditionProfileSelect('us-core-condition-problems-health-concerns')}>
                                    Ongoing problem or health concern
                                </DropdownMenuItem>
                            </DropdownMenu>
                        )}
                    </FlexItem>
                </Flex>
            </CardHeader>
            {!conditionProfile && (
                <CardBody style={{ minHeight: 400 }}>
                    <Spacer margin={spacerMargin}/>

                    <DismissibleAlert status="info">
                        Choose a condition type.
                    </DismissibleAlert>

                    <Spacer margin={spacerMargin}/>
                </CardBody>
            )}

            {(isNew && conditionProfile || !isNew) && (
                <>
                    <CardBody>
                        {/* code */}
                        <FhirValueSetSearch label="Diagnosis or problem"
                                            context="code"
                                            valueSetUrl={valueSetUrls.conditionCode}
                                            placeholder="Search diagnoses..."
                                            required={true}
                                            multiple={false}
                                            disabled={disabled}/>

                        {canEditVisitBilling && clinicalDiagnosis && (billingEnabled || recorded) && (
                            <div className="mt-4 space-y-2">
                                <h3 className="text-sm font-medium">ICD-10-CM billing diagnosis (optional)</h3>
                                <Controller control={control} name="visitBillingCode" render={({ field }) => {
                                    const selection = billingEdition
                                        ? billingPickerValue(field.value, clinicalDiagnosis.code, encounterReference, billingEdition)
                                        : null;
                                    return <>
                                        {recorded && !selection && (
                                            <div className="space-y-2 text-sm">
                                                <p>{recorded.code} — {recorded.display}</p>
                                                {billingEdition && <p>Choose a code for ICD-10-CM FY{billingEdition} or clear this code.</p>}
                                                <Button type="button" variant="outline" disabled={disabled} onClick={() => field.onChange(null)}>
                                                    Clear billing code
                                                </Button>
                                            </div>
                                        )}
                                        {billingEnabled && (billingEdition ? (
                                            <DiagnosisPicker
                                                key={(encounterReference ?? '') + '|' + clinicalDiagnosis.code + '|' + billingEdition}
                                                value={selection}
                                                disabled={disabled}
                                                systemVersion={ICD10_CM_SYSTEM + '|' + billingEdition}
                                                onChange={diagnosis => field.onChange(diagnosis ? {
                                                    coding: { system: ICD10_CM_SYSTEM, code: diagnosis.code, display: diagnosis.display, version: billingEdition, userSelected: true },
                                                    diagnosisCode: clinicalDiagnosis.code,
                                                    encounter: encounterReference,
                                                } : null)}
                                            />
                                        ) : (
                                            <p className="text-sm text-muted-foreground">
                                                {billingVisitId && !currentBillingClock ? 'Checking the visit time zone…'
                                                    : currentBillingClock?.unavailable ? 'The visit time zone could not be confirmed. You can save the diagnosis without a billing code.'
                                                    : 'The visit needs a service date and a location or practice time zone to choose a billing code.'}
                                            </p>
                                        ))}
                                    </>;
                                }}/>
                            </div>
                        )}

                        <Spacer margin={spacerMargin}/>

                        <Disabled isDisabled={!isCategoryMutable}>
                            {/* category */}
                            <FhirCodeableConcept label={isCategoryMutable ? 'Kind of problem' : 'Kind of problem (set by your choice above)'}
                                                 context="category"
                                                 options={categoryCodes}
                                                 disabled={disabled}
                                                 loading={loading}
                                                 required={true}
                                                 multiple={true}
                                                 allowCustomTokens={false}/>
                        </Disabled>

                        <Spacer margin={spacerMargin}/>

                        {/* severity */}
                        <FhirCodeableConcept label="How severe"
                                             context="severity"
                                             options={conditionSeverity}
                                             loading={loading}
                                             disabled={disabled}/>

                        <Spacer margin={spacerMargin}/>

                        {/* clinicalStatus */}
                        <FhirCodeableConcept label="Clinical status"
                                             context="clinicalStatus"
                                             options={conditionClinical}
                                             loading={loading}
                                             disabled={disabled}/>

                        <Spacer margin={spacerMargin}/>

                        {/* verificationStatus */}
                        <FhirCodeableConcept label="Verification status"
                                             context="verificationStatus"
                                             options={conditionVerStatus}
                                             loading={loading}
                                             disabled={disabled}/>

                        <Spacer margin={spacerMargin}/>

                        {/* bodySite */}
                        <FhirValueSetSearch label="Body part, if relevant"
                                            context="bodySite"
                                            valueSetUrl={valueSetUrls.bodySite}
                                            placeholder="Search body parts..."
                                            multiple={true}
                                            disabled={disabled}/>

                        <Spacer margin={spacerMargin}/>

                        {/* encounter */}
                        {!isPatientRole && <>
                            <div className="ahr-condition-visit">
                                <FhirReference label="Visit"
                                               context="encounter"
                                               referenceType="Encounter"
                                               referenceList={encountersList}
                                               clearLabel={isNew && conditionProfile === 'us-core-condition-problems-health-concerns' ? 'No visit' : undefined}
                                               enableInlineActions={enableInlineActions}
                                               required={false}
                                               disabled={disabled}/>
                            </div>

                            <Spacer margin={spacerMargin}/>
                        </>}

                        {/* recordedDate */}
                        <Controller key="recordedDate"
                                    name="recordedDate"
                                    control={control}
                                    disabled={disabled}
                                    render={({ field }) => (
                                        <InputControl
                                                      {...field}
                                                      label="Date first recorded"
                                                      type="datetime-local"/>
                                    )}/>

                        <Spacer margin={spacerMargin}/>

                        <Heading level={5}>When did the condition begin?</Heading>
                        <Divider margin="2"/>
                        <Spacer margin={spacerMargin}/>

                        {/* onsetType */}
                        <TypeSelector label="When it started"
                                      context="onsetType"
                                      options={[
                                          { name: 'Date', key: 'dateTime' },
                                          { name: 'Age', key: 'age' },
                                          { name: 'Date range', key: 'period' },
                                          { name: 'Age range', key: 'range' },
                                          { name: 'In words', key: 'string' }
                                      ]}
                                      required={false}
                                      disabled={disabled}/>

                        <Spacer margin={spacerMargin}/>

                        {onsetType === 'dateTime' && (
                            <>
                                {/* onsetDateTime */}
                                <Controller key="onsetDateTime"
                                            name="onsetDateTime"
                                            control={control}
                                            disabled={disabled}
                                            render={({ field }) => (
                                                <InputControl
                                                              {...field}
                                                              label="Start date"
                                                              type="datetime-local"/>
                                            )}/>

                                <Spacer margin={spacerMargin}/>
                            </>
                        )}

                        {onsetType === 'age' && (
                            <>
                                {/* onsetAge */}
                                <FhirAge context={`onsetAge`} disabled={disabled}/>

                                <Spacer margin={spacerMargin}/>
                            </>
                        )}

                        {onsetType === 'period' && (
                            <>
                                {/* onsetPeriod */}
                                <FhirPeriod label="Start date range"
                                            context="onsetPeriod"
                                            disabled={disabled}/>

                                <Spacer margin={spacerMargin}/>
                            </>
                        )}

                        {onsetType === 'range' && (
                            <>
                                {/* onsetRange */}
                                <FhirRange label="Age range when it started"
                                           context="onsetRange"
                                           disabled={disabled}/>

                                <Spacer margin={spacerMargin}/>
                            </>
                        )}

                        {onsetType === 'string' && (
                            <>
                                {/* onsetString */}
                                <Controller key="onsetString"
                                            name="onsetString"
                                            control={control}
                                            disabled={disabled}
                                            render={({ field }) => (
                                                <TextareaControl
                                                                 value={field.value}
                                                                 onChange={field.onChange}
                                                                 label="When it started, in words"
                                                                 placeholder="Describe when the condition began"
                                                                 rows={3}/>
                                            )}/>

                                <Spacer margin={spacerMargin}/>
                            </>
                        )}

                        <Heading level={5}>When did the condition resolve or go into remission?</Heading>
                        <Divider margin="2" />
                        <Spacer margin={spacerMargin}/>

                        {/* abatementType */}
                        <TypeSelector label="When it resolved or went into remission"
                                      context="abatementType"
                                      options={[
                                          { name: 'Date', key: 'dateTime' },
                                          { name: 'Age', key: 'age' },
                                          { name: 'Date range', key: 'period' },
                                          { name: 'Age range', key: 'range' },
                                          { name: 'In words', key: 'string' }
                                      ]}
                                      required={false}
                                      disabled={disabled}/>

                        <Spacer margin={spacerMargin}/>

                        {abatementType === 'dateTime' && (
                            <>
                                {/* abatementDateTime */}
                                <Controller key="abatementDateTime"
                                            name="abatementDateTime"
                                            control={control}
                                            disabled={disabled}
                                            render={({ field }) => (
                                                <InputControl
                                                              {...field}
                                                              label="Date resolved or in remission"
                                                              type="datetime-local"/>
                                            )}/>

                                <Spacer margin={spacerMargin}/>
                            </>
                        )}

                        {abatementType === 'age' && (
                            <>
                                {/* abatementAge */}
                                <FhirAge context={`abatementAge`} disabled={disabled}/>

                                <Spacer margin={spacerMargin}/>
                            </>
                        )}

                        {abatementType === 'period' && (
                            <>
                                {/* abatementPeriod */}
                                <FhirPeriod label="Date range resolved or in remission"
                                            context="abatementPeriod"
                                            disabled={disabled}/>

                                <Spacer margin={spacerMargin}/>
                            </>
                        )}

                        {abatementType === 'range' && (
                            <>
                                {/* abatementRange */}
                                <FhirRange label="Age range when resolved or in remission"
                                           context="abatementRange"
                                           disabled={disabled}/>

                                <Spacer margin={spacerMargin}/>
                            </>
                        )}

                        {abatementType === 'string' && (
                            <>
                                {/* abatementString */}
                                <Controller key="abatementString"
                                            name="abatementString"
                                            control={control}
                                            disabled={disabled}
                                            render={({ field }) => (
                                                <TextareaControl
                                                                 value={field.value}
                                                                 onChange={field.onChange}
                                                                 label="When it resolved or went into remission, in words"
                                                                 placeholder="Describe when the condition resolved or went into remission"
                                                                 rows={3}/>
                                            )}/>

                                <Spacer margin={spacerMargin}/>
                            </>
                        )}
                    </CardBody>
                    <CardDivider/>
                    <CardBody>
                        <Spacer margin={spacerMargin}/>

                        <TabPanel initialTabName="stages"
                                  tabs={[
                                      { name: 'stages', title: 'Stages' },
                                      { name: 'evidences', title: 'Evidences' },
                                      { name: 'notes', title: 'Notes' }
                                  ]}>
                            {(tab) => {
                                // stages
                                if (tab.name === 'stages') {
                                    return (
                                        <div style={{ paddingTop: '16px' }}>
                                            {stageFieldArray.fields.length === 0 && (
                                                <>
                                                    <Flex>
                                                        <FlexItem>
                                                            <Heading level={5}>Clinical stage or grade of a condition</Heading>
                                                        </FlexItem>
                                                        <FlexItem>
                                                            <button type="button"
                                                                    className={`btn btn-blue-ghost${disabled ? ' btn-busy' : ''}`}
                                                                    onClick={addStage}
                                                                    disabled={disabled}>
                                                                <PlusCircle className="w-4 h-4" />
                                                                Add Stage
                                                            </button>
                                                        </FlexItem>
                                                    </Flex>
                                                    <Divider margin="2"/>
                                                    <Spacer margin="8"/>
                                                    <DismissibleAlert status="info">
                                                        No stage added yet.
                                                    </DismissibleAlert>
                                                    <Spacer margin={spacerMargin}/>
                                                </>
                                            )}

                                            {stageFieldArray.fields.map((field, index) => (
                                                <React.Fragment key={field.id}>
                                                    <Card>
                                                        <CardHeader>
                                                            <Flex align="center" justify="space-between">
                                                                <FlexItem>
                                                                    <h4>Stage {index + 1}</h4>
                                                                </FlexItem>
                                                                <FlexItem>
                                                                    <button type="button"
                                                                            className="btn btn-red-ghost"
                                                                            title="Remove stage"
                                                                            aria-label="Remove stage"
                                                                            onClick={() => removeStage(index)}
                                                                            disabled={disabled}>
                                                                        <Trash2 className="w-4 h-4" />
                                                                    </button>
                                                                </FlexItem>
                                                            </Flex>
                                                        </CardHeader>
                                                        <CardBody>
                                                            <Spacer margin={spacerMargin}/>

                                                            {/* stage.type */}
                                                            <FhirValueSetSearch label="Staging system"
                                                                                context={`stage.${index}.type`}
                                                                                valueSetUrl={valueSetUrls.conditionStageType}
                                                                                multiple={false}
                                                                                placeholder="Search for stage types..."
                                                                                required={true}
                                                                                disabled={disabled}/>

                                                            <Spacer margin={spacerMargin}/>

                                                            {/* stage.summary */}
                                                            <FhirValueSetSearch label="Stage"
                                                                                context={`stage.${index}.summary`}
                                                                                valueSetUrl={valueSetUrls.conditionStage}
                                                                                multiple={false}
                                                                                placeholder="Search for stage summaries..."
                                                                                required={true}
                                                                                disabled={disabled}/>

                                                            <Spacer margin={spacerMargin}/>

                                                            {/* stage.assessment */}
                                                            <StageAssessmentReferences index={index}
                                                                                       disabled={disabled}
                                                                                       enableInlineActions={enableInlineActions}/>

                                                            <Spacer margin={spacerMargin}/>
                                                        </CardBody>
                                                    </Card>
                                                    <Spacer margin={spacerMargin} />
                                                </React.Fragment>
                                            ))}

                                            {stageFieldArray.fields.length > 0 && (
                                                <Flex justify="center">
                                                    <FlexItem>
                                                        <button type="button"
                                                                className={`btn btn-blue-ghost${disabled ? ' btn-busy' : ''}`}
                                                                onClick={addStage}
                                                                disabled={disabled}>
                                                            <PlusCircle className="w-4 h-4" />
                                                            Add Stage
                                                        </button>
                                                    </FlexItem>
                                                </Flex>
                                            )}
                                        </div>
                                    );
                                }

                                // evidences
                                if (tab.name === 'evidences') {
                                    return (
                                        <div style={{ paddingTop: '16px' }}>
                                            {evidenceFieldArray.fields.length === 0 && (
                                                <>
                                                    <Flex>
                                                        <FlexItem>
                                                            <Heading level={5}>Supporting evidence</Heading>
                                                        </FlexItem>
                                                        <FlexItem>
                                                            <button type="button"
                                                                    className={`btn btn-blue-ghost${disabled ? ' btn-busy' : ''}`}
                                                                    onClick={addEvidence}
                                                                    disabled={disabled}>
                                                                <PlusCircle className="w-4 h-4" />
                                                                Add Evidence
                                                            </button>
                                                        </FlexItem>
                                                    </Flex>
                                                    <Divider margin="2"/>
                                                    <Spacer margin="8"/>
                                                    <DismissibleAlert status="info">
                                                        No evidence added yet.
                                                    </DismissibleAlert>
                                                    <Spacer margin={spacerMargin}/>
                                                </>
                                            )}

                                            {evidenceFieldArray.fields.map((field, index) => (
                                                <React.Fragment key={field.id}>
                                                    <Card>
                                                        <CardHeader>
                                                            <Flex align="center" justify="space-between">
                                                                <FlexItem>
                                                                    <h4>Evidence {index + 1}</h4>
                                                                </FlexItem>
                                                                <FlexItem>
                                                                    <button type="button"
                                                                            className="btn btn-red-ghost"
                                                                            title="Remove evidence"
                                                                            aria-label="Remove evidence"
                                                                            onClick={() => removeEvidence(index)}
                                                                            disabled={disabled}>
                                                                        <Trash2 className="w-4 h-4" />
                                                                    </button>
                                                                </FlexItem>
                                                            </Flex>
                                                        </CardHeader>
                                                        <CardBody>
                                                            <Spacer margin={spacerMargin}/>

                                                            {/* evidence.code */}
                                                            <FhirValueSetSearch label="Symptom or sign"
                                                                                context={`evidence.${index}.code`}
                                                                                valueSetUrl={valueSetUrls.manifestationOrSymptom}
                                                                                multiple={true}
                                                                                placeholder="Search for symptoms..."
                                                                                required={false}
                                                                                disabled={disabled}/>

                                                            <Spacer margin={spacerMargin}/>
                                                        </CardBody>
                                                    </Card>

                                                    <Spacer margin={spacerMargin}/>
                                                </React.Fragment>
                                            ))}

                                            {evidenceFieldArray.fields.length > 0 && (
                                                <Flex justify="center">
                                                    <FlexItem>
                                                        <button type="button"
                                                                className={`btn btn-blue-ghost${disabled ? ' btn-busy' : ''}`}
                                                                onClick={addEvidence}
                                                                disabled={disabled}>
                                                            <PlusCircle className="w-4 h-4" />
                                                            Add Evidence
                                                        </button>
                                                    </FlexItem>
                                                </Flex>
                                            )}
                                        </div>
                                    );
                                }

                                // notes
                                if (tab.name === 'notes') {
                                    return (
                                        <div style={{ paddingTop: '16px' }}>
                                            <Spacer margin={spacerMargin}/>

                                            {/* note */}
                                            <FhirAnnotation label="Notes"
                                                            context={`note`}
                                                            disabled={disabled}/>

                                            <Spacer margin={spacerMargin}/>
                                        </div>
                                    );
                                }
                            }}
                        </TabPanel>
                    </CardBody>
                </>
            )}
        </Card>
    );
};

export default FhirCondition;
