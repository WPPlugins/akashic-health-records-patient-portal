import React, { useState, useEffect, useRef } from "react";
import { Check } from "lucide-react";
import { Attachment, Patient } from "fhir/r4";
import { FhirCodeableConceptDisplay } from "../../utils/fhirCodeableConcept";
import { FhirHumanNameDisplay, getDisplayName } from "../../utils/fhirHumanName";
import { FHIRAddressDisplay } from "../../utils/fhirAddress";
import { FHIRContactPointDisplay } from "../../utils/fhirContactPoint";
import { FhirIdentifierDisplay } from "../../utils/fhirIdentifier";
import { FhirReferenceDisplay } from "../../utils/fhirReference";
import { MANAGING_PRACTICE_LABEL, NO_MANAGING_PRACTICE } from "../../utils/patientOrganizations";
import { FhirPeriodDisplay } from "../../utils/fhirPeriod";
import { formatDate } from "../../utils/dateUtils";
import { ProfilePhoto } from "../index.ts";
import { renderField } from "../../utils/renderField";
import PatientInfo from "./PatientInfo.tsx";
import Contacts, { addressLabel } from "./Contacts.tsx";
import EmergencyContacts from "./EmergencyContacts.tsx";
import { findContainedPhysician } from "./primaryPhysician";
import { Text } from "../ui/text";
import { usePatientServiceContext } from "../../services/PatientService.tsx";
import { useAuthServiceContext } from "../../services/AuthService.tsx";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "../ui/dialog";
import { Card, CardHeader } from "../ui/card";
import { Button as UIButton } from "../ui/button";
import { FieldHistoryProvider, FieldHistoryScope } from "../FieldHistory/FieldHistoryProvider";
import { PROFILE_HISTORY, profileAddressHistory } from "../../utils/fieldHistory/profileHistoryFields";
import { ShowFieldHistoryToggle } from "../FieldHistory/ShowFieldHistoryToggle";
import { RecordEditedMarker } from "../FieldHistory/RecordEditedMarker";
import { FieldGroup, Section } from "../FieldHistory/FieldLayout";
import { PatientRecordOrigin } from "../PatientProfileCard/PatientRecordOrigin";
import type { SaveOperation } from "../../utils/saveOperation";
import { newerOf } from "../../utils/saveOverCurrent";
import { olderThan } from "../../utils/versionOrder";
import { patientContactEmailFallback, patientPortalAccountStatus } from "../../utils/patientContactCopy";

interface FhirPatientDisplayProps {
  patient: Patient;
  isOpen?: boolean;
  onClose?: () => void;
  title?: string;
  pageTitle?: string;
  asModal?: boolean;
  isLoading?: boolean;
  showEditButton?: boolean;
  showProfileBlocks?: boolean;
  showPortalAccountStatus?: boolean;
  contentOnly?: boolean;
  /** The profile sections without Edit controls or the photo card. */
  readOnly?: boolean;
  onPatientUpdated?: (updatedPatient: Patient) => void;
}

