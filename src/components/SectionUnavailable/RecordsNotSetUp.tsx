import { Link } from "react-router-dom";

/**
 * Said to somebody in the Records workspace whose role has no Records requests yet. The workspace was assigned,
 * but the work is the role's own permission, set by the practice; until then there is nothing here to do.
 */
const RecordsNotSetUp = () => (
  <div className="ak-page-body p-6" role="alert">
    <h1 className="ak-page-title">Records requests aren’t set up for your role yet</h1>
    <p className="text-sm text-secondary">
      Ask a practice administrator to give your role access to Records requests under Role permissions.
    </p>
    <Link className="btn btn-blue-ghost" to="/dashboard/profile">
      Go to my profile
    </Link>
  </div>
);

export default RecordsNotSetUp;
