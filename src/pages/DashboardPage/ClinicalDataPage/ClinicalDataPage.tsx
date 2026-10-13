import { Outlet } from "react-router-dom";

const ClinicalDataPage = () => {
  return (
      <div className="w-full">
        <Outlet />
      </div>
  );
};

export default ClinicalDataPage;