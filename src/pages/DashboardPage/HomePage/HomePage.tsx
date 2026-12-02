import { useState } from "react";
import { useAuthServiceContext, usePatientServiceContext } from "../../../services";
import { useFhirAppointments, useFhirTasks, useRouteAuthorization } from "../../../hooks";
import { useVisitLookup } from "../../../hooks/useVisitRecords";
import { NO_PACKETS, PacketSummaryReader, packetRefreshKey, type PatientPacketSummaries } from "../../../hooks/usePatientPacketSummaries.ts";
import AccountSummary from "./AccountSummary.tsx";
import HomeWelcome from "./HomeWelcome.tsx";
import PatientHomeBanner from "./PatientHomeBanner.tsx";
import { PatientHomeColumns } from "./PatientHomeColumns.tsx";
import { usePatientUrgentNotice } from "./usePatientUrgentNotice.ts";
import { usePatientSetupSummary } from "./usePatientSetupSummary.ts";
import { chooseBannerOccupant, offersMessageAction } from "./patientHomeBanner.ts";
import EverythingElse from "./EverythingElse.tsx";
import { usePatientAppointmentsStayCurrent } from "./usePatientAppointmentsStayCurrent.ts";
import { PatientUnpaidInvoicesProvider } from "./usePatientUnpaidInvoices.tsx";
import { PatientHomeReferralsProvider } from "./PatientHomeReferralsProvider.tsx";
import { isOrglessPatientsHost } from "../../../utils/hostedMount";
import { isAdolescentSelf } from "../../../utils/adolescentFeatureGate.ts";
import { readsForAnother } from "../../../utils/visitListProvesNoneBooked.ts";
import PracticesWaitingOnYou from "./PracticesWaitingOnYou.tsx";
import PracticeFormsForYou from "./PracticeFormsForYou.tsx";
import { BookVisitFromHome } from "./BookVisitFromHome";
import { HomeAppointments } from "./HomeAppointments";

const HomePage = () => {
  const { USER_ROLES, currentUser, userRole, actingAs } = useAuthServiceContext();
  usePatientAppointmentsStayCurrent();
  // Messaging is 18+: a signed-in 12-17 patient gets no message action anywhere on the home.
  const canMessage = !isAdolescentSelf(currentUser);

  useRouteAuthorization({
    allowedRoles: [USER_ROLES.PATIENT, USER_ROLES.RELATED_PERSON],
  });

  // Practice workflows keep their own doors; the personal portal still shows the patient's authorized appointments.
  if (isOrglessPatientsHost()) {
    // The banner and the billing door read bills here too, so they share the one owned load.
    return (
      <PatientUnpaidInvoicesProvider>
        <div className="ak-home">
          <PatientHomeBanner canMessage={canMessage} />
          <HomeWelcome />
          <BookVisitFromHome />
          <HomeAppointments />
          <PracticesWaitingOnYou />
          <PracticeFormsForYou />
          <EverythingElse />
        </div>
      </PatientUnpaidInvoicesProvider>
    );
  }

  return (
    // - ONE INVOICE LOAD FOR THE WHOLE PAGE. The banner, the summary band and the queue all
    // ask the same question about money, and each used to fetch it for itself: four `Invoice` requests
    // per page load, measured in a browser. It is a correctness fix, not a performance one - three
    // independent loads can DISAGREE, and a payment landing between them shows a band and a banner
    // quoting different amounts owed. The hook's own header already asked for one load; only a shared
    // provider can actually deliver it.
    // It must wrap all three consumers. Unprovided the hook returns `undefined` rather than throwing,
    // which is safe but silent - so the guard asserts this wrapper is here.
    <PatientUnpaidInvoicesProvider>
      <PatientHomeReferralsProvider>
        <PracticeHome canMessage={canMessage} readerIsHelper={readsForAnother({ userRole, USER_ROLES, actingAs })} />
      </PatientHomeReferralsProvider>
    </PatientUnpaidInvoicesProvider>
  );
};

