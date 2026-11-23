// The lines about sent answers. The saved answers always name the patient as author, so they cannot tell
// whether the patient or a caregiver sent them: who sent them is never stated. A caregiver reads the rest
// about the patient.
const submitted = (on?: string) => (on ? 'This questionnaire was submitted on ' + on + '.' : 'This questionnaire has been submitted.');
const bothVersions = 'the first answers and what changed';

export const sentAnswersCopy = (subject?: string) => subject
    ? {
        stage: 'Part of the visit',
        submitted,
        bothVersions,
        stillChangeable: 'The answers can still be changed until they are used at the visit.',
        usedAtVisit: 'These answers were used at the visit, so they are part of the record for ' + subject + ' now',
    }
    : {
        stage: 'Part of your visit',
        submitted,
        bothVersions,
        stillChangeable: 'You can still change your answers until they are used at your visit.',
        usedAtVisit: 'These answers were used at your visit, so they are part of your record now',
    };

export const usedAtVisitRefusal = (subject?: string) =>
    sentAnswersCopy(subject).usedAtVisit + '. Message the front desk if something in them is wrong.';
