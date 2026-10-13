import React, { useState, useEffect, useCallback } from 'react';
import { Flex, FlexItem } from '../components/ui/flex';
import { DismissibleAlert } from '../components/ui/dismissible-alert';
import { Modal } from '../components/ui/wp-modal-shim';
import { useForm, FormProvider } from 'react-hook-form';
import { PractitionerRole, Practitioner } from 'fhir/r4';
import {
    usePractitionerRoleServiceContext,
    useAuthServiceContext,
    usePractitionerServiceContext,
    useValueSetServiceContext
} from '../services';
import { FhirPractitionerRole } from '../components';
import { useFhirPractitionerRoleTargetedBroadcast } from '../hooks';
import { getAuthenticationGroupForWorkspace } from '../utils/staffRoleCatalog.ts';
import { describeWriteFailure } from '../utils/fetchFailureMessage';
import { invalidSubmitMessage } from '../utils/forms/invalidSubmitMessage';
import { defaultHoursRows } from '../utils/defaultHoursRows';

interface PractitionerRoleModalProps {
    isOpen: boolean;
    onClose: () => void;
    practitionerRole?: PractitionerRole;
    onSuccess?: (practitionerRole: PractitionerRole) => void;
    onError?: (error: string) => void;
    title?: string;
}

export const PractitionerRoleModal: React.FC<PractitionerRoleModalProps> = ({
                                                                                isOpen,
                                                                                onClose,
                                                                                practitionerRole,
                                                                                onSuccess,
                                                                                onError,
                                                                                title
                                                                            }) => {
    const { wpOrganization } = useAuthServiceContext();
    const { practitionerState, setPractitionerState, setPractitionersList } = usePractitionerServiceContext();
    const { daysOfWeek } = useValueSetServiceContext();
    const {
        transformToFhirPractitionerRole,
        transformFromFhirPractitionerRole,
        createPractitionerRole,
        updatePractitionerRole
    } = usePractitionerRoleServiceContext();

    const [submitting, setSubmitting] = useState(false);
    const [success, setSuccess] = useState<string | undefined>();
    const [error, setError] = useState<string | undefined>();

    const isNew = !practitionerRole;
    const modalTitle = title || `${isNew ? 'Create' : 'Edit'} Staff Role`;

    const methods = useForm({
        defaultValues: {
            role: '',
            active: true,
            organization: null,
            code: [],
            primaryOrganizationRole: '',
            leadershipDesignations: [],
            trainingLevel: null,
            specialty: [],
            extension: [],
            location: [],
            healthcareService: [],
            telecom: [],
            availabilityExceptions: '',
            availableTime: defaultHoursRows(daysOfWeek),
            notAvailable: []
        }
    });

    const { handleSubmit, reset } = methods;

    // A REFUSED CLICK SAYS SO WHERE IT HAPPENED. The button is in the modal header, above a form that
    // can be several screens tall, and react-hook-form reports each problem inline beside its field -
    // so somebody scrolled past the first card saw nothing change at all. This fills the error slot
    // this modal already has, at the top of the form, next to the button they pressed.
    const onInvalid = (errors: unknown) => setError(invalidSubmitMessage(errors));

    const init = useCallback((practitionerRole: PractitionerRole) => {
        reset(transformFromFhirPractitionerRole(practitionerRole));
    }, [transformFromFhirPractitionerRole, reset]);

    useFhirPractitionerRoleTargetedBroadcast({
        practitionerRole,
        isOpen,
        onUpdate: init,
        onDelete: onClose
    });

    useEffect(() => {
        if (practitionerRole) {
            init(practitionerRole);
        }
    }, [practitionerRole, init]);

    const onSubmit = async (data: any) => {
        if (!wpOrganization.current) {
            const errorMsg = 'Organization information is missing. Please try again.';
            setError(errorMsg);
            onError?.(errorMsg);
            return;
        }

        if (!practitionerState) {
            const errorMsg = 'Practitioner information is missing. Please try again.';
            setError(errorMsg);
            onError?.(errorMsg);
            return;
        }

        setSubmitting(true);
        setSuccess(undefined);
        setError(undefined);

        try {
            const { role, ...withoutUser } = data;
            let result: PractitionerRole;

            if (isNew) {
                result = await createPractitionerRole({
                    practitioner: practitionerState.practitioner as Practitioner,
                    practitionerRole: transformToFhirPractitionerRole({
                        ...withoutUser,
                        workspace: role,
                    }, wpOrganization.current, practitionerState.practitioner),
                    userGroup: getAuthenticationGroupForWorkspace(role)
                });

                setPractitionerState((prev) =>
                    prev ? {
                        practitioner: prev.practitioner,
                        roles: [...prev.roles, result]
                    } : prev
                );

                setPractitionersList(prev =>
                    prev.map(item =>
                        item.practitioner.id === practitionerState.practitioner.id
                            ? { ...item, roles: [...item.roles, result] }
                            : item
                    )
                );
            } else {
                result = await updatePractitionerRole({
                    id: practitionerRole?.id,
                    ...transformToFhirPractitionerRole({
                        ...withoutUser,
                        workspace: role,
                    }, wpOrganization.current, practitionerState.practitioner)
                });

                setPractitionerState((prev) =>
                    prev ? {
                        practitioner: prev.practitioner,
                        roles: prev.roles.map(p => p.id === result.id ? result : p)
                    } : prev
                );

                setPractitionersList(prev =>
                    prev.map(item =>
                        item.practitioner.id === practitionerState.practitioner.id
                            ? { ...item, roles: item.roles.map(p => p.id === result.id ? result : p) }
                            : item
                    )
                );
            }

            const successMsg = `Staff role ${isNew ? 'created' : 'updated'} successfully.`;
            setSuccess(successMsg);
            onSuccess?.(result);

            setTimeout(() => {
                setSuccess(undefined);
                onClose();
            }, 1500);
        } catch (err: any) {
            console.error(`Error ${isNew ? 'creating' : 'updating'} staff role:`, err);
            const errorMsg = describeWriteFailure(err, `Failed to ${isNew ? 'create' : 'update'} staff role`);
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
                            disabled={submitting}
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
                        <FhirPractitionerRole isNew={isNew}
                                              elevated={false}
                                              disabled={submitting}/>
                    </div>
                </form>
            </FormProvider>
        </Modal>
    );
};
