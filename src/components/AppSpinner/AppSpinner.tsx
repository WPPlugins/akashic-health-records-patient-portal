import React from 'react';
import { Spinner } from "../ui/spinner";
import './AppSpinner.css';

interface AppSpinnerProps {
    message?: string;
}

const AppSpinner: React.FC<AppSpinnerProps> = ({ message }) => {
    return (
        <div className="ahr-app-spinner">
            <Spinner />
            {message && <p className="ahr-app-spinner__message">{message}</p>}
        </div>
    );
};

export default AppSpinner;
