import { Link } from 'react-router-dom';

export const SERVICES_PAGE = '/dashboard/organization/healthcare-services';

// Shown when the practice has no visit service the desk can book, so the empty list says why.
export const NoVisitServicesNotice = ({ canAddServices }: { canAddServices: boolean }) => (
    <div className="ak-notice ahr-bk-notice" role="status" data-testid="booking-no-services">
        <p>This practice has no visit services to book yet.</p>
        {canAddServices ? (
            <p>
                <Link to={SERVICES_PAGE}>Add a visit service</Link>, then book this visit.
            </p>
        ) : (
            <p>A practice administrator adds them on the Services page.</p>
        )}
    </div>
);
