import { createContext, useContext, useEffect, useState, type Dispatch, type ReactNode, type SetStateAction } from "react";
import { useLocation, useMatch } from "react-router-dom";

export type InvitationWorkspace = {
  locationKey: string;
  token: string;
  confirmation: string;
} & ({ phase: "opening" | "opened" } | { phase: "sign-in"; email: string });

type WorkspaceState = [InvitationWorkspace | undefined, Dispatch<SetStateAction<InvitationWorkspace | undefined>>];
const WorkspaceContext = createContext<WorkspaceState | null>(null);

// The credential epoch remounts the router and service providers before login finishes reading the profile.
export const InvitationWorkspaceProvider = ({ children }: { children: ReactNode }) => {
  const state = useState<InvitationWorkspace>();
  return <WorkspaceContext.Provider value={state}>{children}</WorkspaceContext.Provider>;
};

export const useInvitationWorkspace = () => {
  const state = useContext(WorkspaceContext);
  const location = useLocation();
  const invitation = useMatch("/clinician-invitation");
  const attempt = state?.[0];
  const setAttempt = state?.[1];
  const current = attempt && invitation && attempt.locationKey === location.key
    && attempt.token === new URLSearchParams(location.search).get("token");

  useEffect(() => {
    if (attempt && !current) setAttempt?.((latest) => latest === attempt ? undefined : latest);
  }, [attempt, current, setAttempt]);

  return current ? attempt : undefined;
};

export const useSetInvitationWorkspace = () => {
  const state = useContext(WorkspaceContext);
  if (!state) throw new Error("The invitation workspace requires InvitationWorkspaceProvider");
  return state[1];
};
