import { useNavigate, useParams } from "react-router-dom";

import { useViewerIsPatient } from "../../../../../hooks/useViewerIsPatient";
import { ResultDetail } from "../../../PatientsPage/PatientPage/RecordStream/ResultDetail";
import EditDiagnosticReportPage from "./DiagnosticReportPage";

/**
 * One report, for whoever is reading it.
 *
 * A patient reads their result and never gets Save or Delete: Spencer 2026-07-27 "we never delete we
 * just cancel with reason attached", and a lab's report is not the patient's to edit. Staff keep the
 * edit page unchanged.
 */
const DiagnosticReportRoute = () => {
    const viewerIsPatient = useViewerIsPatient();
    const { diagnosticsReportId } = useParams<{ diagnosticsReportId: string }>();
    const navigate = useNavigate();

    if (!viewerIsPatient) return <EditDiagnosticReportPage />;

    return (
        <ResultDetail
            resultId={diagnosticsReportId}
            onBack={() => navigate("..", { relative: "path" })}
            backLabel="Test results"
        />
    );
};

export default DiagnosticReportRoute;
