import React, { useState, useEffect } from 'react';
import { TextareaControl } from "../ui/textarea-control";
import { Card, CardBody, CardHeader, CardDivider } from '../ui/wp-card';
import { Elevation } from '../ui/elevation';
import { InputControl } from '../ui/input-control';
import { Divider } from '../ui/divider';
import { DismissibleAlert } from '../ui/dismissible-alert';
import { Heading } from '../ui/heading';
import { Flex, FlexItem } from '../ui/flex';
import { Spacer } from '../ui/spacer';
import { TabPanel } from '../ui/tab-panel';
import { Controller, useFormContext, useFieldArray } from 'react-hook-form';
import {
    IValueSet,
    useAuthServiceContext,
    useValueSetServiceContext
} from '../../services';
import {
    FhirAge,
    FhirAnnotation,
    FhirCode,
    FhirCodeableConcept,
    FhirPeriod,
    FhirRange,
    FhirReference,
    FhirValueSetSearch,
    TypeSelector
} from '../../components';
import { PlusCircle, Trash2 } from 'lucide-react';
import { useFhirEncounters } from '../../hooks';

interface FhirAllergyIntoleranceProps {
    elevated?: boolean;
    disabled?: boolean;
    enableInlineActions?: boolean;
    isNew?: boolean;
}

