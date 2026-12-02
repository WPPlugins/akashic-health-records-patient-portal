type Subject = { subjectName?: string };

const subjectLabels: Record<string, string> = {
  "My Visits & Results": "Visits & Results",
  "My details": "Details",
  "My Profile": "Profile",
  "Profile & settings": "Profile",
  "Edit my profile": "Edit profile",
  "My practices": "Practices",
  "My record activity": "Record activity",
};

const recordLabels: Record<string, string> = {
  "Notes from your visits": "Notes from visits",
  "Medicines you told us about": "Reported medicines",
  "Medicines given to you": "Medicines given",
  "Body areas in your record": "Body areas in the record",
  "Your clinical care team": "Clinical care team",
  "Other providers you see": "Other providers",
  "Devices you use": "Devices in use",
  "Devices ordered for you": "Device orders",
  "Forms you filled in": "Completed forms",
};

export const patientAccountLabel = (label: string, actingAs?: Subject | null): string => {
  if (!actingAs) return label;
  const subjectLabel = subjectLabels[label];
  if (!subjectLabel) return recordLabels[label] ?? label;
  const name = actingAs.subjectName?.trim();
  return name ? `${subjectLabel} for ${name}` : subjectLabel;
};
