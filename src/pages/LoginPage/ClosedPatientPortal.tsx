import type { Organization } from 'fhir/r4';
import { DismissibleAlert } from '../../components/ui/dismissible-alert';
import PracticeDoorCard from './PracticeDoorCard';
import PracticeContactDetails from './PracticeContactDetails';

export default function ClosedPatientPortal({
    organization, hosted,
}: {
    organization?: Organization | null;
    hosted: boolean;
}) {
    return (
        <PracticeDoorCard organization={organization} sub="Patient portal">
            <DismissibleAlert status="warning">
                This practice is not taking patient sign-ups or sign-ins online yet.
                Please contact the practice directly.
            </DismissibleAlert>
            <PracticeContactDetails organization={organization} />
            {hosted && (
                <p className="mt-4">
                    <a href="/staff-portal/#/practice-invitations" className="ak-link">
                        Accept a practice administrator invitation
                    </a>
                </p>
            )}
        </PracticeDoorCard>
    );
}
