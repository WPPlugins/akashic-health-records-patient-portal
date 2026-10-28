import type { Observation } from 'fhir/r4';
import { computeBmi } from '../../ClinicianOverviewPage/vitalsCatalog';
import type { SelfReport, SelfReportSource } from '../../../../utils/selfReport';

const LOINC = 'http://loinc.org';
const UCUM = 'http://unitsofmeasure.org';
const OBS_CATEGORY = 'http://terminology.hl7.org/CodeSystem/observation-category';

export type UnitOption = { code: string; display: string };

export type PatientMeasurement = {
  key: string;
  label: string;
  inputType: 'single' | 'bp';
  loinc: string;
  loincDisplay: string;
  category: 'vital-signs' | 'laboratory';
  units: UnitOption[]; // first entry is the default
  min?: number;
  max?: number;
};

// Curated, plain-language set a patient can measure at home. Order is display order.
export const PATIENT_MEASUREMENTS: PatientMeasurement[] = [
  { key: 'blood-pressure', label: 'Blood pressure', inputType: 'bp', loinc: '85354-9', loincDisplay: 'Blood pressure panel', category: 'vital-signs', units: [{ code: 'mm[Hg]', display: 'mmHg' }], min: 40, max: 300 },
  { key: 'weight', label: 'Weight', inputType: 'single', loinc: '29463-7', loincDisplay: 'Body weight', category: 'vital-signs', units: [{ code: '[lb_av]', display: 'lb' }, { code: 'kg', display: 'kg' }], min: 1, max: 1000 },
  { key: 'glucose', label: 'Blood sugar', inputType: 'single', loinc: '2339-0', loincDisplay: 'Glucose', category: 'laboratory', units: [{ code: 'mg/dL', display: 'mg/dL' }, { code: 'mmol/L', display: 'mmol/L' }], min: 10, max: 1000 },
  { key: 'heart-rate', label: 'Heart rate', inputType: 'single', loinc: '8867-4', loincDisplay: 'Heart rate', category: 'vital-signs', units: [{ code: '/min', display: 'bpm' }], min: 20, max: 300 },
  { key: 'temperature', label: 'Temperature', inputType: 'single', loinc: '8310-5', loincDisplay: 'Body temperature', category: 'vital-signs', units: [{ code: '[degF]', display: '°F' }, { code: 'Cel', display: '°C' }], min: 80, max: 115 },
  { key: 'spo2', label: 'Oxygen (SpO₂)', inputType: 'single', loinc: '2708-6', loincDisplay: 'Oxygen saturation', category: 'vital-signs', units: [{ code: '%', display: '%' }], min: 50, max: 100 },
  { key: 'height', label: 'Height', inputType: 'single', loinc: '8302-2', loincDisplay: 'Body height', category: 'vital-signs', units: [{ code: '[in_i]', display: 'in' }, { code: 'cm', display: 'cm' }], min: 10, max: 100 },
  { key: 'respiratory-rate', label: 'Breathing rate', inputType: 'single', loinc: '9279-1', loincDisplay: 'Respiratory rate', category: 'vital-signs', units: [{ code: '/min', display: '/min' }], min: 4, max: 80 },
  { key: 'peak-flow', label: 'Peak flow', inputType: 'single', loinc: '19935-6', loincDisplay: 'Peak expiratory flow', category: 'vital-signs', units: [{ code: 'L/min', display: 'L/min' }], min: 50, max: 900 },
];

export const findMeasurement = (key: string): PatientMeasurement | undefined =>
  PATIENT_MEASUREMENTS.find((m) => m.key === key);

export const toPounds = (value: number, unitCode: string): number =>
  unitCode === 'kg' ? value * 2.2046226218 : value;

export const toInches = (value: number, unitCode: string): number =>
  unitCode === 'cm' ? value / 2.54 : value;

export interface PatientReadingInput {
  measurementKey: string;
  effectiveDateTime: string; // ISO
  note?: string;
  unitCode?: string; // for single-value measurements
  value?: number; // for single-value measurements
  systolic?: number; // for blood-pressure
  diastolic?: number; // for blood-pressure
  knownHeight?: { value: number; unitCode: string }; // enables BMI derive on weight
}

const categoryConcept = (code: 'vital-signs' | 'laboratory') => [{
  coding: [{ system: OBS_CATEGORY, code, display: code === 'laboratory' ? 'Laboratory' : 'Vital Signs' }],
}];

