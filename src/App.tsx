import { deferredView } from "./components/DeferredView/DeferredView";
﻿import React, { ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { Spinner } from "./components/ui/spinner";
import { PortalDeparturePage } from './components/PortalDeparture/PortalDeparturePage';
import { usePendingPracticeLogo } from "./hooks/usePendingPracticeLogo";
import { notifyPractitionerRolesChanged } from "./utils/practitionerRolesChanged";
import { StaffInvitationUpdates } from "./components/StaffInvitations/StaffInvitationUpdates";
import { JoinAccessNotice, SettingUpAccess } from "./components/JoiningPractice/JoiningPractice";
import { sessionGateFor } from "./utils/sessionGate";
import { foundingAdminCreated } from "./utils/foundingAdminHandoff";
import { SandboxDisabledRoute } from "./components/SandboxMode/SandboxDisabled";
import SubscriptionWarningBanner from "./components/SubscriptionWarningBanner/SubscriptionWarningBanner.tsx";
import { StalledSession, useHasStalled } from "./components/StalledSession/StalledSession";
import { DismissibleAlert } from './components/ui/dismissible-alert';
import {
  HashRouter as Router,
  Routes,
  Route,
  Navigate,
  Outlet,
  useParams,
  useLocation,
} from "react-router-dom";
import { RedirectToSignIn, signInReturnPath } from "./components/SignInReturn/signInReturn.tsx";
import { captureConnectionReturn } from "./utils/connectionReturn";
import { Bundle, Coding, Organization } from "fhir/r4";

// services
import {
  CommunicationServiceProvider,
  LocationServiceProvider,
  useAuthServiceContext,
  PatientServiceProvider,
  PractitionerServiceProvider,
  RelatedPersonServiceProvider,
  DuplicateMatchServiceProvider,
  CareViewAnchorServiceProvider,
  QuestionnaireServiceProvider,
  PublicFormServiceProvider,
  ActivityDefinitionServiceProvider,
  HealthcareServiceServiceProvider,
  WebSocketServiceProvider,
  FamilyMemberHistoryServiceProvider,
  useOrganizationServiceContext,
  AuthServiceProvider,
  ValueSetServiceProvider,
  FhirServiceProvider,
  OrganizationServiceProvider,
  useFhirServiceContext,
  AuditEventServiceProvider,
  ConsentServiceProvider,
  AllergyIntoleranceServiceProvider,
  ProcedureServiceProvider,
  FlagServiceProvider,
  ConditionServiceProvider,
  DeviceUseStatementServiceProvider,
  ObservationServiceProvider,
  ImmunizationServiceProvider,
  MedicationStatementServiceProvider,
  MedicationServiceProvider,
  CarePlanServiceProvider,
  CareTeamServiceProvider,
  DiagnosticReportServiceProvider,
  ImmunizationEvaluationServiceProvider,
  ImmunizationRecommendationServiceProvider,
  GoalServiceProvider,
  NutritionOrderServiceProvider,
  RiskAssessmentServiceProvider,
  VisionPrescriptionServiceProvider,
  AdverseEventServiceProvider,
  ClinicalImpressionServiceProvider,
  DetectedIssueServiceProvider,
  MediaServiceProvider,
  ImagingStudyServiceProvider,
  MedicationRequestServiceProvider,
  MedicationAdministrationServiceProvider,
  MedicationDispenseServiceProvider,
  EncounterServiceProvider,
  EpisodeOfCareServiceProvider,
  DeviceServiceProvider,
  DeviceRequestServiceProvider,
  AppointmentServiceProvider,
  QuestionnaireResponseServiceProvider,
  ScheduleServiceProvider,
  PractitionerRoleServiceProvider,
  TaskServiceProvider,
  PaginatorServiceProvider,
  DocumentReferenceServiceProvider,
  useWebSocketServiceContext,
  ConfigServiceProvider,
  BodyStructureServiceProvider,
  ListServiceProvider,
  StaffPermissionServiceProvider,
  useStaffPermissionServiceContext,
  CoverageServiceProvider,
  OrgNoteServiceProvider,
  InvoiceServiceProvider,
  PaymentServiceProvider,
  ChargeItemDefinitionServiceProvider,
  usePatientServiceContext,
  CollaborationTeamServiceProvider,
  ProofingServiceProvider,
  OrgAuthorizationServiceProvider,
  ScribeServiceProvider,
  EncounterNoteDraftProvider,
  PatientNoteDraftProvider,
  RecordProposalProvider,
  FrequentRecordItemsProvider,
} from "./services";
import { FormSubmissionNotificationProvider } from "./services/FormSubmissionNotificationService.tsx";
import { PresenceServiceProvider } from './services/PresenceService';
import { AppVideoServiceProvider, useOptionalVideoServiceContext } from './services/VideoService';
import {
  IdleTimeoutProvider,
  HoldIdleWhileOnACall,
} from './services/IdleTimeoutService';
import { recordSessionEnd } from './services/sessionEndReason';
import SessionEndedOverlay from './components/SessionEndedOverlay/SessionEndedOverlay';
import { BillingExportServiceProvider } from "./services/BillingExportService.tsx";
import { CampaignServiceProvider } from "./services/CampaignService.tsx";
const CampaignsPage = deferredView(() => import("./pages/DashboardPage/CampaignsPage/CampaignsPage.tsx"));
const CampaignComposer = deferredView(() => import("./pages/DashboardPage/CampaignsPage/CampaignComposer.tsx"));

// pages
import LoginPage from "./pages/LoginPage/LoginPage.tsx";
import PracticeDoorCard from "./pages/LoginPage/PracticeDoorCard.tsx";
import PracticeContactDetails from "./pages/LoginPage/PracticeContactDetails.tsx";
import PracticeLandingPage from "./pages/PracticeLandingPage/PracticeLandingPage.tsx";
import NeutralSignupPage from "./pages/NeutralEntry/NeutralSignupPage.tsx";
import DashboardPage from "./pages/DashboardPage/DashboardPage.tsx";
const ProfilePage = deferredView(() => import("./pages/DashboardPage/ProfilePage/ProfilePage.tsx"));
const PractitionerEditPatientProfilePage = deferredView(() => import("./pages/DashboardPage/PatientsPage/PatientPage/PractitionerEditPatientProfilePage/PractitionerEditPatientProfilePage.tsx"));
const RecordStream = deferredView(() => import("./pages/DashboardPage/PatientsPage/PatientPage/RecordStream/RecordStream.tsx"));
const VisitDetail = deferredView(() => import("./pages/DashboardPage/PatientsPage/PatientPage/RecordStream/VisitDetail.tsx"));
const ResultDetail = deferredView(() => import("./pages/DashboardPage/PatientsPage/PatientPage/RecordStream/ResultDetail.tsx"));
const EditProfilePage = deferredView(() => import("./pages/DashboardPage/ProfilePage/EditProfilePage/EditProfilePage.tsx"));
const BillingOverviewPage = deferredView(() => import("./pages/DashboardPage/BillingPage/BillingOverviewPage.tsx"));
const BillingInvoicesPage = deferredView(() => import("./pages/DashboardPage/BillingPage/BillingInvoicesPage.tsx"));
const BillingClaimsPage = deferredView(() => import("./pages/DashboardPage/BillingPage/BillingClaimsPage.tsx"));
const BillingInsurancePage = deferredView(() => import("./pages/DashboardPage/BillingPage/BillingInsurancePage.tsx"));
const PricingOptionsPage = deferredView(() => import("./pages/DashboardPage/BillingPage/PricingOptionsPage.tsx"));
const ReferralsPage = deferredView(() => import("./pages/DashboardPage/ReferralsPage/ReferralsPage.tsx"));
const RecordsPage = deferredView(() => import("./pages/DashboardPage/RecordsPage/RecordsPage.tsx"));
const RecordsConnections = deferredView(() => import("./pages/DashboardPage/RecordsPage/RecordsConnections.tsx"));
const RecordsConnectionReturn = deferredView(() => import("./pages/DashboardPage/RecordsPage/RecordsConnectionReturn.tsx"));
const MyRecordsConnections = deferredView(() => import("./pages/DashboardPage/MyRecordsConnections/MyRecordsConnections.tsx"));
const MyRecordsConnectionReturn = deferredView(() => import("./pages/DashboardPage/MyRecordsConnections/MyRecordsConnectionReturn.tsx"));
const BenchPage = deferredView(() => import("./pages/DashboardPage/BenchPage/BenchPage.tsx"));
const DiagnosticOrdersPage = deferredView(() => import("./pages/DashboardPage/DiagnosticOrdersPage/DiagnosticOrdersPage.tsx"));
const RecordDiagnosticResult = deferredView(() => import("./pages/DashboardPage/DiagnosticOrdersPage/RecordDiagnosticResult/RecordDiagnosticResult.tsx"));
const ReadingPage = deferredView(() => import("./pages/DashboardPage/ReadingPage/ReadingPage.tsx"));
const InboundRequisitionsPage = deferredView(() => import("./pages/DashboardPage/InboundRequisitionsPage/InboundRequisitionsPage.tsx"));
const HeldLabResultsPage = deferredView(() => import("./pages/DashboardPage/HeldLabResultsPage/HeldLabResultsPage.tsx"));
const BillingExportPage = deferredView(() => import("./pages/DashboardPage/BillingPage/BillingExportPage.tsx"));
const PatientInvoiceList = deferredView(() => import("./pages/DashboardPage/BillingPage/PatientInvoiceList.tsx"));
const MyHistoryPage = deferredView(() => import("./pages/DashboardPage/MyHistoryPage/MyHistoryPage.tsx"));
const MyInvoicesPage = deferredView(() => import("./pages/DashboardPage/MyInvoicesPage/MyInvoicesPage.tsx"));
const RelatedPersonsPage = deferredView(() => import("./pages/DashboardPage/RelatedPersonsPage/RelatedPersonsPage.tsx"));
const EditRelatedPersonPage = deferredView(() => import("./pages/DashboardPage/RelatedPersonsPage/EditRelatedPersonPage/EditRelatedPersonPage.tsx"));
const HomePage = deferredView(() => import("./pages/DashboardPage/HomePage/HomePage.tsx"));
const TaskPage = deferredView(() => import("./pages/DashboardPage/HomePage/TaskPage/TaskPage.tsx"));
const QuestionnairesPage = deferredView(() => import("./pages/DashboardPage/QuestionnairesPage/QuestionnairesPage.tsx"));
const AutomatedTasksPage = deferredView(() => import("./pages/DashboardPage/AutomatedTasksPage/AutomatedTasksPage.tsx"));
const PatientPortalPageSettings = deferredView(() => import("./pages/DashboardPage/PatientPortalPage/PatientPortalPageSettings.tsx"));
const FormSubmissionNotificationsSettings = deferredView(() => import("./pages/DashboardPage/FormSubmissionNotificationsPage/FormSubmissionNotificationsSettings.tsx"));
const PatientPaymentSettingsPage = deferredView(() => import("./pages/DashboardPage/PatientPaymentSettingsPage/PatientPaymentSettingsPage.tsx"));
const FaxSettingsPage = deferredView(() => import("./pages/DashboardPage/FaxSettingsPage/FaxSettingsPage.tsx"));
const SupportPage = deferredView(() => import("./pages/DashboardPage/SupportPage/SupportPage.tsx"));
const SupportTicketDetail = deferredView(() => import("./pages/DashboardPage/SupportPage/SupportTicketDetail.tsx"));
const MySupportPage = deferredView(() => import("./pages/DashboardPage/MySupportPage/MySupportPage.tsx"));
const MySupportTicketDetail = deferredView(() => import("./pages/DashboardPage/MySupportPage/MySupportTicketDetail.tsx"));
const AppointmentsPage = deferredView(() => import("./pages/DashboardPage/AppointmentsPage/AppointmentsPage.tsx"));
const ReceptionistHomePage = deferredView(() => import("./pages/DashboardPage/ReceptionistHomePage/ReceptionistHomePage.tsx"));
const ClinicianOverviewPage = deferredView(() => import("./pages/DashboardPage/ClinicianOverviewPage/ClinicianOverviewPage.tsx"));
import ClinicianOverviewGate from "./components/ClinicianOverviewGate/ClinicianOverviewGate.tsx";
import { EncounterSessionProviders } from "./pages/DashboardPage/ClinicianOverviewPage/EncounterSessionProviders.tsx";
const PatientsPage = deferredView(() => import("./pages/DashboardPage/PatientsPage/PatientsPage.tsx"));
const PatientImportPage = deferredView(() => import("./pages/DashboardPage/PatientImportPage/PatientImportPage.tsx"));
const FormSubmissionsPage = deferredView(() => import("./pages/DashboardPage/FormSubmissionsPage/FormSubmissionsPage.tsx"));
const PatientPage = deferredView(() => import("./pages/DashboardPage/PatientsPage/PatientPage/PatientPage.tsx"));
import { RECORD_SECTION_GROUPS } from "./pages/DashboardPage/PatientsPage/PatientPage/staffChartSections";
import { DeskChartGate } from "./pages/DashboardPage/PatientsPage/PatientPage/DeskChartGate.tsx";
import SectionUnavailable from "./components/SectionUnavailable/SectionUnavailable.tsx";
import StaffOnlySection from "./components/SectionUnavailable/StaffOnlySection.tsx";
import DiagnosticsNotSetUp from "./components/SectionUnavailable/DiagnosticsNotSetUp.tsx";
import RecordsNotSetUp from "./components/SectionUnavailable/RecordsNotSetUp.tsx";
import { workspaceWorksTheDiagnosticQueue } from "./utils/diagnosticOrderQueue";
import NotInThisWorkspace, {
  CHART_WORKSPACES,
  OnlyInWorkspaces,
  SubscriptionWorkspace,
  PATIENT_LIST_WORKSPACES,
} from "./components/SectionUnavailable/NotInThisWorkspace.tsx";
import { billingInsuranceRoute } from "./pages/DashboardPage/BillingPage/useBillingInsuranceAccess";
const PatientMessagesPage = deferredView(() => import("./pages/DashboardPage/PatientMessagesPage/PatientMessagesPage.tsx"));
const QuestionnairePage = deferredView(() => import("./pages/DashboardPage/QuestionnairesPage/QuestionnairePage/QuestionnairePage.tsx"));
const MessagesPage = deferredView(() => import("./pages/DashboardPage/MessagesPage/MessagesPage.tsx"));
const QuestionnaireSearchPage = deferredView(() => import("./pages/DashboardPage/QuestionnairesPage/QuestionnaireSearchPage/QuestionnaireSearchPage.tsx"));
const FamilyMemberHistories = deferredView(() => import("./pages/DashboardPage/ClinicalDataPage/FamilyMembersHistory/FamilyMemberHistories.tsx"));
const EditFamilyMemberHistoryPage = deferredView(() => import("./pages/DashboardPage/ClinicalDataPage/FamilyMembersHistory/FamilyMemberHistoryPage/EditFamilyMemberHistoryPage/EditFamilyMemberHistoryPage.tsx"));
import OrganizationSetupPage from "./pages/OrganizationSetupPage/OrganizationSetupPage.tsx";
import { WordPressFormPickerSync } from './components/WordPressFormPickerSync';
import ConnectExistingPractice from "./pages/OrganizationSetupPage/ConnectExistingPractice.tsx";
import DetachInstallationCode from "./pages/OrganizationSetupPage/DetachInstallationCode.tsx";
import { isAdoptedInstallationCode } from "./utils/wpAdminApi.ts";
import AcceptCareTeamInvitePage from "./pages/AcceptCareTeamInvitePage/AcceptCareTeamInvitePage.tsx";
import CredentialRevertPage from "./pages/CredentialRevertPage/CredentialRevertPage.tsx";
import InvoicePayPage from "./pages/InvoicePayPage/InvoicePayPage.tsx";
import { PAY_LINK_PATH } from "./utils/invoicePayLinkToken";
import { CrossPortalGate } from "./components/CrossPortalGate/CrossPortalGate.tsx";
import { AgencyTermsGate } from "./components/AgencyTermsGate/AgencyTermsGate.tsx";
import { InvitedBackGate } from "./components/InvitedBack/InvitedBack.tsx";
import CredentialUnlockPage from "./pages/CredentialUnlockPage/CredentialUnlockPage.tsx";
import PhoneRecoveryPage from "./pages/PhoneRecoveryPage/PhoneRecoveryPage.tsx";
const AuditEventsPage = deferredView(() => import("./pages/DashboardPage/AuditEventsPage/AuditEventsPage.tsx"));
const ReportsPage = deferredView(() => import("./pages/DashboardPage/ReportsPage/ReportsPage.tsx"));
const SchedulingReportPage = deferredView(() => import("./pages/DashboardPage/ReportsPage/SchedulingReportPage.tsx"));
const PracticeReportPage = deferredView(() => import("./pages/DashboardPage/ReportsPage/PracticeReportPage.tsx"));
import PaymentSuccessPage from "./pages/PaymentSuccessPage/PaymentSuccessPage.tsx";
import PaymentErrorPage from "./pages/PaymentErrorPage/PaymentErrorPage.tsx";
import SubscriptionPage from "./pages/SubscriptionPage/SubscriptionPage.tsx";
const StaffMessagesPage = deferredView(() => import("./pages/DashboardPage/StaffMessagesPage/StaffMessagesPage.tsx"));
import { ClinicianInvitationLanding } from "./components/ClinicianInvitationNotice/ClinicianInvitationEntry.tsx";
import { OwnerAcceptLanding } from "./components/OwnerAccept/OwnerAcceptPage.tsx";
const ClinicalDataPage = deferredView(() => import("./pages/DashboardPage/ClinicalDataPage/ClinicalDataPage.tsx"));
const EditAllergyIntolerancePage = deferredView(() => import("./pages/DashboardPage/ClinicalDataPage/AllergyIntolerances/AllergyIntolerancePage/EditAllergyIntolerancePage/EditAllergyIntolerancePage.tsx"));
const PatientMedicationsPage = deferredView(() => import("./pages/DashboardPage/PatientMedicationsPage/PatientMedicationsPage.tsx"));
const MedicationsOverview = deferredView(() => import("./pages/DashboardPage/PatientMedicationsPage/MedicationsOverview/MedicationsOverview.tsx"));
const CarePlansOverview = deferredView(() => import("./pages/DashboardPage/CareProvisionPage/CarePlansOverview/CarePlansOverview.tsx"));
const EditConditionPage = deferredView(() => import("./pages/DashboardPage/ClinicalDataPage/Conditions/ConditionPage/ConditionPage.tsx"));
const EditProcedurePage = deferredView(() => import("./pages/DashboardPage/ClinicalDataPage/Procedures/Procedure/Procedure.tsx"));
const AllergyIntolerances = deferredView(() => import("./pages/DashboardPage/ClinicalDataPage/AllergyIntolerances/AllergyIntolerances.tsx"));
const Conditions = deferredView(() => import("./pages/DashboardPage/ClinicalDataPage/Conditions/Conditions.tsx"));
const Procedures = deferredView(() => import("./pages/DashboardPage/ClinicalDataPage/Procedures/Procedures.tsx"));
const DiagnosticsDataPage = deferredView(() => import("./pages/DashboardPage/DiagnosticsDataPage/DiagnosticsDataPage.tsx"));
const Observations = deferredView(() => import("./pages/DashboardPage/DiagnosticsDataPage/Observations/Observations.tsx"));
const EditObservationPage = deferredView(() => import("./pages/DashboardPage/DiagnosticsDataPage/Observations/ObservationPage/ObservationPage.tsx"));
const Immunizations = deferredView(() => import("./pages/DashboardPage/PatientMedicationsPage/Immunizations/Immunizations.tsx"));
const EditImmunizationPage = deferredView(() => import("./pages/DashboardPage/PatientMedicationsPage/Immunizations/ImmunizationPage/ImmunizationPage.tsx"));
const MedicationStatements = deferredView(() => import("./pages/DashboardPage/PatientMedicationsPage/MedicationStatements/MedicationStatements.tsx"));
const EditMedicationStatementPage = deferredView(() => import("./pages/DashboardPage/PatientMedicationsPage/MedicationStatements/MedicationStatementPage/MedicationStatementPage.tsx"));
const MedicationsPage = deferredView(() => import("./pages/DashboardPage/MedicationsPage/MedicationsPage.tsx"));
const EditMedicationPage = deferredView(() => import("./pages/DashboardPage/MedicationsPage/MedicationPage/MedicationPage.tsx"));
const CareProvisionPage = deferredView(() => import("./pages/DashboardPage/CareProvisionPage/CareProvisionPage.tsx"));
const CarePlans = deferredView(() => import("./pages/DashboardPage/CareProvisionPage/CarePlans/CarePlans.tsx"));
const EditCarePlanPage = deferredView(() => import("./pages/DashboardPage/CareProvisionPage/CarePlans/CarePlanPage/CarePlanPage.tsx"));
const CareTeams = deferredView(() => import("./pages/DashboardPage/CareProvisionPage/CareTeams/CareTeams.tsx"));
const EditCareTeamPage = deferredView(() => import("./pages/DashboardPage/CareProvisionPage/CareTeams/CareTeamPage/CareTeamPage.tsx"));
const OutsideProviders = deferredView(() => import("./pages/DashboardPage/CareProvisionPage/OutsideProviders/OutsideProviders.tsx"));
const DiagnosticReports = deferredView(() => import("./pages/DashboardPage/DiagnosticsDataPage/DiagnosticReports/DiagnosticReports.tsx"));
const DiagnosticReportRoute = deferredView(() => import("./pages/DashboardPage/DiagnosticsDataPage/DiagnosticReports/DiagnosticReportPage/DiagnosticReportRoute.tsx"));
const ImmunizationEvaluations = deferredView(() => import("./pages/DashboardPage/PatientMedicationsPage/ImmunizationEvaluations/ImmunizationEvaluations.tsx"));
const EditImmunizationEvaluationPage = deferredView(() => import("./pages/DashboardPage/PatientMedicationsPage/ImmunizationEvaluations/ImmunizationEvaluationPage/ImmunizationEvaluationPage.tsx"));
const ImmunizationRecommendations = deferredView(() => import("./pages/DashboardPage/PatientMedicationsPage/ImmunizationRecommendations/ImmunizationRecommendations.tsx"));
const EditImmunizationRecommendationPage = deferredView(() => import("./pages/DashboardPage/PatientMedicationsPage/ImmunizationRecommendations/ImmunizationRecommendationPage/ImmunizationRecommendationPage.tsx"));
const Goals = deferredView(() => import("./pages/DashboardPage/CareProvisionPage/Goals/Goals.tsx"));
const GoalRouteRedirect = deferredView(() => import("./pages/DashboardPage/CareProvisionPage/Goals/GoalRouteRedirect.tsx"));
const StaffRecordView = deferredView(() => import("./pages/DashboardPage/PatientsPage/PatientPage/StaffRecord/StaffRecordView.tsx"));
const NutritionOrders = deferredView(() => import("./pages/DashboardPage/CareProvisionPage/NutritionOrders/NutritionOrders.tsx"));
const PatientReferrals = deferredView(() => import("./pages/DashboardPage/CareProvisionPage/Referrals/Referrals.tsx"));
const PatientDiagnosticOrders = deferredView(() => import("./pages/DashboardPage/CareProvisionPage/DiagnosticOrders/DiagnosticOrders.tsx"));
const EditNutritionOrderPage = deferredView(() => import("./pages/DashboardPage/CareProvisionPage/NutritionOrders/NutritionOrderPage/NutritionOrderPage.tsx"));
const RiskAssessments = deferredView(() => import("./pages/DashboardPage/CareProvisionPage/RiskAssessments/RiskAssessments.tsx"));
const EditRiskAssessmentPage = deferredView(() => import("./pages/DashboardPage/CareProvisionPage/RiskAssessments/RiskAssessmentPage/RiskAssessmentPage.tsx"));
const VisionPrescriptions = deferredView(() => import("./pages/DashboardPage/CareProvisionPage/VisionPrescriptions/VisionPrescriptions.tsx"));
const EditVisionPrescriptionPage = deferredView(() => import("./pages/DashboardPage/CareProvisionPage/VisionPrescriptions/VisionPrescriptionPage/VisionPrescriptionPage.tsx"));
const AdverseEvents = deferredView(() => import("./pages/DashboardPage/ClinicalDataPage/AdverseEvents/AdverseEvents.tsx"));
const EditAdverseEventPage = deferredView(() => import("./pages/DashboardPage/ClinicalDataPage/AdverseEvents/AdverseEventPage/AdverseEventPage.tsx"));
const ClinicalImpressions = deferredView(() => import("./pages/DashboardPage/ClinicalDataPage/ClinicalImpressions/ClinicalImpressions.tsx"));
const EditClinicalImpressionPage = deferredView(() => import("./pages/DashboardPage/ClinicalDataPage/ClinicalImpressions/ClinicalImpressionPage/ClinicalImpressionPage.tsx"));
const DetectedIssues = deferredView(() => import("./pages/DashboardPage/ClinicalDataPage/DetectedIssues/DetectedIssues.tsx"));
const EditDetectedIssuePage = deferredView(() => import("./pages/DashboardPage/ClinicalDataPage/DetectedIssues/DetectedIssuePage/DetectedIssuePage.tsx"));
const Media = deferredView(() => import("./pages/DashboardPage/DiagnosticsDataPage/Media/Media.tsx"));
const EditMediaPage = deferredView(() => import("./pages/DashboardPage/DiagnosticsDataPage/Media/MediaPage/MediaPage.tsx"));
const ImagingStudies = deferredView(() => import("./pages/DashboardPage/DiagnosticsDataPage/ImagingStudies/ImagingStudies.tsx"));
const ImagingStudyViewer = deferredView(() => import("./pages/DashboardPage/DiagnosticsDataPage/ImagingStudies/ImagingStudyViewer.tsx"));
const MedicationRequests = deferredView(() => import("./pages/DashboardPage/PatientMedicationsPage/MedicationRequests/MedicationRequests.tsx"));
const EditMedicationRequestPage = deferredView(() => import("./pages/DashboardPage/PatientMedicationsPage/MedicationRequests/MedicationRequestPage/MedicationRequestPage.tsx"));
const MedicationAdministrations = deferredView(() => import("./pages/DashboardPage/PatientMedicationsPage/MedicationAdministrations/MedicationAdministrations.tsx"));
const EditMedicationAdministrationPage = deferredView(() => import("./pages/DashboardPage/PatientMedicationsPage/MedicationAdministrations/MedicationAdministrationPage/MedicationAdministrationPage.tsx"));
const MedicationDispenses = deferredView(() => import("./pages/DashboardPage/PatientMedicationsPage/MedicationDispenses/MedicationDispenses.tsx"));
const EditMedicationDispensePage = deferredView(() => import("./pages/DashboardPage/PatientMedicationsPage/MedicationDispenses/MedicationDispensePage/MedicationDispensePage.tsx"));
const PatientManagementPage = deferredView(() => import("./pages/DashboardPage/PatientManagementPage/PatientManagementPage.tsx"));
const Encounters = deferredView(() => import("./pages/DashboardPage/PatientManagementPage/Encounters/Encounters.tsx"));
const EditEncounterPage = deferredView(() => import("./pages/DashboardPage/PatientManagementPage/Encounters/EncounterPage/EncounterPage.tsx"));
const EpisodesOfCare = deferredView(() => import("./pages/DashboardPage/PatientManagementPage/EpisodesOfCare/EpisodesOfCare.tsx"));
const VisitsPage = deferredView(() => import("./pages/DashboardPage/PatientsPage/PatientPage/RecordStream/VisitsPage.tsx"));
const ResultsPage = deferredView(() => import("./pages/DashboardPage/PatientsPage/PatientPage/RecordStream/ResultsPage.tsx"));
const EditEpisodeOfCarePage = deferredView(() => import("./pages/DashboardPage/PatientManagementPage/EpisodesOfCare/EpisodeOfCarePage/EpisodeOfCarePage.tsx"));
const CoverageListPage = deferredView(() => import("./pages/DashboardPage/InsurancePage/CoverageListPage/CoverageListPage.tsx"));
const PatientNotes = deferredView(() => import("./components/PatientNotes/PatientNotes.tsx"));
const PatientAccessLog = deferredView(() => import("./pages/DashboardPage/PatientsPage/PatientPage/PatientAccessLog/PatientAccessLog.tsx"));
const PatientSnapshot = deferredView(() => import("./components/PatientSnapshot/PatientSnapshot.tsx"));
import ErrorBoundary from "./components/ErrorBoundary/ErrorBoundary.tsx";
import { demoTabAtLoad } from "./services/authStorage";
import { demoClinicOrganization } from "./utils/demoClinic";
import { PortalFrameHeader } from "./components/PortalFrameHeader/PortalFrameHeader.tsx";
import FrontDeskHeaderActions from "./components/PortalFrameHeader/FrontDeskHeaderActions.tsx";
import { frontDeskActionGrants } from "./components/PortalFrameHeader/frontDeskHeaderAction";
import { useClosedToStaff } from "./services/PracticeClosureService";
import { BookAppointmentDialogProvider } from "./components/BookAppointmentDialog/BookAppointmentDialogProvider.tsx";
import { PracticeSwitcherProvider } from "./components/PracticeSwitcher/PracticeSwitcherProvider.tsx";
import { StaffPracticesProvider } from "./components/StaffPractices/StaffPracticesProvider";
import { PatientInboxProvider } from "./components/PatientInbox/PatientInboxProvider.tsx";
import SetupHelpWidgetMount from "./components/SetupHelpWidget/SetupHelpWidgetMount";
import { SupportRecipientProvider } from "./components/SetupHelpWidget/SupportRecipientLine";
import { SandboxModeEscape } from "./components/SandboxMode/SandboxModeEscape.tsx";
import { SandboxBanner } from "./components/SandboxBanner/SandboxBanner.tsx";
import { TenantGate } from "./components/SandboxBanner/TenantGate.tsx";
import { ViewerScope } from "./components/ViewerScope/ViewerScope.tsx";
import {
  PatientFrameSecondRow,
  useIsPatientViewer,
  FrameIdentity,
} from "./components/PortalFrameHeader/patientFrameSlots.tsx";
const AnchorList = deferredView(() => import("./components/AnchorView/AnchorList.tsx"));
const AnchorView = deferredView(() => import("./components/AnchorView/AnchorView.tsx"));
const DeviceDataPage = deferredView(() => import("./pages/DashboardPage/DeviceDataPage/DeviceDataPage.tsx"));
const Devices = deferredView(() => import("./pages/DashboardPage/DeviceDataPage/Devices/Devices.tsx"));
const EditDevicePage = deferredView(() => import("./pages/DashboardPage/DeviceDataPage/Devices/DevicePage/DevicePage.tsx"));
const DeviceUseStatements = deferredView(() => import("./pages/DashboardPage/DeviceDataPage/DeviceUseStatements/DeviceUseStatements.tsx"));
const EditDeviceUseStatementPage = deferredView(() => import("./pages/DashboardPage/DeviceDataPage/DeviceUseStatements/DeviceUseStatement/DeviceUseStatement.tsx"));
const DeviceRequests = deferredView(() => import("./pages/DashboardPage/DeviceDataPage/DeviceRequests/DeviceRequests.tsx"));
const EditDeviceRequestPage = deferredView(() => import("./pages/DashboardPage/DeviceDataPage/DeviceRequests/DeviceRequestPage/DeviceRequestPage.tsx"));
const PatientTasks = deferredView(() => import("./pages/DashboardPage/PatientsPage/PatientPage/PatientTasks/PatientTasks.tsx"));
const PatientTaskPage = deferredView(() => import("./pages/DashboardPage/PatientsPage/PatientPage/PatientTasks/PatientTaskPage/PatientTaskPage.tsx"));
const PatientAppointments = deferredView(() => import("./pages/DashboardPage/PatientsPage/PatientPage/PatientAppointments/PatientAppointments.tsx"));
const PatientQuestionnaireResponses = deferredView(() => import("./pages/DashboardPage/PatientsPage/PatientPage/PatientQuestionnaireResponses/PatientQuestionnaireResponses.tsx"));
const SchedulesPage = deferredView(() => import("./pages/DashboardPage/SchedulesPage/SchedulesPage.tsx"));
const ConsentsPage = deferredView(() => import("./pages/DashboardPage/ConsentsPage/ConsentsPage.tsx"));
const EditConsentPage = deferredView(() => import("./pages/DashboardPage/ConsentsPage/ConsentPage/EditConsentPage/EditConsentPage.tsx"));
const PatientSettingsPage = deferredView(() => import("./pages/DashboardPage/PatientSettingsPage/PatientSettingsPage.tsx"));
const MyProvidersPage = deferredView(() => import("./pages/DashboardPage/MyProvidersPage/MyProvidersPage.tsx"));
const ProviderDeepLinkRedirect = deferredView(() => import("./pages/DashboardPage/MyProvidersPage/ProviderDeepLinkRedirect.tsx"));
const CareTeamsPage = deferredView(() => import("./pages/DashboardPage/CareTeamsPage/CareTeamsPage.tsx"));
const StaffCareTeamsPage = deferredView(() => import("./pages/DashboardPage/StaffCareTeamsPage/StaffCareTeamsPage.tsx"));
const OrganizationPage = deferredView(() => import("./pages/DashboardPage/OrganizationPage/OrganizationPage.tsx"));
const LocationsPage = deferredView(() => import("./pages/DashboardPage/OrganizationPage/LocationsPage/LocationsPage.tsx"));
const HealthcareServicesPage = deferredView(() => import("./pages/DashboardPage/OrganizationPage/HealthcareServicesPage/HealthcareServicesPage.tsx"));
const EditLocationPage = deferredView(() => import("./pages/DashboardPage/OrganizationPage/LocationsPage/LocationPage/LocationPage.tsx"));
const EditHealthcareServicePage = deferredView(() => import("./pages/DashboardPage/OrganizationPage/HealthcareServicesPage/HealthcareServicePage/HealthcareServicePage.tsx"));
const BaaPage = deferredView(() => import("./pages/DashboardPage/OrganizationPage/BaaPage/BaaPage.tsx"));
const MsaAcceptPage = deferredView(() => import("./pages/DashboardPage/OrganizationPage/BaaPage/MsaAcceptPage.tsx"));
import { MsaRecoveryAccess } from "./pages/DashboardPage/OrganizationPage/BaaPage/MsaRecovery";
import { useOrganizationOwnerService } from "./services/OrganizationOwnerService";
import { referencesPractitioner } from "./components/OrganizationOwnerNotice/ownerReference";
const DiagnosticsPage = deferredView(() => import("./pages/DashboardPage/OrganizationPage/DiagnosticsPage/DiagnosticsPage.tsx"));
const BookingAndRemindersPage = deferredView(() => import("./pages/DashboardPage/OrganizationPage/BookingAndRemindersPage.tsx"));
const CampaignSendingDomainPage = deferredView(() => import("./pages/DashboardPage/CampaignsPage/CampaignSendingDomainPage.tsx"));
const ReferralsSettingsPage = deferredView(() => import("./pages/DashboardPage/OrganizationPage/ReferralsSettingsPage.tsx"));
const AgreementsPage = deferredView(() => import("./pages/DashboardPage/OrganizationPage/AgreementsPage.tsx"));
const ClinicianReadinessPage = deferredView(() => import("./pages/DashboardPage/OrganizationPage/ClinicianReadinessPage.tsx"));
const PracticeAccountPage = deferredView(() => import("./pages/DashboardPage/OrganizationPage/PracticeAccountPage.tsx"));
const PracticeClosurePage = deferredView(() => import("./pages/DashboardPage/OrganizationPage/PracticeClosure/PracticeClosurePage.tsx"));
import { staffRecordRoutes } from "./pages/DashboardPage/UsersPage/UserPage/staffRecordRoutes.tsx";
import SignupPage from "./pages/SignupPage/SignupPage.tsx";
const UsersPage = deferredView(() => import("./pages/DashboardPage/UsersPage/UsersPage.tsx"));
const NewUserPage = deferredView(() => import("./pages/DashboardPage/UsersPage/NewUserPage/NewUserPage.tsx"));
const RolePermissionsPage = deferredView(() => import("./pages/DashboardPage/UsersPage/RolePermissionsPage/RolePermissionsPage.tsx"));
const DocumentReferences = deferredView(() => import("./pages/DashboardPage/DocumentReferences/DocumentReferences.tsx"));
const EditDocumentReferencePage = deferredView(() => import("./pages/DashboardPage/DocumentReferences/DocumentReference/DocumentReference.tsx"));
const PatientQuestionnaireResponse = deferredView(() => import("./pages/DashboardPage/PatientsPage/PatientPage/PatientQuestionnaireResponses/PatientQuestionnaireResponse/PatientQuestionnaireResponse.tsx"));
const BodyStructures = deferredView(() => import("./pages/DashboardPage/DiagnosticsDataPage/BodyStructures/BodyStructures.tsx"));
const EditBodyStructurePage = deferredView(() => import("./pages/DashboardPage/DiagnosticsDataPage/BodyStructures/BodyStructurePage/BodyStructurePage.tsx"));

// billing
import { BillingProvider, useBillingContext } from './services/BillingContext.tsx';
import BillingLimitModal from './components/BillingLimitModal/BillingLimitModal.tsx';
import PaidSeatApplier from './components/ClinicianSeat/PaidSeatApplier.tsx';

// video
import { CallOverlay } from './components/video/CallOverlay';

// first-sign-in gate ( Plan B, client Task 4). AkashicAgreementsServiceProvider is imported
// directly, not via the./services barrel: the barrel (./services/index.ts) does not re-export it.
// This is also the actual PROVIDER MOUNT (final review fix round, finding 1) - before this, nothing
// in src/ rendered AkashicAgreementsServiceProvider anywhere, so the gate component's unconditional
// useAkashicAgreementsServiceContext() call threw on every first paint, above every ErrorBoundary.
// See FirstSignInGateProviderWiring.test.tsx for the regression test against the real provider.
// (Note for anyone grepping: the literal JSX tag below is deliberately the ONLY occurrence of that
// exact marker string in this file - firstSignInGateMount.test.tsx's Part A depends on that.)
import FirstSignInGate from './components/FirstSignInGate/FirstSignInGate.tsx';
import { AkashicAgreementsServiceProvider } from './services/AkashicAgreementsService.tsx';
import { FirstSignInGateStatusProvider } from './components/FirstSignInGate/firstSignInGateStatus.tsx';
import { CapabilityServiceProvider, useCapabilityServiceContext } from './services/CapabilityService.tsx';
import { TenantServiceProvider, useTenant } from './services/TenantService.tsx';

// styles
import "./App.css";
import { environment } from "./environments/environment.ts";
import { Toaster } from "sonner";
import type { StaffPermissionSection } from "./utils/staffAccess.ts";
import { STAFF_WORKSPACES, type StaffWorkspace } from "./utils/staffRoleCatalog.ts";
import { getMountContext, isPatientExperience, isStaffExperience, isWpAdminMount } from "./utils/mountContext.ts";
import { defaultDashboardPathFor } from "./utils/staffLanding.ts";
import { billingGateDecision } from "./utils/billingGateDecision.ts";
import { formatSingleAddress } from "./utils/fhirAddress";
import { isStaffMessagingWorkspace } from './utils/staffWorkspaceAccess';
import { classifyOrgFetchFailure } from './utils/orgFetchFailure';
import { hostedLabel, hostedMountContext, isHostedMount, isOrglessPatientsHost, rootSiteUrl } from './utils/hostedMount';
import { captureCampaignCtaAttribution } from './utils/campaignCtaAttribution';
import { NotificationLinkGate } from './components/NotificationLink/NotificationLinkOpener';
import { patientPortalEnabled } from './utils/patientPortalAccess';
import { OverlayViewerContext } from './lib/overlayPresentation';
import { isAdolescentSelf } from './utils/adolescentFeatureGate';
import { SignupDetailsCompletion } from './components/SignupDetailsCompletion/SignupDetailsCompletion';
// import {
// FhirOrganizationDisplay,
// ProfileLayoutContainer,
// ScrollableTab,
// } from "./components";

interface ServiceProvidersProps {
  children: ReactNode;
}

interface FhirCloudEvent<T> {
  type: string;
  data: T;
}

// EVERY GATE IN THIS FILE RENDERS THE SAME SPINNER, AND THAT COST FIVE WALKS.
//
// Ten call sites, byte-identical DOM. When a screen hangs on one of them the rendered page cannot say
// WHICH - so diagnosing "the staff portal spins forever" meant reasoning from source about a branch
// nobody could observe, four times, across four different fixes for one symptom.
//
// `gate` is the name of the condition that is waiting, written into the DOM. It answers the only
// question a hung screen is ever asked: which of these ten is it. Cheap, permanent, and it needs no
// session to read.
const LoadingSpinner = ({ gate, message = "Loading…" }: { gate: string; message?: string }) => (
  <div
    data-loading-gate={gate}
    style={{
      display: "flex",
      justifyContent: "center",
      alignItems: "center",
      height: "100vh",
    }}
  >
    <Spinner />
    <p className="ml-3 text-sm text-muted-foreground">{message}</p>
  </div>
);

const BillingWebSocketHandler: React.FC = () => {
    const { subscribe, unsubscribe } = useWebSocketServiceContext();
    const { refreshBilling } = useBillingContext();
    const { currentUser } = useAuthServiceContext();

    useEffect(() => {
        if (!currentUser) return;

        const handleBillingEvent = (event: string, data: unknown) => {
            refreshBilling();
            // The socket hands over the event, with the role inside it; a seat given to the signed-in clinician
            // elsewhere takes effect in this session from here, token and all.
            const role = data && typeof data === 'object' ? (data as { data?: unknown }).data : undefined;
            if (event.includes('.practitionerrole.') && role && typeof role === 'object'
                && (role as { resourceType?: string }).resourceType === 'PractitionerRole') {
                notifyPractitionerRolesChanged(role as import('fhir/r4').PractitionerRole);
            }
        };

        // A CLINICIAN SEAT LIVES ON A PractitionerRole, NOT ON THE ORGANIZATION.
        //
        // This handler listened for `organization.updated` alone, so the one write that moves the bill
        // most often - granting or removing a seat - never reached it. An admin who removed a seat to
        // stop paying and then opened Subscription was shown their previous bill, and the obvious
        // conclusion is that the removal did not take.
        //
        // The seat count and every per-clinician price are derived at read time, so a refetch is all
        // that was ever needed; nothing was stale on the server. Subscribing here rather than refetching
        // on mount keeps an ordinary visit free, and covers the case a direct call cannot: another
        // administrator changing a seat while this screen is open.
        const BILLING_EVENTS = [
            'com.akashichealthrecords.fhir.organization.updated',
            'com.akashichealthrecords.fhir.practitionerrole.created',
            'com.akashichealthrecords.fhir.practitionerrole.updated',
            'com.akashichealthrecords.fhir.practitionerrole.deleted',
        ];

        const handlers = BILLING_EVENTS.map((event) => {
            const callback = (data: unknown) => handleBillingEvent(event, data);
            subscribe(event, callback);
            return { event, callback };
        });

        return () => {
            handlers.forEach(({ event, callback }) => unsubscribe(event, callback));
        };
    }, [currentUser, subscribe, unsubscribe, refreshBilling]);

    return null;
};

// No billing state replaces the app; the banner above it says what changed (see billingGateDecision).
const BillingGate: React.FC<{ children: React.ReactNode }> = ({ children }) => {
    const { isLoading } = useBillingContext();

    if (billingGateDecision({ isLoading }) === 'loading') {
        return <LoadingSpinner gate="billing-status" />;
    }

    // The warning sits at the TOP of the view while the app still works.
    return (
        <>
            <SubscriptionWarningBanner />
            {children}
        </>
    );
};

/**
 * - the 60-minute idle timeout, mounted once for the whole signed-in app.
 *
 * `enabled` is the signed-in state, not a constant: there is nothing to time out on the login page,
 * and a clock running there would sign somebody out of a session they had not started.
 *
 * THE SIGN-OUT MUST CLEAR THE STORED TOKENS, which is why it calls `logout()` rather than navigating.
 * A redirect alone leaves the tokens in `localStorage` and the timeout is cosmetic - the next tab, or the
 * next person at a shared front desk, is still signed in.
 *
 * The flag is written BEFORE `logout()` because `logout()` ends in `window.location.reload()`, so
 * anything after it does not run. `sessionStorage`, not `localStorage`: the explanation belongs to this
 * tab and this moment, and must not greet somebody who opens a new tab tomorrow.
 */
const IdleTimeout = ({ children }: { children: React.ReactNode }) => {
  const { isLoggedIn, logout } = useAuthServiceContext();
  const video = useOptionalVideoServiceContext();

  // ONE MECHANISM FOR EVERY INVOLUNTARY EXIT, and this was the only one that ever had a reason.
  // A second flag beside it is how two alerts end up rendering at once, each describing a different
  // cause for the same sign-out. The sentence a person reads here is unchanged.
  const signOutForInactivity = React.useCallback(() => {
    recordSessionEnd('inactivity');
    logout();
  }, [logout]);

  return (
    <IdleTimeoutProvider enabled={isLoggedIn} onIdleSignOut={signOutForInactivity}>
      <HoldIdleWhileOnACall callIsLive={Boolean(video?.call && video.call.phase !== 'idle')} />
      {children}
      {/* MOUNTED BESIDE THE IDLE TIMER BECAUSE IT IS THE OTHER HALF OF IT. The timer is per-tab and
          in-memory, so the tab that goes quiet first signs the machine out and reloads itself; the
          rest keep the chart on screen with the tokens already gone. This watches the token key and
          covers the content rather than redirecting, so nothing unsaved is discarded on a tab whose
          owner is not there to be asked.
          Rendered unconditionally rather than under `isLoggedIn`: this tab still believes it is signed
          in - that belief is the defect - so gating on it would hide the cover in exactly the state it
          exists for. */}
      <SessionEndedOverlay signedIn={isLoggedIn} />
    </IdleTimeoutProvider>
  );
};

const OrganizationCheck = ({ children }: { children: React.ReactNode }) => {
  const { pathname } = useLocation();
  usePendingPracticeLogo();
  const installationId = environment.wpData?.installationId;
  const context = environment.wpData?.context;

  const {
    currentUser,
    credentialEpoch,
    isLoggedIn,
    portalArrivalGate,
    currentOrganization,
    wpOrganization,
    setWpOrganization,
    logout,
  } = useAuthServiceContext();
  const { subscribe, unsubscribe } = useWebSocketServiceContext();
  const {
    fetchWordPressOrganization,
    fetchOrganization,
    fetchOrganizationAsCaller,
    getOrganization,
    setOrganization,
    resolvePracticeHostname,
  } = useOrganizationServiceContext();
  const { unpackBundle } = useFhirServiceContext();
  const [isLoading, setIsLoading] = useState(true);
  const [organizationExists, setOrganizationExists] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  // Spencer's ruling, 2026-08-05: "transport failure shouldn't log anyone out." Kept as its own state
  // rather than folded into `error`, because the two outcomes need opposite treatment - `error` ends
  // the session, this one must leave it entirely alone and offer a retry.
  const [unreachable, setUnreachable] = useState(false);

  // ASSIGNED ON MOUNT, NOT JUST CLEARED ON UNMOUNT - same shape and same reason as
  // CredentialUnlockPage's. src/main.tsx renders <App/> inside <StrictMode>, and WordPress serves
  // React's DEVELOPMENT build whenever SCRIPT_DEBUG is on, so effects double-invoke (mount cleanup
  // mount) while PRESERVING refs. An unmount-only flag would still read false on the second mount and
  // silently swallow every state update below.
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  const checkOrganization = useCallback(async () => {
      setError(null);
      setUnreachable(false);

      /**
 * THE HOSTED TARGET ASKS THE SERVER WHICH PRACTICE THIS ADDRESS IS. There is no WordPress here, so
 * there is no `installationId` - and the branch below would refuse every hosted visitor with a
 * sentence about a WordPress site they have never seen.
 *
 * The resolve is public and runs before anybody signs in, because the sign-in screen itself carries
 * the practice's name and logo.
 *
 * A refusal here must not end a session, and that is the one place this branch deliberately parts
 * company with the WordPress one below. There, the server answering "no" means a bad session or an org
 * this installation cannot use, and `logout()` is correct. Here it means nobody has claimed this
 * address - which says nothing at all about whoever is looking at it, and `logout()` ends in
 * `window.location.reload()`, so an unclaimed hostname would reload itself forever.
 */
      const demoClinic = demoClinicOrganization(demoTabAtLoad);
      if (demoClinic) {
          setOrganizationExists(true);
          setOrganization(demoClinic);
          setWpOrganization(demoClinic);
          setIsLoading(false);

          return;
      }

      if (isOrglessPatientsHost()) {
          // No practice to resolve: the session belongs to the patient alone.
          setOrganizationExists(true);
          setWpOrganization(null);
          setIsLoading(false);

          return;
      }

      if (isHostedMount()) {
          const label = hostedLabel();

          if (!label) {
              setOrganizationExists(false);
              setIsLoading(false);
              setWpOrganization(null);

              return;
          }

          try {
              const resolved = await resolvePracticeHostname(label);
              // Organization-shaped from the start, because every consumer below already reads a FHIR
              // Organization. `branding` is the allow-list of presentation extensions, which is what
              // the sign-in screen reads its logo from.
              const organization = {
                  resourceType: 'Organization',
                  id: resolved.organizationId,
                  name: resolved.name,
                  extension: resolved.branding ?? [],
              } as Organization;

              if (!mountedRef.current) return;

              setOrganizationExists(true);
              setOrganization(organization);
              const held = wpOrganization.current;
              if (held?.id !== organization.id || !held?.meta?.versionId) {
                  setWpOrganization(organization);
              }
          } catch (error) {
              if (!mountedRef.current) return;

              // Same ruling as below, and it matters more here: the caller is anonymous and a blip must
              // not turn into a screen saying this practice does not exist.
              if (classifyOrgFetchFailure(error) === 'unreachable') {
                  console.error("Could not reach the server to resolve this address:", error);
                  setUnreachable(true);

                  return;
              }

              // The server ANSWERED: nobody holds this hostname. A denial, not a failure - and not a
              // reason to touch anybody's session.
              // It goes to the root site, the same way a reserved address does; the alert below is
              // only for a host with no parent domain.
              const root = rootSiteUrl();
              if (root) {
                  window.location.replace(root);
                  return;
              }
              setOrganizationExists(false);
              setWpOrganization(null);
          } finally {
              if (mountedRef.current) setIsLoading(false);
          }

          return;
      }

      if (!installationId) {
        setOrganizationExists(false);
        setIsLoading(false);
        setWpOrganization(null);

        return;
      }

      const organizationId = getOrganization(installationId);
      let organization: Organization | undefined;

      try {
        if (organizationId) {
          const response: Organization = await fetchOrganization(
            organizationId,
            installationId,
          );

          organization = response ? response : undefined;
        } else {
          const bundle: Bundle<Organization> =
            await fetchWordPressOrganization(installationId);
          const organizations: Organization[] = unpackBundle(bundle);

          organization = organizations.find((org: Organization) =>
            (org.meta?.tag ?? []).find(
              (tag: Coding) => tag.code === installationId,
            ),
          ) as Organization;
        }

        if (organization) {
          setOrganizationExists(true);
          setOrganization(organization);
          setWpOrganization(organization);

        } else {
          setOrganizationExists(false);
        }
      } catch (error) {
        // AN UNMOUNTED OrganizationCheck MUST NEVER END A SESSION. This fetch is async and nothing
        // cancels it, so a request started here can still reject after the user has navigated to a
        // route where this component is deliberately NOT mounted - most importantly the two
        // credential-recovery paths, which hoisted ABOVE OrganizationCheck precisely so an org
        // failure could never strand a patient outside their own record. Without this guard that hoist
        // is bypassed: logout() runs, window.location.reload() fires, and the recovery page is torn
        // down by a reload it was specifically made immune from. CredentialRevertPage acts ON LOAD with
        // a SINGLE-USE token, so that reload can leave a patient holding a dead "wasn't me" link.
        if (!mountedRef.current) return;

        // SPENCER'S RULING, 2026-08-05: "transport failure shouldn't log anyone out."
        // A dropped connection is not a refusal - we learned NOTHING, so nothing may be destroyed on
        // the strength of it. Previously every failure landed below and called logout(), which ends in
        // window.location.reload(): one blip during app load signed the user out and hard-reloaded the
        // page. See utils/orgFetchFailure.ts for why this is `instanceof` and not a duck-type, and
        // for the class.
        if (classifyOrgFetchFailure(error) === 'unreachable') {
          console.error("Could not reach the server to load the organization:", error);
          setUnreachable(true);
          return;
        }

        // The server ANSWERED and said no - a bad session or an org this installation cannot use.
        // Ending the session here is the pre-existing, deliberate behaviour and is unchanged.
        console.error("Organization not found:", error);
        setError("Could not load this practice. Try again.");
        setWpOrganization(null);
        logout();
      } finally {
        setIsLoading(false);
      }
  }, [fetchWordPressOrganization, unpackBundle, installationId, setWpOrganization, getOrganization, fetchOrganization, setOrganization, logout, resolvePracticeHostname, wpOrganization]);

  useEffect(() => {
    void checkOrganization();
  }, [checkOrganization]);

  const organizationId = currentOrganization?.id;
  const organizationVersion = currentOrganization?.meta?.versionId;
  const deskReadEpoch = pathname === '/dashboard/receptionist'
    && isHostedMount() && isStaffExperience() && isLoggedIn && !portalArrivalGate
    ? credentialEpoch
    : null;
  const earlyPracticeRead = useRef<{
    organizationId: string;
    epoch: string;
    answer: Promise<Organization | undefined>;
  }>();

  // The hosted desk can ask for its practice while the profile loads. The signed-in
  // effect below owns publication and still waits for the resolved profile.
  useEffect(() => {
    if (!deskReadEpoch || !organizationId || organizationVersion) return;
    const request = new AbortController();
    const admit = () => {
      if (request.signal.aborted || wpOrganization.current?.id !== organizationId) {
        throw new DOMException('The practice read is no longer current.', 'AbortError');
      }
    };
    const answer = fetchOrganizationAsCaller(organizationId, undefined, organizationId, { signal: request.signal, admit })
      .then(full => full.id === organizationId && full.meta?.versionId ? full : undefined)
      .catch(() => undefined);
    const read = { organizationId, epoch: deskReadEpoch, answer };
    earlyPracticeRead.current = read;
    return () => {
      request.abort();
      if (earlyPracticeRead.current === read) earlyPracticeRead.current = undefined;
    };
  }, [deskReadEpoch, organizationId, organizationVersion, fetchOrganizationAsCaller, wpOrganization]);

  /**
 * - ONCE THERE IS A TOKEN, READ THE ORGANIZATION AGAIN AS OURSELVES.
 *
 * The bootstrap above runs before anyone signs in, so it reads `bypassAuth` and the API answers with
 * the **public projection**: no `meta.versionId`, no `stripeCustomerId` tag, no subscription, and none
 * of the practice's configuration. Every screen that saves the organization builds its PUT from this
 * copy, and the server takes an admin's PUT literally saving from a projected copy writes a document
 * missing everything the projection dropped.
 *
 * `meta.versionId` IS THE TELL AND THE IDEMPOTENCE. HealthLake stamps it on everything it serves and
 * the projection strips it, so "no versionId" means "this is not a record we read" - the same test the
 * onboarding writer now refuses on. Setting the full record clears the condition, so this runs once.
 *
 * IT FAILS SOFT ON PURPOSE. A failed re-read leaves the projected copy in place, which is exactly
 * today's behaviour - the app still renders, patients still reach the portal. Ending a session over it
 * would be a harder failure than the one being fixed Spencer's 2026-08-05 ruling that a transport
 * failure must not log anyone out.
 */
  useEffect(() => {
    if (!currentUser || !organizationId) return;
    if (!installationId && !isHostedMount()) return;
    if (organizationVersion) return;

    let cancelled = false;
    const stillNeedsPractice = () => !cancelled && mountedRef.current
      && wpOrganization.current?.id === organizationId && !wpOrganization.current?.meta?.versionId;

    void (async () => {
      try {
        const early = earlyPracticeRead.current;
        const matches = early && early.organizationId === organizationId && early.epoch === deskReadEpoch;
        const prefetched = matches ? await early.answer : undefined;
        if (!stillNeedsPractice()) return;
        const full = prefetched ?? await fetchOrganizationAsCaller(organizationId, installationId);
        if (stillNeedsPractice()) setWpOrganization(full);
      } catch (error) {
        console.error("Could not re-read the organization as the signed-in user:", error);
      }
    })();

    return () => { cancelled = true; };
  }, [
    currentUser, deskReadEpoch, organizationId, organizationVersion, installationId,
    fetchOrganizationAsCaller, setWpOrganization, wpOrganization,
  ]);

  useEffect(() => {
    if (!currentUser) {
      return;
    }

    const handleOrganizationEvent = (cloudEvent: FhirCloudEvent<Organization>) => {
      const organization: Organization = cloudEvent.data;
      const eventType = cloudEvent.type;

      switch (eventType) {
        case "com.akashichealthrecords.fhir.organization.updated":
          handleOrganizationUpdate(organization);
          break;
      }
    };

    const handleOrganizationUpdate = (organization: Organization) => {
      if (
        !organization.id ||
        (wpOrganization.current?.id &&
          organization.id !== wpOrganization.current.id)
      ) {
        return;
      }
      // The broadcast payload can be partial - an unrelated update (e.g. appointment policies) may omit extensions
      // the client depends on, most critically `baa-status`, which gates frontend patient-portal access. Merge the
      // payload onto the current org and merge extensions BY URL so a policy save can never drop the BAA/subscription
      // extensions and bounce a patient out of the portal. A genuine change (e.g. a BAA revoke) is present in the
      // payload and still wins.
      const current = wpOrganization.current;
      const incomingExtensions = organization.extension ?? [];
      const incomingUrls = new Set(incomingExtensions.map((e) => e.url));
      const preservedExtensions = (current?.extension ?? []).filter(
        (e) => e.url && !incomingUrls.has(e.url),
      );
      const mergedExtensions = [...incomingExtensions, ...preservedExtensions];

      setWpOrganization({
        ...current,
        ...organization,
        extension: mergedExtensions.length ? mergedExtensions : undefined,
      });
    };

    subscribe(
      "com.akashichealthrecords.fhir.organization.updated",
      handleOrganizationEvent,
    );

    return () => {
      unsubscribe(
        "com.akashichealthrecords.fhir.organization.updated",
        handleOrganizationEvent,
      );
    };
  }, [
    currentUser,
    subscribe,
    unsubscribe,
    wpOrganization,
    setWpOrganization,
  ]);

  if (isLoading) {
    return <LoadingSpinner gate="auth-loading" message="Loading your account…" />;
  }

  // NOT A REFUSAL SCREEN, and deliberately NOT the `error` branch below. We never got an answer, so
  // the session is untouched and the only honest thing to say is that we could not reach us. It says so
  // explicitly ("you have not been signed out") because the previous behaviour DID sign them out, and a
  // patient who has seen that once will assume it happened again.
  // Radix/Tailwind + `btn btn-blue`, not the WordPress <Notice> used by the branches around it - zero
  // NEW WordPress per the standing rule; the existing usages are outside this change's blast radius.
  // Mirrors CredentialRevertPage/CredentialUnlockPage's own 'unreachable' state, which is where this
  // transport-vs-refusal distinction was first established.
  if (unreachable) {
    return (
      <div className="p-8 flex justify-center">
        <div className="max-w-lg space-y-3">
          <p className="font-bold">We could not reach Akashic just now.</p>
          <p>
            This is a connection problem, not a problem with your account — <span className="font-bold">you
            have not been signed out.</span> Please try again in a moment.
          </p>
          <button
            type="button"
            className="btn btn-blue"
            onClick={() => { setIsLoading(true); void checkOrganization(); }}
          >
            Try again
          </button>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div style={{ padding: 32 }}>
        <DismissibleAlert status="error">
          {error}
        </DismissibleAlert>
      </div>
    );
  }

  /*
   * THE WAY BACK OFF A PRACTICE, and it can only live here because this is the only branch an ATTACHED
   * site reaches. The setup screen renders exactly when no organization exists, so a site that has
   * adopted a code never sees it again - and the adopt control, the refusal that protects somebody
   * else's practice, and the explanation all live on that screen.
   *
   * SHAPE IS WHAT TELLS THE TWO KINDS OF SITE APART. An id the plugin generated for itself is an md5; a
   * site that took a contractor's code is running that code verbatim. Offering the control to a site
   * with nothing to disconnect would invite somebody to break a connection that was never made.
   *
   * ADMIN MOUNT ONLY. Deciding which practice a website belongs to is a site-owner act - the server
   * asks for `manage_options` - and it has no business on a patient's or a receptionist's screen.
   */
  const adoptedCode = isAdoptedInstallationCode(installationId) ? installationId : undefined;

  if (!organizationExists) {
    if (isWpAdminMount() && installationId.startsWith('practice-connected:')) {
      return <div className="p-6 max-w-xl"><ConnectExistingPractice onCheckConnection={checkOrganization} /></div>;
    }
    if (isWpAdminMount()) {
      return <OrganizationSetupPage installationId={installationId} onFounded={checkOrganization} />;
    }

    /* NAME WHAT IS DENIED, AND THE TWO TARGETS DENY DIFFERENT THINGS. The sentence below is about a
       WordPress site and a site administrator; on a hosted address the visitor has never seen either,
       so it would be a denial that misidentifies itself - which reads to them as the product being
       broken rather than the address being wrong. */
    if (isHostedMount()) {
      return (
        <DismissibleAlert status="error">
          No practice is registered at this web address. Check the address for a
          typo, or ask the practice for the link to their portal.
        </DismissibleAlert>
      );
    }

    return (
      <DismissibleAlert status="error">
        This WordPress site has not been configured with an organization yet.
        Please contact the site administrator to set up the organization before
        you can use this application.
      </DismissibleAlert>
    );
  }

  /*
 * - THIS GATE TOOK EVERY PATIENT PORTAL DOWN, and the change that did it was correct.
 *
 * It used to read the `baa-status` extension directly. then narrowed the UNAUTHENTICATED
 * Organization read to an allow-list - rightly: that response was handing a practice's Stripe
 * subscription and BAA status to anyone who could read its homepage - and `baa-status` was not on it.
 * the field could no longer ARRIVE, `baaIsActive` was false for every organization always, and every
 * signed-in patient at every practice got the refusal below and nothing else.
 * Nothing was misconfigured: an extension being hidden by default is the property that allow-list
 * exists to create. What no server-side check could see is that a CLIENT GATE was consuming one
 *.
 * Spencer ruled the shape (2026-08-16, option B): the server DERIVES a narrow public boolean from
 * the BAA and publishes that; the BAA status itself stays private. So this reads the derived flag.
 * Do not "simplify" this back to reading `baa-status` - it is deliberately not public, and the read
 * would silently be false for everyone again.
 * And do not delete the gate because it is awkward: a practice that has not executed a BAA must
 * still be refused. That is a compliance boundary, not a nicety.
 *
 * `=== false` rather than `!flag`, and the difference is the whole failure mode above. The server
 * emits this for every organization, true or false - but a plugin build newer than the api deploy
 * would see it ABSENT, and treating absent as "no portal" is exactly the outage this card is. Absent
 * means NOT KNOWN, and not-known keeps the portal open; only a positive `false` closes it.
 */
  // A hosted door carries no wpData, so its context comes from the path; its patient door is gated too.
  const portalContext = context ?? (isHostedMount() ? hostedMountContext() : undefined);
  if (portalContext === 'frontend' && patientPortalEnabled(wpOrganization.current) === false) {
    // The same card the practice's sign-in wears, so the patient still sees whose door this is.
    return (
      <PracticeDoorCard organization={wpOrganization.current} sub="Patient portal">
        <DismissibleAlert status="warning">
          This practice is not taking patient sign-ups or sign-ins online yet.
          Please contact the practice directly.
        </DismissibleAlert>
        <PracticeContactDetails organization={wpOrganization.current} />
      </PracticeDoorCard>
    );
  }

  return (
      <BillingProvider>
          {isWpAdminMount() && adoptedCode && (
              <DetachInstallationCode code={adoptedCode} />
          )}
          <BillingWebSocketHandler />
          <StaffInvitationUpdates />
          <BillingLimitModal />
          <PaidSeatApplier />
          <BillingGate>
              {children}
          </BillingGate>
      </BillingProvider>
  );
};

/**
 * How long to wait for an identity before admitting it is not coming.
 *
 * Generous rather than tight: the normal path resolves in well under a second, and the cost of being
 * wrong in each direction is not symmetric. Too short interrupts a slow-but-working sign-in with an
 * alarming screen; too long only means somebody already stuck waits a little more.
 */
const IDENTITY_STALL_MS = 15000;

/**
 * True once `waiting` has been continuously true for long enough to stop calling it "loading".
 *
 * Shared by every gate below that would otherwise render a spinner with no end. Each one still owns
 * its own SENTENCE, because "we could not open your account" and "you have no workspace here" are
 * different facts and only one of them is recoverable by signing in again.
 */
const useStalled = (waiting: boolean): boolean => {
  const [stalled, setStalled] = useState(false);

  useEffect(() => {
    if (!waiting) {
      setStalled(false);
      return;
    }
    const timer = setTimeout(() => setStalled(true), IDENTITY_STALL_MS);
    return () => clearTimeout(timer);
  }, [waiting]);

  return stalled;
};

/**
 * A SPINNER MUST NOT BE THE LAST THING A SCREEN DOES.
 *
 * `isLoggedIn` is `!!localStorage[accessToken]` - purely local, and true the instant a token exists.
 * `currentUser` is the identity RESOLVED over the network, and that resolution has several ways to
 * end without producing one: a session belonging to the other portal, an identity kind with no FHIR
 * resource type, a failed fetch. So `isLoggedIn && !currentUser` is not a transient loading state at
 * all - it is the resting state of every identity resolution that did not finish, and it was rendered
 * as an indefinite spinner with no message and no way out.
 *
 * Walked 2026-08-26: signed in at the patient portal, opened the staff portal, and got a spinner that
 * was still spinning two minutes later while every network call had returned 200. A spinner reads as
 * "wait", so the person waits instead of doing the one thing that would recover it.
 *
 * This does NOT diagnose why the identity failed to resolve, and is not meant to. It converts an
 * indefinite hang into a statement and an exit; the underlying cause is tracked separately.
 */
const SessionCouldNotResolve = ({ onSignInAgain }: { onSignInAgain: () => void }) => (
  <div className="flex min-h-screen flex-col items-center justify-center gap-4 px-6 text-center" data-akashic-portal-frame="">
    <p className="text-lg font-bold">We could not open your account</p>
    <p className="max-w-md text-sm text-secondary">
      We could not load your account for this portal. Sign in again here.
    </p>
    <button type="button" className="btn btn-blue" onClick={onSignInAgain}>
      Sign in again
    </button>
  </div>
);

const RequireAuth = () => {
  const { isLoggedIn, isLoading, currentUser, currentOrganization, logout, userRole, USER_ROLES, joinSetup, recheckJoinAccess } = useAuthServiceContext();
  // The bounded wait right after joining a practice: it ends on its own, so no stall screen may fire inside it.
  const settingUp = joinSetup === "setting-up";
  // Before the early returns, not beside its use below - this component returns in three places and a
  // hook called after any of them is a rules-of-hooks violation that only shows up as a crash on the
  // render where the branch flips.
  const isPatientViewer = useIsPatientViewer();
  const closedToStaff = useClosedToStaff(isPatientViewer ? undefined : currentOrganization);
  const tenant = useTenant();
  const { mayCall } = useCapabilityServiceContext();
  const awaitingIdentity = isLoggedIn && !isLoading && !currentUser;
  const identityStalled = useStalled(awaitingIdentity && !settingUp);
  // A signed-in session whose identity never resolves used to wait here forever. Every request can
  // succeed, no error can be thrown, and the page still never finishes - so a spinner is not a safe
  // last state for this branch. Above the return below: under it, the render where that return first
  // fired ran one hook short and crashed every route with React #300.
  const resolving = isLoading || (isLoggedIn && !currentUser);
  const stalled = useHasStalled(resolving && !settingUp);
  const gate = sessionGateFor({ settingUp, resolving, awaitingIdentity, identityStalled, sessionStalled: stalled });

  if (gate === "setting-up") {
    return <SettingUpAccess />;
  }

  if (gate === "could-not-resolve") {
    return <SessionCouldNotResolve onSignInAgain={logout} />;
  }

  if (gate === "stalled") {
    return <StalledSession onSignOut={logout} />;
  }

  if (gate === "loading") {
    return <LoadingSpinner gate="session-resolving" message="Loading your account…" />;
  }

  if (!isLoggedIn) {
    return <RedirectToSignIn />;
  }

  // §1b - THE FRAME KEYS OFF AUTHENTICATION STATE, and this component IS that boundary, so
  // the frame header mounts here rather than in a layout of its own. Logged out you never reach this
  // branch: you are redirected to the login page, which is a public page of the practice's website
  // and keeps THEIR header and menu. That is what makes signing out hand the visitor back to the
  // site rather than into a room with no doors.
  //
  // IT MUST BE INSIDE THE GATE, NOT ABOVE IT. Rendering it around the redirect would brand the
  // login page as the app - the exact thing the auth-state rule was chosen over "is this a portal
  // page" to prevent.
  //
  // == - THE HEADER AND THE APP NOW SHARE ONE VIEWPORT INSTEAD OF EACH CLAIMING A WHOLE ONE ==
  //
  // These two were siblings in a bare fragment, and the app shell below asked for `min-h-screen`
  // (100vh) while sitting UNDER this ~46px header. So the pair was always 100vh + header, and EVERY
  // signed-in page overflowed by exactly the header's height. No content, data volume or screen size
  // could ever make that fit.
  //
  // A flex column with the shell flexing is the fix rather than `calc(100vh - 46px)`, because it needs
  // to know NOTHING about how tall the header is. The header has no fixed height - it is `py-3` around
  // a 30px logo - so a hardcoded number would go stale the first time it changed, and silently: the
  // symptom is 46px of scroll, which reads as ordinary page length rather than as a bug.
  // The header's Search, Book and Register follow the caller's grants, in the desk and clinic workspaces only.
  const deskGrants = frontDeskActionGrants({
    isPatientViewer,
    closedToStaff,
    isReceptionist: userRole === USER_ROLES.RECEPTIONIST,
    deskWorkspace: userRole === USER_ROLES.RECEPTIONIST || userRole === USER_ROLES.PRACTITIONER,
    mayCall,
    noAccess: Boolean(tenant.noAccess),
  });
  const frame = (
    /* The hook the admin-bar offset selects, and it exists because there was nothing stable to select.
        A practice owner signed in to their own WordPress site gets the admin bar fixed across the top of
        every page - including this one - and it sat over the portal's own header, so the navigation
        button could not be clicked at all. The browser named an `ab-item` link as the topmost element at
        the button's centre.
        The bar is NOT hidden. It is WordPress's own, on a site the practice owns; suppressing it on
        their pages is a surprise we have no business springing. The frame moves instead, in index.css. */
    <div className="flex min-h-screen flex-col" data-akashic-portal-frame="" data-viewer={isPatientViewer ? "patient" : "staff"}>
      {/* Card 305 R1 — the header is ONE BAND: brand and contact on the left, the patient's standing
          utilities on the right. Both slots render nothing for a staff viewer, so this stays one
          header for every role rather than becoming two.
           The hamburger is NOT here — it lives beside the breadcrumb in DashboardPage, where the
          drawer's own state is. Moving it would mean lifting that state into a context, which is a
          change to work that landed today; it is reachable where it is. Noted on the card. */}
      {/* CARD 683 — THE SUPPORT TAB HANGS OFF THIS HEADER, so the widget lives beside it rather than
          in DashboardPage.
           Spencer: *"a small tab attached to the top right (right under the bottom right of the
          header) as basically part of the header element."* `relative` here is what `top-full` inside
          the widget resolves against, and it is why no pixel height is written down anywhere — the
          comment above is explicit that this header has no fixed height and that hardcoding one goes
          stale silently.
           MOVED RATHER THAN DUPLICATED: it used to mount inside DashboardPage, 64px down the viewport
          and aligned to nothing.  Mounting it here widens WHERE it renders — every route under this
          frame, not only the dashboard — which is the point: *"I want the llm assistant on all
          workspaces."* This frame is already auth-gated, so it still never renders signed out.
          THE PROVIDERS IT NEEDS, and this is worth stating because a context hook shipped without
          its provider takes the ENTIRE chrome down while every local test stays green. The assistant
          reaches the server through its own service, but the setup nudge beside it reads the auth,
          practitioner and schedule contexts to work out what the ASKER has left unfinished. All three
          are above this frame - it is a route element inside AppServiceProviders and FhirServiceProviders
          - checked before wiring it. Anything added to that panel must be checked the same way. */}
      <div className="relative">
        {/* CARD 722 — the settled two-line header. `contactRow` is the WHOLE second line, and it is
            `undefined` rather than an element that renders nothing, because React cannot see that a
            child returned null: passing one would make every staff frame reserve a row's worth of gap
            forever, for content that is never there.  The role test is asked HERE, once, and the frame
            stays one component for both deployments and every role. */}
        <PortalFrameHeader
          organization={currentOrganization}
          contactRow={isPatientViewer ? <PatientFrameSecondRow /> : undefined}
          identity={<FrameIdentity />}
          actions={
            deskGrants.search || deskGrants.register || deskGrants.book
              ? <FrontDeskHeaderActions grants={deskGrants} frontDesk={userRole === USER_ROLES.RECEPTIONIST} />
              : undefined
          }
          /* The practice's address, drawn under its name in the brand block. Patient-only for the same
             reason the second row is: a practice does not need its own street address read back to it
             on every screen its staff open. */
          practiceAddress={
            isPatientViewer && currentOrganization?.address?.[0]
              ? formatSingleAddress(currentOrganization.address[0])
              : undefined
          }
        />
        <SetupHelpWidgetMount />
      </div>
      {/* In the frame rather than a page, so every signed-in screen carries it, the workspace chooser included.
          The gate holds both until the API has said live or sandbox (admin-v2 sandbox-unavailable). */}
      {joinSetup === "unconfirmed" && !isPatientViewer && (
        <JoinAccessNotice onCheckAgain={recheckJoinAccess} />
      )}
      <TenantGate>
        <SandboxBanner />
        {/* A page opened for one viewer, acting-as subject or practice starts over for the next. */}
        <ViewerScope>
          <Outlet />
        </ViewerScope>
      </TenantGate>
    </div>
  );

  // ONE BOOKING SURFACE, AND THE FRAME IS THE ONLY PLACE IT CAN LIVE. The header's Schedule
  // appointment used to navigate to a `book-appointment` PAGE while the appointments page opened a
  // dialog holding the same component - two surfaces, and the outdated one was the one the header
  // used. Spencer retired the page. The header sits here and the home's next-appointment card is
  // several routes down, so a dialog mounted in either is unreachable from the other; hosting it at
  // the frame is what stops the fix from adding a third.
  //
  // PATIENTS ONLY. Staff have their own booking screen and their frame renders the same chrome, so
  // wrapping unconditionally would mount a patient dialog behind every staff page. The hook the
  // openers use is null-safe for exactly this reason - no provider means the opener does nothing.
  // TWO FRAME-LEVEL SHEETS, ONE HOSTING MECHANISM. The switcher needs to be reachable from every
  // view for exactly the reason the booking dialog does - the header is outside all of them - so it
  // nests here rather than inventing a second way to do the same thing. The switcher is OUTSIDE the
  // booking provider because the header it serves is inside the frame either way, and the order
  // makes no difference to what either can reach.
  // The inbox provider owns the patient's one unread count: header, nav and Inbox tab all read it.
  // Outermost, so the dialogs these providers host sheet on a phone as the frame's own do.
  return isPatientViewer ? (
    <OverlayViewerContext.Provider value="patient">
      <PatientInboxProvider>
        <PracticeSwitcherProvider>
          <BookAppointmentDialogProvider>{frame}</BookAppointmentDialogProvider>
        </PracticeSwitcherProvider>
      </PatientInboxProvider>
    </OverlayViewerContext.Provider>
  ) : (
    <OverlayViewerContext.Provider value="staff">
      <StaffPracticesProvider>
        <SupportRecipientProvider>{frame}</SupportRecipientProvider>
      </StaffPracticesProvider>
    </OverlayViewerContext.Provider>
  );
};

const RequirePractitioner = () => {
  const { currentUser, USER_ROLES } = useAuthServiceContext();
  const isPractitioner =
    currentUser?.fhir?.resourceType === USER_ROLES.PRACTITIONER;

  return isPractitioner ? <Outlet /> : <Navigate to="/dashboard/home" replace />;
};

/**
 * THE SAME HANG, ONE LEVEL DOWN. These gates wait on `activeWorkspace`, which is
 * `selectedWorkspace || userRole` - and `userRole` is only ever set when a workspace turned out to be
 * assignable:
 *
 * if (nextWorkspace) { setSelectedWorkspace(...); setUserRole(nextWorkspace); } <- no else
 *
 * So a staff account whose roles yield no openable workspace never gets a `userRole` at all, and every
 * gate below waits for something that is not coming. It is a reachable state rather than a theoretical
 * one: a clinician workspace is gated on the clinician seat, so a practitioner who has not been granted
 * one can resolve an identity perfectly and still open nothing.
 *
 * The exit is the profile, not "sign in again": the session is fine and signing in again would land in
 * exactly the same place. What that person needs is somebody at the practice to grant them a workspace,
 * so the screen says that and gives them the one page they can still reach.
 */
const WorkspaceUnavailable = () => {
  const { recheckOwnProfileOnce } = useAuthServiceContext() as { recheckOwnProfileOnce?: () => Promise<unknown> };
  const [rechecked, setRechecked] = useState(!recheckOwnProfileOnce);
  // A read that never answers ends the wait the same way every other wait in this file ends.
  const stalled = useStalled(!rechecked);

  // A member who has just joined has landed here while a reload showed their workspace, so the profile is
  // read once more before sending them to an administrator.
  useEffect(() => {
    if (!recheckOwnProfileOnce) return;
    let live = true;
    void recheckOwnProfileOnce().finally(() => { if (live) setRechecked(true); });
    return () => { live = false; };
  }, [recheckOwnProfileOnce]);

  if (!rechecked && !stalled) return <LoadingSpinner gate="workspace-recheck" />;

  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-4 px-6 text-center" data-akashic-portal-frame="">
      <p className="text-lg font-bold">You do not have a workspace here yet</p>
      <p className="max-w-md text-sm text-secondary">
        Your account is set up. Ask a practice administrator to give you access to a workspace.
      </p>
      <a className="btn btn-blue" href="#/dashboard/profile">
        Go to my profile
      </a>
    </div>
  );
};

