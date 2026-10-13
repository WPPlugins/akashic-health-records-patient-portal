import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type { Attachment, Communication, Practitioner } from 'fhir/r4';
import {
    useAuthServiceContext,
    useCommunicationServiceContext,
    useCollaborationTeamServiceContext,
    STATUS_LABELS,
    TEAM_STATUS_TONE,
} from '../../../../services';
import type { CollaborationTeam, TeamMembership } from '../../../../services';
import { Chat } from '../../../../components';
import { useCollaborationTeamThreadMessages } from '../../../../hooks/useCollaborationTeamThreadMessages';
import { useCollabTeamSummaries } from '../../../../hooks/useCollabTeamSummaries';
import { buildCollabTeamThreadId, buildCollabTeamAsideThreadId } from '../../../../utils/collaborationTeamThread';
import { TeamMessagePreview } from '../../../../components/TeamMessagePreview/TeamMessagePreview';
import { CardContent } from '../../../../components/ui/card';
import { Skeleton } from '../../../../components/ui/skeleton';
import { RowStatus } from '../../../../components/ui/row-meta';
import { Users, MessageSquare, Lock } from 'lucide-react';
import { EmptyState } from '../../../../components/ui/empty-state';
import { toast } from 'sonner';
import clsx from 'clsx';
import { MESSAGES_SPLIT_GRID, messagesInboxPane, messagesThreadPane } from '../../../../utils/messagesLayout';

type TeamWithMembers = CollaborationTeam & { members: TeamMembership[] };

// Practitioner-only "Collaboration Teams" tab on the consolidated staff Messages shell (Slice 2b Task
// 3). Mirrors the patient portal's Collaboration Teams tab (MessagesPage.tsx Slice-1 block) and the
// two-pane list+Chat layout of the sibling ColleaguesPanel/PatientsPanel. Chrome-less: no own
// Card/CardTitle - the StaffMessagesPage shell already supplies the "Messages" Card/title/tab bar and
// renders this panel inside its CardContent.
interface CollaborationTeamsPanelProps { initialTeamId?: string; initialVariant?: 'public' | 'aside' }

