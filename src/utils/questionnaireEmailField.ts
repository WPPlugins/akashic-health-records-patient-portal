// FHIR has no email item type: an Email address is a string carrying the standard regex and
// entry-format extensions, so every renderer that honours regex validates it on entry.
export const EMAIL_ADDRESS_REGEX = '^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$';
export const EMAIL_ENTRY_FORMAT = 'name@example.com';
export const REGEX_EXTENSION_URL = 'http://hl7.org/fhir/StructureDefinition/regex';
