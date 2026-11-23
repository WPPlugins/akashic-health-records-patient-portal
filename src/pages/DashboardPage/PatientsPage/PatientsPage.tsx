import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Patient } from 'fhir/r4';
import { Paginator, FhirPatientDisplay } from '../../../components';
import PresenceDot from '../../../components/PresenceDot/PresenceDot';
import { FhirHumanNameDisplay, formatFhirHumanName } from '../../../utils/fhirHumanName.tsx';
import { Plus, Zap } from 'lucide-react';
import { useAuthServiceContext, usePatientServiceContext, useSurfaceExpectedPatient } from '../../../services';
import FrontDeskPatientQuickView from '../ReceptionistHomePage/FrontDeskPatientQuickView.tsx';
import ReceptionistRegisterPatientDialog from '../ReceptionistHomePage/ReceptionistRegisterPatientDialog.tsx';
import { useCapabilityServiceContext } from '../../../services/CapabilityService.tsx';
import { frontDeskActionGrants } from '../../../components/PortalFrameHeader/frontDeskHeaderAction';
import { PatientMark } from '../ReceptionistHomePage/PatientMark.tsx';
import { patientRowSummary } from './patientRowSummary';
import { firstUsablePatientContact, patientContactDetailsFallback } from '../../../utils/patientContactCopy';
import type { RegistrationReceipt } from '../../../services/registrationReceipt';
import { onViewerChange, viewerEpoch } from '../../../utils/writeThroughHold';
import './PatientsPage.css';

