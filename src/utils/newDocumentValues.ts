/**
 * A new document's form as it opens, in every place one is added: it starts as Current, with one file slot. The record
 * fields sit under More details, so a required one left empty would stop Save behind a closed section.
 */
export const newDocumentValues = () => ({
    masterIdentifier: null,
    identifier: [],
    status: 'current',
    docStatus: '',
    type: null,
    category: [],
    subject: null,
    date: '',
    author: [],
    authenticator: null,
    custodian: null,
    relatesTo: [],
    description: '',
    securityLabel: [],
    content: [{}],
    context: { encounter: [], event: [], period: null, facilityType: null, practiceSetting: null, sourcePatientInfo: null, related: [] },
});