export const FhirPatientDisplay: React.FC<FhirPatientDisplayProps> = ({
  patient,
  isOpen = true,
  onClose,
  title = "Patient Details",
  pageTitle = "Profile",
  asModal = true,
  isLoading,
  showEditButton = false,
  onPatientUpdated,
  showProfileBlocks = true,
  showPortalAccountStatus = false,
  contentOnly = false,
  readOnly = false,
}) => {
  const { updatePatient } = usePatientServiceContext();
  const { currentUser, setCurrentUser, actingAs } = useAuthServiceContext();

  const [currentPatient, setCurrentPatient] = useState<Patient>(patient);
  const isProxyView = Boolean(actingAs && currentPatient?.id === actingAs.subjectPatientId);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [photo, setPhoto] = useState<Attachment | undefined>(
    patient?.photo?.[0],
  );

  // THE NEWEST VERSION OF THIS PATIENT KNOWN HERE: handed in, saved by a section, or learned of after a refusal. Two
  // sections' saves can answer out of order (A's v4 held while B reads v4 and saves v5), and an older answer is shown
  // and handed on nowhere.
  const newest = useRef<Patient>(patient);
  const isNewest = (record: Patient) => newest.current?.id !== record.id || !olderThan(record, newest.current);

  useEffect(() => {
    if (isNewest(patient)) newest.current = patient;
    setCurrentPatient((shown) => (shown?.id === patient?.id ? newerOf(patient, shown) : patient));
  }, [patient]);

  const renderActiveValue = () => {
    if (currentPatient?.active === true) {
      return "Yes";
    }
    if (currentPatient?.active === false) {
      return "No";
    }
    return "-";
  };

  const renderDeceasedValue = () => {
    if (currentPatient?.deceasedBoolean === true) {
      if (currentPatient?.deceasedDateTime) {
        return `Yes (${formatDate(currentPatient.deceasedDateTime)})`;
      }
      return "Yes";
    }
    if (currentPatient?.deceasedBoolean === false) {
      return "No";
    }
    if (currentPatient?.deceasedDateTime) {
      return `Yes (${formatDate(currentPatient.deceasedDateTime)})`;
    }
    return "-";
  };

  const renderMultipleBirthValue = () => {
    if (currentPatient?.multipleBirthBoolean === true) {
      return "Yes";
    }
    if (currentPatient?.multipleBirthBoolean === false) {
      return "No";
    }
    if (currentPatient?.multipleBirthInteger) {
      return `Yes (${currentPatient.multipleBirthInteger})`;
    }
    return "-";
  };

  const renderLanguagesValue = () => {
    if (
      !currentPatient?.communication ||
      currentPatient.communication.length === 0
    ) {
      return "-";
    }
    return (
      <FhirCodeableConceptDisplay
        code={currentPatient.communication.map(
          (communication) => communication.language,
        )}
        multiple={true}
      />
    );
  };

  const renderEmergencyContactName = () => {
    if (
      !currentPatient?.contact ||
      currentPatient.contact.length === 0 ||
      !currentPatient.contact[0].name
    ) {
      return "-";
    }
    return <FhirHumanNameDisplay name={currentPatient.contact[0].name} />;
  };

  const renderEmergencyContactRelationship = () => {
    if (
      !currentPatient?.contact ||
      currentPatient.contact.length === 0 ||
      !currentPatient.contact[0].relationship
    ) {
      return "-";
    }
    return (
      <FhirCodeableConceptDisplay
        code={currentPatient.contact[0].relationship}
        multiple={true}
      />
    );
  };

  const renderEmergencyContactPhone = () => {
    if (!currentPatient?.contact || currentPatient.contact.length === 0) {
      return "-";
    }
    return (
      <FHIRContactPointDisplay
        contact={currentPatient.contact[0].telecom}
        system="phone"
      />
    );
  };

  const renderEmergencyContactEmail = () => {
    if (!currentPatient?.contact || currentPatient.contact.length === 0) {
      return "-";
    }
    return (
      <FHIRContactPointDisplay
        contact={currentPatient.contact[0].telecom}
        system="email"
      />
    );
  };

  const renderEmergencyContactAddress = () => {
    if (!currentPatient?.contact || currentPatient.contact.length === 0) {
      return "-";
    }
    return <FHIRAddressDisplay address={currentPatient.contact[0].address ? [currentPatient.contact[0].address] : undefined} />;
  };

  const renderEmergencyContactGender = () => {
    if (!currentPatient?.contact || currentPatient.contact.length === 0) {
      return "-";
    }
    return currentPatient.contact[0].gender || "-";
  };

  const renderEmergencyContactOrganization = () => {
    if (
      !currentPatient?.contact ||
      currentPatient.contact.length === 0 ||
      !currentPatient.contact[0].organization
    ) {
      return "-";
    }
    return (
      <FhirReferenceDisplay
        references={currentPatient.contact[0].organization}
      />
    );
  };

  const renderEmergencyContactPeriod = () => {
    if (
      !currentPatient?.contact ||
      currentPatient.contact.length === 0 ||
      !currentPatient.contact[0].period
    ) {
      return "-";
    }
    return <FhirPeriodDisplay period={currentPatient.contact[0].period} />;
  };

  // `basedOn`: the version the section built this on; the write is conditional on it. Its answer is installed
  // (here, in the signed-in user, and by the page) only while the save that sent it still belongs to what is on
  // screen: an answer for one patient or viewer never lands on another.
  const handleUpdatePatient = async (updatedPatient: Patient, basedOn: string, operation: SaveOperation) => {
    // The request itself belongs to the save: it is not sent, and its answer is not held, once the save has moved on.
    // No page-wide busy flag is set here: each section owns its own saving state, ended by its save's deadline, so a
    // request that never answers cannot leave every other section without its Edit control.
    const result = await updatePatient(updatedPatient, basedOn, operation.transport);
    operation.admit();
    if (!isNewest(result)) return result;
    newest.current = result;
    setCurrentPatient((shown) => (shown?.id === result.id ? newerOf(result, shown) : shown));

    // When editing the logged-in user's OWN profile, sync the shared auth state from the PUT response so the
    // Profile display and the derived "Complete your profile" system task (both keyed off currentUser.fhir) update
    // immediately - without a refresh, which would hit HealthLake's lagging search index. Checked against the
    // signed-in user as they are when the answer lands, so a receptionist/practitioner editing a different patient
    // never overwrites their own currentUser.
    setCurrentUser((signedIn) => (signedIn?.fhir?.id && signedIn.fhir.id === result.id && !olderThan(result, signedIn.fhir)
      ? { ...signedIn, fhir: result }
      : signedIn));

    onPatientUpdated?.(result);
    return result;
  };

  // A newer record a section learned of after a refused save is shown here too, never an older one or another patient's.
  const handleSeen = (seen: Patient) => {
    if (isNewest(seen)) newest.current = seen;
    setCurrentPatient((shown) => (shown?.id === seen.id ? newerOf(seen, shown) : shown));
  };

  // Fax, pager and the like have no history row of their own; they stay listed together.
  const otherContacts = (currentPatient?.telecom ?? []).filter(
    (point) => point.system !== "phone" && point.system !== "email",
  );

  const renderContent = () => (
    <>
      <Card className={asModal ? "mb-2" : "mb-2 ak-card-flat"}>
        <CardHeader>
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-center gap-8">
              <ProfilePhoto
                photo={currentPatient?.photo?.[0]}
                carrier={currentPatient?.id ? `Patient/${currentPatient.id}` : undefined}
                size={asModal ? "medium" : "large"}
              />
              <div>
                <h4 className="mb-2 text-lg font-semibold">
                  <FhirHumanNameDisplay name={currentPatient?.name} />
                </h4>
                <p className="text-sm text-muted-foreground">
                  {currentPatient?.resourceType}
                </p>
              </div>
            </div>
            {showEditButton && (
              <UIButton variant="default" disabled={submitting}>
                <Check />
                Save Changes
              </UIButton>
            )}
          </div>
        </CardHeader>
      </Card>

      <FieldGroup>
        {renderField(
          "Name",
          <FhirHumanNameDisplay name={currentPatient?.name} />,
        )}
        {renderField(
          "Date of Birth",
          formatDate(currentPatient?.birthDate),
          "birthDate",
        )}
        {renderField("Gender", currentPatient?.gender, "gender")}
        {renderField("Active", renderActiveValue(), "active")}
        {renderField("Deceased", renderDeceasedValue())}
        {renderField("Multiple Birth", renderMultipleBirthValue())}
        {renderField(
          "Marital Status",
          // The component's own empty text is "Qualifications not provided", written for a practitioner's
          // qualifications. An element is never falsy, so renderField's "-" never showed here either.
          <FhirCodeableConceptDisplay code={currentPatient?.maritalStatus} emptyText="-" />,
          "maritalStatus.coding[0].display",
        )}
        {renderField("Languages", renderLanguagesValue())}
        {/* Rows split the way the desk's How to reach you does, so each carries the history it keeps. */}
        {(currentPatient?.address?.length ?? 0) === 0
          ? renderField("Address", <FHIRAddressDisplay address={[]} />, profileAddressHistory(0))
          : currentPatient?.address?.map((address, index) => (
              <React.Fragment key={index}>
                {renderField(
                  addressLabel(address, index),
                  <FHIRAddressDisplay address={[address]} />,
                  profileAddressHistory(index),
                )}
              </React.Fragment>
            ))}
        {renderField(
          "Phone",
          <FHIRContactPointDisplay contact={currentPatient?.telecom} system="phone" />,
          PROFILE_HISTORY.phone,
        )}
        {renderField(
          "Contact email",
          <FHIRContactPointDisplay
            contact={currentPatient?.telecom}
            system="email"
            emptyText={patientContactEmailFallback(currentPatient)}
          />,
          PROFILE_HISTORY.email,
        )}
        {showPortalAccountStatus && !isProxyView && currentPatient &&
          renderField("Patient portal account", patientPortalAccountStatus(currentPatient))}
        {otherContacts.length > 0 &&
          renderField("Contact", <FHIRContactPointDisplay contact={otherContacts} />)}
        {renderField(
          "Identifiers",
          <FhirIdentifierDisplay identifier={currentPatient?.identifier} />,
        )}
      </FieldGroup>

      <Section title="Emergency Contact">
        <FieldGroup>
          {renderField("Emergency Contact Name", renderEmergencyContactName())}
          {renderField("Relationship", renderEmergencyContactRelationship())}
          {renderField("Emergency Contact Phone", renderEmergencyContactPhone())}
          {renderField("Emergency Contact Email", renderEmergencyContactEmail())}
          {renderField(
            "Emergency Contact Address",
            renderEmergencyContactAddress(),
          )}
          {renderField("Gender", renderEmergencyContactGender())}
          {renderField("Organization", renderEmergencyContactOrganization())}
          {renderField("Period", renderEmergencyContactPeriod())}
        </FieldGroup>
      </Section>

      <Section title="General Practitioner">
        <FieldGroup>
          {renderField(
            "General Practitioner",
            (() => {
              // The physician the patient typed in is held in the record itself, so it is shown by name, never by its local id.
              const entered = currentPatient ? findContainedPhysician(currentPatient)?.name?.[0]?.text : undefined;
              const linked = currentPatient?.generalPractitioner?.filter((ref) => !ref.reference?.startsWith("#"));
              if (!entered) return <FhirReferenceDisplay references={linked} />;
              return (
                <>
                  <Text>{entered}</Text>
                  {linked && linked.length > 0 && <FhirReferenceDisplay references={linked} />}
                </>
              );
            })(),
          )}
        </FieldGroup>
      </Section>

      <Section title={MANAGING_PRACTICE_LABEL}>
        <FieldGroup>
          <FhirReferenceDisplay
            references={currentPatient?.managingOrganization}
            emptyMessage={NO_MANAGING_PRACTICE}
          />
        </FieldGroup>
      </Section>
    </>
  );

  if (contentOnly) {
    return renderContent();
  }

  if (!asModal) {
    return (
      <>
        <div className="text-start mb-3">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h1 className="ahr-view-title">{pageTitle}</h1>
              {/* WHERE THIS RECORD CAME FROM, on the screen that holds what it says.
                  A patient the front desk registered has never been shown the name, date of birth and
                  phone number somebody typed for them, and nothing anywhere asks them to look. The
                  provenance the chart already states to staff is the same fact; this says it to the
                  person it is about, and on a staff-created record asks them to check it. */}
              {patient.id && (
                <PatientRecordOrigin
                  patientId={patient.id}
                  audience="self"
                  caregiverReading={isProxyView}
                  subjectName={isProxyView ? actingAs?.subjectName?.trim() || getDisplayName(currentPatient?.name) || undefined : undefined}
                  /* Who is reading, so the line can tell somebody else's typing from their own. The
                     related person is in it because a guardian acting for a child created that record
                     themselves and has no one to check after. */
                  viewerReferences={[
                    currentUser?.fhir?.id
                      ? `${currentUser.fhir.resourceType}/${currentUser.fhir.id}`
                      : undefined,
                    actingAs?.relatedPersonId ? `RelatedPerson/${actingAs.relatedPersonId}` : undefined,
                  ]}
                />
              )}
            </div>
          </div>
        </div>

        {showProfileBlocks && (
          // One column on a phone in the deck order; from a tablet up, You on the left and the two contact
          // sections on the right.
          <div className="profile-sections">
            <div className="profile-sections__col">
            <PatientInfo
              readOnly={readOnly}
              isProxyView={isProxyView}
              data={currentPatient}
              isLoading={isLoading}
              submitting={submitting}
              setSubmitting={setSubmitting}
              updatePatient={handleUpdatePatient}
              onSeen={handleSeen}
              setPhoto={setPhoto}
              photo={photo}
            />
            </div>
            <div className="profile-sections__col">
            <Contacts
              readOnly={readOnly}
              isProxyView={isProxyView}
              data={currentPatient?.telecom || []}
              patient={currentPatient}
              updatePatient={handleUpdatePatient}
              onSeen={handleSeen}
              submitting={submitting}
              setSubmitting={setSubmitting}
            />
            <EmergencyContacts
              readOnly={readOnly}
              isProxyView={isProxyView}
              patient={currentPatient}
              ownRecord={!actingAs && currentUser?.fhir?.resourceType === "Patient" && currentUser.fhir.id === currentPatient?.id}
              updatePatient={handleUpdatePatient}
              onSeen={handleSeen}
              submitting={submitting}
              setSubmitting={setSubmitting}
            />
            </div>
          </div>
        )}
      </>
    );
  }

  if (!isOpen) return null;

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(next) => {
        if (!next) onClose?.();
      }}
    >
      <DialogContent className="max-h-[90vh] w-full max-w-3xl overflow-y-auto">
        <FieldHistoryProvider>
          <FieldHistoryScope resourceType="Patient" id={currentPatient.id}>
            <DialogHeader className="flex-row items-center justify-between gap-4 text-left sm:text-left">
              <div className="flex items-center gap-2">
                <DialogTitle>{title}</DialogTitle>
                <RecordEditedMarker resource={currentPatient} />
              </div>
              <ShowFieldHistoryToggle />
            </DialogHeader>

            {renderContent()}
          </FieldHistoryScope>
        </FieldHistoryProvider>
      </DialogContent>
    </Dialog>
  );
};

export default FhirPatientDisplay;