// A patient or helper never gains a staff workspace, so a staff gate settles them at once instead of waiting.
// The same identity test as RequirePatient; an identity not yet read keeps waiting.
const useSettledPatientViewer = (): boolean => {
  const { currentUser, USER_ROLES } = useAuthServiceContext();
  return [USER_ROLES.PATIENT, USER_ROLES.RELATED_PERSON].includes(currentUser?.fhir?.resourceType as string);
};

const RequireBuiltInStaffWorkspace = () => {
  const { USER_ROLES, availableWorkspaces } = useAuthServiceContext();
  const { activeWorkspace } = useStaffPermissionServiceContext();
  const patientViewer = useSettledPatientViewer();
  const stalled = useStalled(!activeWorkspace);

  if (!activeWorkspace && patientViewer) return <StaffOnlySection />;

  if (!activeWorkspace && stalled) {
    return <WorkspaceUnavailable />;
  }

  if (!activeWorkspace) {
    return <LoadingSpinner gate="staff-workspace" />;
  }

  const builtInWorkspaces: string[] = [
    USER_ROLES.PRACTITIONER,
    USER_ROLES.RECEPTIONIST,
    USER_ROLES.ADMIN,
    USER_ROLES.PLATFORM_MANAGER,
  ];

  // Said where they are, never a silent jump to Profile; nothing of the page mounts.
  return builtInWorkspaces.includes(activeWorkspace) ? (
    <Outlet />
  ) : (
    <NotInThisWorkspace
      workspace={activeWorkspace}
      includedIn={(availableWorkspaces ?? []).find((workspace) => builtInWorkspaces.includes(workspace))}
    />
  );
};

