export const billingPricingPath = '/dashboard/billing/pricing';
export const billingPricingLabel = 'Pricing options';
export const billingSettingsPath = billingPricingPath + '?tab=settings';
export const billingSettingsLabel = 'Billing settings';

export function billingPricingTitle(search: string) {
    return new URLSearchParams(search).get('tab') === 'settings' ? billingSettingsLabel : billingPricingLabel;
}
