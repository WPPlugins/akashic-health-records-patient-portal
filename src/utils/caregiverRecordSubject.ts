export const caregiverRecordSubject = (actingAs?: { subjectName?: string } | null): string | undefined =>
  actingAs ? actingAs.subjectName?.trim() || "the person you help" : undefined;