const RequireStaffWorkspace = () => {
  const { activeWorkspace } = useStaffPermissionServiceContext();
  const patientViewer = useSettledPatientViewer();
  const stalled = useStalled(!activeWorkspace);

  if (!activeWorkspace && patientViewer) return <StaffOnlySection />;

  if (!activeWorkspace && stalled) {
    return <WorkspaceUnavailable />;
  }

  if (!activeWorkspace) {
    return <LoadingSpinner gate="staff-workspace" />;
  }

  return isStaffMessagingWorkspace(activeWorkspace) ? (
    <Outlet />
  ) : (
    <Navigate to="/dashboard/profile" replace />
  );
};

/**
 * `orWorkspace` NAMES THE WORKSPACES THE SERVER ADMITS WITHOUT A CONFIGURED SECTION.
 *
 * A Practitioner's built-in level is `none` on every section, so a route gated on a section alone is
 * closed to every clinician the practice has not also configured as bench staff. The API does not
 * agree: `allowedRoles` admits PRACTITIONERS by master role and `requiredPermission` narrows only
 * Staff. A client stricter than its server refuses work the API would accept, which is the same
 * defect as offering work the API refuses, wearing the other face.
 */
const RequireStaffPermission = ({
  section,
  manage = false,
  orWorkspace,
}: {
  section: StaffPermissionSection;
  manage?: boolean;
  orWorkspace?: readonly string[];
}) => {
  const { canView, canManage, activeWorkspace, permissionsSettled } = useStaffPermissionServiceContext();
  const authorized = Boolean(activeWorkspace) && ((manage ? canManage(section) : canView(section))
    || Boolean(orWorkspace?.includes(activeWorkspace!)));
  // A reload restores the workspace before the practice's permissions arrive, so a denial waits for them.
  const waiting = !activeWorkspace || (!authorized && !permissionsSettled);
  const patientViewer = useSettledPatientViewer();
  const stalled = useStalled(waiting);

  if (!activeWorkspace && patientViewer) return <StaffOnlySection section={section} />;

  // IT WAITS, LIKE ITS FOUR SIBLINGS. An absent workspace is not a wrong one, and this gate's verdict
  // is a replacing redirect that cannot be re-taken on the next render - so deciding before the
  // workspace resolves is permanent. The permission itself is resolved FROM the workspace, so this was
  // latent here before `orWorkspace` made it visible: an unresolved workspace reads as `none` on every
  // section and sends the caller to the no-route-grant fallback.
  if (waiting && stalled) {
    return <WorkspaceUnavailable />;
  }

  if (waiting) {
    return <LoadingSpinner gate="staff-permission" />;
  }

  // A tech whose role has no Lab and imaging work is told what is missing, not only that it is refused.
  if (!authorized && section === "diagnostics" && !canView(section) && workspaceWorksTheDiagnosticQueue(activeWorkspace)) {
    return <DiagnosticsNotSetUp workspace={activeWorkspace as StaffWorkspace} />;
  }

  // The same for the Records hat: no role holds Records requests until the practice gives it.
  if (!authorized && section === "records" && !canView(section) && activeWorkspace === STAFF_WORKSPACES.RECORDS) {
    return <RecordsNotSetUp />;
  }

  // Said where they are, never a silent jump to Profile: a typed address, or access withdrawn while open.
  return authorized ? <Outlet /> : <SectionUnavailable section={section} manage={manage} />;
};

