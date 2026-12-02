import type { Encounter, Patient } from 'fhir/r4';
import { Stethoscope } from 'lucide-react';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '../../../components/ui/sheet';
import { vitalsVisitLine } from '../../../utils/vitalsVisit';
import { VitalsForm } from './VitalsForm';

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  patient?: Patient;
  encounter?: Encounter;
  rowKey: string;
  onSaved?: () => void;
}

export const RecordVitalsSheet = ({ open, onOpenChange, patient, encounter, rowKey, onSaved }: Props) => (
  <Sheet open={open} onOpenChange={onOpenChange}>
    <SheetContent side="right" className="ak-panel gap-0 w-full sm:max-w-[700px] overflow-y-auto">
      <SheetHeader className="ak-overlay__header">
        <SheetTitle className="ak-overlay__title flex gap-3"><Stethoscope /> Record vitals</SheetTitle>
        <SheetDescription>
          Choose Measured here for readings taken at this practice. Copied readings stay in the chart and are left out of records releases.
        </SheetDescription>
      </SheetHeader>
      <div className="ak-overlay__body flex-1">
        <p className="text-sm mb-3" data-testid="vitals-visit-line">{vitalsVisitLine(encounter)}</p>
        <VitalsForm patient={patient} encounter={encounter} rowKey={rowKey} askWhen onSaved={onSaved} />
      </div>
    </SheetContent>
  </Sheet>
);
