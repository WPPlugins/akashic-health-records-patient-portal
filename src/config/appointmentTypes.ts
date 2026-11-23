// src/config/appointmentTypes.ts
// Appointment Type = HOW the patient came in (v2-0276 modality/urgency). Single source of truth
// for the booking picker AND the billing-export encounter-type filter - the code stored on
// Appointment.appointmentType.coding[0].code, which the export server filters against.
export interface AppointmentTypeOption {
    code: string;
    display: string;
}

export const appointmentTypes: AppointmentTypeOption[] = [
    { code: 'ROUTINE', display: 'Routine' },
    { code: 'WALKIN', display: 'Walk-in' },
    { code: 'EMERGENCY', display: 'Emergency' },
];
