import React, { useMemo } from 'react';
import type { ClinicalTier } from '../../../utils/roleTier';
import type { PatientTaskCount } from '../../../utils/patientTaskCount';
import type { PatientNameResolution } from '../../../utils/appointmentParticipants';
import { useOrgAuthorizationStatusByPatient } from '../ReceptionistHomePage/useOrgAuthorizationStatusByPatient';
import type { QueueItem } from './encounterLifecycle';
import { groupQueueByBucket, queueBucketsFor, QueueBucketRows } from './EncounterQueue';

interface Props {
  items: QueueItem[];
  tier: ClinicalTier;
  rooming?: boolean;
  onSelect: (item: QueueItem) => void;
  taskCountByRowKey?: Record<string, PatientTaskCount>;
  patientNames?: PatientNameResolution;
  virtualLocationId?: string;
  now?: number;
}

/** An open visit and those ready to see, or the rest of the day when nobody is here yet. */
export const startList = (items: QueueItem[], tier: ClinicalTier, rooming = true, now?: number): QueueItem[] => {
  const byBucket = groupQueueByBucket(items, queueBucketsFor(tier, rooming), tier, now, rooming);
  const ready = [...(byBucket['in-progress'] ?? []), ...(byBucket.ready ?? [])];
  return ready.length > 0 ? ready : byBucket.later ?? [];
};

/**
 * The patients the start panel offers: an open visit and those ready to see, or the rest of the day when nobody is
 * here yet. The same rows as the count cards' sheet, so starting a visit does not hide behind a number.
 */
export const ReadyToStartRows: React.FC<Props> = ({
  items, tier, rooming = true, onSelect, taskCountByRowKey = {}, patientNames, virtualLocationId, now,
}) => {
  const list = useMemo(() => startList(items, tier, rooming, now), [items, tier, rooming, now]);
  const authorizationByPatientId = useOrgAuthorizationStatusByPatient(
    useMemo(() => list.map((item) => item.patientId), [list]),
  );
  if (list.length === 0) return null;
  return (
    <div className="ak-clinday__emptylist">
      <QueueBucketRows
        list={list}
        empty=""
        onSelect={onSelect}
        taskCountByRowKey={taskCountByRowKey}
        patientNames={patientNames}
        authorizationByPatientId={authorizationByPatientId}
        virtualLocationId={virtualLocationId}
      />
    </div>
  );
};