/**
 * - THE ONE GATE THAT DID NOT WAIT, and it is the extra hop behind the wrong landing.
 *
 * It read `activeWorkspace === PLATFORM_MANAGER`, so an UNRESOLVED workspace took the same branch as a
 * wrong one and fired `<Navigate to="/dashboard/home">`. On a workspace SWITCH that redirect races the
 * switcher's own navigation to the new workspace's landing - and being a `replace`, whichever renders
 * last wins.
 *
 * THAT IS WHY THE DEFECT WAS DIRECTIONAL. Leaving Platform Manager was the only origin whose routes sat
 * behind a gate that redirects on an absent workspace; `RequireAdminWorkspace` waits, and Billing's
 * screens are permission-gated rather than workspace-gated. So Admin -> HR and Billing -> HR landed
 * correctly and Platform Manager -> HR did not, with nothing about HR being wrong.
 *
 * It now waits, like its three siblings. An absent workspace is not a wrong one.
 */
// Forms also open in the Administrator hat; the server decides who may change them.
const RequirePlatformManager = ({ alsoAdministrator = false }: { alsoAdministrator?: boolean }) => {
  const { USER_ROLES } = useAuthServiceContext();
  const { activeWorkspace } = useStaffPermissionServiceContext();
  const patientViewer = useSettledPatientViewer();
  const stalled = useStalled(!activeWorkspace);

  if (!activeWorkspace && patientViewer) return <StaffOnlySection />;

  if (!activeWorkspace && stalled) {
    return <WorkspaceUnavailable />;
  }

  if (!activeWorkspace) {
    return <LoadingSpinner gate="platform-manager-workspace" />;
  }

  return activeWorkspace === USER_ROLES.PLATFORM_MANAGER || (alsoAdministrator && activeWorkspace === USER_ROLES.ADMIN) ? (
    <Outlet />
  ) : (
    <Navigate to="/dashboard/home" replace />
  );
};

