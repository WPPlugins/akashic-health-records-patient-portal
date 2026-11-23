import { Outlet } from "react-router-dom";

const PatientMedicationsPage = () => {
  return (
      <div className="w-full">
        <Outlet />
      </div>
  );
};

export default PatientMedicationsPage;