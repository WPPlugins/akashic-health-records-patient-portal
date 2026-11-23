import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { useNavigate } from "react-router-dom";
import { Appointment, Patient, Task } from "fhir/r4";
import { ArrowLeft, LoaderCircle, Mail } from "lucide-react";
import { PatientMark } from "./PatientMark.tsx";
import PatientProfileCard, {
  getPatientSubline,
} from "../../../components/PatientProfileCard/PatientProfileCard";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "../../../components/ui/dialog.tsx";
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "../../../components/ui/tabs.tsx";
import { formatFhirHumanName } from "../../../utils/fhirHumanName.tsx";
import { onViewerChange, viewerEpoch } from "../../../utils/writeThroughHold";
import { useAuthServiceContext, useStaffPermissionServiceContext, usePatientServiceContext } from "../../../services";
import type { RegistrationReceipt } from "../../../services/registrationReceipt";
import { useTreatmentAgreements } from "./useTreatmentAgreements.ts";
import WorkspaceAppointments from "./WorkspaceAppointments.tsx";
import WorkspaceAppointmentDetail from "./WorkspaceAppointmentDetail.tsx";
import StaffRecordAppointmentActions from '../../../components/appointments/StaffRecordAppointmentActions';
import PatientTasks from "../PatientsPage/PatientPage/PatientTasks/PatientTasks.tsx";
import PatientQuestionnaireResponses from "../PatientsPage/PatientPage/PatientQuestionnaireResponses/PatientQuestionnaireResponses.tsx";
import { STAFF_INTAKE_FORMS_LABEL } from "../PatientsPage/PatientPage/staffChartSections";
import type { TaskAssignmentKind } from "../PatientsPage/PatientPage/PatientTasks/PatientTasks.tsx";
import {
  CustomTaskAssignmentModal,
  PacketAssignmentModal,
  QuestionnaireTaskAssignmentModal,
} from "../../../components";
import WorkspaceTaskDetail from "./WorkspaceTaskDetail.tsx";
import CoverageListPage from "../InsurancePage/CoverageListPage/CoverageListPage.tsx";
import PatientNotes from "../../../components/PatientNotes/PatientNotes.tsx";
import PatientInvoiceList from "../BillingPage/PatientInvoiceList.tsx";
import InvoiceDetail from "../BillingPage/InvoiceDetail.tsx";
import RecordAuthorizationDialog from "../../../components/RecordAuthorizationDialog/RecordAuthorizationDialog.tsx";
import { ORG_AGREEMENT_ORDER, PRACTICE_AGREEMENTS_LABEL } from "../../../components/OrgAgreements/orgAgreements";
import type { StaffPermissionSection } from "../../../utils/staffAccess";
import { RecordGuardianDialog } from "../RelatedPersonsPage/RecordGuardianDialog";
import { DeskRecordedGuardians } from "./DeskRecordedGuardians.tsx";
import { isMinorPatient } from "../../../utils/adolescentFeatureGate";
import { useAgreementReread } from "../../../hooks/useAgreementReread";
import { useRecordAccessStanding } from "../../../hooks/useRecordAccessStanding";
import "./ReceptionistPatientWorkspaceDialog.css";

// The seven sections, in order, for the desktop tabs and the phone select alike. Intake forms is
// intake paperwork rather than chart, and comes last so the six before it keep their places.
const PATIENT_SECTIONS = [
  { value: "profile", label: "Profile" },
  { value: "appointments", label: "Appointments" },
  { value: "tasks", label: "Tasks" },
  { value: "insurance", label: "Insurance" },
  { value: "invoices", label: "Invoices" },
  { value: "notes", label: "Internal Notes" },
  { value: "questionnaire-responses", label: STAFF_INTAKE_FORMS_LABEL },
] as const;

/** The server reads invoices for an Admin with billing view and refuses everyone else, the front desk included. */
export const mayOpenPatientInvoices = (
  activeWorkspace: string | undefined,
  canView: (section: StaffPermissionSection) => boolean,
): boolean =>
  activeWorkspace === "Admin" && canView("billing");

