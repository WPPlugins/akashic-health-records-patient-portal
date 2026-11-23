import { useCallback, useEffect, useRef, useState } from 'react';
import type { Appointment, Encounter, Patient, PractitionerRole, Reference } from 'fhir/r4';
import { useOptionalAuthServiceContext } from '../../../services/AuthService';
import { useHttpService } from '../../../services/HttpService';
import { useOptionalWebSocketServiceContext } from '../../../services/WebSocketService';
import { environment } from '../../../environments/environment';
import { isSaveRetired, useSaveScope } from '../../../utils/saveOperation';
import { onViewerChange, onWriteChange, viewerEpoch } from '../../../utils/writeThroughHold';
import { encounterHostReference, hostingRoleIds, mayWriteClinicalNote } from './encounterLifecycle';

const ORGANIZATION = 'https://akashichealthrecords.com/fhir/tags/organization';
const INVITEE_SYSTEM = 'https://akashichealthrecords.com/fhir/CodeSystem/appointment-participation';
const INVITEE_CODE = 'collaboration-team-invitee';
const ID = '[A-Za-z0-9.-]{1,64}';
const FHIR_ID = new RegExp(`^${ID}$`);
const ORGANIZATION_REFERENCE = new RegExp(`^Organization/(${ID})$`);
const APPOINTMENT = new RegExp(`^Appointment/(${ID})$`);
const PERSON = new RegExp(`^Practitioner/(${ID})$`);
const ROLE = new RegExp(`^PractitionerRole/(${ID})$`);
const LIVE = new Set(['planned', 'arrived', 'triaged', 'in-progress', 'onleave']);
const safeId = (id: string | undefined): id is string => Boolean(id && FHIR_ID.test(id) && id !== '.' && id !== '..');

export interface VisitNoteLead {
  state: 'checking' | 'ready' | 'unavailable';
  mayWriteClinical: boolean;
  hostless: boolean;
  reload(): void;
  admitWrite(): void;
}

const cannotCheck = (): never => { throw new Error('Visit clinician unavailable'); };

interface PracticeFacts {
  resourceType?: string;
  meta?: Encounter['meta'];
  extension?: Encounter['extension'];
  serviceProvider?: Reference;
  organization?: Reference;
}

function practiceOf(resource: PracticeFacts): string | undefined {
  const tags = (resource.meta?.tag ?? []).filter(tag => tag.system === ORGANIZATION).map(tag => tag.code);
  const references = [resource.serviceProvider, resource.organization].filter((ref): ref is Reference => ref !== undefined);
  for (const extension of resource.resourceType === 'Encounter' ? resource.extension ?? [] : []) {
    if (extension.url !== 'https://akashichealthrecords.com/fhir/StructureDefinition/createdAtOrganization') continue;
    if (!extension.valueReference) return undefined;
    references.push(extension.valueReference);
  }
  const ids = [...tags];
  for (const ref of references) {
    const id = ORGANIZATION_REFERENCE.exec(ref.reference ?? '')?.[1];
    if (!safeId(id)) return undefined;
    ids.push(id);
  }
  if (!ids.length || ids.some(id => !safeId(id)) || new Set(ids).size !== 1) return undefined;
  return ids[0];
}

function effective(role: PractitionerRole, now: number): boolean {
  if (role.active === false) return false;
  if (role.period?.start !== undefined && !(Date.parse(role.period.start) <= now)) return false;
  const end = role.period?.end;
  const endAt = end && /^\d{4}-\d{2}-\d{2}$/.test(end) ? Date.parse(end) + 86_400_000 : Date.parse(end ?? '');
  return end === undefined || endAt > now;
}

