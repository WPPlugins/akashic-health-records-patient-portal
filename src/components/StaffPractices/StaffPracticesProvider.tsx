import { createContext, useContext, type ReactNode } from 'react';
import type { StaffPractice } from './StaffPracticeLinks';
import { useMyStaffPractices } from './useMyStaffPractices';

const StaffPracticesContext = createContext<StaffPractice[] | undefined>(undefined);

const NONE: StaffPractice[] = [];

// Never throws: a header rendered without the staff frame lists no other practices.
export const useStaffPractices = (): StaffPractice[] => useContext(StaffPracticesContext) ?? NONE;

export const StaffPracticesProvider = ({ children }: { children: ReactNode }) => {
    const practices = useMyStaffPractices(true);
    return <StaffPracticesContext.Provider value={practices}>{children}</StaffPracticesContext.Provider>;
};
