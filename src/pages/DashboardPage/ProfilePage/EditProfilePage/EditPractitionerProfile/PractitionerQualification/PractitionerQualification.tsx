import { Card, CardBody, CardHeader } from '../../../../../../components/ui/wp-card';
import { Divider } from '../../../../../../components/ui/divider';
import { DismissibleAlert } from '../../../../../../components/ui/dismissible-alert';
import { Heading } from '../../../../../../components/ui/heading';
import { Flex, FlexItem } from '../../../../../../components/ui/flex';
import { Spacer } from '../../../../../../components/ui/spacer';
import { PlusCircle, Trash2 } from 'lucide-react';
import { useFormContext, useFieldArray } from 'react-hook-form';
import { FhirCodeableConcept, FhirIdentifier, FhirPeriod } from '../../../../../../components';

interface FHIRQualificationProps {
    qualifications: any;
    options: any[];
    disabled?: boolean;
}

const PractitionerQualification = ({ qualifications, options, disabled = false }: FHIRQualificationProps) => {
    const { control, getValues } = useFormContext();
    const spacerMargin = '24px';

    const addQualification = () => {
        if (canAddQualification()) {
            qualifications.append({ identifier: [], code: null });
        }
    };

    const removeQualification = (index: number) => {
        qualifications.remove(index);
    };

    const canAddQualification = (): boolean => {
        if (qualifications.fields.length === 0) {
            return true;
        }
        const lastQualificationIndex = qualifications.fields.length - 1;
        const lastCode = getValues(`qualification.${lastQualificationIndex}.code`);
        return lastCode && lastCode.system && lastCode.code;
    };

    return (
        <>
            {qualifications.fields.length === 0 && (
                <>
                    <Spacer margin="8" />
                    <Flex>
                        <FlexItem>
                            <Heading level={4}>Qualifications</Heading>
                        </FlexItem>
                        <FlexItem>
                            <button
                                type="button"
                                className={`btn btn-blue-ghost${disabled ? ' btn-busy' : ''}`}
                                onClick={addQualification}
                                disabled={!canAddQualification() || disabled}
                            >
                                <PlusCircle />
                                Add Qualification
                            </button>
                        </FlexItem>
                    </Flex>
                    <Divider margin="2" />
                    <Spacer margin="8" />

                    <DismissibleAlert status="info">
                        No qualifications added yet.
                    </DismissibleAlert>
                </>
            )}

            {qualifications.fields.map((qualification: any, qualificationIndex: number) => {
                return (
                    <>
                        <Card key={qualification.id}>
                            {qualifications.fields.length > 0 && (
                                <CardHeader>
                                    <Flex align="center" justify="space-between">
                                        <FlexItem>
                                            <h4>Qualification {qualificationIndex + 1}</h4>
                                        </FlexItem>
                                        <FlexItem>
                                            <button
                                                type="button"
                                                className="btn btn-red-ghost"
                                                title="Remove qualification"
                                                aria-label="Remove qualification"
                                                onClick={() => removeQualification(qualificationIndex)}
                                                disabled={disabled}
                                            >
                                                <Trash2 />
                                            </button>
                                        </FlexItem>
                                    </Flex>
                                </CardHeader>
                            )}
                            <CardBody>
                                {/* Qualification */}
                                <FhirCodeableConcept label="Qualification"
                                                     context={`qualification.${qualificationIndex}.code`}
                                                     options={options}
                                                     combobox={true}
                                                     disabled={disabled}/>

                                <Spacer margin={spacerMargin}/>

                                {/* period */}
                                <FhirPeriod label="Period during which the qualification is valid"
                                            context={`qualification.${qualificationIndex}.period`}
                                            disabled={disabled}/>

                                <Spacer margin={spacerMargin}/>

                                <QualificationIdentifiers index={qualificationIndex}
                                                          control={control}
                                                          disabled={disabled}/>

                                <Spacer margin={spacerMargin}/>
                            </CardBody>
                        </Card>
                        <Divider margin="8"/>
                        {qualificationIndex === qualifications.fields.length - 1 && (
                            <Flex align="center" justify="center">
                                <FlexItem>
                                    <button
                                        type="button"
                                        className={`btn btn-blue-ghost${disabled ? ' btn-busy' : ''}`}
                                        onClick={addQualification}
                                        disabled={!canAddQualification() || disabled}
                                    >
                                        <PlusCircle />
                                        Add Qualification
                                    </button>
                                </FlexItem>
                            </Flex>
                        )}
                    </>
                );
            })}
        </>
    );
};

const QualificationIdentifiers = ({ index, control, disabled }) => {
    const identifiers = useFieldArray({
        control,
        name: `qualification.${index}.identifier`
    });

    return (
        <FhirIdentifier label="Qualification Identifiers"
                        identifiers={identifiers}
                        context={`qualification.${index}.identifier`}
                        disabled={disabled}/>
    );
};

export default PractitionerQualification;
