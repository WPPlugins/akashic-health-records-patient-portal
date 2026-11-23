import { Outlet } from "react-router-dom";

const DeviceDataPage = () => {
  return (
      <div className="w-full">
        <Outlet />
      </div>
  );
};

export default DeviceDataPage;