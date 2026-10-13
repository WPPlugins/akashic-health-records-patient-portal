import { useCallback } from 'react';
import { environment } from '../environments/environment.ts';
import { useHttpService } from './HttpService.tsx';

/**
 * The practice's side of an agency's auto-pay offer. Both routes are declared on org-authorization and resolve the
 * practice from the authorizer, so no organization id is sent. Administrators only; the server enforces it.
 */
const API_URL = environment.orgAuthorizationApi;

export type AutopayMarkup = { type: 'none' } | { type: 'percent'; basisPoints: number } | { type: 'flat'; cents: number };

export interface AgencyAutopayArrangement {
    contractorId: string;
    contractorName?: string;
    status: 'offered' | 'authorizing' | 'active';
    packageVersion: number;
    markup: AutopayMarkup;
    lines: { description: string; monthlyCents: number }[];
    offeredAt?: string;
    activatedAt?: string;
    card?: { brand: string; last4: string };
}

export const useContractorAutopayService = () => {
    const { get, post } = useHttpService();

    const listArrangements = useCallback(
        async (): Promise<AgencyAutopayArrangement[]> =>
            (await get<{ arrangements: AgencyAutopayArrangement[] }>(`${API_URL}/contractor-autopay`)).arrangements ?? [],
        [get],
    );

    /** Accepts the package version shown; the answer is the agency's Stripe page where the card is saved. */
    const acceptArrangement = useCallback(
        async (contractorId: string, packageVersion: number, returnUrl: string): Promise<string> => {
            const said = await post<{ url?: string }>(
                `${API_URL}/contractor-autopay/${encodeURIComponent(contractorId)}/accept`, { packageVersion, returnUrl },
            );
            if (!said.url) throw new Error('The contractor payment page could not be opened.');
            return said.url;
        },
        [post],
    );

    return { listArrangements, acceptArrangement };
};