const RequireAdminWorkspace = ({
  redirectPath = "/dashboard/organization",
}: {
  redirectPath?: string;
}) => {
  const { USER_ROLES } = useAuthServiceContext();
  const { activeWorkspace } = useStaffPermissionServiceContext();
  const patientViewer = useSettledPatientViewer();
  const stalled = useStalled(!activeWorkspace);

  if (!activeWorkspace && patientViewer) return <StaffOnlySection />;

  if (!activeWorkspace && stalled) {
    return <WorkspaceUnavailable />;
  }

  if (!activeWorkspace) {
    return <LoadingSpinner gate="admin-workspace" />;
  }

  return activeWorkspace === USER_ROLES.ADMIN ? (
    <Outlet />
  ) : (
    <Navigate to={redirectPath} replace />
  );
};

// The BAA is the Owner's to sign whatever workspace they are in; the server's owner gate still decides every write.
// Anyone else outside the Admin workspace keeps the redirect.
const RequireBaaSheet = () => {
  const { USER_ROLES, currentUser, currentOrganization } = useAuthServiceContext();
  const { activeWorkspace } = useStaffPermissionServiceContext();
  const { fetchOwner } = useOrganizationOwnerService();
  const patientViewer = useSettledPatientViewer();
  const stalled = useStalled(!activeWorkspace);

  const isAdmin = activeWorkspace === USER_ROLES.ADMIN;
  const organizationId = currentOrganization?.id;
  const practitionerId = currentUser?.fhir?.resourceType === "Practitioner" ? currentUser.fhir.id : undefined;
  // Keyed to the practice and the person it was read for, so a verdict never outlives either.
  const ownerKey = organizationId && practitionerId ? organizationId + "|" + practitionerId : undefined;
  const [ownerCheck, setOwnerCheck] = useState<{ key: string; isOwner: boolean } | undefined>(undefined);
  const viewerIsOwner = ownerKey && ownerCheck?.key === ownerKey ? ownerCheck.isOwner : undefined;

  // Read in every workspace so a later switch decides in the same render and the switcher's landing still wins.
  useEffect(() => {
    if (!organizationId || !ownerKey) return;
    let active = true;
    fetchOwner(organizationId)
      .then((state) => active && setOwnerCheck({ key: ownerKey, isOwner: state.status === "accepted" && referencesPractitioner(state.ownerPractitionerId, practitionerId) }))
      .catch(() => active && setOwnerCheck({ key: ownerKey, isOwner: false }));
    return () => {
      active = false;
    };
  }, [organizationId, practitionerId, ownerKey, fetchOwner]);

  // After every hook, so the hook count is the same whichever way identity resolves.
  if (!activeWorkspace && patientViewer) return <StaffOnlySection />;

  if (!activeWorkspace && stalled) {
    return <WorkspaceUnavailable />;
  }

  if (!activeWorkspace) {
    return <LoadingSpinner gate="admin-workspace" />;
  }

  if (isAdmin) return <Outlet />;
  if (!ownerKey) return <Navigate to="/dashboard/organization" replace />;
  if (viewerIsOwner === undefined) return <LoadingSpinner gate="baa-owner" />;
  return viewerIsOwner ? <Outlet /> : <Navigate to="/dashboard/organization" replace />;
};

const RequirePatient = () => {
  const { currentUser, USER_ROLES } = useAuthServiceContext();
  const isPatient = [USER_ROLES.PATIENT, USER_ROLES.RELATED_PERSON].includes(
    currentUser?.fhir?.resourceType as string,
  );

  return isPatient ? <Outlet /> : <Navigate to="/dashboard/home" />;
};

// Messaging and collaboration teams are 18+. A signed-in 12-17 patient who types the address lands
// home: the surfaces are absent, not explained (the nav filter hides the same two).
const RequireAdultSelf = () => {
  const { currentUser } = useAuthServiceContext();
  return isAdolescentSelf(currentUser) ? <Navigate to="/dashboard/home" replace /> : <Outlet />;
};

// The practice front door. A signed-out visitor on a hosted PATIENT mount gets the landing page;
// every other mount keeps the redirect it has always had, because a WordPress page is the practice own
// site already and its root is not ours to take.
export const RootEntry = () => {
  const { isLoggedIn } = useAuthServiceContext();

  // The org-less portal has no practice to land on; its front door is the sign-in.
  if (!isLoggedIn && isOrglessPatientsHost()) return <Navigate to="/login" replace />;
  if (!isLoggedIn && isHostedMount() && isPatientExperience()) return <PracticeLandingPage />;

  return <Navigate to="/dashboard/home" replace />;
};

const LoginRedirect = () => {
  const { isLoggedIn, wpOrganization } = useAuthServiceContext();
  const location = useLocation();
  const { fetchOrganizationUserCount } = useOrganizationServiceContext();
  const [isCheckingUsers, setIsCheckingUsers] = useState(true);
  const [hasUsers, setHasUsers] = useState(false);

  // S4e-2 - capture the CTA attribution BEFORE any branch below, including the
  // already-logged-in Navigate: a patient who still has a session open when they click the CTA
  // must still have the click attributed to a booking made during this visit.
  //
  // Reads window.location.href directly rather than react-router's useSearchParams: this app is a
  // HashRouter, so the token the server's redirect appends lands INSIDE the hash fragment
  // (.../#/login?cta=<token>). All the orchestration (extract early-return-if-absent stash
  // strip the address bar) lives in captureCampaignCtaAttribution (utils/campaignCtaAttribution.ts)
  // so it is unit-tested directly, independent of this effect merely existing - mirrors the existing
  // useProofingReturn.tsx/utils/proofingFlow.ts split for the identity-proofing return marker. Runs
  // once on mount: LoginRedirect is freshly mounted whenever this route is navigated to, so there is
  // no missed re-render to guard against.
  useEffect(() => {
    captureCampaignCtaAttribution(window.location.href);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const checkUsers = async () => {
      if (!wpOrganization.current || !isWpAdminMount()) {
        setIsCheckingUsers(false);
        return;
      }

      try {
        const total: { total: number } = await fetchOrganizationUserCount(
          wpOrganization.current as Organization,
        );
        setHasUsers(total.total > 0);
      } catch (error: unknown) {
        console.error(error);
        setHasUsers(false);
      } finally {
        setIsCheckingUsers(false);
      }
    };

    checkUsers();
  }, [fetchOrganizationUserCount, wpOrganization]);

  if (isLoggedIn) {
    return <Navigate to={signInReturnPath(location.state)} />;
  }

  if (!isWpAdminMount()) {
    return <LoginPage />;
  }

  if (foundingAdminCreated(wpOrganization.current?.id)) return <LoginPage />;

  if (isCheckingUsers) {
    return <LoadingSpinner gate="checking-users" />;
  }

  return hasUsers ? <LoginPage /> : <Navigate to="/signup" />;
};

const SignupRedirect = () => {
  const { isLoggedIn, wpOrganization } = useAuthServiceContext();
  const { fetchOrganizationUserCount } = useOrganizationServiceContext();
  const [isCheckingUsers, setIsCheckingUsers] = useState(true);
  const [hasUsers, setHasUsers] = useState(false);

  useEffect(() => {
    const checkUsers = async () => {
      if (!wpOrganization.current || !isWpAdminMount()) {
        setIsCheckingUsers(false);
        return;
      }

      try {
        const total: { total: number } = await fetchOrganizationUserCount(
          wpOrganization.current as Organization,
        );
        setHasUsers(total.total > 0);
      } catch (error: unknown) {
        console.error(error);
        setHasUsers(false);
      } finally {
        setIsCheckingUsers(false);
      }
    };

    checkUsers();
  }, [fetchOrganizationUserCount, wpOrganization]);

  if (isLoggedIn) {
    return <Navigate to="/dashboard/home" />;
  }

  if (isOrglessPatientsHost()) {
    return <NeutralSignupPage />;
  }

  if (isPatientExperience()) {
    return <SignupPage />;
  }

  // Staff never self-register (admin creates them) - redirect to login.
  // NOTE: intentionally NOT isStaffExperience() here - that helper is true for
  // 'admin' too, which would short-circuit the existing admin first-run signup
  // gating below. Only the new 'staff' mount should be redirected.
  if (getMountContext() === "staff") {
    return <Navigate to="/login" replace />;
  }

  if (foundingAdminCreated(wpOrganization.current?.id)) return <Navigate to="/login" />;

  if (isCheckingUsers) {
    return <LoadingSpinner gate="checking-users" />;
  }

  return hasUsers ? <Navigate to="/login" /> : <SignupPage />;
};

/**
 * - IT DECIDED WHERE TO SEND SOMEBODY BEFORE IT KNEW WHICH HAT THEY WERE WEARING.
 *
 * Every branch below keys on `activeWorkspace`. When it is not resolved yet, none of them matches and
 * the fall-through sends a staff member to `/dashboard/profile` - which is the code's NO-ROUTE-GRANT
 * fallback, and its own guard test calls it out by name as reading "as a broken product rather than a
 * permission". A `<Navigate replace>` is irreversible, so a decision taken one render too early is
 * permanent: the person lands on their own name-and-address form and cannot tell whether their new
 * workspace has no home screen, or they have lost access, or something failed.
 *
 * MEASURED SYMPTOM: switching from Platform Manager to HR landed on `/dashboard/profile`, twice, while
 * Billing -> HR and Admin -> HR landed correctly on `/dashboard/staff`. It reads as origin-dependent,
 * and the mechanism is the same either way - the origin only decides whether an extra redirect hop is
 * taken through here while the workspace is still settling.
 *
 * THE THREE SIBLING GUARDS IN THIS FILE ALREADY WAIT. `RequireStaffWorkspace` and
 * `RequireAdminWorkspace` both hold a spinner while `activeWorkspace` is absent and show
 * `WorkspaceUnavailable` once it has been absent too long. This was the one that did not, and it is the
 * only one of the four whose decision cannot be re-taken on the next render.
 */
/**
 * WHERE ASKING FOR NOTHING SENDS SOMEBODY - and it is the ordinary path, not an exotic one: the
 * dashboard's own index route is `<Navigate to="home">`, so this decides the landing for everybody
 * who arrives at `/dashboard`.
 *
 * IT USED TO HOLD ITS OWN COPY OF THE WORKSPACE-TO-LANDING LIST, three workspaces short.
 * Measured 2026-09-08 by signing in as the imaging technician: Referrals, LabTech and ImagingTech
 * had no branch, fell through the tail below, and arrived at a form for editing their own name.
 * Nothing was unreachable and no guard refused anything - **one of two answers to one question
 * simply had three fewer answers**, and the two also disagreed about the Platform Manager's.
 *
 * The list is now `utils/staffLanding.ts` and this asks it. The TAIL is kept and is not the same
 * thing as the list: a signed-in Practitioner-typed account whose workspace resolves to nothing we
 * know still goes to Profile rather than to a patient's home page.
 */
