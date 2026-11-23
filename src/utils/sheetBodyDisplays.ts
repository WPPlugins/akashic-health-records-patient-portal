/**
 * Record displays that render a sheet's contents without the Sheet itself, so whoever opens one must
 * host it inside a Sheet. Opening one anywhere else throws because its description needs a Dialog.
 */
export const SHEET_BODY_TYPES: ReadonlySet<string> = new Set([
    'Observation',
    'MedicationStatement',
    'MedicationRequest',
    'Device',
    'DeviceRequest',
    'DeviceUseStatement',
    'CarePlan',
    'CareTeam',
    'Goal',
    'NutritionOrder',
    'RiskAssessment',
    'VisionPrescription',
    'Task',
]);