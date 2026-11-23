import { useMemo } from "react";
import { useNavigate } from "react-router-dom";
import { useFhirTasks } from "../../../hooks/useFhirTasks.tsx";
import { useMyOrganizations } from "../../../hooks/useMyOrganizations.tsx";
import { useMyProxies } from "../../../hooks/useMyProxies";
import { useAuthServiceContext } from "../../../services/AuthService";
import { describeProxyCannotCompleteForms } from "../../../utils/proxyFormAuthority";
import { taskName } from "../../../utils/taskName.ts";
import { practicesWaitingOnYou } from "./pendingPracticeWork.ts";

/**
 * On the patients site, with no practice chosen, the forms each of the patient's practices has asked for. They are
 * filled in on this site; a notification email sends the patient here.
 */
const PracticeFormsForYou = () => {
  const navigate = useNavigate();
  const { organizations } = useMyOrganizations();
  const tasks = useFhirTasks({ autoLoad: true });
  // A caregiver sees the forms of the person they help; whether they may fill them in is their tier's call.
  const { actingAs } = useAuthServiceContext();
  const { proxies, listAnswered, latestFailed } = useMyProxies({ enabled: Boolean(actingAs) });
  // Only the newest read, with a settled tier on this helper's own row, says what they may do. A row kept from
  // before a failed read, or one whose tier is still a placeholder, is unknown and promises nothing.
  const row = actingAs ? proxies.find((proxy) => proxy.relatedPersonId === actingAs.relatedPersonId) : undefined;
  const tier = row && !row.tierUnresolved && !latestFailed ? row.careTier : undefined;
  const linkGone = Boolean(actingAs) && !row && listAnswered && !latestFailed;
  const subject = actingAs?.subjectName?.trim();
  // A caregiver is never addressed as the patient, named or not.
  const askedWhom = actingAs ? subject || "the person you help" : "you";
  const whoseForms = actingAs ? (subject ? `${subject}'s forms` : "their forms") : "your forms";
  const items = useMemo(
    () => practicesWaitingOnYou(organizations, tasks.tasksList ?? [], [], new Date()).filter((item) => item.tasks.length > 0),
    [organizations, tasks.tasksList],
  );
  // The link is gone: removed, or the switch back to their own account is under way.
  if (linkGone) return null;
  if (tasks.error) {
    return (
      <section aria-labelledby="practice-forms-for-you" className="mt-6">
        <h2 id="practice-forms-for-you" className="ak-caption">Forms to fill in</h2>
        <div className="ak-card w-full space-y-2">
          <span className="block text-sm">We could not check for forms from your practices.</span>
          <button type="button" className="btn btn-blue" onClick={() => { void tasks.loadTasks(); }}>Try again</button>
        </div>
      </section>
    );
  }
  if (items.length === 0) return null;

  return (
    <section aria-labelledby="practice-forms-for-you" className="mt-6">
      <h2 id="practice-forms-for-you" className="ak-caption">Forms to fill in</h2>
      <div className="ak-card-list">
        {items.map(({ organization, tasks: forms }) => {
          const name = organization.name?.trim() || "Your practice";
          // The same form asked for two visits is listed once, with how many there are.
          const counts = new Map<string, number>();
          for (const task of forms) {
            const label = taskName(task) || task.description?.trim() || "A form";
            counts.set(label, (counts.get(label) ?? 0) + 1);
          }
          return (
            <div key={organization.id} className="ak-card w-full space-y-2">
              <span className="ak-card__title ak-card__title--lead block">{name}</span>
              <span className="ak-card__description block">{name} has asked {askedWhom} to fill in:</span>
              <ul className="space-y-1">
                {[...counts].map(([label, count]) => (
                  <li key={label} className="text-sm">{count > 1 ? `${label} (${count})` : label}</li>
                ))}
              </ul>
              {tier === "assist-only" ? (
                <p className="text-sm">{describeProxyCannotCompleteForms(subject)}</p>
              ) : actingAs && tier === undefined ? (
                // Their access has not been read yet, so nothing is promised; the forms page asks again.
                <button type="button" className="btn btn-blue" onClick={() => navigate("/dashboard/patient/tasks")}>
                  View forms
                </button>
              ) : (
                <button type="button" className="btn btn-green" onClick={() => navigate("/dashboard/patient/tasks")}>
                  Fill in {whoseForms}
                </button>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
};

export default PracticeFormsForYou;