export async function scheduledNoteClinician({ appointment, appointmentId, practiceId, patientId, readRole, admit }: {
  appointment: Appointment;
  appointmentId: string;
  practiceId: string;
  patientId: string;
  readRole(id: string): Promise<PractitionerRole>;
  admit(): void;
}): Promise<string> {
  if (appointment?.resourceType !== 'Appointment' || appointment.id !== appointmentId
    || practiceOf(appointment) !== practiceId || !Array.isArray(appointment.participant)) return cannotCheck();
  const patients = appointment.participant.map(item => item.actor?.reference).filter(ref => ref?.startsWith('Patient/'));
  if (!patients.length || patients.some(ref => ref !== `Patient/${patientId}`)) return cannotCheck();
  const actors = appointment.participant.filter(item => !(item.type ?? []).some(type => type.coding?.some(
    coding => coding.system === INVITEE_SYSTEM && coding.code === INVITEE_CODE,
  ))).map(item => item.actor?.reference).filter((ref): ref is string => Boolean(ref?.startsWith('Practitioner/') || ref?.startsWith('PractitionerRole/')));
  const people = new Set<string>();
  const roles = new Map<string, PractitionerRole>();
  for (const ref of actors) {
    admit();
    const person = PERSON.exec(ref)?.[1];
    if (safeId(person)) { people.add(person); continue; }
    const roleId = ROLE.exec(ref)?.[1];
    if (!safeId(roleId)) return cannotCheck();
    const role = roles.get(roleId) ?? await readRole(roleId);
    admit();
    if (role?.resourceType !== 'PractitionerRole' || role.id !== roleId
      || practiceOf(role) !== practiceId || !effective(role, Date.now())) return cannotCheck();
    const practitionerId = PERSON.exec(role.practitioner?.reference ?? '')?.[1];
    if (!safeId(practitionerId)) return cannotCheck();
    roles.set(roleId, role);
    people.add(practitionerId);
  }
  if (people.size !== 1) return cannotCheck();
  admit();
  const decidedAt = Date.now();
  if ([...roles.values()].some(role => !effective(role, decidedAt))) return cannotCheck();
  const practitionerId = [...people][0];
  return actors.find(ref => ref === `Practitioner/${practitionerId}`) ?? actors.find(ref => ROLE.test(ref)) ?? cannotCheck();
}