const qty = (value: number, unit: UnitOption) => ({ value, unit: unit.display, system: UCUM, code: unit.code });

const baseObs = (
  m: PatientMeasurement,
  patientId: string,
  nowIso: string,
  performerReference: string,
  note?: string,
): Observation => ({
  resourceType: 'Observation',
  status: 'final',
  category: categoryConcept(m.category),
  code: { coding: [{ system: LOINC, code: m.loinc, display: m.loincDisplay }] },
  // The reading is always about the patient (subject); the performer is whoever
  // recorded it - the patient themselves, or a proxy (RelatedPerson) acting for them.
  subject: { reference: `Patient/${patientId}` },
  performer: [{ reference: performerReference }],
  effectiveDateTime: nowIso,
  ...(note && note.trim() ? { note: [{ text: note.trim() }] } : {}),
});

const BMI: PatientMeasurement = {
  key: 'bmi', label: 'BMI', inputType: 'single', loinc: '39156-5',
  loincDisplay: 'Body mass index (BMI)', category: 'vital-signs',
  units: [{ code: 'kg/m2', display: 'kg/m²' }],
};

// Presentation-only builder. The server still validates every write.
// performerReference is who recorded the reading (e.g. "Patient/123" or
// "RelatedPerson/456"); it defaults to the patient for direct self-entry.
export const buildPatientObservations = (
  input: PatientReadingInput,
  patientId: string,
  performerReference: string = `Patient/${patientId}`,
): Observation[] => {
  const m = findMeasurement(input.measurementKey);
  if (!m) return [];
  const out: Observation[] = [];

  if (m.inputType === 'bp') {
    if (typeof input.systolic !== 'number' || typeof input.diastolic !== 'number') return [];
    const mmHg: UnitOption = m.units[0];
    out.push({
      ...baseObs(m, patientId, input.effectiveDateTime, performerReference, input.note),
      component: [
        { code: { coding: [{ system: LOINC, code: '8480-6', display: 'Systolic blood pressure' }] }, valueQuantity: qty(input.systolic, mmHg) },
        { code: { coding: [{ system: LOINC, code: '8462-4', display: 'Diastolic blood pressure' }] }, valueQuantity: qty(input.diastolic, mmHg) },
      ],
    });
    return out;
  }

  if (typeof input.value !== 'number') return [];
  const unit = m.units.find((u) => u.code === input.unitCode) ?? m.units[0];
  out.push({ ...baseObs(m, patientId, input.effectiveDateTime, performerReference, input.note), valueQuantity: qty(input.value, unit) });

  // Auto-derive BMI when a weight is recorded and a height is known.
  if (m.key === 'weight' && input.knownHeight) {
    const bmi = computeBmi(
      toInches(input.knownHeight.value, input.knownHeight.unitCode),
      toPounds(input.value, unit.code),
    );
    if (typeof bmi === 'number' && !Number.isNaN(bmi)) {
      out.push({ ...baseObs(BMI, patientId, input.effectiveDateTime, performerReference), valueQuantity: qty(bmi, BMI.units[0]) });
    }
  }

  return out;
};

/** The patient's reading with their note, for the same route: not asked where it came from, so recorded as unknown. */
export const buildNotedSelfReportReading = (input: PatientReadingInput): SelfReport | undefined => {
  const note = input.note?.trim();
  const fields = note ? readingFields(input) : undefined;
  return note && fields ? { ...fields, note } : undefined;
};

/** The reading as a patient's own report: typed fields only. A note cannot ride on it, so a noted reading is not one. */
export const buildSelfReportReading = (input: PatientReadingInput, source: SelfReportSource): SelfReport | undefined => {
  const fields = input.note?.trim() ? undefined : readingFields(input);
  return fields ? { ...fields, source } : undefined;
};

// The typed fields of a reading the route takes, from the catalogue.
const readingFields = (input: PatientReadingInput) => {
  const measurement = findMeasurement(input.measurementKey);
  if (!measurement) return undefined;
  if (measurement.inputType === 'bp') {
    if (input.systolic == null || input.diastolic == null) return undefined;
    return { type: 'reading' as const, measurement: measurement.key, unitCode: measurement.units[0].code, systolic: input.systolic, diastolic: input.diastolic, effectiveDateTime: input.effectiveDateTime };
  }
  if (input.value == null || !input.unitCode) return undefined;
  return { type: 'reading' as const, measurement: measurement.key, unitCode: input.unitCode, value: input.value, effectiveDateTime: input.effectiveDateTime };
};
