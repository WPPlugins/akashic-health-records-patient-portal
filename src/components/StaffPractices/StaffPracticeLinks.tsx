import { PortalLink } from '../PortalDeparture/PortalLink';
import type { ReactNode } from 'react';

export interface StaffPractice {
    organizationId: string;
    name: string;
    /** The practice's hosted address; absent for a practice that runs on its own website. */
    address?: string;
    current: boolean;
}

export const otherStaffPractices = (practices: StaffPractice[]): StaffPractice[] =>
    practices.filter(practice => !practice.current);

// Each practice is its own address and its own sign-in, so these are plain links, never a switch of this session.
export const StaffPracticeLinks = ({ practices, item = (child) => child }: {
    practices: StaffPractice[];
    /** Wraps each row, so a menu can make it a menu item. */
    item?: (child: ReactNode, key: string) => ReactNode;
}) => {
    if (practices.length === 0) return null;
    return (
        <>
            <div className="px-2.5 pt-1">
                <span className="ak-caption">Your other practices</span>
            </div>
            {practices.map(practice => item(practice.address
                ? (
                    <PortalLink key={practice.organizationId} href={practice.address} audience="staff" className="ak-menu__item">
                        {practice.name}
                    </PortalLink>
                )
                : (
                    <span key={practice.organizationId} className="ak-menu__item flex flex-col">
                        {practice.name}
                        <span className="ak-field-help">Open it from its own website.</span>
                    </span>
                ), practice.organizationId))}
        </>
    );
};

export default StaffPracticeLinks;