export function useVisitNoteLead(patient?: Patient, encounter?: Encounter): VisitNoteLead {
  const auth = useOptionalAuthServiceContext();
  const { get } = useHttpService();
  const socket = useOptionalWebSocketServiceContext();
  const practiceId = auth?.currentOrganization?.id;
  const practitionerId = auth?.currentUser?.fhir?.resourceType === 'Practitioner' ? auth.currentUser.fhir.id : undefined;
  const ownRoleIds = hostingRoleIds(auth?.practitionerRoles ?? [], practitionerId, encounter);
  const links = encounter?.appointment ?? [];
  const native = links.length > 0 && LIVE.has(encounter?.status ?? '');
  const appointmentId = links.length === 1 ? APPOINTMENT.exec(links[0]?.reference ?? '')?.[1] : undefined;
  const key = JSON.stringify([viewerEpoch(), practiceId, auth?.currentUser?.cognito?.sub, practitionerId,
    patient?.id, encounter?.id, encounter?.meta?.versionId, encounter?.status, encounter?.subject,
    encounter?.serviceProvider, encounter?.meta?.tag, links, auth?.practitionerRoles]);
  const owner = useRef({ key, generation: 0 });
  if (owner.current.key !== key) owner.current = { key, generation: owner.current.generation + 1 };
  const opening = `${key}|${owner.current.generation}`;
  const scope = useSaveScope(opening);
  const writeAllowed = useRef(false);
  const readVersion = useRef(0);
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState<{ opening: string; version: number; host?: string; failed?: true }>();
  const admitWrite = useCallback(() => {
    if (!writeAllowed.current) throw new Error('Wait while we check who can write this visit note.');
  }, []);
  const reload = useCallback(() => {
    writeAllowed.current = false;
    readVersion.current += 1;
    scope.renew();
    setResult(undefined);
    setRevision(value => value + 1);
  }, [scope]);

  useEffect(() => {
    if (!native) return;
    writeAllowed.current = false;
    const version = readVersion.current;
    const operation = scope.start();
    setResult(undefined);
    const read = async () => {
      if (!safeId(practiceId) || !safeId(patient?.id) || !safeId(appointmentId)
        || practiceOf(encounter ?? {}) !== practiceId || encounter?.subject?.reference !== `Patient/${patient.id}`) return cannotCheck();
      const options = { ...operation.transport, organizationId: practiceId, cache: 'no-store' as const };
      const base = environment.fhirBaseApi.replace(/\/?$/, '/');
      const readRole = (id: string) => operation.step(() => get<PractitionerRole>(
        `${environment.fhirIdentityApi.replace(/\/?$/, '/')}PractitionerRole/${id}`, options));
      const booking = operation.step(() => get<Appointment>(`${base}Appointment/${appointmentId}`, options));
      // The booking usually names the clinician's own role, so that role is read beside it rather than after it.
      const early = new Map(ownRoleIds.filter(safeId).map(id => [id, readRole(id)] as const));
      early.forEach(read => { read.catch(() => undefined); });
      const appointment = await booking;
      return scheduledNoteClinician({ appointment, appointmentId, practiceId, patientId: patient.id,
        readRole: id => early.get(id) ?? readRole(id), admit: operation.admit });
    };
    void read().then(host => {
      operation.admit();
      setResult({ opening, version, host });
    }).catch(error => {
      if (operation.belongs() && !isSaveRetired(error)) setResult({ opening, version, failed: true });
    });
    return () => { writeAllowed.current = false; operation.retire(); };
  }, [native, opening, revision, scope, get]);

  useEffect(() => {
    if (!native) return;
    const onAppointment = (event: { data?: { entry?: { resource?: Appointment }[] } }) => {
      if (event?.data?.entry?.some(entry => entry.resource?.resourceType === 'Appointment' && entry.resource.id === appointmentId)) reload();
    };
    const onNotice = (data?: { appointmentId?: string }) => { if (data?.appointmentId === appointmentId) reload(); };
    const types = ['updated', 'deleted'].map(action => `com.akashichealthrecords.fhir.appointment.${action}`);
    types.forEach(type => socket?.subscribe(type, onAppointment));
    socket?.subscribe('appointment.changed', onNotice);
    const offWrite = onWriteChange(type => { if (type === 'Appointment' || type === 'PractitionerRole') reload(); });
    const offViewer = onViewerChange(reload);
    const visible = () => { if (document.visibilityState === 'visible') reload(); };
    window.addEventListener('focus', reload);
    document.addEventListener('visibilitychange', visible);
    return () => {
      types.forEach(type => socket?.unsubscribe(type, onAppointment));
      socket?.unsubscribe('appointment.changed', onNotice);
      offWrite();
      offViewer();
      window.removeEventListener('focus', reload);
      document.removeEventListener('visibilitychange', visible);
    };
  }, [native, appointmentId, reload, socket?.subscribe, socket?.unsubscribe]);

  if (!native) {
    writeAllowed.current = mayWriteClinicalNote(encounter, practitionerId, ownRoleIds);
    return { state: 'ready', mayWriteClinical: writeAllowed.current, hostless: !encounterHostReference(encounter), reload, admitWrite };
  }
  const current = result?.opening === opening && result.version === readVersion.current ? result : undefined;
  writeAllowed.current = Boolean(current?.host && ownRoleIds.length && (current.host === `Practitioner/${practitionerId}`
    || ownRoleIds.some(id => current.host === `PractitionerRole/${id}`)));
  return { state: current?.failed ? 'unavailable' : current?.host ? 'ready' : 'checking',
    mayWriteClinical: writeAllowed.current, hostless: false, reload, admitWrite };
}