const PracticeHome = ({ canMessage, readerIsHelper }: { canMessage: boolean; readerIsHelper: boolean }) => {
  // One appointment search and one linked-visit read feed the count and the next appointment.
  const appointments = useFhirAppointments({ refreshOnEntry: !readerIsHelper });
  const visitOf = useVisitLookup(appointments.listIsThisPatients ? appointments.appointmentsList ?? [] : []);
  const setup = usePatientSetupSummary(appointments);
  const banner = chooseBannerOccupant(usePatientUrgentNotice(), setup);
  const { tasksList } = useFhirTasks({ autoLoad: false });
  const patientId = usePatientServiceContext().patientState?.id;
  const packetRefresh = packetRefreshKey(tasksList ?? []);
  const [packetRead, setPacketRead] = useState<PatientPacketSummaries>(NO_PACKETS);

  // The wide layout measures this container because Home may mount inside another page.
  return (
    <div className="ak-home">
      {/* 🔻 THE IN-PAGE HEADER CARD IS GONE — card 305 R1, from Spencer's review of the built page.
          It repeated the practice's name that the frame already shows, so the name was on screen
          TWICE and the card read as a stray rather than as the header. Its contents did not move
          into the page; they moved UP, into the frame band, which is where a header belongs.
          ⭐ Nothing was dropped: the phone is still one tap and both utilities are still always
          visible (D6) — see components/PortalFrameHeader/patientFrameSlots.tsx. */}

      {/* Card 279 / spec §4 — ONE banner slot, zero or one occupant, urgency decides. Above the
          summary because it is the only thing allowed to interrupt the ranking, and it earns that by
          disappearing completely when it is done. */}
      <PatientHomeBanner canMessage={canMessage} occupant={banner} />

      {/* Under the banner, where the deck frames put the page title. */}
      <HomeWelcome />

      {/* Card 278 / D3b — the four counts that ARE the navigation. Sits between the header and the
          queue, which is where the spec puts it: it answers "is there anything I haven't seen?" before
          the queue answers "what needs me first". */}
      <AccountSummary hideMessages={!canMessage} visitOf={visitOf} />

      {packetRefresh && <PacketSummaryReader patientId={patientId} refresh={packetRefresh} onRead={setPacketRead} />}
      <PatientHomeColumns
        appointments={appointments}
        visitOf={visitOf}
        packetRead={packetRefresh ? packetRead : undefined}
        urgentBannerOffersMessaging={canMessage && banner.kind === "urgent" && offersMessageAction(banner.notice)}
        canMessage={canMessage}
        setupBannerOffersItems={banner.kind === "setup"}
        readerIsHelper={readerIsHelper}
      />
    </div>
  );
};

export default HomePage;

// import { useAuthServiceContext, useConfigServiceContext } from '../../../services';
// import AllergyIntolerances from '../ClinicalDataPage/AllergyIntolerances/AllergyIntolerances.tsx';
// import FamilyMemberHistories from '../ClinicalDataPage/FamilyMembersHistory/FamilyMemberHistories.tsx';
// import PatientTasks from '../PatientsPage/PatientPage/PatientTasks/PatientTasks.tsx';
// import { useRouteAuthorization } from '../../../hooks';
// import MedicationStatements from '../PatientMedicationsPage/MedicationStatements/MedicationStatements.tsx';

// const HomePage = () => {
// const { USER_ROLES } = useAuthServiceContext();
// const { getGridHeight } = useConfigServiceContext();

// useRouteAuthorization({
// allowedRoles: [USER_ROLES.PATIENT, USER_ROLES.RELATED_PERSON]
// });

// return (
// <Grid rows={2}
// columns={2}
// gap={8}
// templateColumns="1fr 1fr"
// templateRows="1fr 1fr"
// style={{ height: getGridHeight() }}>
// <FamilyMemberHistories isHomePage={true}/>
// <AllergyIntolerances isHomePage={true}/>
// <MedicationStatements isHomePage={true}/>
// <PatientTasks isHomePage={true}/>
// </Grid>
// );
// };

// export default HomePage;
