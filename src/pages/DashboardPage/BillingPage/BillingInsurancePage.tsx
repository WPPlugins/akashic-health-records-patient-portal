import { useSyncExternalStore } from 'react';
import type { Patient } from 'fhir/r4';
import { FormProvider, useForm, useWatch } from 'react-hook-form';
import { Navigate } from 'react-router-dom';
import AppSpinner from '../../../components/AppSpinner/AppSpinner';
import PatientSearch from '../../../components/PatientSearch/PatientSearch';
import { CoverageServiceProvider } from '../../../services/CoverageService';
import { useInvoiceServiceContext } from '../../../services/InvoiceService';
import { formatFhirHumanName } from '../../../utils/fhirHumanName';
import { invoiceCandidatePatient, invoicePatientLookupOf } from '../../../utils/invoicePatientSearch';
import { FHIR_ID } from '../../../utils/stediTestFixture';
import { onViewerChange, viewerEpoch } from '../../../utils/writeThroughHold';
import CoverageListPage from '../InsurancePage/CoverageListPage/CoverageListPage';
import { useBillingInsuranceAccess } from './useBillingInsuranceAccess';

function patientOptionLabel(patient: Patient) {
    const name = formatFhirHumanName(patient.name, { emptyText: 'Patient' });
    return patient.birthDate ? `${name} · ${patient.birthDate}` : name;
}

function BillingPatientInsurance({ organizationId }: { organizationId: string }) {
    const { findInvoicePatients } = useInvoiceServiceContext();
    const form = useForm<{ patient: Pick<Patient, 'resourceType' | 'id'> | null }>({ defaultValues: { patient: null } });
    const patient = useWatch({ control: form.control, name: 'patient' });
    const search = async (query: string) => {
        const term = query.trim();
        if (term.length < 2) return [];
        const candidates = await findInvoicePatients(invoicePatientLookupOf(term), organizationId);
        return candidates.filter(candidate => FHIR_ID.test(candidate.id)).map(invoiceCandidatePatient);
    };

    return (
        <div>
            <h1 className="ak-page-title">Insurance</h1>
            <div className="ak-page-body space-y-4">
                {patient?.id ? (
                    <>
                        <div className="flex flex-wrap items-center gap-3">
                            <h2 className="ak-section-title">{patientOptionLabel(patient)}</h2>
                            <button type="button" className="btn btn-blue-ghost-sm" onClick={() => form.setValue('patient', null)}>
                                Choose another patient
                            </button>
                        </div>
                        <CoverageServiceProvider key={patient.id} billingScope={{ patient, organizationId }}>
                            <CoverageListPage billingPatient={patient} />
                        </CoverageServiceProvider>
                    </>
                ) : (
                    <>
                        <p>Choose a patient to see their insurance plans and check coverage.</p>
                        <FormProvider {...form}>
                            <PatientSearch context="patient" placeholder="Search by name or date of birth"
                                search={search} getOptionLabel={patientOptionLabel} />
                        </FormProvider>
                    </>
                )}
            </div>
        </div>
    );
}

export default function BillingInsurancePage() {
    const { organizationId, loading } = useBillingInsuranceAccess();
    const viewer = useSyncExternalStore(onViewerChange, viewerEpoch, viewerEpoch);
    if (!organizationId) return loading ? <AppSpinner /> : <Navigate to="/dashboard/billing/overview" replace />;
    return <BillingPatientInsurance key={`${organizationId}|${viewer}`} organizationId={organizationId} />;
}
