// Destinations filtered on the personal portal. Most belong to a practice's portal. The exceptions
// below open when the personal account or caregiver permissions support them.
export const PRACTICE_BOUND_NAV_IDS = new Set([
  "appointments", "messages", "related-persons", "tasks", "care-plans", "goals",
  "collaboration-teams", "invoices",
]);

// Family & caregivers is the one practice-bound page with a job here. A caregiver invited with no account
// lands here with no practice, and it is her only door to the person she helps. A patient adds their first
// child there, and Patient/dependent takes any signed-in patient with no practice, so a patient needs the
// door before anyone is linked. A related-person login cannot add a child, so it stays hidden there.
export const familyOpensOnOrglessPortal = (isPatient: boolean, helpsSomeone: boolean): boolean =>
  isPatient || helpsSomeone;

// Self-service doors for a patient using their own account.
export const ownPatientDoorsOpenOnOrglessPortal = (isPatient: boolean, actingForSomeone: boolean): boolean =>
  isPatient && !actingForSomeone;

export const shownOnOrglessPortal = (
  id: string, familyOpens: boolean, ownPatientDoorsOpen = false,
  caregiver?: { sharedBills: boolean; delegatedAppointments: boolean },
): boolean => !PRACTICE_BOUND_NAV_IDS.has(id)
  || (id === "related-persons" && familyOpens)
  || (id === "invoices" && (ownPatientDoorsOpen || caregiver?.sharedBills === true))
  || (id === "appointments" && caregiver?.delegatedAppointments === true)
  || ((id === "tasks" || id === "collaboration-teams") && ownPatientDoorsOpen);