const HomePageRedirect = () => {
  const { currentUser, availableWorkspaces, selectedWorkspace } = useAuthServiceContext();
  const { activeWorkspace } = useStaffPermissionServiceContext();

  /*
   * A PROVISIONAL WORKSPACE IS NOT A SETTLED ONE, and this gate could not tell them apart.
   *
   * `activeWorkspace` is `selectedWorkspace || userRole`. At sign-in `userRole` resolves FIRST, off
   * the Cognito group - and the permission-driven workspaces (Billing, HR, Referrals, LabTech,
   * ImagingTech) are not Cognito groups at all, so it holds something else entirely for a moment.
   * The `!activeWorkspace` guard below waits for an ABSENT workspace and this one is not absent; it
   * is wrong, briefly, and `Navigate ... replace` is final.
   *
   * MEASURED 2026-09-08 by recording every hash a sign-in passes through:
   *
   *     #/login  ->  #/dashboard/home  ->  #/dashboard/profile
   *
   * and asking for #/dashboard by hand a minute later, once everything had settled, sent the same
   * imaging technician to #/dashboard/diagnostic-orders through this same component. Same route,
   * same account, two answers - which is what says it is timing and not the list.
   *
   * SO IT WAITS FOR THE CHOICE, not merely for a value. Somebody who HAS workspaces but has not
   * been given one yet is mid-resolution; somebody with none never will be, and falls through to
   * the guards below exactly as before. Same shape as the three sibling gates in this file, whose
   * own note reads: an absent workspace is not a wrong one.
   */
  const settling = availableWorkspaces.length > 0 && !selectedWorkspace;
  const stalled = useStalled(!activeWorkspace || settling);

  // Says what is true and what to do, rather than dropping them somewhere that looks like a destination.
  if ((!activeWorkspace || settling) && stalled) {
    return <WorkspaceUnavailable />;
  }

  if (!activeWorkspace || settling) {
    return <LoadingSpinner gate="home-workspace" />;
  }

  const landing = defaultDashboardPathFor(activeWorkspace);

  // NO LANDING FOR THIS WORKSPACE IS NOT THE SAME ANSWER AS PROFILE, which is why the resolver says
  // `undefined` rather than deciding for both callers. A staff-mounted Practitioner goes to Profile;
  // anybody else - somebody carrying a stale stored workspace on the patient mount, say - keeps the
  // patient home they had before.
  if (!landing) {
    return isStaffExperience() && currentUser?.fhir?.resourceType === "Practitioner"
      ? <Navigate to="/dashboard/profile" replace />
      : <HomePage />;
  }

  return <Navigate to={landing} replace />;
};

// const OrganizationRedirect = () => {
// const { userRole, USER_ROLES, wpOrganization } = useAuthServiceContext();

// if (
// userRole &&
// [USER_ROLES.PATIENT, USER_ROLES.RELATED_PERSON].includes(userRole as string)
// ) {
// return (
// <ScrollableTab>
// <ProfileLayoutContainer>
// <FhirOrganizationDisplay
// organization={wpOrganization.current}
// asModal={false}
// />
// </ProfileLayoutContainer>
// </ScrollableTab>
// );
// }

// return <EditOrganizationPage />;
// };

const AppServiceProviders: React.FC<ServiceProvidersProps> = ({ children }) => {
  return (
    <AuthServiceProvider>
      {/* Directly under AuthServiceProvider: useHttpService, which TenantServiceProvider reads, needs
          useAuthServiceContext. Wraps everything else so any screen can render the sandbox banner. */}
      <TenantServiceProvider>
      {/* AkashicAgreementsServiceProvider needs AuthServiceProvider above it (useHttpService reads
          useAuthServiceContext) and must sit above the gate component mounted in App.tsx below —
          see that import's comment. */}
      <AkashicAgreementsServiceProvider>
      {/* Card 224 / B30 — the capability signal. Directly under AuthServiceProvider because it reads
          `currentUser` to know when to ask (and to not ask while signed out), and above everything that
          might gate a mount on it. It is deliberately safe to be missing: components fall back to the
          rule they used before it existed, so a failure here degrades to yesterday's behaviour rather
          than to a blank screen. */}
      <CapabilityServiceProvider>
      <StaffPermissionServiceProvider>
        <ConfigServiceProvider>
        <ValueSetServiceProvider>
          <FhirServiceProvider>
            <PatientServiceProvider>
              <WebSocketServiceProvider>
                <PresenceServiceProvider>
                  <AppVideoServiceProvider>
                      {children}
                  </AppVideoServiceProvider>
                </PresenceServiceProvider>
              </WebSocketServiceProvider>
            </PatientServiceProvider>
          </FhirServiceProvider>
        </ValueSetServiceProvider>
        </ConfigServiceProvider>
      </StaffPermissionServiceProvider>
      </CapabilityServiceProvider>
      </AkashicAgreementsServiceProvider>
      </TenantServiceProvider>
    </AuthServiceProvider>
  );
};

const FoundationServiceProviders: React.FC<ServiceProvidersProps> = ({
  children,
}) => {
  return (
    <AuditEventServiceProvider>
      <ConsentServiceProvider>
        <DocumentReferenceServiceProvider>
          {children}
        </DocumentReferenceServiceProvider>
      </ConsentServiceProvider>
    </AuditEventServiceProvider>
  );
};

const BaseServiceProviders: React.FC<ServiceProvidersProps> = ({
  children,
}) => {
  return (
    <OrganizationServiceProvider>
      <LocationServiceProvider>
        <HealthcareServiceServiceProvider>
          <PractitionerServiceProvider>
            <PractitionerRoleServiceProvider>
              <RelatedPersonServiceProvider>
                <ListServiceProvider>
                  <DuplicateMatchServiceProvider>
                  <CareViewAnchorServiceProvider>
                  <ScheduleServiceProvider>
                    <AppointmentServiceProvider>
                      <EncounterServiceProvider>
                        <EpisodeOfCareServiceProvider>
                          <TaskServiceProvider>
                            <FlagServiceProvider>
                              <DeviceServiceProvider>
                                <CoverageServiceProvider>
                                  <InvoiceServiceProvider>
                                    <PaymentServiceProvider>
                                    <ProofingServiceProvider>
                                    <OrgAuthorizationServiceProvider>
                                    <ScribeServiceProvider>
                                    {/* Card 263 E3 — note autosave. OUTSIDE ScribeServiceProvider in
                                        meaning even though it nests inside it here: writing a note is not
                                        the paid add-on, and nothing in this provider touches the scribe. */}
                                    <EncounterNoteDraftProvider>
                                    {/* The PRIVATE note's autosave, and it sits beside the clinical
                                        note's for the reason card 1035 exists: the two tabs behaving
                                        oppositely is the defect, not the missing feature. */}
                                    <PatientNoteDraftProvider>
                                    {/* What a saved note offers to put on the record. It sits inside
                                        the note providers because that is the only surface that asks,
                                        and the editor reads it through a TOLERANT accessor - a
                                        suggestion feature must never take note writing down with it. */}
                                    <RecordProposalProvider>
                                    {/* Beside the proposals and for the same reason: this is what the
                                        clinician adds most often, read through the same tolerant
                                        accessor so its absence costs a shortcut list and nothing else. */}
                                    <FrequentRecordItemsProvider>
                                    <ChargeItemDefinitionServiceProvider>
                                      <OrgNoteServiceProvider>
                                        <BillingExportServiceProvider>
                                        <CampaignServiceProvider>
                                        {children}
                                        </CampaignServiceProvider>
                                        </BillingExportServiceProvider>
                                      </OrgNoteServiceProvider>
                                    </ChargeItemDefinitionServiceProvider>
                                    </FrequentRecordItemsProvider>
                                    </RecordProposalProvider>
                                    </PatientNoteDraftProvider>
                                    </EncounterNoteDraftProvider>
                                    </ScribeServiceProvider>
                                    </OrgAuthorizationServiceProvider>
                                    </ProofingServiceProvider>
                                    </PaymentServiceProvider>
                                  </InvoiceServiceProvider>
                                </CoverageServiceProvider>
                              </DeviceServiceProvider>
                            </FlagServiceProvider>
                          </TaskServiceProvider>
                        </EpisodeOfCareServiceProvider>
                      </EncounterServiceProvider>
                    </AppointmentServiceProvider>
                  </ScheduleServiceProvider>
                  </CareViewAnchorServiceProvider>
                  </DuplicateMatchServiceProvider>
                </ListServiceProvider>
              </RelatedPersonServiceProvider>
            </PractitionerRoleServiceProvider>
          </PractitionerServiceProvider>
        </HealthcareServiceServiceProvider>
      </LocationServiceProvider>
    </OrganizationServiceProvider>
  );
};

const SummaryServiceProviders: React.FC<ServiceProvidersProps> = ({
  children,
}) => {
  return (
    <AllergyIntoleranceServiceProvider>
      <AdverseEventServiceProvider>
        <ConditionServiceProvider>
          <ProcedureServiceProvider>
            <FamilyMemberHistoryServiceProvider>
              <ClinicalImpressionServiceProvider>
                <DetectedIssueServiceProvider>
                  {children}
                </DetectedIssueServiceProvider>
              </ClinicalImpressionServiceProvider>
            </FamilyMemberHistoryServiceProvider>
          </ProcedureServiceProvider>
        </ConditionServiceProvider>
      </AdverseEventServiceProvider>
    </AllergyIntoleranceServiceProvider>
  );
};

const DiagnosticsServiceProviders: React.FC<ServiceProvidersProps> = ({
  children,
}) => {
  return (
    <ObservationServiceProvider>
      <MediaServiceProvider>
        <ImagingStudyServiceProvider>
          <DiagnosticReportServiceProvider>
            <QuestionnaireServiceProvider>
              {/*
                 CARD 486's MISSING HALF. `QuestionnairesPage` consumes `usePublicFormServiceContext`,
                and this provider was defined but mounted NOWHERE — `PublicFormServiceProvider` appeared
                only inside its own definition file, never in this tree, on any branch.

                So the page threw on every render: "usePublicFormServiceContext must be used within a
                PublicFormServiceProvider". That is not a broken screen among several — the error boundary
                replaces the whole chrome INCLUDING the sidebar, so there is no nav to leave by, Dismiss
                does not recover, and `#/dashboard` itself crashes the same way. A PLATFORM MANAGER LANDS
                on this route, so that entire workspace was unreachable; every other role hits it the
                moment they open Forms/Questionnaires.

                 It belongs HERE, inside QuestionnaireServiceProvider, for two reasons rather than
                convenience: the page renders public forms and clinical questionnaires as two sections of
                one screen, so anything holding the questionnaire context needs this one too; and this
                service's only dependency is `useHttpService`, which is already available at this depth —
                the sibling above it proves that.
              */}
              <PublicFormServiceProvider>
                <ActivityDefinitionServiceProvider>
                  <QuestionnaireResponseServiceProvider>
                    <BodyStructureServiceProvider>
                      {children}
                    </BodyStructureServiceProvider>
                  </QuestionnaireResponseServiceProvider>
                </ActivityDefinitionServiceProvider>
              </PublicFormServiceProvider>
            </QuestionnaireServiceProvider>
          </DiagnosticReportServiceProvider>
        </ImagingStudyServiceProvider>
      </MediaServiceProvider>
    </ObservationServiceProvider>
  );
};

const MedicationsServiceProviders: React.FC<ServiceProvidersProps> = ({
  children,
}) => {
  return (
    <MedicationRequestServiceProvider>
      <MedicationAdministrationServiceProvider>
        <MedicationDispenseServiceProvider>
          <MedicationStatementServiceProvider>
            <MedicationServiceProvider>
              <ImmunizationServiceProvider>
                <ImmunizationEvaluationServiceProvider>
                  <ImmunizationRecommendationServiceProvider>
                    {children}
                  </ImmunizationRecommendationServiceProvider>
                </ImmunizationEvaluationServiceProvider>
              </ImmunizationServiceProvider>
            </MedicationServiceProvider>
          </MedicationStatementServiceProvider>
        </MedicationDispenseServiceProvider>
      </MedicationAdministrationServiceProvider>
    </MedicationRequestServiceProvider>
  );
};

const CareProvisionServiceProviders: React.FC<ServiceProvidersProps> = ({
  children,
}) => {
  return (
    <CarePlanServiceProvider>
      <CareTeamServiceProvider>
        <CollaborationTeamServiceProvider>
          <GoalServiceProvider>
            <NutritionOrderServiceProvider>
              <VisionPrescriptionServiceProvider>
                <RiskAssessmentServiceProvider>
                  {children}
                </RiskAssessmentServiceProvider>
              </VisionPrescriptionServiceProvider>
            </NutritionOrderServiceProvider>
          </GoalServiceProvider>
        </CollaborationTeamServiceProvider>
      </CareTeamServiceProvider>
    </CarePlanServiceProvider>
  );
};
const RequestResponseServiceProviders: React.FC<ServiceProvidersProps> = ({
  children,
}) => {
  return (
    <CommunicationServiceProvider>
      <DeviceRequestServiceProvider>
        <DeviceUseStatementServiceProvider>
          <FormSubmissionNotificationProvider>
            {children}
          </FormSubmissionNotificationProvider>
        </DeviceUseStatementServiceProvider>
      </DeviceRequestServiceProvider>
    </CommunicationServiceProvider>
  );
};

const ClinicalServiceProviders: React.FC<ServiceProvidersProps> = ({
  children,
}) => {
  return (
    <SummaryServiceProviders>
      <DiagnosticsServiceProviders>
        <MedicationsServiceProviders>
          <CareProvisionServiceProviders>
            <RequestResponseServiceProviders>
              {children}
            </RequestResponseServiceProviders>
          </CareProvisionServiceProviders>
        </MedicationsServiceProviders>
      </DiagnosticsServiceProviders>
    </SummaryServiceProviders>
  );
};

const FhirServiceProviders: React.FC<ServiceProvidersProps> = ({
  children,
}) => {
  return (
    <BaseServiceProviders>
      <FoundationServiceProviders>
        <ClinicalServiceProviders>{children}</ClinicalServiceProviders>
      </FoundationServiceProviders>
    </BaseServiceProviders>
  );
};

const PatientProfilePage = () => {
  const { id } = useParams();
  return id ? <PractitionerEditPatientProfilePage /> : <ProfilePage />;
};

// Org-internal notes section (staff chart nav, Task 11). patientState is loaded by the parent
// PatientPage before the Outlet renders this route, same source PatientTasks/PatientAppointments
// already read from context - no separate fetch here.
// Notes are staff-only: this route lives in the shared renderPatientRoutes() (reused by the
// patient-self route too), so we hard-gate it to staff here - matching the staff-only nav link
// and the server authz that denies /R4/Basic to patients/related-persons. Defense-in-depth: a
// patient/related-person reaching this path directly renders nothing rather than a dead form.
const PatientNotesSection = () => {
  const { patientState } = usePatientServiceContext();
  const { currentUser, USER_ROLES } = useAuthServiceContext();
  const isPatient = [USER_ROLES.PATIENT, USER_ROLES.RELATED_PERSON].includes(
    currentUser?.fhir?.resourceType as string,
  );
  if (isPatient || !patientState?.id) return null;
  return <PatientNotes patientId={patientState.id} />;
};

// - the patient-scoped access log. STAFF-ONLY, gated here for exactly the reason
// PatientNotesSection above is: this route lives in the shared renderPatientRoutes(), which the
// patient-SELF portal also mounts, and the server route admits practitioners/receptionists/admins only.
// A patient or related person reaching this path directly would otherwise render a component whose one
// request is guaranteed to 403 - they have their own cross-org feed at My History.
const PatientAccessLogSection = () => {
  const { patientState } = usePatientServiceContext();
  const { currentUser, USER_ROLES } = useAuthServiceContext();
  const isPatient = [USER_ROLES.PATIENT, USER_ROLES.RELATED_PERSON].includes(
    currentUser?.fhir?.resourceType as string,
  );
  if (isPatient || !patientState?.id) return null;
  return <PatientAccessLog patientId={patientState.id} />;
};

// Care-view anchor list section (Capability B2, Task 9). AnchorList reads the patient from
// context - same pattern as PatientNotesSection above - and is read-only for staff + patient-self,
// so no role gate here (unlike PatientNotesSection, which is staff-only).
const AnchorListSection = () => {
  const { patientState } = usePatientServiceContext();
  if (!patientState?.id) return null;
  return <AnchorList patient={patientState} />;
};

// Care-view anchor detail section (Capability B2, Task 9). Reads:anchorId from the route params.
const AnchorViewSection = () => {
  const { anchorId } = useParams();
  return anchorId ? <AnchorView anchorId={anchorId} /> : null;
};

