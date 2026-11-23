import type { Bundle, Communication } from 'fhir/r4';
import { newerEdition } from './messaging/messageEdition';

// A held first-page copy can be newer than search. Keep its confirmed edition at the later row's position.
export const oneCopyPerThreadMessage = (bundle: Bundle<Communication>): Bundle<Communication> => {
    const entries = bundle.entry ?? [];
    const editions = new Map<string, Communication>();
    const lastIndex = new Map<string, number>();
    entries.forEach((entry, index) => {
        const id = entry.resource?.id;
        if (id && entry.resource) {
            lastIndex.set(id, index);
            editions.set(id, newerEdition(editions.get(id), entry.resource));
        }
    });
    const kept = entries.filter((entry, index) => {
        const id = entry.resource?.id;
        return !id || lastIndex.get(id) === index;
    }).map(entry => entry.resource?.id && editions.has(entry.resource.id)
        ? { ...entry, resource: editions.get(entry.resource.id)! } : entry);
    return kept.length === entries.length ? bundle : { ...bundle, entry: kept };
};
