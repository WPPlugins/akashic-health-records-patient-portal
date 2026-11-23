import { AlertCircle } from "lucide-react";
import { Alert, AlertDescription } from "../../../components/ui/alert.tsx";

/** In a dialog whose write the caller may no longer make: what it shows stays readable, and it still closes. */
export const ActWithdrawn = () => (
    <Alert variant="warning">
        <AlertCircle className="h-4 w-4" />
        <AlertDescription>You can no longer do this here, so it cannot be sent. Close this to go back.</AlertDescription>
    </Alert>
);
