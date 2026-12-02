import type { Patient } from 'fhir/r4';
import { REGISTRATION_TAG_SYSTEM, type RegistrationReceipt } from '../services/registrationReceipt';
import { getCognitoUsername, PATIENT_LOGIN_ACTIVATED_TAG_SYSTEM } from './cognitoIdentity';
import { absenceOf, type AbsenceReason } from './patientFieldAbsence';
import { isDemographicProjection } from './patientProjection';
import { writtenPhoneValue } from './phoneNumber';

export const NO_CONTACT_DETAILS = 'No phone or contact email on file';
const CONTACT_DETAILS_UNAVAILABLE = 'Contact details unavailable';
const CONTACT_EMAIL_ABSENCE: Record<AbsenceReason, string> = {
    'asked-declined': 'No email (patient declined to share it)',
    'asked-unknown': 'No email (patient does not know it)',
    'not-applicable': 'No email',
};
const PATIENT_REGISTRATION_ACCOUNT_BOUND = 'https://akashichealthrecords.com/fhir/tags/patientRegistrationAccountBound';

export const firstUsablePatientContact = (patient: Patient, system: 'phone' | 'email'): string | undefined => {
    const contact = patient.telecom?.find(point => point.system === system && point.value?.trim());
    return system === 'phone' ? writtenPhoneValue(contact) : contact?.value?.trim();
};

const contactDetailsAreKnown = (patient: Patient): boolean =>
    patient.telecom !== undefined || !isDemographicProjection(patient);

export const patientContactDetailsFallback = (patient: Patient): string =>
    contactDetailsAreKnown(patient) ? NO_CONTACT_DETAILS : 'Contact details unavailable in this view';

export const patientListContactDetailsFallback = (patient: Patient): string =>
    contactDetailsAreKnown(patient) ? NO_CONTACT_DETAILS : 'Contact details unavailable in this list';

export const patientContactEmailFallback = (
    patient: Patient | undefined,
    { confirmedSignInEmail = false, canEdit = false } = {},
): string => {
    const recordedAbsence = patient && absenceOf(patient, 'email');
    if (recordedAbsence) return CONTACT_EMAIL_ABSENCE[recordedAbsence];
    if (!patient || !contactDetailsAreKnown(patient)) return CONTACT_DETAILS_UNAVAILABLE;
    if (!confirmedSignInEmail) return 'No contact email on file';
    return canEdit
        ? 'Only a sign-in email is saved. Add a contact email for practice messages.'
        : 'Only a sign-in email is saved. A contact email is used for practice messages.';
};

export const patientPortalAccountStatus = (patient: Patient, registration?: RegistrationReceipt): string | undefined => {
    const tags = patient.meta?.tag ?? [];
    if (tags.some(tag => tag.code === 'true'
        && (tag.system === PATIENT_LOGIN_ACTIVATED_TAG_SYSTEM || tag.system === PATIENT_REGISTRATION_ACCOUNT_BOUND))) {
        return 'Has an account';
    }

    // Registration writes the requested username before linking is confirmed. Its receipt records the outcome.
    const operation = tags.find(tag => tag.system === REGISTRATION_TAG_SYSTEM);
    const username = getCognitoUsername(patient);
    if (registration && patient.id && registration.patient.id === patient.id
        && (!operation || registration.registrationId === operation.code)) {
        if (registration.binding === 'bound') return 'Has an account';
        if (registration.binding === 'none' && !username) return 'No account';
    }

    return undefined;
};