const PatientsPage = () => {
    const navigate = useNavigate();
    const { userRole, USER_ROLES } = useAuthServiceContext();
    const { fetchPatient, fetchPatientsMatching, setPatientState } = usePatientServiceContext();
    // - declares AND releases on unmount; see the hook.
    const declareExpectedPatient = useSurfaceExpectedPatient();
    const [selectedPatient, setSelectedPatient] = useState<Patient | null>(null);
    const [showDisplayModal, setShowDisplayModal] = useState<boolean>(false);

    const isReceptionist = userRole === USER_ROLES.RECEPTIONIST;
    const { mayCall } = useCapabilityServiceContext();
    // Add is the header's Register, offered where Register is.
    const mayRegister = frontDeskActionGrants({ isPatientViewer: false, closedToStaff: false, isReceptionist, deskWorkspace: true, mayCall }).register;
    const [registerOpen, setRegisterOpen] = useState(false);
    // The receptionist's quick view is keyed by the patient it was opened for.
    const [quickView, setQuickView] = useState<{ patientId: string; registration?: RegistrationReceipt }>();
    const selectedPatientId = selectedPatient?.id;

    useEffect(() => {
        if (!selectedPatientId) return;
        const controller = new AbortController();
        const viewer = viewerEpoch();
        const unsubscribe = onViewerChange(() => {
            controller.abort();
            setSelectedPatient(null);
            setShowDisplayModal(false);
        });
        void fetchPatient(selectedPatientId, false, undefined, true, {
            signal: controller.signal,
            admit: () => controller.signal.throwIfAborted(),
        })
            .then(patient => {
                if (!controller.signal.aborted && viewer === viewerEpoch() && patient?.id === selectedPatientId) {
                    setSelectedPatient(current => current?.id === selectedPatientId ? patient : current);
                }
            })
            .catch(() => {
                // The list row can still be shown; its account status stays unavailable.
            });
        return () => {
            controller.abort();
            unsubscribe();
        };
    }, [selectedPatientId, fetchPatient]);

    useEffect(() => {
        if (userRole && ![USER_ROLES.PRACTITIONER, USER_ROLES.RECEPTIONIST].includes(userRole as string)) {
            navigate('/');
        }
    }, [userRole]);

    const viewPatient = (patient: Patient, registration?: RegistrationReceipt) => {
        if (!patient.id) return;
        if (isReceptionist) {
            setQuickView({ patientId: patient.id, registration });
            return;
        }
        declareExpectedPatient(patient.id);
        setPatientState(undefined);
        navigate(patient.id, { relative: 'route' });
    };

    // Receptionist: "Quick View" also opens the workspace (retires the legacy FhirPatientDisplay for them).
    // Practitioner: unchanged legacy read-only display modal.
    const quickViewPatient = (event: React.MouseEvent, patient: Patient) => {
        event.stopPropagation();
        if (isReceptionist) {
            viewPatient(patient);
            return;
        }
        setSelectedPatient(patient);
        setShowDisplayModal(true);
    };

    // Registration opens in place: a chart address named "new" is read by the desk as a patient id.
    const addPatient = () => setRegisterOpen(true);

    const renderList = (patients: Patient[]) => (
        <ul className="ahr-patients__rows">
            {patients.map((patient: Patient) => {
                const birthDate = patient.birthDate ? new Date(patient.birthDate) : null;
                const age = birthDate ? Math.floor((Date.now() - birthDate.getTime()) / (365.25 * 24 * 60 * 60 * 1000)) : null;
                const phone = firstUsablePatientContact(patient, 'phone');
                const email = firstUsablePatientContact(patient, 'email');
                const gender = patient.gender ? patient.gender.charAt(0).toUpperCase() + patient.gender.slice(1) : '';

                return (
                    // The row and its Quick View are sibling buttons: a button inside a button is invalid
                    // and leaves the inner one unreachable by keyboard.
                    <li key={patient.id} className="ahr-patients__row">
                        <button
                            type="button"
                            className="ahr-patients__open"
                            onClick={() => viewPatient(patient)}
                        >
                            <PatientMark name={formatFhirHumanName(patient.name) || '?'} photo={patient.photo?.[0]} patientId={patient.id} />
                            {/* Block spans: a button may only hold phrasing content, and the two lines must stack. */}
                            <span className="ahr-patients__who">
                                <span className="ahr-patients__name">
                                    {patient.id && <PresenceDot reference={`Patient/${patient.id}`} className="mr-1.5 align-middle" />}
                                    <FhirHumanNameDisplay name={patient.name} />
                                </span>
                                <span className="ahr-patients__sum">
                                    {/* The joining lives in `patientRowSummary` so it can be tested. */}
                                    {patientRowSummary(age, gender, phone, email, patientContactDetailsFallback(patient))}
                                </span>
                            </span>
                        </button>
                        <button
                            type="button"
                            className="btn btn-blue-ghost-sm ahr-patients__quick"
                            aria-label="Quick View"
                            title="Quick View"
                            onClick={(event: React.MouseEvent) => quickViewPatient(event, patient)}
                        >
                            <Zap aria-hidden="true" />
                            <span>Quick View</span>
                        </button>
                    </li>
                );
            })}
        </ul>
    );

    return (
        <div className="ahr-patients">
            <div className="ahr-patients__head">
                <h1 className="ahr-view-title">Patients</h1>

                    {/* Card 329 — the way in for a practice arriving with an existing patient list.
                        ⭐ Ghost, not blue: adding one patient is the everyday action and importing is
                        the once-per-practice one, so the colour has to say which is which. */}
                <button
                    type="button"
                    className="btn btn-blue-ghost-sm ahr-patients__import"
                    onClick={() => navigate('import', { relative: 'route' })}
                >
                    Import
                </button>
                {mayRegister && (
                    <button
                        type="button"
                        className="btn btn-blue-sm ahr-patients__add"
                        onClick={addPatient}
                    >
                        <Plus aria-hidden="true" />
                        Add
                    </button>
                )}
            </div>

            {/* Name, phone or date of birth, as the header search reads them. */}
            <Paginator
                fetchFunction={fetchPatientsMatching}
                config={{ pageSize: 10 }}
                context="patients"
                searchPlaceholder="Search…"
                className="ahr-patients__list"
                /* THE SUBJECT IS NAMED HERE BECAUSE THIS IS THE ONLY PLACE THAT KNOWS IT, and the
                   voice is the one the staff directory refusal already established: name what is
                   denied, say it is the ROLE rather than the reader, and end with the way out.
                   It says nothing about WHY the role lacks it - a bare 403 cannot tell a
                   permission profile from a workspace, and guessing would send somebody to argue
                   about a setting they were never using. */
                deniedMessage={(
                    <>
                        <strong>You do not have access to this practice&apos;s patient list.</strong>{' '}
                        Your role does not include reading patient records, so the list cannot be
                        shown. That is a refusal rather than a loading problem, so trying again will
                        not change it. Ask an administrator if you need it.
                    </>
                )}
            >
                {(patients) => renderList(patients)}
            </Paginator>

            {selectedPatient && (
                <FhirPatientDisplay patient={selectedPatient}
                                    showPortalAccountStatus={userRole === USER_ROLES.PRACTITIONER}
                                    isOpen={showDisplayModal}
                                    onClose={() => {
                                        setShowDisplayModal(false);
                                        setSelectedPatient(null);
                                    }}/>
            )}

            {registerOpen && (
                <ReceptionistRegisterPatientDialog
                    open={registerOpen}
                    onOpenChange={setRegisterOpen}
                    onRegistered={(patient, registration) => {
                        setRegisterOpen(false);
                        if (patient.id) viewPatient(patient, registration);
                    }}
                />
            )}

            {isReceptionist && quickView && (
                <FrontDeskPatientQuickView
                    key={quickView.patientId}
                    patientId={quickView.patientId}
                    registration={quickView.registration}
                    onClose={() => setQuickView(undefined)}
                    backLabel="Back to patients"
                />
            )}
        </div>
    );
};

export default PatientsPage;
