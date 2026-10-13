import { Outlet } from "react-router-dom";

const PatientManagementPage = () => {
    return (
        <div className="w-full">
            <Outlet />
        </div>
    );
};

export default PatientManagementPage;