import { useMemo } from "react";
import { useNavigate } from "react-router-dom";
import { useFhirTasks } from "../../../hooks/useFhirTasks.tsx";
import { useMyOrganizations } from "../../../hooks/useMyOrganizations.tsx";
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
  const items = useMemo(
    () => practicesWaitingOnYou(organizations, tasks.tasksList ?? [], [], new Date()).filter((item) => item.tasks.length > 0),
    [organizations, tasks.tasksList],
  );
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
              <span className="ak-card__description block">{name} has asked you to fill in:</span>
              <ul className="space-y-1">
                {[...counts].map(([label, count]) => (
                  <li key={label} className="text-sm">{count > 1 ? `${label} (${count})` : label}</li>
                ))}
              </ul>
              <button type="button" className="btn btn-green" onClick={() => navigate("/dashboard/patient/tasks")}>
                Fill in your forms
              </button>
            </div>
          );
        })}
      </div>
    </section>
  );
};

export default PracticeFormsForYou;
