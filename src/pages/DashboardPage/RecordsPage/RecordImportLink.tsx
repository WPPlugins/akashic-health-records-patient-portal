import { useNavigate } from 'react-router-dom';
import { useAuthServiceContext } from '../../../services';
import { patientHomeDestinations, usePatientNav } from '../patientNav';

export const RECORD_CONNECTIONS_PATH = '/dashboard/my-records/connections';

/** A durable way into the existing import flow, using the same filtered navigation as the menu. */
export const RecordImportLink = () => {
    const navigate = useNavigate();
    const nav = usePatientNav();
    const { actingAs } = useAuthServiceContext();
    if (actingAs || !patientHomeDestinations(nav).some(item => item.to === RECORD_CONNECTIONS_PATH)) return null;
    return (
        <button type="button" className="btn btn-blue-ghost mt-2" onClick={() => navigate(RECORD_CONNECTIONS_PATH)}>
            Bring records from another health system
        </button>
    );
};
