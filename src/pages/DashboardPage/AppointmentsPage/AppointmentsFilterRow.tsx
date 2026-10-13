import type { ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { CustomSelectControl } from '../../../components/ui/custom-select-control';
import type { CustomSelectOption } from '../../../components/ui/custom-select-control';
import PractitionerCombobox from './PractitionerCombobox';
import DeskPractitionerFilter from './DeskPractitionerFilter';
import type { PractitionerComboOption } from './PractitionerCombobox';
import type { LocationFilterOption } from './appointmentLocationFilter';

interface AppointmentsFilterRowProps {
    practitionerOptions: PractitionerComboOption[];
    selectedPractitionerKey: string | undefined;
    onSelectPractitioner: (key: string | undefined) => void;
    locationOptions: LocationFilterOption[];
    locationKey: string;
    onLocationChange: (key: string) => void;
    /** Calendar-only controls, beside the filters. */
    actions?: ReactNode;
    /** The desk's deck has its own Schedules item and draws no hours line here. */
    showHoursNote?: boolean;
    /** The receptionist deck draws a Practitioner select and a name search, and no Location filter. */
    desk?: boolean;
}

/** Practitioner and Location, then where working hours are managed, on every state of the page. */
const AppointmentsFilterRow = ({
    practitionerOptions,
    selectedPractitionerKey,
    onSelectPractitioner,
    locationOptions,
    locationKey,
    onLocationChange,
    actions,
    showHoursNote = true,
    desk = false,
}: AppointmentsFilterRowProps) => {
    const navigate = useNavigate();
    return (
        <div className="ahr-appointments-filter-row">
            <div className="ahr-appointments-filter-fields">
                {desk ? (
                    <DeskPractitionerFilter
                        options={practitionerOptions}
                        selectedKey={selectedPractitionerKey}
                        onSelect={onSelectPractitioner}
                    />
                ) : (
                    <>
                        <div className="ahr-appointments-practitioner-filter">
                            <PractitionerCombobox
                                label="Practitioner"
                                allLabel="All practitioners"
                                options={practitionerOptions}
                                selectedKey={selectedPractitionerKey}
                                onSelect={onSelectPractitioner}
                            />
                        </div>

                        <div className="ahr-appointments-location-filter">
                            <CustomSelectControl
                                label="Location"
                                options={locationOptions}
                                value={locationOptions.find((option) => option.key === locationKey) ?? locationOptions[0]}
                                onChange={(next: { selectedItem: CustomSelectOption }) => onLocationChange(next.selectedItem.key)}
                            />
                        </div>
                    </>
                )}
            </div>

            {actions}

            {showHoursNote && (
                <>
                    <p className="ahr-appointments-availability-note">
                        Working hours are managed in Staff Schedules.
                    </p>
                    <button
                        type="button"
                        className="btn btn-blue-ghost-sm"
                        onClick={() => navigate("/dashboard/schedules")}
                    >
                        Open Staff Schedules
                    </button>
                </>
            )}
        </div>
    );
};

export default AppointmentsFilterRow;
