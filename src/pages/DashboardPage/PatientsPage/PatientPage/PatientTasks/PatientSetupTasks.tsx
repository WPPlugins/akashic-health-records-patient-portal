import React, { useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { usePatientSetupSummary } from "../../../HomePage/usePatientSetupSummary.ts";
import { RowStatus } from "../../../../../components/ui/row-meta.tsx";

/**
 * THE PATIENT'S OWN SETUP STEPS, ON THE LIST THAT PROMISES TO HOLD EVERYTHING THEY OWE.
 *
 * The four global internal items - the profile, medicines or an attestation of none, allergies or an
 * attestation of none, and the people who help - are derived from what the record HOLDS rather than
 * assigned by anybody, and they existed only on the home banner. So the one screen whose whole promise
 * is "what needs doing" could not show them in any state: not outstanding, not finished, not at all.
 * Measured as Patient One on 2026-09-14: every outstanding group on that page was an appointment.
 *
 * IT IS NOT A SECOND COMPUTATION. `usePatientSetupSummary` is the one the banner asks, and it was
 * lifted out of the banner for exactly this reason - two surfaces that count the same thing separately
 * are two surfaces that will eventually disagree in front of the patient.
 *
 * MOUNTED ONLY FOR THE PATIENT OR THEIR PROXY. The hook reads the patient in context, which on the
 * staff chart is the chart's patient - but these items are the PATIENT's own housekeeping, not a
 * coordinator's work, and the chart is not where they are done. Rendering it there would also buy four
 * FHIR reads for a panel nobody on that surface acts on.
 *
 * UNDATED, SO IT SITS LAST, on the same rule the task groups already follow: a thing with no deadline
 * is not urgent and must never be dropped, so it goes to the end of the list rather than out of it.
 */
const PatientSetupTasks = ({
  tab,
  subject,
  onCountsChange,
}: {
  tab: "outstanding" | "completed";
  subject?: string;
  /**
 * HOW MANY OF THESE ARE OWED AND HOW MANY ARE DONE, told to the host rather than counted twice.
 *
 * The host draws an empty state per tab, and each sentence is false while this group contradicts it
 * a few pixels below: "Nothing to do right now" over five outstanding items, and "Nothing finished
 * yet" over two completed ones. Both halves are needed because both tabs have an empty state.
 *
 * It is the same pairing the home page needed when this computation was lifted out of the banner:
 * two surfaces on one screen cannot each answer "is anything owed" on their own.
 */
  onCountsChange?: (counts: { outstanding: number; completed: number }) => void;
}) => {
  const navigate = useNavigate();
  const summary = usePatientSetupSummary();

  // Reported from an effect rather than during render, and BEFORE the early return below, because a
  // hook that runs conditionally is not a hook. Nothing is reported until the reads answer: not yet
  // known and nothing owed are the two answers this screen must never blur.
  const outstanding = summary ? summary.totalCount - summary.completedCount : undefined;
  const completed = summary ? summary.completedCount : undefined;
  useEffect(() => {
    if (outstanding === undefined || completed === undefined) return;
    onCountsChange?.({ outstanding, completed });
  }, [outstanding, completed, onCountsChange]);

  // `undefined` is "the reads have not answered", which is not the same as "nothing is owed" - and a
  // heading counting zero of zero would be a claim made from data nobody has read.
  if (!summary) return null;

  const shown = summary.tasks.filter((task) =>
    tab === "completed" ? task.completed : !task.completed,
  );

  return (
    <div className="patient-task-group ak-card-list">
      <div className="patient-task-group-head">
        <div className="patient-task-group-title">
          {/* THE BANNER'S OWN WORDS. One vocabulary: a patient who has read "Finish setting up" on
              their home page must not meet the same five items under a different name here. */}
          <p className="ak-card__title">Finish setting up</p>
          <p className="patient-task-group-sub">
            {subject ? `These steps are for ${subject}'s account, not for one visit. They count at every practice.` : "These steps are for your account, not for one visit. They count at every practice you use."}
          </p>
        </div>
        {/* Counted over all five rather than over the tab, exactly as the visit groups are: the point
            of the count is to say how big the job is, which a tab showing one half cannot. */}
        <span className="patient-task-group-count">
          {summary.completedCount} of {summary.totalCount} done
        </span>
      </div>

      {shown.length === 0 && (
        /* SAID, NEVER LEFT BLANK. An empty group under a heading that counts is the absence carrying
           a message, and the two absences here mean opposite things. */
        <p className="ak-empty ak-empty--compact">
          {tab === "completed"
            ? subject ? `No completed setup steps for ${subject} yet.` : "You have not finished any of these yet."
            : subject ? `Account setup is complete for ${subject}.` : "Your account is set up. Nothing here needs you."}
        </p>
      )}

      {shown.map((task) => (
        <div
          /* The same card and the same left edge the task rows carry, keyed off the same fact: green
             for done, amber for still open. A row here is pressable for the same reason theirs are. */
          className={`ak-card ak-card--edge ${task.completed ? "ak-card--done" : "ak-card--open"} focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 flex gap-2 justify-between items-center`}
          key={task.id}
          role="button"
          tabIndex={0}
          onClick={() => navigate(task.route)}
          onKeyDown={(event: React.KeyboardEvent) => {
            if (event.key !== "Enter" && event.key !== " ") return;
            event.preventDefault();
            navigate(task.route);
          }}
        >
          <div className="flex w-full justify-between gap-3 items-center cursor-pointer">
            <div className="min-w-0">
              <p className="ak-card__title">{task.title}</p>
              {/* WHAT IS LEFT, where there is more than one thing in it. The profile step is five
                  fields, and "2 of 5" is the difference between a row a patient opens and one they
                  assume they have already done. */}
              {task.progressTotal > 1 && !task.completed && (
                <p className="ak-card__meta">
                  {task.progressCurrent} of {task.progressTotal} done
                </p>
              )}
            </div>
            {task.completed && (
              <RowStatus tone="done">Completed</RowStatus>
            )}
          </div>
        </div>
      ))}
    </div>
  );
};

export default PatientSetupTasks;
