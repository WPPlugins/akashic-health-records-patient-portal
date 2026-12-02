// src/pages/DashboardPage/BillingPage/PricingOptionsPage.tsx
// Billing workspace v2-1: the "Pricing options" nav page - was the former BillingPage's "Catalog" tab,
// renamed everywhere user-facing ("Pricing options" is clearer: it's where you set service rates, fees, and
// inventory prices). Thin wrapper around BillingCatalog (Services & rates / Fees / Inventory stay as in-page
// sub-tabs). Visibility matches Billing itself - anyone who can open Billing can see it; per-row editing
// inside each sub-tab is separately gated on canManage('billing').
import { useLocation } from 'react-router-dom';
import BillingCatalog from './BillingCatalog';
import { billingPricingTitle } from './billingPricingNav';

const PricingOptionsPage = () => {
    const title = billingPricingTitle(useLocation().search);
    return (
        <div>
            <div className="flex items-center justify-between">
                <h1 className="ak-page-title">{title}</h1>
            </div>

            <div className="ak-page-body">
                <BillingCatalog />
            </div>
        </div>
    );
};

export default PricingOptionsPage;