export const FhirAllergyIntolerance: React.FC<FhirAllergyIntoleranceProps> = ({ elevated = true, disabled = false, enableInlineActions = true, isNew = false }) => {
    const { watch, control, setValue } = useFormContext();
    const { fetchValueSet, valueSetUrls } = useValueSetServiceContext();
    const { userRole, USER_ROLES } = useAuthServiceContext();
    const isPatientRole = [USER_ROLES.PATIENT, USER_ROLES.RELATED_PERSON].includes(userRole as string);

    useEffect(() => {
        if (!isPatientRole || !isNew) return;
        setValue('clinicalStatus', { system: 'http://terminology.hl7.org/CodeSystem/allergyintolerance-clinical', code: 'active', display: 'Active' });
        setValue('verificationStatus', { system: 'http://terminology.hl7.org/CodeSystem/allergyintolerance-verification', code: 'unconfirmed', display: 'Unconfirmed' });
    }, [isPatientRole, isNew, setValue]);

    const [loading, setLoading] = useState(false);

    // value sets
    const [allergyIntoleranceClinical, setAllergyIntoleranceClinical] = useState<IValueSet[]>([]);
    const [allergyIntoleranceVerification, setAllergyIntoleranceVerification] = useState<IValueSet[]>([]);
    const [allergyIntoleranceType, setAllergyIntoleranceType] = useState<IValueSet[]>([]);
    const [allergyIntoleranceCategory, setAllergyIntoleranceCategory] = useState<IValueSet[]>([]);
    const [allergyIntoleranceCriticality, setAllergyIntoleranceCriticality] = useState<IValueSet[]>([]);
    const [reactionEventSeverity, setReactionEventSeverity] = useState<IValueSet[]>([]);

    const spacerMargin = '24px';

    const { encountersList } = useFhirEncounters();

    const reactionFieldArray = useFieldArray({ control, name: 'reaction' });
    const onsetType = watch('onsetType');

    useEffect(() => {
        const loadValueSets = async () => {
            setLoading(true);
            try {
                const [
                    allergyIntoleranceClinicalValueSet,
                    allergyIntoleranceVerificationValueSet,
                    allergyIntoleranceTypeValueSet,
                    allergyIntoleranceCategoryValueSet,
                    allergyIntoleranceCriticalityValueSet,
                    reactionEventSeverityValueSet
                ] = await Promise.all([
                    fetchValueSet(valueSetUrls.allergyIntoleranceClinical),
                    fetchValueSet(valueSetUrls.allergyIntoleranceVerification),
                    fetchValueSet(valueSetUrls.allergyIntoleranceType),
                    fetchValueSet(valueSetUrls.allergyIntoleranceCategory),
                    fetchValueSet(valueSetUrls.allergyIntoleranceCriticality),
                    fetchValueSet(valueSetUrls.reactionEventSeverity)
                ]);

                setAllergyIntoleranceClinical(allergyIntoleranceClinicalValueSet);
                setAllergyIntoleranceVerification(allergyIntoleranceVerificationValueSet);
                setAllergyIntoleranceType(allergyIntoleranceTypeValueSet);
                setAllergyIntoleranceCategory(allergyIntoleranceCategoryValueSet);
                setAllergyIntoleranceCriticality(allergyIntoleranceCriticalityValueSet);
                setReactionEventSeverity(reactionEventSeverityValueSet);
            } catch (err) {
                console.error('Error loading value sets:', err);
            } finally {
                setLoading(false);
            }
        };

        loadValueSets();
    }, [fetchValueSet, valueSetUrls]);

    const canAddReaction = () => {
        return true;
    };

    const addReaction = () => {
        reactionFieldArray.append({
            substance: null,
            manifestation: [],
            description: '',
            onset: '',
            severity: '',
            exposureRoute: null,
            note: []
        });
    };

    const removeReaction = (index: number) => {
        reactionFieldArray.remove(index);
    };

    return (
        <Card style={elevated ? { boxShadow: 'none' } : {}}>
            {elevated && <Elevation value={5}/>}
            <CardHeader>
                <Heading level={5}>Details</Heading>
            </CardHeader>
            <CardBody>
                {/* code */}
                <FhirValueSetSearch label="Allergy or intolerance"
                                    context="code"
                                    valueSetUrl={valueSetUrls.usCoreAllergyIntoleranceCode}
                                    multiple={false}
                                    placeholder="Search for allergies or intolerances..."
                                    required={true}/>

                <Spacer margin={spacerMargin}/>

                {isPatientRole ? <p className="text-sm text-secondary">You are reporting an allergy or reaction for your care team to review.</p> : <>
                {/* clinicalStatus */}
                <FhirCodeableConcept label="Clinical Status"
                                     context="clinicalStatus"
                                     options={allergyIntoleranceClinical}
                                     disabled={disabled}
                                     loading={loading}
                                     required={true}/>

                <Spacer margin={spacerMargin}/>

                {/* verificationStatus */}
                <FhirCodeableConcept label="Verification Status"
                                     context="verificationStatus"
                                     options={allergyIntoleranceVerification}
                                     loading={loading}
                                     disabled={disabled}/>

                <Spacer margin={spacerMargin}/>

                </>}
                {/* type */}
                <FhirCode label="Type"
                          context="type"
                          options={allergyIntoleranceType}
                          loading={loading}
                          disabled={disabled}/>

                <Spacer margin={spacerMargin}/>

                {/* category */}
                <FhirCode label="Category"
                          context="category"
                          options={allergyIntoleranceCategory}
                          multiple={true}
                          loading={loading}
                          disabled={disabled}/>

                <Spacer margin={spacerMargin} />

                {/* criticality */}
                <FhirCode label="Risk of a serious reaction"
                          context="criticality"
                          options={allergyIntoleranceCriticality}
                          loading={loading}
                          disabled={disabled}/>

                <Spacer margin={spacerMargin} />

                {/* recordedDate */}
                <Controller key="recordedDate"
                            name="recordedDate"
                            control={control}
                            disabled={disabled}
                            render={({ field }) => (
                                <InputControl
                                              {...field}
                                              label="Date recorded"
                                              type="datetime-local"/>
                            )}/>

                <Spacer margin={spacerMargin}/>


                {/* lastOccurrence */}
                <Controller key="lastOccurrence"
                            name="lastOccurrence"
                            control={control}
                            disabled={disabled}
                            render={({ field }) => (
                                <InputControl
                                              {...field}
                                              label="Last reaction"
                                              type="datetime-local"/>
                            )}/>

                <Spacer margin={spacerMargin}/>

                {/* onsetType */}
                <TypeSelector label="When it was first noticed"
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
                                                      label="Date first noticed"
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
                        <FhirPeriod label="Date range"
                                    context="onsetPeriod"
                                    disabled={disabled}/>

                        <Spacer margin={spacerMargin}/>
                    </>
                )}

                {onsetType === 'range' && (
                    <>
                        {/* onsetRange */}
                        <FhirRange label="Age range"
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
                                                         label="In words"
                                                         placeholder="Describe when the condition began"
                                                         rows={3}/>
                                    )}/>

                        <Spacer margin={spacerMargin}/>
                    </>
                )}

                {/* encounter */}
                {!isPatientRole && <>
                    <FhirReference label="Visit"
                                   context="encounter"
                                   referenceType="Encounter"
                                   referenceList={encountersList}
                                   enableInlineActions={enableInlineActions}
                                   required={false}
                                   disabled={disabled}/>

                    <Spacer margin={spacerMargin}/>
                </>}
            </CardBody>
            <CardDivider/>
            <CardBody>
                <TabPanel initialTabName="reactions"
                          tabs={[
                              { name: 'reactions', title: 'Reactions' },
                              { name: 'notes', title: 'Notes' }
                          ]}>
                    {(tab) => {
                        // reactions
                        if (tab.name === 'reactions') {
                            return (
                                <div style={{ paddingTop: '16px' }}>
                                    <Spacer margin={spacerMargin}/>

                                    {reactionFieldArray.fields.length === 0 && (
                                        <>
                                            <Spacer margin="8"/>
                                            <Flex>
                                                <FlexItem>
                                                    <Heading level={4}>Reactions to this allergy or intolerance</Heading>
                                                </FlexItem>
                                                <FlexItem>
                                                    <button type="button"
                                                            className={`btn btn-blue-ghost${disabled ? ' btn-busy' : ''}`}
                                                            onClick={addReaction}
                                                            disabled={!canAddReaction() || disabled}>
                                                        <PlusCircle className="w-4 h-4" />
                                                        Add Reaction
                                                    </button>
                                                </FlexItem>
                                            </Flex>
                                            <Divider margin="2"/>
                                            <Spacer margin="8"/>

                                            <DismissibleAlert status="info">
                                                No reactions added yet.
                                            </DismissibleAlert>

                                            <Spacer margin={spacerMargin}/>
                                        </>
                                    )}

                                    {reactionFieldArray.fields.map((reaction, index) => (
                                        <React.Fragment key={reaction.id}>
                                            <Card>
                                                {reactionFieldArray.fields.length > 0 && (
                                                    <CardHeader>
                                                        <Flex align="center" justify="space-between">
                                                            <FlexItem>
                                                                <h4>Reaction {index + 1}</h4>
                                                            </FlexItem>
                                                            <FlexItem>
                                                                <button type="button"
                                                                        className="btn btn-red-ghost"
                                                                        title="Remove reaction"
                                                                        aria-label="Remove reaction"
                                                                        onClick={() => removeReaction(index)}
                                                                        disabled={disabled}>
                                                                    <Trash2 className="w-4 h-4" />
                                                                </button>
                                                            </FlexItem>
                                                        </Flex>
                                                    </CardHeader>
                                                )}

                                                <CardBody>
                                                    <Spacer margin={spacerMargin}/>

                                                    {/* substance */}
                                                    <FhirValueSetSearch label="Cause"
                                                                        context={`reaction.${index}.substance`}
                                                                        multiple={false}
                                                                        valueSetUrl={valueSetUrls.substanceCode}
                                                                        placeholder="Search for substances..."
                                                                        disabled={disabled}/>

                                                    <Spacer margin={spacerMargin}/>

                                                    {/* manifestation */}
                                                    <Heading level={5}>What happened</Heading>
                                                    <Divider margin="2"/>
                                                    <Spacer margin={spacerMargin}/>

                                                    {/* manifestation */}
                                                    <FhirValueSetSearch label='Symptoms'
                                                                        context={`reaction.${index}.manifestation`}
                                                                        valueSetUrl={valueSetUrls.clinicalFindings}
                                                                        placeholder="Search for symptoms..."
                                                                        multiple={true}
                                                                        required={true}
                                                                        disabled={disabled}/>

                                                    <Spacer margin={spacerMargin}/>

                                                    {/* description */}
                                                    <Controller key={`reaction.${index}.description`}
                                                                name={`reaction.${index}.description`}
                                                                control={control}
                                                                disabled={disabled}
                                                                render={({ field }) => (
                                                                    <TextareaControl
                                                                                     label="Description"
                                                                                     value={field.value || ''}
                                                                                     onChange={field.onChange}
                                                                                     placeholder="What happened, in your own words"
                                                                                     rows={3}/>
                                                                )}/>

                                                    <Spacer margin={spacerMargin}/>

                                                    {/* onset */}
                                                    <Controller key={`reaction.${index}.onset`}
                                                                name={`reaction.${index}.onset`}
                                                                control={control}
                                                                disabled={disabled}
                                                                render={({ field }) => (
                                                                    <InputControl
                                                                                  {...field}
                                                                                  label="When it happened"
                                                                                  type="datetime-local"/>
                                                                )}/>

                                                    <Spacer margin={spacerMargin}/>

                                                    {/* severity */}
                                                    <FhirCode label="Severity"
                                                              context={`reaction.${index}.severity`}
                                                              options={reactionEventSeverity}
                                                              loading={loading}
                                                              disabled={disabled}/>

                                                    <Spacer margin={spacerMargin}/>

                                                    {/* exposureRoute */}
                                                    <FhirValueSetSearch label="How it got into the body"
                                                                        context={`reaction.${index}.exposureRoute`}
                                                                        multiple={false}
                                                                        valueSetUrl={valueSetUrls.routeCodes}
                                                                        placeholder="For example, by mouth or on the skin"/>

                                                    <Spacer margin={spacerMargin}/>

                                                    {/* note */}
                                                    <FhirAnnotation label="Notes about this reaction"
                                                                    context={`reaction.${index}.note`}
                                                                    disabled={disabled}/>

                                                    <Spacer margin={spacerMargin}/>
                                                </CardBody>
                                            </Card>

                                            <Divider margin="8"/>
                                        </React.Fragment>
                                    ))}

                                    {reactionFieldArray.fields.length > 0 && (
                                        <Flex align="center" justify="center">
                                            <FlexItem>
                                                <button type="button"
                                                        className={`btn btn-blue-ghost${disabled ? ' btn-busy' : ''}`}
                                                        onClick={addReaction}
                                                        disabled={!canAddReaction() || disabled}>
                                                    <PlusCircle className="w-4 h-4" />
                                                    Add Reaction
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
        </Card>
    );
};