export const CollaborationTeamsPanel: React.FC<CollaborationTeamsPanelProps> = ({ initialTeamId, initialVariant }) => {
    const { currentUser } = useAuthServiceContext();
    const { listTeams } = useCollaborationTeamServiceContext();
    const {
        createCommunication,
        createCommunicationForThread,
        saveCommunicationBundle,
        hasReadReceiptForReference,
        getCurrentUserReference,
    } = useCommunicationServiceContext();

    const [teams, setTeams] = useState<TeamWithMembers[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [teamFilter, setTeamFilter] = useState<'open' | 'closed'>('open');
    const [selectedTeam, setSelectedTeam] = useState<TeamWithMembers | null>(null);
    const [showConversationMobile, setShowConversationMobile] = useState(false);
    const [asideMode, setAsideMode] = useState(false);

    const load = useCallback(async () => {
        setLoading(true);
        setError(null);
        try {
            setTeams(await listTeams());
        } catch {
            setError('Failed to load your collaboration teams');
        } finally {
            setLoading(false);
        }
    }, [listTeams]);
    useEffect(() => { void load(); }, [load]);

    // The Slice 1 server read gate requires ACTIVE membership on the thread - listTeams() also returns
    // teams the caller is only invited/pending-approval on (those belong on StaffCareTeamsPage to
    // accept, not here), so this tab must only ever list teams the caller can actually chat in.
    const callerRef = currentUser?.fhir?.id ? `Practitioner/${currentUser.fhir.id}` : undefined;
    const myMembershipState = useCallback(
        (team: TeamWithMembers) => team.members.find((m) => m.memberRef === callerRef)?.state,
        [callerRef],
    );
    const chatableTeams = useMemo(() => teams.filter((t) => myMembershipState(t) === 'active'), [teams, myMembershipState]);

    const openTeams = useMemo(() => chatableTeams.filter((t) => t.status === 'active' || t.status === 'dormant'), [chatableTeams]);
    const closedTeams = useMemo(() => chatableTeams.filter((t) => t.status === 'dissolved'), [chatableTeams]);
    const shownTeams = teamFilter === 'open' ? openTeams : closedTeams;

    // List-row last-message + unread previews (practitioner-only tab include the aside thread).
    // Separate from the pub/aside `useCollaborationTeamThreadMessages` pair below, which only tracks
    // the currently-OPEN team's live conversation.
    const now = Date.now();
    const summaries = useCollabTeamSummaries(shownTeams, { includeAside: true });

    // One-shot deep-link pre-selection (e.g. from the overview Messages card): open a specific team, flip the
    // Open/Closed filter so a dissolved team is visible, and toggle to the aside if the link asked for it.
    const consumedInitialRef = React.useRef(false);
    useEffect(() => {
        if (consumedInitialRef.current || !initialTeamId || loading) return;
        const target = chatableTeams.find((t) => t.teamId === initialTeamId);
        if (!target) return;
        consumedInitialRef.current = true;
        setTeamFilter(target.status === 'dissolved' ? 'closed' : 'open');
        setSelectedTeam(target);
        setShowConversationMobile(true);
        setAsideMode(initialVariant === 'aside');
    }, [initialTeamId, initialVariant, loading, chatableTeams]);

    /**
 * - WHO WROTE EACH MESSAGE, taken from the roster this panel already holds.
 *
 * THE MESSAGES THAT NEEDED THIS ARE THE OTHER PRACTICE'S. A `Communication.sender.display` is
 * denormalised by whoever sent it, so a cross-org clinician's messages arrive with none and were
 * rendered as *"Participant"* - on the very screen whose roster named them. Measured on Great River's
 * Test Team: `Practitioner/cb68ee44...` is *"External Testpractitioner"* in the roster and was
 * "Participant" three lines below it.
 *
 * THE SERVER'S ANSWER, PASSED ALONG - not a second resolution. `displayName` is resolved by the
 * collaboration-team read, which is also the one place that decides what this caller may be told
 * about a member; the client cannot look an external practitioner up and must not try.
 * Members with no `displayName` are simply absent from the map, and `senderLabel` still falls back
 * - the fallback is being NARROWED, never removed.
 */
    const rosterNames = useMemo<Record<string, string | undefined>>(() => {
        const names: Record<string, string | undefined> = {};
        for (const member of selectedTeam?.members ?? []) {
            if (member.displayName) names[member.memberRef] = member.displayName;
        }
        return names;
    }, [selectedTeam]);

    const activeTeamId = selectedTeam?.teamId ?? null;
    // The team chat is read again while it is open, so a removal shows without a reload; the aside only while shown.
    const pub = useCollaborationTeamThreadMessages(activeTeamId, 'public', null, { followMembership: true });
    const aside = useCollaborationTeamThreadMessages(activeTeamId, 'aside', null, { followMembership: asideMode });
    const active = asideMode ? aside : pub;
    // Only the server's own refusal of this team's thread says this viewer is no longer on it; the list cannot.
    const notParticipant = pub.participation === 'refused' || active.participation === 'refused';
    const refusedTeamId = notParticipant ? activeTeamId : null;

    // Reuses Chat's existing read-receipt mechanism (identical to ColleaguesPanel/PatientsPanel):
    // Chat's markMessagesAsRead effect is gated on onUpdateMessages and writes the caller's read
    // receipts for the active thread on view via this handler.
    const handleUpdateMessages = async (updatedMessages: Communication[]) => {
        try {
            await saveCommunicationBundle(updatedMessages);
        } catch (e) {
            console.error('Failed to update collab read receipts:', e);
        }
    };

    const selfRef = getCurrentUserReference();
    const unreadCount = (messages: Communication[]): number =>
        !selfRef ? 0 : messages.filter((m) =>
            m.sender?.reference !== selfRef && !hasReadReceiptForReference(m, selfRef)).length;
    const pubUnread = unreadCount(pub.messages);
    const asideUnread = unreadCount(aside.messages);

    // Taken at render, so a Send pressed in an opening stays that opening's even when Chat calls back after preparing a
    // file: a callback from a replaced opening sends nothing and cannot settle the one now shown.
    const sendFrom = active.sendOpening;
    const handleTeamSend = async (text: string, attachment?: Attachment) => {
        if (!selectedTeam || (!text.trim() && !attachment)) return;
        // Server derives the recipient roster from team membership - no client recipients. sender is
        // set by createCommunicationForThread itself from the passed Practitioner; do not hand-set it.
        const self = currentUser?.fhir as Practitioner;
        const threadId = asideMode
            ? buildCollabTeamAsideThreadId(selectedTeam.teamId)
            : buildCollabTeamThreadId(selectedTeam.teamId);
        const built = createCommunicationForThread(text, threadId, self, [], attachment);
        // The send belongs to the thread it was pressed in: once another team or viewer is on screen, its answer
        // changes nothing here.
        const send = active.beginSend(sendFrom);
        if (!send.owns()) return;
        try {
            const sent = await createCommunication(built);
            if (send.owns()) active.appendOptimistic(sent);
        } catch (err) {
            if (!send.owns()) return;
            // Refused as not a participant: the thread says so in place of the composer, so no toast asks for a retry.
            if (send.noteRefusal(err)) return;
            toast.error('Could not send the message. Try again.', { position: 'top-right' });
        }
    };

    const handleTeamClick = (team: TeamWithMembers) => {
        setSelectedTeam(team);
        setShowConversationMobile(true);
        setAsideMode(false);
    };

    const handleCloseChat = () => {
        setSelectedTeam(null);
        setShowConversationMobile(false);
        setAsideMode(false);
    };

    const renderTeamList = () => {
        if (loading) {
            return (
                <div className="space-y-1">
                    {Array.from({ length: 4 }).map((_, i) => (
                        <div key={i} className="flex gap-2 p-2">
                            <Skeleton className="w-12 h-12 rounded" />
                            <div className="flex flex-col space-y-2 flex-1">
                                <Skeleton className="h-5 rounded" />
                                <Skeleton className="h-4 rounded" />
                            </div>
                        </div>
                    ))}
                </div>
            );
        }

        if (error) {
            return <p className="ak-notice ak-notice--error ak-notice--sm" role="alert">{error}</p>;
        }

        if (shownTeams.length === 0) {
            return (
                <div className="ak-empty flex flex-col items-center">
                    <Users size={40} className="mb-4 text-faint" aria-hidden="true" />
                    <h2 className="ak-empty__title">
                        {teamFilter === 'open' ? 'No open collaboration teams' : 'No closed collaboration teams'}
                    </h2>
                    <p className="ak-empty__description">
                        Collaboration teams you&apos;re invited onto will appear here once you accept.
                    </p>
                </div>
            );
        }

        return (
            <div>
                {shownTeams.map((team) => {
                    const memberCount = 1 + team.members.filter((m) => m.state === 'active').length;

                    return (
                        <div
                            key={team.teamId}
                            role="button"
                            tabIndex={0}
                            onClick={() => handleTeamClick(team)}
                            onKeyDown={(event: React.KeyboardEvent) => {
                                if (event.key !== 'Enter' && event.key !== ' ') return;
                                event.preventDefault();
                                handleTeamClick(team);
                            }}
                            aria-current={selectedTeam?.teamId === team.teamId ? 'true' : undefined}
                            className={clsx(
                                'ak-row cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2',
                                selectedTeam?.teamId === team.teamId && 'ak-card--on',
                            )}
                        >
                            <div className="flex flex-1 gap-2.5 items-center min-w-0">
                                <span className="ahr-inbox-avatar-wrap">
                                    <span className="ahr-inbox-avatar" aria-hidden="true"><Users size={16} /></span>
                                </span>
                                <div className="text-start min-w-0">
                                    <p className="ak-row__name flex items-center gap-1.5">
                                        <span className="truncate">{team.name}</span>
                                        {/* A state is coloured text, never a filled pill. */}
                                        {team.teamId === refusedTeamId ? (
                                            <RowStatus tone="ended">Not a participant</RowStatus>
                                        ) : (
                                            <RowStatus tone={TEAM_STATUS_TONE[team.status]}>
                                                {STATUS_LABELS[team.status]}
                                            </RowStatus>
                                        )}
                                    </p>
                                    {/* 👥 CARD 676 — WHOSE CARE THIS TEAM IS FOR, which no clinician-facing
                                        surface said. A collaboration team exists FOR A PATIENT; a
                                        practitioner in two of them had nothing on screen telling the
                                        rows apart, and the failure that invites is a message sent to
                                        the wrong team.
                                        ⚖️ Rendered only when the server sent it — it arrives solely for
                                        teams the caller is an ACTIVE member of, which is the same line
                                        that already decides whether they see the roster at all. An
                                        absent name is therefore a real state, not a loading one, so it
                                        degrades to the member count alone rather than to a placeholder. */}
                                    {team.patientDisplay && (
                                        <p className="ak-row__detail">
                                            Care of {team.patientDisplay}
                                        </p>
                                    )}
                                    <p className="ak-row__detail">
                                        {memberCount} member{memberCount === 1 ? '' : 's'}
                                    </p>
                                    <TeamMessagePreview summary={summaries.get(team.teamId)} now={now} />
                                </div>
                            </div>
                        </div>
                    );
                })}
            </div>
        );
    };

    return (
        <div className={MESSAGES_SPLIT_GRID}>
            <div
                className={clsx(
                    showConversationMobile ? 'hidden' : 'block',
                    messagesInboxPane(showConversationMobile),
                )}
            >
                {/* The shared segmented control, so Open/Closed reads as one control rather than two
                    separate buttons. */}
                <div className="btn-segmented mb-2.5" role="group" aria-label="Teams">
                    <button type="button" className="btn btn-blue-ghost-sm" aria-pressed={teamFilter === 'open'} onClick={() => setTeamFilter('open')}>
                        Open
                    </button>
                    <button type="button" className="btn btn-blue-ghost-sm" aria-pressed={teamFilter === 'closed'} onClick={() => setTeamFilter('closed')}>
                        Closed
                    </button>
                </div>

                <CardContent className="items-center my-auto">
                    {renderTeamList()}
                </CardContent>
            </div>

            <div
                // The mobile swap comes from `messagesThreadPane` and was ALSO written here, so the
                // class string carried the same display utility twice. Harmless while both said
                // `block`; not harmless now the constant says `flex`, because `clsx` does not resolve
                // Tailwind conflicts and two display utilities are settled by source order in the
                // generated sheet. The constant is the one place that owns this.
                className={messagesThreadPane(showConversationMobile)}
            >
                {/* 🚪 NOTHING SELECTED IS A STATE, NOT A BLANK — the third pane with this gap. `Chat`
                    owns the wording but is not mounted until a team is picked, which is the one case it
                    cannot speak for. */}
                {!selectedTeam && (
                    <div className="ahr-mm-pickwrap flex h-full items-center justify-center">
                        <EmptyState
                            className="ahr-desk-pick"
                            title="Select a team"
                            description="Choose a collaboration team from the list to read its thread and reply."
                        />
                    </div>
                )}

                {selectedTeam && (
                    // Chat renders its own Card with h-full, which needs a definite-height flex-1 slot to
                    // resolve against - otherwise stacking the toggle/banner above it in plain block flow
                    // would push Chat's compose bar past this column's fixed/overflow-hidden bounds.
                    <div className="flex h-full flex-col overflow-hidden">
                        <div className="flex items-center gap-2 p-2 border-b border-border">
                            <div className="inline-flex rounded-lg border border-border bg-card p-0.5">
                                <button type="button" onClick={() => setAsideMode(false)} aria-pressed={!asideMode}
                                    className={clsx('inline-flex items-center gap-1.5 text-sm font-semibold px-3 py-1.5 rounded-md',
                                        !asideMode ? 'bg-primary !text-primary-foreground' : 'text-foreground')}>
                                    <MessageSquare className="w-4 h-4" /> Team chat
                                    {asideMode && pubUnread > 0 && (
                                        <span className="ahr-count-badge ml-1">{pubUnread}</span>
                                    )}
                                </button>
                                {/* amber-700, not amber-600, and the reason is already settled in index.css.
                                    Card 235 moved `--warning` off amber-600 #d97706 because white on it is
                                    3.19:1, under the 4.5:1 AA floor for text; amber-700 #b45309 is 5.02:1.
                                    This call site kept the raw pre-Card-235 value, so the selected aside drew
                                    its own label under the floor the token had already been moved to clear.
                                    `--assistant-mark` keeps #d97706 deliberately, but that token is for an
                                    ICON at the 3:1 non-text floor and its own comment forbids text on it. */}
                                <button type="button" onClick={() => setAsideMode(true)} aria-pressed={asideMode}
                                    className={clsx('inline-flex items-center gap-1.5 text-sm font-semibold px-3 py-1.5 rounded-md',
                                        asideMode ? 'bg-amber-700 !text-white' : 'text-foreground')}>
                                    <Lock className="w-4 h-4" /> Practitioner aside
                                    {!asideMode && asideUnread > 0 && (
                                        <span className="ahr-count-badge ml-1">{asideUnread}</span>
                                    )}
                                </button>
                            </div>
                        </div>
                        {asideMode && (
                            <div className="ak-notice ak-notice--sm flex items-center gap-1.5">
                                <Lock className="w-3.5 h-3.5" /> Private — practitioners only, not shown to the patient
                            </div>
                        )}
                        {!notParticipant && active.participation === 'unconfirmed' && (
                            <p className="ak-notice ak-notice--sm" role="status">
                                Couldn&apos;t confirm you are still a participant just now.
                            </p>
                        )}
                        <div className="min-h-0 flex-1">
                            <Chat
                                key={`${sendFrom.at}|${asideMode ? 'aside' : 'public'}`}
                                messages={active.messages}
                                practitioner={currentUser?.fhir as Practitioner}
                                isGroupThread
                                groupName={asideMode ? `${selectedTeam.name} · Aside` : selectedTeam.name}
                                // The aside's roster is not the team's: the patient the team is
                                // about cannot see it, so "the team" names the wrong audience.
                                composerPlaceholder={asideMode ? 'Message practitioners only…' : undefined}
                                participantCount={
                                    asideMode
                                        ? selectedTeam.members.filter((m) => m.state === 'active' && m.memberClass === 'practitioner').length
                                        : 1 + selectedTeam.members.filter((m) => m.state === 'active').length
                                }
                                senderNameByReference={rosterNames}
                                readOnly={selectedTeam.status === 'dissolved' || notParticipant}
                                readOnlyReason={notParticipant
                                    ? "You are not a participant in this collaboration team, so you can't send here."
                                    : undefined}
                                onSendMessage={handleTeamSend}
                                onUpdateMessages={handleUpdateMessages}
                                onClose={handleCloseChat}
                                // Back on a phone returns to the list with this conversation still chosen.
                                onBack={() => setShowConversationMobile(false)}
                                loading={active.loading}
                                loadError={active.error}
                                onRetryLoad={() => { void active.refetch(); }}
                            />
                        </div>
                    </div>
                )}
            </div>
        </div>
    );
};