// Shared between the patient-SELF portal (under RequirePatient) and the STAFF "view a patient"
// mounts (under RequirePractitioner, patients/:id). `patientPay` is passed true ONLY by the
// self mount so the portal "Pay now" button + return poll never appear in the staff view.
// `selfView` marks the PATIENT'S OWN mount (/dashboard/patient/*) as opposed to the two STAFF mounts
// (/dashboard/patients/:id/*). It exists because a couple of these routes belong under the staff
// patient-record shell but not under the patient's own: My Invoices is billing rather than a clinical
// record and now has its own standalone page (see MyInvoicesPage), so keeping it here too would leave
// two live URLs for the same surface, one of them wearing the wrong "My Records" header.
const renderPatientRoutes = ({ patientPay = false, selfView = false }: { patientPay?: boolean; selfView?: boolean } = {}) => {
  return (
    <>
      {/* Card 276 — on the PATIENT'S OWN chart the index is the record itself, not a redirect into
          one leaf of it. This is what the patient home's "My visits & results" door opens onto; sent
          to `profile` it would open onto a screen with no way onward, which is what made the door a
          dead end.  The STAFF mounts keep the redirect: a clinician opening a chart wants the
          patient in front of them, and they already have `PatientChartSidebar` to move around. */}
      {/* CARD 747 — the approved record replaces the visit-first grouping that stood here.
           Same door, different organising rule: that page nested results UNDER the visit that
          produced them, which is only right for the results a visit produced. A prescription
          written between visits, or a lab a patient walked in for, had nowhere to go.  One merged
          stream of events, newest first, and the visit becomes a container you OPEN rather than a
          bucket everything else is sorted into. */}
      {/* AN EVENT IS A CONTAINER, so the visit rows in the stream have to open onto something.
           THE CONTAINERS ARE CHILDREN OF THE STREAM, NOT SIBLINGS OF IT, and that one word is the
          whole fix. As siblings they rendered into the same outlet, so a detail match REMOVED
          `RecordStream` from the tree — and every filter chip, the search term and the scroll
          position lived inside the component that went away. A patient filtered to a condition and a
          year, searched inside it, opened one result and pressed back, and landed on the unfiltered
          top of the stream.
           Nested, the stream stays mounted and renders the detail as an OVERLAY through its own
          outlet. The state survives because nothing destroys it: there is nothing to serialise into
          the URL and no restore path to keep correct forever.
           The address is unchanged, deliberately. Opening from the list pushes it and never leaves
          the stream; arriving at it cold mounts the stream and opens the overlay on top.
           selfView ONLY, unchanged: a clinician opening a chart already has the encounter screen,
          and mounting a patient-facing container under the staff chart would change the staff chart
          as a side effect — which card 747 explicitly forbids. */}
      <Route element={selfView ? <RecordStream /> : <Navigate to="profile" />}>
        <Route index element={null} />
        {selfView && <Route path="visit/:visitId" element={<VisitDetail />} />}
        {/* The other container. The stream's "Blood test · 4 results" row promises the four are
            one tap away, and it emits this path. */}
        {selfView && <Route path="result/:resultId" element={<ResultDetail />} />}
      </Route>
      <Route path="profile" element={<PatientProfilePage />} />
      <Route path="related-persons" element={<RelatedPersonsPage />} />
      <Route
        path="related-persons/:relatedPersonId"
        element={<EditRelatedPersonPage />}
      />
      <Route path="tasks" element={<PatientTasks />} />
      <Route path="tasks/:taskId" element={<PatientTaskPage />} />
      <Route path="notes" element={<PatientNotesSection />} />
      <Route path="access-log" element={<PatientAccessLogSection />} />
      <Route path="documents" element={<DocumentReferences />} />
      <Route
        path="documents/:documentId"
        element={<EditDocumentReferencePage />}
      />
      <Route
        path="questionnaire-responses"
        element={<PatientQuestionnaireResponses />}
      />
      <Route
        path="questionnaire-responses/:questionnaireResponseId"
        element={<PatientQuestionnaireResponse />}
      />
      <Route path="appointments" element={<PatientAppointments />} />
      <Route path="communication-requests" element={<PatientMessagesPage />} />
      <Route path="clinical" element={<ClinicalDataPage />}>
        <Route index element={<Navigate to="family-history" />} />
        <Route path="family-history" element={<FamilyMemberHistories />} />
        <Route
          path="family-history/:familyHistoryId"
          element={<EditFamilyMemberHistoryPage />}
        />
        <Route path="allergy-intolerances" element={<AllergyIntolerances />} />
        <Route
          path="allergy-intolerances/:allergyIntoleranceId"
          element={<EditAllergyIntolerancePage />}
        />
        <Route path="conditions" element={<Conditions />} />
        <Route path="conditions/:conditionId" element={<EditConditionPage />} />
        <Route path="procedures" element={<Procedures />} />
        <Route path="procedures/:procedureId" element={<EditProcedurePage />} />
        <Route path="adverse-events" element={<AdverseEvents />} />
        <Route
          path="adverse-events/:adverseEventId"
          element={<EditAdverseEventPage />}
        />
        <Route path="clinical-impressions" element={<ClinicalImpressions />} />
        <Route
          path="clinical-impressions/:clinicalImpressionId"
          element={<EditClinicalImpressionPage />}
        />
        <Route path="detected-issues" element={<DetectedIssues />} />
        <Route
          path="detected-issues/:detectedIssueId"
          element={<EditDetectedIssuePage />}
        />
      </Route>
      <Route path="diagnostics" element={<DiagnosticsDataPage />}>
        <Route index element={<Navigate to="observations" />} />
        <Route path="observations" element={<Observations />} />
        <Route
          path="observations/:observationId"
          element={<EditObservationPage />}
        />
        <Route path="body-structures" element={<BodyStructures />} />
        <Route
          path="body-structures/:bodyStructureId"
          element={<EditBodyStructurePage />}
        />
        <Route path="diagnostics-reports" element={selfView ? <ResultsPage /> : <DiagnosticReports />} />
        <Route
          path="diagnostics-reports/:diagnosticsReportId"
          element={<DiagnosticReportRoute />}
        />
        <Route path="media" element={<Media />} />
        <Route path="media/:mediaId" element={<EditMediaPage />} />
        <Route path="imaging-studies" element={<ImagingStudies />} />
        <Route path="imaging-studies/:studyId" element={<ImagingStudyViewer />} />
      </Route>
      <Route path="medications" element={<PatientMedicationsPage />}>
        {/* The approved medications page is the destination itself, not a redirect into one of
            the two resource lists it merges. */}
        <Route index element={<MedicationsOverview />} />
        <Route
          path="medication-statements"
          element={<MedicationStatements />}
        />
        <Route
          path="medication-statements/:medicationStatementId"
          element={<EditMedicationStatementPage />}
        />
        <Route path="medication-requests" element={<MedicationRequests />} />
        <Route
          path="medication-requests/:medicationRequestId"
          element={<EditMedicationRequestPage />}
        />
        <Route
          path="medication-administrations"
          element={<MedicationAdministrations />}
        />
        <Route
          path="medication-administrations/:medicationAdministrationId"
          element={<EditMedicationAdministrationPage />}
        />
        <Route path="medication-dispenses" element={<MedicationDispenses />} />
        <Route
          path="medication-dispenses/:medicationDispenseId"
          element={<EditMedicationDispensePage />}
        />
        <Route path="immunizations" element={<Immunizations />} />
        <Route
          path="immunizations/:immunizationId"
          element={<EditImmunizationPage />}
        />
        <Route
          path="immunization-evaluations"
          element={<ImmunizationEvaluations />}
        />
        <Route
          path="immunization-evaluations/:immunizationEvaluationId"
          element={<EditImmunizationEvaluationPage />}
        />
        <Route
          path="immunization-recommendations"
          element={<ImmunizationRecommendations />}
        />
        <Route
          path="immunization-recommendations/:immunizationRecommendationId"
          element={<EditImmunizationRecommendationPage />}
        />
      </Route>
      <Route path="device-data" element={<DeviceDataPage />}>
        <Route index element={<Navigate to="devices" />} />
        <Route path="devices" element={<Devices />} />
        <Route path="devices/:deviceId" element={<EditDevicePage />} />
        <Route path="device-use-statements" element={<DeviceUseStatements />} />
        <Route
          path="device-use-statements/:deviceUseStatementId"
          element={<EditDeviceUseStatementPage />}
        />
        <Route path="device-requests" element={<DeviceRequests />} />
        <Route
          path="device-requests/:deviceRequestId"
          element={<EditDeviceRequestPage />}
        />
      </Route>
      <Route path="care-provision" element={<CareProvisionPage />}>
        {/* The approved page is the destination, not a redirect into the care-plans list. */}
        <Route index element={<CarePlansOverview />} />
        <Route path="care-plans" element={<CarePlans />} />
        <Route path="care-plans/:carePlanId" element={<EditCarePlanPage />} />
        <Route path="care-teams" element={<CareTeams />} />
        <Route path="care-teams/:careTeamId" element={<EditCareTeamPage />} />
        <Route path="outside-providers" element={<OutsideProviders />} />
        <Route path="goals" element={<Goals />} />
        <Route path="goals/:goalId" element={<GoalRouteRedirect />} />
        <Route path="nutrition-orders" element={<NutritionOrders />} />
        <Route
          path="nutrition-orders/:nutritionOrderId"
          element={<EditNutritionOrderPage />}
        />
        <Route path="risk-assessments" element={<RiskAssessments />} />
        <Route
          path="risk-assessments/:riskAssessmentId"
          element={<EditRiskAssessmentPage />}
        />
        <Route path="referrals" element={<PatientReferrals />} />
        {/* Beside referrals, on the shelf the other request-family resources already share. A
            practitioner orders from a visit AND between visits, and this is the only surface that
            covers both -- the encounter screen has no ordering area at all. */}
        <Route path="diagnostic-orders" element={<PatientDiagnosticOrders />} />
        <Route path="vision-prescriptions" element={<VisionPrescriptions />} />
        <Route
          path="vision-prescriptions/:visionPrescriptionId"
          element={<EditVisionPrescriptionPage />}
        />
      </Route>
      <Route path="management" element={<PatientManagementPage />}>
        <Route index element={<Navigate to="encounters" />} />
        {/* The patient's own Visits page; staff keep the encounter list. */}
        <Route path="encounters" element={selfView ? <VisitsPage /> : <Encounters />} />
        <Route path="encounters/:encounterId" element={<EditEncounterPage />} />
        <Route
          path="encounters/:encounterId/:appointmentId"
          element={<EditEncounterPage />}
        />
        {/* Courses of care are listed on the patient's Visits page. */}
        <Route path="episodes-of-care" element={selfView ? <Navigate to="/dashboard/patient/management/encounters" replace /> : <EpisodesOfCare />} />
        <Route
          path="episodes-of-care/:episodeOfCareId"
          element={<EditEpisodeOfCarePage />}
        />
      </Route>
      <Route path="insurance" element={<CoverageListPage />} />
      {/* Adding and editing open as an overlay over the list; "new" arrives as the coverageId. */}
      <Route path="insurance/:coverageId" element={<CoverageListPage />} />
      {/* Read-only — canManage=false hides New Invoice / status actions (Task 9's patient portal).
          patientPay enables the portal-only "Pay now" button + return-from-redirect poll (Slice B);
          the staff view never gets it (Slice C2).
          STAFF MOUNTS ONLY: the patient's own invoices moved to the standalone /dashboard/my-invoices
          (MyInvoicesPage), because this shell prints a "My Records" header that is wrong for billing. */}
      {!selfView && (
        <Route path="invoices" element={<PatientInvoiceList canManage={false} patientPay={patientPay} />} />
      )}
      {/* STAFF MOUNTS ONLY. Point-in-time reconstruction ("View as of…") and care-view anchors are
          clinical/evidentiary tooling — an anchor exists to prove what a clinician was looking at when
          they made a decision — so they are not part of the patient portal. Removed from the
          patient-self mount along with their entry points (PatientPage's header buttons and
          EncounterPage's "View care-view anchor" action), so no patient-reachable link is left
          pointing at a route that no longer exists. */}
      {/* The staff Record states a refusal where the patient's record cannot be read. */}
      {!selfView && <Route path="record" element={<StaffRecordView sections={RECORD_SECTION_GROUPS} />} />}
      {!selfView && <Route path="snapshot" element={<PatientSnapshot />} />}
      {!selfView && <Route path="anchors" element={<AnchorListSection />} />}
      {!selfView && <Route path="anchors/:anchorId" element={<AnchorViewSection />} />}
    </>
  );
};

// D4, Task 12 (Spencer's ruling, 2026-08-04): "account recovery is a floor, not billing
// gated." OrganizationCheck runs three checks before any route renders - BAA-inactive, a
// suspended/canceled subscription, and a transient org-fetch failure that calls logout() - and for
// every other route that's correct: those three states mean "the portal is down." For these two
// routes it means something categorically worse. /credential-unlock is the ONLY door back into an
// account the patient locked themselves after reporting it compromised, with NO staff override by
// design; /credential-revert is the "wasn't me" link that puts them in that locked state in the
// first place. A practice's declined card, a lapsed BAA, or one org-lookup blip must never be able
// to strand a patient outside their own medical record for a reason they cannot influence.
//
// A SIBLING <Routes> BLOCK INSIDE OrganizationCheck IS NOT ENOUGH - OrganizationCheck would still
// run and could blank the screen or call logout() before the sibling ever gets a chance to render.
// This has to short-circuit BEFORE OrganizationCheck mounts at all. (It used to say "mirroring the
// getMountContext() === 'public' branch below" - that branch was deleted with, because the
// public form is a cross-origin frame now and must never render inside a practice's own document.)
// Do not "fix" this by moving the two routes back inside
// OrganizationCheck's children - see
// src/pages/CredentialUnlockPage/__tests__/credentialRoutesArePublic.test.ts, which pins both this
// and the pre-existing RequireAuth exemption, and reds if either is undone.
//
// Both pages are wrapped in their own ErrorBoundary (harmless here - ErrorBoundary holds no context
// of its own): /credential-unlock is the one page on this entire site where an uncaught render error
// must not mean a blank screen, since there is no other way in.
const CREDENTIAL_RECOVERY_PATHS = ['/credential-revert', '/credential-unlock', '/recover-by-phone'];
const isCredentialRecoveryPath = (pathname: string): boolean =>
  CREDENTIAL_RECOVERY_PATHS.includes(pathname);

