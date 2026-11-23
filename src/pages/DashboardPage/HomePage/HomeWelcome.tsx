import type { HumanName } from "fhir/r4";
import { useAuthServiceContext } from "../../../services";
import { welcomeFirstName, welcomeTitle } from "./homeWelcome.ts";
import { Link } from "react-router-dom";
import { useMyProxies } from "../../../hooks/useMyProxies";

/** Read from the header's identity so both name the same person; staff are never greeted. */
const HomeWelcome = () => {
  const { currentUser, USER_ROLES, actingAs } = useAuthServiceContext();

  if (currentUser?.fhir?.resourceType === USER_ROLES.PRACTITIONER) return null;

  if (actingAs) {
    const subject = actingAs.subjectName?.trim();
    return <h1 className="ahr-view-title ak-home__welcome">{subject ? `Home for ${subject}` : "Home"}</h1>;
  }

  const name = (currentUser?.fhir as { name?: HumanName[] } | undefined)?.name;

  return <>
    <h1 className="ahr-view-title ak-home__welcome">{welcomeTitle(welcomeFirstName(name))}</h1>
    {currentUser?.fhir?.resourceType === "Patient" && <CaregiverHomeAccess />}
  </>;
};

const CaregiverHomeAccess = () => {
  const { proxies, listAnswered } = useMyProxies();
  const people = new Map(proxies
    .filter(({ subjectName, tierUnresolved }) => subjectName?.trim() && !tierUnresolved)
    .map(({ subjectPatientId, subjectName }) => [subjectPatientId, subjectName.trim()]));
  if (!listAnswered || people.size === 0) return null;
  return (
    <div className="ak-card ak-card--panel">
      <h2 className="ak-card__title">People you can help</h2>
      <ul className="my-2 list-inside list-disc text-sm">
        {[...people].map(([id, name]) => <li key={id}>{name}</li>)}
      </ul>
      <Link to="/dashboard/related-persons" className="btn btn-blue-ghost">Open Family &amp; caregivers</Link>
    </div>
  );
};

export default HomeWelcome;
