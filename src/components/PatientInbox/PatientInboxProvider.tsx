import { useCallback, useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import {
  useCollaborationTeamServiceContext,
  useCommunicationServiceContext,
  usePatientServiceContext,
} from "../../services";
import { useCollabTeamSummaries } from "../../hooks/useCollabTeamSummaries";
import { useMyProxies } from "../../hooks/useMyProxies";
import { teamMessagingRefusal } from "../../utils/teamMessagingRefusal";
import { countPatientInboxUnread } from "../../utils/patientInboxUnread";
import { PatientInboxContext, type PatientInboxTeam, type PatientInboxValue } from "./patientInboxContext";

// One place owns the patient's teams and unread count, so the header and the Inbox tab cannot differ.
export const PatientInboxProvider = ({ children }: { children: ReactNode }) => {
  const { listTeams } = useCollaborationTeamServiceContext();
  const { patientState } = usePatientServiceContext();
  const { patientUnreadMessages } = useCommunicationServiceContext();

  const { proxies } = useMyProxies();

  const [listedTeams, setTeams] = useState<PatientInboxTeam[]>([]);
  const [teamsLoading, setTeamsLoading] = useState(true);
  const [teamsError, setTeamsError] = useState<string | null>(null);
  const [openTeamId, setOpenTeamId] = useState<string | null>(null);

  const reloadTeams = useCallback(async () => {
    // patientState resolves asynchronously; stay loading rather than report a false failure.
    if (!patientState) return;

    setTeamsLoading(true);
    setTeamsError(null);
    try {
      setTeams(await listTeams());
    } catch {
      setTeamsError("Failed to load your collaboration teams");
    } finally {
      setTeamsLoading(false);
    }
  }, [patientState, listTeams]);

  useEffect(() => {
    void reloadTeams();
  }, [reloadTeams]);

  const selfPatientId = patientState?.id;
  const teams = useMemo(
    () => listedTeams.map((team) => ({ ...team, messagingRefusal: teamMessagingRefusal(team, selfPatientId, proxies) })),
    [listedTeams, selfPatientId, proxies],
  );

  // A dissolved team cannot be written to, so it is neither listed nor counted.
  const openTeams = useMemo(
    () => teams.filter((team) => team.status === "active" || team.status === "dormant"),
    [teams],
  );

  // The practitioner-only aside is never fetched for a patient.
  const teamSummaries = useCollabTeamSummaries(openTeams, { includeAside: false });

  const inboxUnread = useMemo(
    () => countPatientInboxUnread(
      patientUnreadMessages,
      openTeams.map((team) => team.teamId),
      teamSummaries,
      openTeamId,
    ),
    [patientUnreadMessages, openTeams, teamSummaries, openTeamId],
  );

  const value = useMemo<PatientInboxValue>(
    () => ({ teams, openTeams, teamsLoading, teamsError, teamSummaries, inboxUnread, reloadTeams, setOpenTeamId }),
    [teams, openTeams, teamsLoading, teamsError, teamSummaries, inboxUnread, reloadTeams],
  );

  return <PatientInboxContext.Provider value={value}>{children}</PatientInboxContext.Provider>;
};