const AppRoutesGate = () => {
  const { pathname } = useLocation();
  const { crossPortalConflict, agencyTermsOwed, invitedBack } = useAuthServiceContext();

  if (pathname === '/portal-departure') return <PortalDeparturePage />;

  if (isCredentialRecoveryPath(pathname)) {
    return (
      <ErrorBoundary>
        <Routes>
          <Route path="/credential-revert" element={<CredentialRevertPage />} />
          <Route path="/credential-unlock" element={<CredentialUnlockPage />} />
          <Route path="/recover-by-phone" element={<PhoneRecoveryPage />} />
        </Routes>
      </ErrorBoundary>
    );
  }

  // An emailed invoice pay link is opened by whoever holds it, signed in or not, and never as anyone's session.
  if (pathname === PAY_LINK_PATH) {
    return (
      <ErrorBoundary>
        <Routes>
          <Route path={PAY_LINK_PATH} element={<InvoicePayPage />} />
        </Routes>
      </ErrorBoundary>
    );
  }

  /**
 * - asked BEFORE the session is taken, and therefore ahead of everything else.
 *
 * It sits OUTSIDE `OrganizationCheck` deliberately. A staff session restored on the patient mount
 * has not resolved an identity, so the org checks below it either cannot run or would run for the
 * wrong audience - and any of them reaching `logout()` first would destroy the very session this
 * exists to protect. The question has to come before anything that might answer it by accident.
 */
  if (crossPortalConflict) {
    return <CrossPortalGate holding={crossPortalConflict} />;
  }

  // Same placement and reason as the gate above: the session is still live, and nothing below may end it.
  if (agencyTermsOwed) {
    return <AgencyTermsGate />;
  }

  if (invitedBack) {
    return <InvitedBackGate />;
  }

  return (
    <>
      {/* The one way out that is reachable everywhere this gate is - OrganizationCheck below renders
          nothing until a session resolves, so /login, the resolving spinner and every early return it
          can take all sit under this instead of inside the frame. Self-gating: renders nothing outside
          Sandbox Mode, and steps aside once the API confirms the sandbox and the banner's own Leave
          takes over. */}
      <SandboxModeEscape />
      <OrganizationCheck>
            {/* Card 288 — inside OrganizationCheck so it only runs for a resolved, signed-in session,
                and OUTSIDE the routes so navigating does not remount the clock and reset the hour. */}
            <IdleTimeout>
            <NotificationLinkGate>
            <PaginatorServiceProvider>
              <ErrorBoundary>
              <Routes>
                {/* Public routes */}
                <Route path="/" element={<RootEntry />} />
                <Route path="/login" element={<LoginRedirect />} />
                <Route path="/signup" element={<SignupRedirect />} />
                {/* Card 073 S1b — the emailed care-team invitation link. PUBLIC on purpose and it
                    MUST stay outside RequireAuth: the invitee has no Akashic account yet (accepting
                    is what creates one), so gating this on a session makes the invitation unusable.
                    The endpoint is Authorizer: NONE for the same reason — the emailed token is the
                    only thing that can authenticate them. This is where EXTERNAL_INVITE_ACCEPT_URL
                    must point. */}
                <Route path="/accept-invitation" element={<AcceptCareTeamInvitePage />} />
                {/* A practice's clinician invitation. Public so the link survives a signed-out
                    arrival: it keeps the token for this session and goes through sign-in, and the
                    dashboard asks once the person is signed in. */}
                <Route path="/clinician-invitation" element={<ClinicianInvitationLanding />} />
                {/* The owner email's one Accept button. Public: the owner may have no account yet, and the
                    link token is the only key. Opening it claims nothing; the press does. */}
                <Route path="/owner-accept" element={<OwnerAcceptLanding />} />

                <Route element={<RequireAuth />}>
                  {/* DashboardPage redirect */}
                  <Route path="/" element={<Navigate to="/dashboard/home" />} />

                  {/* DashboardPage */}
                  <Route path="/dashboard" element={<>{isWpAdminMount() && <WordPressFormPickerSync />}<DashboardPage /></>}>
                    <Route index element={<Navigate to="home" />} />
                    <Route path="home" element={<HomePageRedirect />} />

                    {/* The owner accepts the MSA here, outside the Organization page an owner may not be able to open. */}
                    <Route element={<MsaRecoveryAccess fallback={<RequireBaaSheet />} />}>
                      <Route path="practice-agreement" element={<MsaAcceptPage />} />
                    </Route>

                    {/* Organization */}
                    <Route path="organization" element={<OrganizationPage />}>
                      <Route element={<RequireStaffPermission section="organization" />}>
                        <Route path="locations" element={<LocationsPage />} />
                        <Route
                          path="healthcare-services"
                          element={<HealthcareServicesPage />}
                        />
                      </Route>
                      <Route element={<RequireStaffPermission section="organization" manage />}>
                        <Route
                          path="locations/:locationId"
                          element={<EditLocationPage />}
                        />
                        <Route
                          path="healthcare-services/:healthcareServiceId"
                          element={<EditHealthcareServicePage />}
                        />
                      </Route>
                      <Route
                        path="practitioners/*"
                        element={<Navigate to="/dashboard/staff" replace />}
                      />
                      <Route element={<RequireBaaSheet />}>
                        <Route path="baa" element={<BaaPage />} />
                      </Route>
                      {/* What the practice runs and the tests it offers. `organization: manage`
                          rather than `diagnostics`: that section governs the WORK, and curating
                          the catalogue is configuration, beside locations and services. */}
                      <Route element={<RequireStaffPermission section="organization" manage />}>
                        <Route path="diagnostics" element={<DiagnosticsPage />} />
                        <Route path="booking-reminders" element={<BookingAndRemindersPage />} />
                        <Route path="referrals" element={<ReferralsSettingsPage />} />
                        <Route path="agreements" element={<AgreementsPage />} />
                        <Route path="clinician-readiness" element={<ClinicianReadinessPage />} />
                        <Route path="account" element={<PracticeAccountPage />} />
                      </Route>
                    </Route>

                    {/* Profile routes */}
                    <Route path="profile" element={<ProfilePage />} />
                    <Route path="profile/edit" element={<EditProfilePage />} />
                    {/* Card 077 S4d Phase 2 — gated on the `campaigns` section, exactly as billing is
                        on `billing`. A practice with campaigns:none never sees the route OR the nav
                        entry, and the server refuses independently — the client gate is convenience,
                        never the boundary. */}
                    <Route element={<RequireStaffPermission section="campaigns" />}>
                      <Route path="campaigns" element={<SandboxDisabledRoute />}>
                        <Route index element={<CampaignsPage />} />
                        <Route path="sending-domain" element={<CampaignSendingDomainPage />} />
                        {/* Both served by ONE component: /new starts empty, /:id loads. `new` is
                            declared FIRST so it is not captured by the `:id` param. */}
                        <Route path="new" element={<CampaignComposer />} />
                        <Route path=":id" element={<CampaignComposer />} />
                      </Route>
                    </Route>
                    <Route element={<RequireStaffPermission section="billing" />}>
                      <Route path="billing">
                        <Route index element={<Navigate to="overview" replace />} />
                        <Route path="overview" element={<BillingOverviewPage />} />
                        <Route path="invoices" element={<BillingInvoicesPage />} />
                        <Route path="claims" element={<BillingClaimsPage />} />
                        <Route path={billingInsuranceRoute} element={<BillingInsurancePage />} />
                        <Route path="pricing" element={<PricingOptionsPage />} />
                        {/* Card 319 scope item 3 — payments setup moved here from Platform Manager.
                            The practice's Stripe connection decides whether a patient can pay a bill,
                            so it belongs beside the bills. */}
                        <Route path="payments" element={<PatientPaymentSettingsPage />} />
                        <Route path="export" element={<BillingExportPage />} />
                      </Route>
                    </Route>

                    {/* Card 608 -- the referral coordinator's queue.
                         NOT behind RequireStaffPermission. The coordinator ROLE carries no permission
                        profile by design (card 605): the workspace is workflow, and access stays exactly
                        where it was. Gating this on a permission section would ask for reach the role was
                        deliberately never given, and the screen would 403 for the only people it is for.
                         What it shows is already fenced server-side: the queue route forces the caller's
                        own organization tag and returns a projection, not the referrals themselves. */}
                    <Route path="referrals" element={<ReferralsPage />} />

                    {/* Records requests: `view` to read, as the API gates it; writes check manage on the page. */}
                    <Route element={<RequireStaffPermission section="records" />}>
                      <Route path="records" element={<RecordsPage />} />
                      {/* Connections to other systems. The return route is where the server's SMART callback sends the browser
                          with a one-time claim; it is registered per practice host, so its path does not move. */}
                      <Route path="records/connections" element={<RecordsConnections />} />
                      <Route path="records/connections/return" element={<RecordsConnectionReturn />} />
                    </Route>

                    {/* The lab queue -- every order this practice is working, across patients.
                        BEHIND RequireStaffPermission, and this is where it differs from the referral
                        queue above. That one is deliberately ungated because the coordinator role
                        carries no permission profile by design. Lab work DOES have one: the
                        `diagnostics` section exists so a practice can employ a lab tech who reaches
                        the queue and nothing else, and the server gates the route on `view`.
                        Leaving the client open would render a screen that then 403s -- the shape
                        card 124 produced when a section the UI offered was refused by the API. */}
                    <Route element={<RequireStaffPermission section="diagnostics" />}>
                      {/* The bench sits beside the queue rather than replacing it: one is worked by
                          specimen and one by order, and the epic keeps both. Same `view` gate, and
                          for the same reason -- somebody can be shown the bench before the practice
                          trusts them to accession against a patient. */}
                      <Route path="bench" element={<BenchPage />} />
                      <Route path="diagnostic-orders" element={<DiagnosticOrdersPage />} />
                      {/* `view`, like the queue beside it: a tech the practice has not yet trusted
                          to write to a record can still see that a fax arrived, which is how
                          somebody knows to fetch the person who can. The page offers typing one in
                          and matching only on `manage`, which is the split the API makes. */}
                      <Route path="inbound-requisitions" element={<InboundRequisitionsPage />} />
                      {/* Laboratory results that came back electronically and wait for a person to match them. The
                          same `view` gate; matching and setting aside are offered only on `manage`. */}
                      <Route path="held-lab-results" element={<HeldLabResultsPage />} />
                    </Route>

                    {/* READING IS A SECTION OF THE PRACTITIONER WORKSPACE, NOT A HAT, and it is
                        reached on the `diagnostics` permission like the queue beside it
                        (roles/diagnostics/lab-and-imaging.md section 11). The API refuses reporting,
                        release and addenda without that permission, whatever the master role. */}
                    <Route element={<RequireStaffPermission section="diagnostics" />}>
                      <Route path="reading" element={<ReadingPage />} />
                    </Route>
                    {/* Recording a result needs `manage`, not `view`. The queue's own note says a
                        lab tech may watch it in their first week before the practice trusts them to
                        write to a patient's record, and a screen that rendered on `view` would then
                        403 on submit -- offering work the API refuses. A practitioner who reads
                        studies needs the same permission; the API does not admit them on master role. */}
                    <Route element={<RequireStaffPermission section="diagnostics" manage />}>
                      <Route
                        path="diagnostic-orders/:orderId/result"
                        element={<RecordDiagnosticResult />}
                      />
                      {/* Booking now opens over the worklist; an old link lands there. */}
                      <Route path="diagnostic-orders/:orderId/schedule" element={<Navigate to="/dashboard/diagnostic-orders" replace />} />
                    </Route>

                    {/* CARD 636 — the practice's own fax account. Beside the referral workspace it
                        serves rather than under Billing: faxing is how a referral leaves the building,
                        and the coordinator who hits "this practice has not set up faxing" is the one who
                        needs to find it.

                         IT WAS REGISTERED INSIDE `RequirePatient` AND WAS THEREFORE UNREACHABLE BY THE
                        ONLY PEOPLE IT IS FOR. Found in a browser on 2026-08-23: clicking "Faxing" in the
                        Referrals workspace navigated to the PROFILE page — the guard did not match, so
                        the path fell through to the dashboard's default child.  It failed as a WRONG
                        PAGE rather than as an error, which is why nothing reported it: the sidebar still
                        rendered, the workspace was still Referrals, and only the content was somebody
                        else's screen.
                         Its neighbour `care-teams` legitimately IS a patient route (the patient
                        portal's Collaboration Teams, hidden from a minor by nav id) — only this one was
                        in the wrong group. */}
                    <Route path="fax-settings" element={<FaxSettingsPage />} />

                    {/* Support - a practice raising a ticket from the assistant's escalation form
                        (SetupHelpWidget) and following it afterwards. NOT behind RequireStaffPermission,
                        the same reasoning as referrals and fax-settings just above: reporting that the
                        product is broken is not itself a permissioned capability, and gating this on a
                        section would refuse the screen to the very role most likely to need it - whoever
                        hit the broken thing. The route is the cross-repo contract the emailed
                        "ticket answered" link resolves to (see organizationPortalUrl.ts's fragment
                        convention in akashic-infrastructure); it must not move without updating that
                        builder to match. */}
                    <Route path="support" element={<SupportPage />} />
                    <Route path="practice-closure" element={<PracticeClosurePage />} />
                    <Route path="practice-closure/account" element={<PracticeClosurePage surface="account" />} />
                    <Route path="support/:ticketId" element={<SupportTicketDetail />} />

                    {/* Patient routes */}
                    <Route element={<RequirePatient />}>
                      <Route path="home/task/:id" element={<TaskPage />} />
                      {/* Patient Data — the patient-SELF portal: pass patientPay so the invoices page
                          shows the "Pay now" button + runs the return-from-redirect poll. */}
                      <Route path="patient" element={<PatientPage />}>
                        {renderPatientRoutes({ patientPay: true, selfView: true })}
                      </Route>
                      {/* Billing, not a clinical record — and its own top-level sidebar item. Mounted
                          here rather than inside renderPatientRoutes for the same reason my-history
                          is: that helper is shared with the STAFF patient view, and this is the
                          patient's own surface. Under the shared shell it rendered beneath a
                          "My Records" header. */}
                      <Route path="my-invoices" element={<MyInvoicesPage />} />
                      {/* Card 059 — My History: who accessed and who changed the patient's data.
                          Mounted here under RequirePatient rather than inside renderPatientRoutes,
                          because that helper is shared with the STAFF patient view and this feed is
                          the patient's own awareness tool, not a staff surface. */}
                      <Route path="my-history" element={<MyHistoryPage />} />
                      {/* A patient's own connections to other health systems. The return route is where the server's SMART
                          callback sends a patient back on their practice's portal; its path does not move. */}
                      <Route path="my-records/connections" element={<MyRecordsConnections />} />
                      <Route path="my-records/connections/return" element={<MyRecordsConnectionReturn />} />
                      {/* A patient's own support screen. Its own pair of routes rather than a flag on
                          `support` above: the server keys a patient's ticket outside every practice
                          partition, and one route serving both audiences is where they would meet.
                          Inside the patient guard, so a practitioner never lands here. */}
                      <Route path="my-support" element={<MySupportPage />} />
                      <Route path="my-support/:ticketId" element={<MySupportTicketDetail />} />
                      <Route
                        path="related-persons"
                        element={<RelatedPersonsPage isRoot={true} />}
                      />
                      <Route
                        path="related-persons/:relatedPersonId"
                        element={<EditRelatedPersonPage />}
                      />
                      {/* RETIRED, AND REDIRECTED RATHER THAN DELETED. The booking PAGE was a second,
                          outdated copy of the dialog and Spencer retired it; the dialog now hosts at
                          the frame and opens from anywhere. A bookmarked URL lands on the patient's
                          appointments instead of a stranded form - the list is where the thing they
                          were trying to reach actually is, and it carries a Book Appointment button. */}
                      <Route
                        path="book-appointment"
                        element={<Navigate to="/dashboard/my-appointments" replace />}
                      />
                      <Route element={<RequireAdultSelf />}>
                        <Route path="messages" element={<MessagesPage />} />
                      </Route>
                      <Route
                        path="my-appointments"
                        element={<PatientAppointments isRoot={true} />}
                      />
                      <Route path="settings" element={<PatientSettingsPage />} />
                      <Route path="providers" element={<MyProvidersPage />} />
                      {/* Not a page. A practice opens inside its card in the list above; this
                          keeps an old link working and carries its id across. */}
                      <Route path="providers/:orgId" element={<ProviderDeepLinkRedirect />} />
                      {/* Spencer, 2026-08-13: "care-teams should be collaboration-teams
                          unless you're looking at a true FHIR care team". This is OURS.
                          The clinical CareTeam keeps its name under care-provision. */}
                      <Route element={<RequireAdultSelf />}>
                        <Route path="collaboration-teams" element={<CareTeamsPage />} />
                        {/* A team is an overlay over the list, not a page of its own. */}
                        <Route path="collaboration-teams/:teamId" element={<CareTeamsPage />} />
                      </Route>
                    </Route>

                    {/* Staff routes */}
                    <Route element={<RequirePractitioner />}>
                      <Route element={<RequireBuiltInStaffWorkspace />}>
                        <Route element={<RequirePlatformManager alsoAdministrator />}>
                        <Route
                          path="questionnaires"
                          element={
                            <QuestionnairesPage allowPatientAssignment={false} />
                          }
                        />
                        <Route
                          path="questionnaires/templates/:templateId/:id"
                          element={<QuestionnairePage />}
                        />
                        <Route
                          path="questionnaires/search"
                          element={<QuestionnaireSearchPage />}
                        />
                        <Route
                          path="questionnaires/:id/:loincId"
                          element={<QuestionnairePage />}
                        />
                        <Route
                          path="questionnaires/:id"
                          element={<QuestionnairePage />}
                        />
                        </Route>
                        <Route element={<RequirePlatformManager />}>
                        <Route
                          path="automated-tasks"
                          element={<AutomatedTasksPage />}
                        />
                        <Route
                          path="portal-pages"
                          element={<PatientPortalPageSettings />}
                        />
                        <Route
                          path="form-submission-notifications"
                          element={<FormSubmissionNotificationsSettings />}
                        />
                        <Route element={<RequireStaffPermission section="organization" manage />}>
                          <Route path="diagnostics-setup" element={<DiagnosticsPage title="Lab and imaging setup" />} />
                        </Route>
                      </Route>
                      <Route path="receptionist" element={<ReceptionistHomePage />} />
                      <Route path="overview" element={<ClinicianOverviewGate><ClinicianOverviewPage /></ClinicianOverviewGate>} />
                      <Route
                        path="appointments"
                        element={<AppointmentsPage />}
                      />
                      {/* Another workspace is told in place, before the list mounts, never sent to Profile. */}
                      <Route path="patients" element={<OnlyInWorkspaces workspaces={PATIENT_LIST_WORKSPACES}><PatientsPage /></OnlyInWorkspaces>} />
                      {/* Card 329 — bringing an existing practice's patients in. Declared BEFORE
                          `patients/:id` so the literal segment is not read as a patient id. */}
                      <Route path="patients/import" element={<PatientImportPage />} />
                      <Route
                        path="form-submissions"
                        element={<FormSubmissionsPage />}
                      />
                      {/* Patient Data */}
                      {/* A desk-only caller at a chart address gets the desk's patient view (DeskChartGate). */}
                      {/* Inside the desk gate, so the desk view stays; any other refused workspace is told before the chart mounts. */}
                      <Route path="patients/:id" element={<DeskChartGate><OnlyInWorkspaces workspaces={CHART_WORKSPACES}><PatientPage /></OnlyInWorkspaces></DeskChartGate>}>
                        {renderPatientRoutes()}
                      </Route>
                      <Route
                        path="encounters/:encounterStateId/patients/:id"
                        element={<DeskChartGate><OnlyInWorkspaces workspaces={CHART_WORKSPACES}><PatientPage /></OnlyInWorkspaces></DeskChartGate>}
                      >
                        {renderPatientRoutes()}
                      </Route>
                      <Route
                        path="staff-collaboration-teams"
                        element={<StaffCareTeamsPage />}
                      />
                      <Route
                        path="audit-events"
                        element={<AuditEventsPage />}
                      />
                      <Route path="reports" element={<ReportsPage />} />
                      <Route path="reports/scheduling" element={<SchedulingReportPage />} />
                      <Route path="reports/:kind" element={<PracticeReportPage />} />
                      <Route path="medications" element={<MedicationsPage />} />
                      <Route
                        path="medications/:medicationId"
                        element={<EditMedicationPage />}
                      />
                      <Route path="consents" element={<ConsentsPage />} />
                      <Route
                        path="consents/:consentId"
                        element={<EditConsentPage />}
                      />
                      <Route
                        path="documents"
                        element={<DocumentReferences isRoot={true} />}
                      />
                      <Route
                        path="documents/:documentId"
                        element={<EditDocumentReferencePage isRoot={true} />}
                      />
                      </Route>

                      <Route
                        path="subscription"
                        element={<SubscriptionWorkspace><SubscriptionPage /></SubscriptionWorkspace>}
                      />
                      {/* Card 311 — the add-ons page is ABSORBED, not moved. The settled design has no
                          second screen: the subscription page IS the upgrade view, so every row shows
                          what you have and is the control for changing it.
                           The ROUTE survives as a redirect rather than being deleted. It is a live URL
                          that has been linked from the suspended-plan alert and could sit in a
                          bookmark or an email; a 404 there lands an admin who is trying to PAY US on a
                          dead end. */}
                      <Route
                        path="subscription/upgrade"
                        element={<Navigate to="/dashboard/subscription" replace />}
                      />

                      {/* Staff messaging is available to all six staff workspaces
                          (incl. Billing + HR), not just the built-in four. */}
                      <Route element={<RequireStaffWorkspace />}>
                        <Route
                          path="staff-messages"
                          element={<StaffMessagesPage />}
                        />
                      </Route>

                      <Route element={<RequireStaffPermission section="schedules" />}>
                        <Route path="schedules" element={<SchedulesPage />} />
                      </Route>
                      <Route element={<RequireStaffPermission section="staff" />}>
                        <Route path="staff" element={<UsersPage />} />
                      </Route>
                      {staffRecordRoutes(RequireStaffPermission)}
                      <Route element={<RequireStaffPermission section="staff" manage />}>
                        {/* Creating staff is an onboarding duty — delegated staff:manage, not admin-only.
                            Admin-workspace granting on the new-staff form is guarded inside NewUserPage. */}
                        <Route path="staff/new" element={<NewUserPage />} />
                      </Route>
                      <Route
                        element={(
                          <RequireAdminWorkspace redirectPath="/dashboard/staff" />
                        )}
                      >
                        {/* The permission MATRIX (what each workspace may do) stays admin-only. */}
                        <Route path="staff/permissions" element={<RolePermissionsPage />} />
                      </Route>
                      <Route
                        path="users/*"
                        element={<Navigate to="/dashboard/staff" replace />}
                      />
                    </Route>
                  </Route>
                </Route>

                <Route
                  path="/payment-success"
                  element={<PaymentSuccessPage />}
                />
                <Route path="/payment-error" element={<PaymentErrorPage />} />
                <Route path="*" element={<Navigate to="/" />} />
              </Routes>
              </ErrorBoundary>

              {/* Card 259 — this node's POSITION is why the agreement gate portalled to <body>: it is
                  rendered at the end of the tree, inside `OrganizationCheck`, so a dialog that opens on
                  first paint looked for it before it existed.
                   The real fix is in `getAkashicPortalContainer`, which now creates the node when it is
                  missing — so this can no longer be a race whatever the render order becomes. It stays
                  here because `CallOverlay` lives inside it and needs the provider tree above; the helper
                  makes its timing stop mattering rather than the position being load-bearing. */}
              <div id="akashic-overlay-root"><CallOverlay /></div>
            </PaginatorServiceProvider>
            </NotificationLinkGate>
            </IdleTimeout>
      </OrganizationCheck>
    </>
  );
};

function App() {
  // - THE IN-PAGE PUBLIC-FORM BRANCH IS GONE, AND ITS REMOVAL IS THE POINT.
  //
  // A standalone `getMountContext() === 'public'` branch used to render `<PublicFormPage />` here: the
  // anonymous form, in the practice's OWN document, beside every other script on their site.
  // replaced that with a cross-origin iframe and deleted the shortcode path that produced the mount.
  //
  // The BRANCH survived that deletion, and a branch is a door. No PHP in this plugin emits
  // `data-akashic-mount="public"` any more - so nothing we serve can reach it - but any page still
  // carrying the old markup (a page builder that stored rendered output, a cache, a hand-pasted probe)
  // re-mounted the in-page form on the current build and put the fields back in the practice's document.
  // That is not hypothetical: a leftover page on the second local WP install was still rendering the
  // in-page shell on 2026-08-21, against the current bundle.
  // Deleted rather than guarded: the frame is the only embed, so there is no second path to keep.

  // A connection return's claim and attempt leave the address on the first render, before any sign-in guard.
  useState(() => captureConnectionReturn());
  return (
    <AppServiceProviders>
      {/* CARD 500 — THIS PROVIDER MUST WRAP BOTH THE GATE AND EVERYTHING BELOW IT, and that is the whole
          fix. The gate publishes whether a mandatory Akashic agreement is still outstanding; anything that
          would open a competing dialog reads it and stays silent until it is clear.
           What it prevents, measured on a real first sign-in: the Terms of Service gate and an
          ORGANIZATION-authorization dialog open at once, with the dismissible one on top — `elementFromPoint()`
          at the centre of **Accept** returned the other dialog's overlay, and 34% of the legal text was covered
          while it was displayed for acceptance.
           NOT a z-index fix. Both dialogs carried `z-index: 1100`, so the winner was decided by DOM order
          alone — an accident that could invert on any render change. Raising one keeps the accident and picks
          a side. The sequence is the defect: a patient was asked to let an organization into their health
          record before they had accepted, or could even READ, Akashic's own Terms. */}
      <FirstSignInGateStatusProvider>
        <FirstSignInGate />
        {/* CARD 638 — A PROVIDER-LEVEL WITHHOLDING WAS TRIED HERE AND REVERTED. DO NOT RE-ADD IT.
            `<UntilAgreementsAreAnswered>` used to wrap `<FhirServiceProviders>` so that no patient-scoped
            request could be issued while an agreement was outstanding. It was reasoned about carefully,
            it had guards asserting it enclosed the providers and sat below the gate, and it BLANKED THE
            ENTIRE PATIENT PORTAL for every brand-new patient.
             THE MECHANISM, because the reasoning that missed it looked sound: `#akashic-overlay-root` —
            the container `ui/dialog` portals EVERY dialog into — is mounted inside the router, which is
            inside these providers. Withholding them removes the gate dialog's own portal target. The gate
            still ran and still opened, so Radix set `body { pointer-events: none }`, and the result was a
            blank page with no dialog, no error, and no way for the patient to accept anything.
             The person the gate exists for was the one person who could not answer it.
             THE LESSON: withholding a subtree is never local. It removes whatever else lives in it, and
            a portal target is invisible in the JSX you are reading. Verified in a browser 2026-08-23 on a
            fresh signup — a unit test cannot see it, because jsdom has no portal container either.
             The card's rule is enforced where it belongs and where it works: DashboardPage withholds the
            routed `<Outlet />` until the agreements check has ANSWERED, which is what actually stops the
            reads, because the fetching lives in the routed page rather than in these providers. */}
        <FhirServiceProviders>
        <Toaster />
        {/* An invited patient's signup phone, filled into their own record once the agreements above are answered. */}
        <SignupDetailsCompletion />
        {/* Card 128 sub-task 1 — the encounter note draft + the ONE active encounter must outlive
            navigation, so they mount ABOVE <Router> (the same reason AppVideoServiceProvider does).
            Do not move this inside the router: the draft is in-memory only and unmounting destroys it. */}
        <EncounterSessionProviders>
          <Router>
            <AppRoutesGate />
          </Router>
        </EncounterSessionProviders>
        </FhirServiceProviders>
      </FirstSignInGateStatusProvider>
    </AppServiceProviders>
  );
}

// Named for the mounted tests of the organization and authentication gates.
export { OrganizationCheck, RequireAuth };
export default App;