interface ReceptionistPatientWorkspaceDialogProps {
  open: boolean;
  patient?: Patient;
  registration?: RegistrationReceipt;
  loading: boolean;
  error?: string;
  onOpenChange: (open: boolean) => void;
  onBack?: () => void;
  /** What the footer's way out says, such as "Back to patients". No label and no detail open: no footer. */
  backLabel?: string;
  onPatientUpdated?: (patient: Patient) => void;
  /** The tab it opens on, such as "invoices" from checkout. Profile when absent. */
  initialTab?: string;
}

// The receptionist's all-in-one patient workspace: a sticky identity header (photo + name + age/sex/phone,
// kept across every tab) over Profile / Appointments / Tasks / Insurance. The tab bodies read patientState
// from CONTEXT - the parent sets it up front before opening. Replaces the heavy /dashboard/patients/:id page
// for the receptionist workspace. Built on ui/dialog + ui/tabs (portal-within-root, framework-agnostic).
export default function ReceptionistPatientWorkspaceDialog({
  open,
  patient,
  registration,
  loading,
  error,
  onOpenChange,
  onBack,
  backLabel,
  onPatientUpdated,
  initialTab,
}: ReceptionistPatientWorkspaceDialogProps) {
  const patientName = patient
    ? formatFhirHumanName(patient.name, { emptyText: "Patient" })
    : "Patient";
  const subline = patient ? getPatientSubline(patient) : "";
  // The patient may answer from their own portal while this is open; the rows read again while it is seen.
  const agreementReread = useAgreementReread(open && !!patient?.id);
  // The server refuses a task until all three agreements are answered, so the desk is told that before the form.
  const { wpOrganization } = useAuthServiceContext();
  const { agreements, recheck: recheckAgreements } = useTreatmentAgreements(patient?.id, wpOrganization.current?.id, open);
  const tasksWaitOnAgreements = agreements.state === "known" && !agreements.mayTreat;

  const { canManage, canView, activeWorkspace } = useStaffPermissionServiceContext();
  const { fetchPatient } = usePatientServiceContext();
  const navigate = useNavigate();

  // The chart's rule for a new message, read the same way: once the patient has withdrawn this practice's
  // authorization the server refuses a new conversation (AUTHORIZATION_WITHDRAWN), so Message is not offered here
  // as if it could start one, and says why in place. Earlier messages stay readable in Messages.
  const { standing } = useRecordAccessStanding({ patientId: patient?.id, practiceId: wpOrganization.current?.id, enabled: open && !!patient?.id });
  const messageWithdrawn = standing.kind === "withdrawn";
  // The same entry the rest of the product uses to open (or start) a patient's conversation.
  const messagePatient = () => {
    if (!patient?.id) return;
    onOpenChange(false);
    navigate("/dashboard/staff-messages", { state: { tab: "patients", openWith: patient.id } });
  };

  // THE SAME SHAPE THE CHART USES, applied rather than redesigned: the write reports back and the caller
  // refreshes the one fact it holds. Recording an authorization writes Patient.generalPractitioner
  // server-side, so the copy this dialog was handed is stale the instant the attest returns - and the
  // Care & identity row below is rendered from that copy.
  //
  // forceReload IS LOAD-BEARING. fetchPatient serves from patientList unless forced, so without it this
  // resolves to the same object and the refresh is inert while reading as correct.
  //
  // It reports through the EXISTING onPatientUpdated channel rather than a new prop, so both parents get
  // the fresh record without either of them changing.
  const refreshAfterAuthorization = useCallback(async () => {
    const id = patient?.id;
    if (!id || !onPatientUpdated) return;
    try {
      onPatientUpdated(await fetchPatient(id, false, undefined, true));
    } catch (err) {
      // The write succeeded and only the refresh failed. A stale row is the defect this fixes, but
      // claiming otherwise would be worse, so it stays quiet and the next open reads the truth.
      console.error("Failed to refresh the patient after recording authorization:", err);
    }
  }, [patient?.id, fetchPatient, onPatientUpdated]);
  const canManageBilling = canManage("billing");
  // A section that can only answer 403 is not offered.
  const sections = PATIENT_SECTIONS.filter((section) =>
    section.value !== "invoices" || mayOpenPatientInvoices(activeWorkspace, canView));

  const [strip, setStrip] = useState<HTMLDivElement | null>(null);
  const [sectionsFit, setSectionsFit] = useState(true);
  useLayoutEffect(() => {
    const list = strip?.querySelector<HTMLElement>('[role="tablist"]');
    if (!strip || !list) return undefined;
    const measure = () => setSectionsFit(list.scrollWidth <= strip.clientWidth);
    measure();
    if (typeof ResizeObserver === "undefined") return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(strip);
    observer.observe(list);
    return () => observer.disconnect();
  }, [strip, sections.length]);

  // Per-tab list<->detail stack (no nested router). Reset to the lists when the patient changes or the modal
  // (re)opens.
  const viewer = useSyncExternalStore(onViewerChange, viewerEpoch);
  const taskScope = open && patient?.id ? `${viewer}|${patient.id}|${activeWorkspace ?? ""}` : undefined;
  const taskScopeRef = useRef(taskScope);
  taskScopeRef.current = taskScope;
  const [taskSelection, setTaskSelection] = useState<{ scope: string; task: Task }>();
  const selectedTask = taskSelection?.scope === taskScope ? taskSelection?.task : undefined;
  useEffect(() => {
    setTaskSelection(current => current?.scope === taskScope ? current : undefined);
  }, [taskScope]);
  const openTask = (task: Task) => {
    if (taskScope && taskScopeRef.current === taskScope && viewer === viewerEpoch()) {
      setTaskSelection({ scope: taskScope, task });
    }
  };
  // Assigning is a third state on the Tasks tab, alongside list and detail. It is drilled in rather than
  // opened as a modal because the assignment forms are still WP-shaped and cannot portal inside this Dialog.
  const [assignmentKind, setAssignmentKind] = useState<TaskAssignmentKind | null>(
    null,
  );
  const [selectedAppointment, setSelectedAppointment] =
    useState<Appointment | null>(null);
  const [selectedInvoiceId, setSelectedInvoiceId] = useState<string | null>(
    null,
  );
  const [activeTab, setActiveTab] = useState("profile");
  const [guardiansRecorded, setGuardiansRecorded] = useState(0);
  useEffect(() => {
    setTaskSelection(undefined);
    setAssignmentKind(null);
    setSelectedAppointment(null);
    setSelectedInvoiceId(null);
    // Only a section it offers; otherwise the picker and the body would name different sections.
    setActiveTab(initialTab && sections.some((section) => section.value === initialTab) ? initialTab : "profile");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [patient?.id, open, initialTab]);

  // The footer Back is context-aware: if a detail is open on the current tab, it pops back to that tab's list;
  // otherwise it returns to what opened the quick view (search, an appointment) or closes it. One predictable
  // Back that always goes up exactly one step.
  const detailOpenOnActiveTab =
    (activeTab === "appointments" && Boolean(selectedAppointment)) ||
    (activeTab === "tasks" && Boolean(selectedTask || assignmentKind)) ||
    (activeTab === "invoices" && Boolean(selectedInvoiceId));

  const handleHeaderBack = () => {
    if (activeTab === "appointments" && selectedAppointment) {
      setSelectedAppointment(null);
      return;
    }
    if (activeTab === "tasks" && selectedTask) {
      setTaskSelection(undefined);
      return;
    }
    if (activeTab === "tasks" && assignmentKind) {
      setAssignmentKind(null);
      return;
    }
    if (activeTab === "invoices" && selectedInvoiceId) {
      setSelectedInvoiceId(null);
      return;
    }
    if (onBack) onBack();
    else onOpenChange(false);
  };
  const footerLabel = detailOpenOnActiveTab ? "Back" : backLabel;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="ahr-qv ahr-qv--workspace w-full">
        <DialogHeader className="ahr-qv__head">
          {patient && <PatientMark name={patientName} photo={patient.photo?.[0]} patientId={patient.id} />}
          <div className="ahr-qv__heading">
            <DialogTitle className="ahr-qv__title">{patientName}</DialogTitle>
            <DialogDescription className={subline ? "ak-card__description" : "sr-only"}>
              {/* Each part keeps to one line, so a phone wraps below the age as the deck draws it, never mid-number. */}
              {subline
                ? subline.split(" • ").map((part, index) => (
                    <Fragment key={index}>
                      {index > 0 && " • "}
                      <span className="whitespace-nowrap">{part}</span>
                    </Fragment>
                  ))
                : "Patient"}
            </DialogDescription>
            {patient?.id && messageWithdrawn && (
              <p id="ahr-qv-message-why" className="ahr-qv__note" data-testid="quick-view-message-why">
                New messages need the patient&apos;s current authorization.
              </p>
            )}
          </div>
          {patient?.id && (
            <button
              type="button"
              className="btn btn-blue-ghost-sm ahr-qv__message"
              onClick={messagePatient}
              disabled={messageWithdrawn}
              aria-describedby={messageWithdrawn ? "ahr-qv-message-why" : undefined}
            >
              <Mail aria-hidden="true" />
              Message
            </button>
          )}
        </DialogHeader>

        {patient?.id && !loading && !error && (
          <div className="px-4 pb-3">
            <StaffRecordAppointmentActions patientId={patient.id} onNavigate={() => onOpenChange(false)} />
          </div>
        )}

        {loading ? (
          <div className="ahr-qv__state">
            <LoaderCircle className="animate-spin" size={18} />
            Loading patient…
          </div>
        ) : error ? (
          <div className="ahr-qv__state ahr-qv__state--failed">{error}</div>
        ) : patient ? (
          <Tabs
            value={activeTab}
            onValueChange={setActiveTab}
            className="ahr-qv__tabs"
          >
            <div ref={setStrip} className="ahr-qv__strip ak-tabs-responsive" data-sections={sectionsFit ? "tabs" : "select"}>
              <TabsList variant="line">
                {sections.map((section) => (
                  <TabsTrigger key={section.value} value={section.value}>{section.label}</TabsTrigger>
                ))}
              </TabsList>
              {/* The same sections as one labelled select: below 640px, and wherever the tabs would clip. */}
              <label className="ak-tabs-mobile">
                Section
                <select
                  aria-label="Patient section"
                  value={activeTab}
                  onChange={(event) => setActiveTab(event.target.value)}
                >
                  {sections.map((section) => (
                    <option key={section.value} value={section.value}>{section.label}</option>
                  ))}
                </select>
              </label>
            </div>
            <div className="ahr-qv__body">
              <TabsContent value="profile" className="ahr-qv__profile">
                {/* THREE DOCUMENTS, ONE ROW EACH - the same bundle check-in shows, and for a harder
                    reason than consistency.

                    THIS IS THE ONLY CAPTURE A DESK CAN REACH BEFORE AN APPOINTMENT EXISTS. The booking
                    gate refuses a patient with nothing on record and tells the desk to sign the form in
                    the office and check them in - but check-in lives on an appointment, and the booking
                    that would create one has just been refused. The patient's own record is the way
                    through, and it was asking about ONE of the three.

                    ⇒ A desk that followed the instruction recorded the HIPAA Authorization, watched it
                    succeed, and hit the same refusal with nothing left to try. The gate is JOINT; one
                    attestation was never going to clear it. */}
                {patient.id && (
                  <div className="ahr-qv__agreements">
                    <h3 className="text-base font-semibold mb-2">{PRACTICE_AGREEMENTS_LABEL}</h3>
                    {ORG_AGREEMENT_ORDER.map((instrument) => (
                      <RecordAuthorizationDialog
                        key={instrument}
                        instrument={instrument}
                        whileReading="show"
                        reread={agreementReread}
                        patientId={patient.id as string}
                        patientName={patientName}
                        onRecorded={() => { void recheckAgreements(); void refreshAfterAuthorization(); }}
                      />
                    ))}
                  </div>
                )}
                {/* The in-person declaration, from the desk's own patient view rather than the clinical chart. */}
                {patient.id && isMinorPatient(patient) && (
                  <div className="mb-2 flex items-start justify-between gap-2">
                    <DeskRecordedGuardians patientId={patient.id} reread={guardiansRecorded} />
                    <RecordGuardianDialog
                      key={patient.id}
                      childPatientId={patient.id}
                      childName={[patient.name?.[0]?.given?.[0], patient.name?.[0]?.family].filter(Boolean).join(" ") || "this patient"}
                      onRecorded={() => setGuardiansRecorded((count) => count + 1)}
                    />
                  </div>
                )}
                <PatientProfileCard
                  patient={patient}
                  registration={registration}
                  showHeader={false}
                  editable
                  allowLanguageEdit={standing.kind === "current"}
                  onPatientUpdated={onPatientUpdated}
                />
              </TabsContent>
              <TabsContent value="appointments">
                {selectedAppointment ? (
                  <WorkspaceAppointmentDetail
                    appointment={selectedAppointment}
                    onNavigate={() => onOpenChange(false)}
                  />
                ) : (
                  <WorkspaceAppointments
                    onOpenAppointment={setSelectedAppointment}
                  />
                )}
              </TabsContent>
              <TabsContent value="tasks">
                {selectedTask ? (
                  <WorkspaceTaskDetail key={selectedTask.id} task={selectedTask} />
                ) : assignmentKind && tasksWaitOnAgreements ? (
                  <div className="ak-notice" role="status">
                    <div>
                      <p className="font-medium">{patient.name?.[0]?.given?.[0] || "This patient"} cannot be given tasks yet</p>
                      <p>
                        They need to answer the practice&apos;s three agreements first. They can answer them in their
                        portal, or you can record their answers on the Profile tab.
                      </p>
                      <div className="flex flex-wrap gap-2 mt-2">
                        <button type="button" className="btn btn-blue-sm" onClick={() => { setAssignmentKind(null); setActiveTab("profile"); }}>
                          Go to agreements
                        </button>
                        <button type="button" className="btn btn-blue-ghost-sm" onClick={() => setAssignmentKind(null)}>
                          Back
                        </button>
                      </div>
                    </div>
                  </div>
                ) : assignmentKind === "questionnaire" ? (
                  <QuestionnaireTaskAssignmentModal
                    isOpen
                    presentation="inline"
                    patient={patient}
                    formTitle="Assign Questionnaire"
                    formDescription="Once assigned, it shows in the patient's portal."
                    onClose={() => setAssignmentKind(null)}
                  />
                ) : assignmentKind === "packet" ? (
                  <PacketAssignmentModal
                    isOpen
                    presentation="inline"
                    patient={patient}
                    formTitle="Assign Packet"
                    formDescription="Once assigned, its forms show in the patient's portal."
                    onClose={() => setAssignmentKind(null)}
                  />
                ) : assignmentKind === "custom" ? (
                  <CustomTaskAssignmentModal
                    isOpen
                    presentation="inline"
                    patient={patient}
                    formTitle="Assign Custom Task"
                    formDescription="Once assigned, it shows in the patient's portal."
                    onClose={() => setAssignmentKind(null)}
                  />
                ) : (
                  <PatientTasks
                    embedded
                    onOpenTask={openTask}
                    onStartAssignment={setAssignmentKind}
                  />
                )}
              </TabsContent>
              <TabsContent value="insurance">
                {/* Add and edit open over the list, as they do for the patient. */}
                <CoverageListPage />
              </TabsContent>
              <TabsContent value="invoices">
                {selectedInvoiceId ? (
                  <InvoiceDetail
                    invoiceId={selectedInvoiceId}
                    canManage={canManageBilling}
                    onChanged={() => {}}
                    showInvoiceNumber
                  />
                ) : (
                  <PatientInvoiceList
                    canManage={canManageBilling}
                    onOpenInvoice={setSelectedInvoiceId}
                  />
                )}
              </TabsContent>
              <TabsContent value="notes">
                <PatientNotes key={patient.id} patientId={patient.id ?? ""} variant="desk" />
              </TabsContent>
              <TabsContent value="questionnaire-responses">
                {/* The same component the record uses, reading the same patient from context -
                    not a second list of the same answers. Its one navigating control, Edit, is
                    practitioner-only, so nothing here can walk a receptionist out of the dialog. */}
                <PatientQuestionnaireResponses />
              </TabsContent>
            </div>
          </Tabs>
        ) : (
          <div className="ahr-qv__state ahr-qv__state--failed">
            We could not load this patient profile.
          </div>
        )}

        {footerLabel && (
          <div className="ahr-qv__foot">
            <button type="button" className="btn btn-blue-ghost-sm" onClick={handleHeaderBack}>
              <ArrowLeft aria-hidden="true" />
              {footerLabel}
            </button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
