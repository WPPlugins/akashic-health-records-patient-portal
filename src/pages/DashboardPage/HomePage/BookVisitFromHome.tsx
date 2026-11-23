import { useAuthServiceContext } from '../../../services/AuthService';
import { useMyOrganizations } from '../../../hooks/useMyOrganizations';
import { useBookAppointmentDialog } from '../../../components/BookAppointmentDialog/BookAppointmentDialogProvider';
import { useMyProxies } from '../../../hooks/useMyProxies';
import { describeProxyCannotBook, mayBookAsProxy, proxyStanding } from '../../../utils/proxyFormAuthority';

/** Uses each practice's existing booking door; no practice or patient is inferred from the host. */
export const BookVisitFromHome = () => {
    const { actingAs } = useAuthServiceContext();
    const { organizations, loading, error, retry } = useMyOrganizations();
    const { openBookAppointment } = useBookAppointmentDialog();
    // The same standing the booking dialog checks, so a helper who may not book is told here, not after a click.
    const { proxies, listAnswered } = useMyProxies({ enabled: Boolean(actingAs) });
    const tier = actingAs ? proxyStanding(proxies, actingAs.relatedPersonId, listAnswered) : undefined;
    const cannotBook = Boolean(actingAs) && !mayBookAsProxy(tier);
    const bookable = organizations.filter(org => org.id && org.active !== false);
    return <section aria-labelledby="home-book-visit" className="ak-card ak-card--panel space-y-2">
        <h2 id="home-book-visit" className="ak-card__title">{actingAs?.subjectName ? `Book a visit for ${actingAs.subjectName}` : 'Book a visit'}</h2>
        {cannotBook ? <p>{describeProxyCannotBook(actingAs?.subjectName, tier)}</p>
            : loading ? <p role="status">Checking practices...</p> : error ? <>
            <p role="alert">We could not check which practices you can book with.</p>
            <button type="button" className="btn btn-blue" onClick={retry}>Try again</button>
        </> : bookable.length === 0 ? <p>No practice is available to book with yet. <a href="#/dashboard/providers" className="underline">Open My practices</a> to check your connections.</p> :
            <div className="flex flex-wrap gap-2">{bookable.map(organization =>
                <button key={organization.id} type="button" className="btn btn-blue" onClick={() => openBookAppointment({ organization })}>
                    Book with {organization.name?.trim() || 'this practice'}
                </button>)}</div>}
    </section>;
};
