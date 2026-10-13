import { olderThan } from "../utils/versionOrder";
import {
  useState,
  useCallback,
  useEffect,
  useMemo,
  createContext,
  useContext,
  useRef,
} from "react";
import {
  CognitoIdentityProviderClient,
  InitiateAuthCommand,
  SignUpCommand,
  ConfirmSignUpCommand,
  ResendConfirmationCodeCommand,
  InitiateAuthCommandInput,
  SignUpCommandInput,
  ConfirmSignUpCommandInput,
  ResendConfirmationCodeCommandInput,
  InitiateAuthCommandOutput,
  SignUpCommandOutput,
  RespondToAuthChallengeCommand,
  RespondToAuthChallengeCommandInput,
  ChallengeNameType,
  RespondToAuthChallengeCommandOutput,
  GetTokensFromRefreshTokenCommand,
} from "@aws-sdk/client-cognito-identity-provider";
import { AuthenticationResultType } from "@aws-sdk/client-cognito-identity-provider/dist-types/models/models_0";
import { environment } from "../environments/environment.ts";
import { authStorage, demoClientFor, demoTabAtLoad } from "./authStorage";
import { DEMO_ENDED_EVENT } from "./demoTab";

// Production signs people in by emailed code only, so a password is refused before it leaves the browser.
export const PASSWORD_SIGN_IN_OFF = "Sign-in with a password is not available. Leave it blank and we'll email you a code.";
import {
  Coding,
  Organization,
  Patient,
  Practitioner,
  PractitionerRole,
  RelatedPerson,
} from "fhir/r4";
import { toast } from "sonner";
import {
  type StaffWorkspace,
  getPractitionerRoleDefaultWorkspace,
  getPractitionerRoleWorkspaces,
  sortStaffWorkspaces,
} from "../utils/staffRoleCatalog.ts";
import { applyPractitionerWorkspaceGate } from "../utils/staffAccess.ts";
import { chooseSignInWorkspace } from "../utils/signInWorkspace.ts";
import { isStaffExperience, isPatientExperience } from "../utils/mountContext.ts";
import { crossPortalHolding } from "../utils/crossPortalConflict.ts";
import { agencyGrantFor, tokenNamesPractice, tokenRolesAtPractice } from "../utils/agencyGrant.ts";
import { resolvePortalIdentity, type PortalIdentityKind } from "../utils/portalIdentity.ts";
import { recoverSignedInAs } from "../utils/recoverSignedInAs.ts";
import { toE164 } from "../utils/phoneNumber";
import { sendSignOutBeacon } from "./signOutBeacon.ts";
import { setAuthHint, clearAuthHint, syncAuthFrame } from "../utils/authHintCookie.ts";
import { dpopKeyStore } from "../utils/dpopKeyStore.ts";
import { srpPasswordSignIn } from "../utils/srpPasswordSignIn.ts";
import { dpopHeaderFor } from "../utils/dpopRequestHeader.ts";
import {
  withDpopThumbprint,
  planClientRefresh,
  readDpopJkt,
} from "../utils/dpopSession.ts";
import { clearCampaignCtaAttribution } from "../utils/campaignCtaAttribution.ts";
import { holdSessionEndReasonUntilReload, recordSessionEnd } from './sessionEndReason';
import { noteSessionEndingHere } from './sessionEndedElsewhere';
import { settleAdminGrant, type AdminGrantOutcome } from '../utils/settleAdminGrant';
import { admittedWithin, isJustJoined, JOIN_PROBES, JoinNotReady, joinProbesFor, readWhileJoining } from "../utils/justJoinedHandoff";
import { onPractitionerRolesChanged } from "../utils/practitionerRolesChanged";
import { adoptOwnNewRole } from "../utils/adoptOwnNewRole";
import { clearAllDirectThreadCaches } from "../utils/directThreadCacheStorage.ts";
import { withCrossTabRefreshLock } from "../utils/crossTabRefreshLock";
import { clearPortalSession } from '../environments/portalStorageKey';
import { revokeRefreshToken } from '../utils/revokeRefreshToken';
import { clearCognitoLibrarySession } from '../utils/cognitoLibrarySession';
import { akashicFetch } from '../config/clientManifest';
import { setWriteThroughViewer } from '../utils/writeThroughHold';

const viewerScope = (userId: string | undefined, relatedPersonId: string | undefined, organizationId: string | undefined): string | null =>
  (userId ? `${userId}|${relatedPersonId ?? ''}|${organizationId ?? ''}` : null);

/**
 * How long sign-out waits for the beacon to LEAVE the browser before reloading anyway.
 *
 * Long enough for an IndexedDB read and a local WebCrypto sign - milliseconds in practice. Short enough
 * that a blocked or hung request never holds someone on a shared machine at a screen they believe they have
 * signed out of. It is NOT a network timeout: the response is never awaited, only the send.
 */
const BEACON_ISSUE_TIMEOUT_MS = 250;
// A Check again after a join is one bounded probe of the gateways, start to finish.
const RECHECK_MS = 5000;

type JoinSetup = "idle" | "setting-up" | "unconfirmed";
/** Which join the setup state belongs to; `op` changes with every new join, scope change or sign-out. */
type JoinScope = { op: number; organizationId?: string; practitionerId?: string; userSub?: string };

export interface ICognitoUser {
  email: string;
  nickname: string;
  phone_number: string;
  preferred_username: string;
  sub: string;
  username: string;
  "custom:practitionerIds"?: string | undefined;
  "custom:patientIds"?: string | undefined;
  "custom:relatedPersonId"?: string | undefined;
  "custom:relatedPersonIds"?: string | undefined;
}

export interface IUser {
  cognito?: ICognitoUser;
  fhir?: Patient | Practitioner | RelatedPerson;
}

// Act-as target: the RelatedPerson a logged-in user has switched into, and the Patient that
// RelatedPerson is a proxy for. Set/cleared together via setActingAs (mirrors the wpOrganization
// ref+state pattern below) - every fetchWithAuth request then carries an X-Acting-As header
// derived from actingAsRef while this is non-null.
export type ActingAsTarget = {
  relatedPersonId: string;
  subjectPatientId: string;
  subjectName?: string;
  // 'billing' opens only the subject's invoices: a helper granted billing without a switch-in tier.
  // 'messaging' opens only the subject's Messages: an assist-only helper the patient let message for them.
  scope?: ActingAsScope;
};

export type ActingAsScope = 'billing' | 'messaging';

const cognitoClient = new CognitoIdentityProviderClient({
  region: environment.region,
});

const LOCAL_STORAGE_PREFIX = environment.localStoragePrefix;

// Shared key derivation for the persisted act-as target - read/write/logout must all agree on
// this exact key, so it's a single constant rather than three independent template literals.
const ACTING_AS_STORAGE_KEY = `${LOCAL_STORAGE_PREFIX}_actingAs`;

/**
 * Delays before each refresh attempt - one immediate try, then two short backoffs.
 *
 * WHY THIS EXISTS: a token refresh runs whenever the 30-minute access token expires, i.e. during
 * every working session. Before this, ANY failure - a dropped packet on clinic wifi, a transient 5xx
 * - logged the user out on the first attempt. On a flaky connection that is a random sign-out every
 * half hour, and our sign-in is email OTP, so recovering means going to an inbox for a code.
 *
 * KEEP THE TOTAL WELL UNDER THE ROTATION GRACE PERIOD (30s, set on the Cognito app clients).
 * Under refresh-token rotation a superseded token stays valid only for that grace window, so a slow
 * exponential backoff would retry with a token that has already expired out from under us and turn a
 * recoverable blip into the logout this exists to prevent. ~4s of backoff leaves ample headroom.
 */
const REFRESH_RETRY_DELAYS_MS = [0, 1000, 3000];

/**
 * WHICH SESSION THIS PORTAL'S STORAGE HOLDS, shared by every tab on it. Written when a session is established
 * (`login`), gone with the sign-out sweep (it is under the prefix and not a survivor), and untouched by a token
 * rotation, so it names the session rather than the token. A refresh is bound to the id it was asked under:
 * once another tab signs out or signs somebody else in, the id has changed and that refresh does nothing more.
 */
const SESSION_ID_KEY = `${LOCAL_STORAGE_PREFIX}_sessionId`;
const newSessionId = (): string =>
  globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
const storedSessionId = (): string | null => authStorage.getItem(SESSION_ID_KEY);
/**
 * The session a refresh asked now belongs to. A session already signed in before this id existed is given one
 * here, once, so it can still refresh; with no session in storage it is null, and a refresh asked then runs
 * exactly as before (with no refresh token it signs this tab out).
 */
const refreshOrigin = (): string | null => {
  if (!storedSessionId() && authStorage.getItem(`${LOCAL_STORAGE_PREFIX}_accessToken`)) {
    authStorage.setItem(SESSION_ID_KEY, newSessionId());
  }
  return storedSessionId();
};

// A persisted act-as target is usable only if it carries the two string fields the header
// (X-Acting-As) and the subject fetch (GET /Patient/:id) actually need. Guards against a
// valid-JSON-but-malformed value (e.g. missing subjectPatientId) silently producing
// "X-Acting-As: RelatedPerson/undefined" or "GET /Patient/undefined" on load.
const isActingAsTarget = (value: unknown): value is ActingAsTarget =>
  typeof value === "object" &&
  value !== null &&
  typeof (value as Record<string, unknown>).relatedPersonId === "string" &&
  typeof (value as Record<string, unknown>).subjectPatientId === "string" &&
  [undefined, 'billing', 'messaging'].includes((value as Record<string, unknown>).scope as string | undefined);

// Act-as target persistence (, Option B - reload on switch): survives a reload so
// X-Acting-As is live again from the very first render, before any provider below AuthService
// fires its first fetch (useHttpService reads actingAsRef directly). read* returns null on
// anything missing/unparsable/malformed so a corrupt value never wedges the app in a broken
// proxy view; write* mirrors the actingAsRef/actingAs set-or-clear pair (see setActingAs below).
const readPersistedActingAs = (): ActingAsTarget | null => {
  const raw = authStorage.getItem(ACTING_AS_STORAGE_KEY);
  if (!raw) {
    return null;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    console.warn('Discarding an invalid persisted act-as target:', error);
    return null;
  }

  if (!isActingAsTarget(parsed)) {
    console.warn('Discarding a malformed persisted act-as target:', parsed);
    authStorage.removeItem(ACTING_AS_STORAGE_KEY);
    return null;
  }

  return parsed;
};

const writePersistedActingAs = (target: ActingAsTarget | null): void => {
  if (target) {
    authStorage.setItem(ACTING_AS_STORAGE_KEY, JSON.stringify(target));
  } else {
    authStorage.removeItem(ACTING_AS_STORAGE_KEY);
  }
};

const COGNITO_GROUP_TAG_SYSTEM =
  "https://akashichealthrecords.com/fhir/tags/cognitoGroup";
const USER_ROLES = {
  ADMIN: "Admin",
  PRACTITIONER: "Practitioner",
  RECEPTIONIST: "Receptionist",
  PLATFORM_MANAGER: "PlatformManager",
  GENERIC: "Generic",
  HR: "HR",
  BILLING: "Billing",
  //  CARD 246 (B52) — this key was MISSING while `STAFF_WORKSPACES.MARKETING` ('Marketing') existed.
  // `activeUserRole` is `activeWorkspace ?? selectedWorkspace ?? userRole`, so a Marketing hire carried
  // the literal 'Marketing' - a value no branch in the sidebar builder compared against. They signed in
  // to a nav containing exactly one item: Log Out. Their permissions were fine and both their routes
  // rendered by URL; there was simply no way to reach them.
  // USER_ROLES and STAFF_WORKSPACES are two parallel enumerations of the same concept. A workspace
  // added to one and not the other produces a role that silently matches nothing - see the guard in
  // __tests__/userRolesCoverWorkspaces.test.ts, which fails if they diverge again.
  MARKETING: "Marketing",
  // Card 608 -- see the note above: a workspace here and not in STAFF_WORKSPACES (or the reverse)
  // produces a role that silently matches nothing.
  REFERRALS: "Referrals",
  // The two diagnostic hats. USER_ROLES and STAFF_WORKSPACES are parallel enumerations of one
  // concept, and a workspace in one and not the other is a role that silently matches nothing.
  LAB_TECH: "LabTech",
  IMAGING_TECH: "ImagingTech",
  RECORDS: "Records",
  PATIENT: "Patient",
  RELATED_PERSON: "RelatedPerson",
};

/*
   CARD 315 — `withImpliedWorkspaces` IS DELETED, NOT EXTENDED, and the distinction is the design.

  It used to add the Platform Manager workspace to any Admin. It fixed a real lockout, and it was the
  wrong SHAPE to generalise: an implication lives in code, so an org could never change it. A hospital
  narrowing its administrator to Admin-only - separating administration from finance, which is precisely
  what a large practice asks for - was impossible while the rule was hardcoded.

  The founding admin now receives EVERY workspace as a STORED ASSIGNMENT at org creation
  (`utils/foundingAdminAssignment.ts`, written onto their PractitionerRole), along with a permission
  profile on the Organization that the org can later edit. Spencer's *"all workspaces out of the
  gate"* is a statement about the INITIAL STATE - which is what an assignment is and an implication is
  not. Extending the shim would have made the hardcoded rule bigger and less removable, in the
  direction we already knew was wrong.

  NO BACKFILL, and that is a ruling rather than an omission: *"before we even go to beta the entire
  system will be wiped and everything will be brand new and fresh"* (Spencer, 2026-08-15). Every org that
  exists today is dummy data, so there is nobody to take Platform Manager away from.
*/

export const useAuthService = () => {
  const [currentUser, setCurrentUser] = useState<IUser | null>(null);
  const [userRole, setUserRole] = useState<string | undefined>();
  const [practitionerRoles, setPractitionerRoles] = useState<
    PractitionerRole[]
  >([]);
  const [selectedPractitionerRole, setSelectedPractitionerRole] =
    useState<PractitionerRole>();
  const [selectedWorkspace, setSelectedWorkspace] = useState<StaffWorkspace>();
  const [selectedRelatedPatient, setSelectedRelatedPatient] =
    useState<Patient>();
  const [relatedPatientLoading, setRelatedPatientLoading] = useState(false);
  const [isLoggedIn, setIsLoggedIn] = useState(
    !!authStorage.getItem(`${LOCAL_STORAGE_PREFIX}_accessToken`),
  );
  const [loggedInAs, setLoggedInAsState] = useState<"Patient" | "RelatedPerson">();

  /**
   * THE SAME VALUE, READABLE IN THE TICK IT IS WRITTEN, AND THAT IS THE WHOLE POINT OF IT.
   *
   * `fetchUserData` CLOSES OVER `loggedInAs`, so a sign-in that sets it and resolves the user in one
   * tick resolves against the OLD value. The emailed-code path never noticed: the code screen is a
   * round trip, and the re-render it forces is what made the state value current by the time anything
   * read it. `LoginPage` says so in as many words - *"the emailed-code round trip guarantees a
   * re-render between here and there"* - and that sentence was load-bearing without anything enforcing
   * it.
   *
   * A PASSWORD SIGN-IN HAS NO ROUND TRIP, so it walked straight into the case that comment
   * describes. Measured on the patient portal against an account holding a patient record and seven
   * related persons: correct password, tokens minted with every claim present, `login()` called in the
   * same tick, `loggedInAs` still `undefined` inside the closure, `resolvePortalIdentity` matching
   * nothing, and the console showing exactly
   * `Unable to fetch FHIR resource: missing resource type {fhirResourceType: undefined, id: undefined}`
   * before `logout()` ran. On screen: back at the sign-in form with NO MESSAGE and nothing in storage.
   *
   * A ref, written synchronously by the setter below, so the value does not depend on a render
   * happening between deciding who signed in and looking them up. The state is kept because everything
   * that RENDERS from it must still re-render; the ref is only for readers that run before that.
   */
  const loggedInAsRef = useRef<"Patient" | "RelatedPerson" | undefined>(undefined);

  const setLoggedInAs = useCallback((next?: "Patient" | "RelatedPerson") => {
    loggedInAsRef.current = next;
    setLoggedInAsState(next);
  }, []);
  /**
   * Set when the restored session belongs to the OTHER portal - the value names which kind is being
   * held, so the screen can say what is at stake rather than "something is wrong".
   *
   * Not an error state and not a logged-out state: while this is set the session is still LIVE and
   * every token is still in place. It is a question awaiting an answer, and `undefined` is the answer
   * "carry on" - which is what makes cancelling free.
   */
  const [crossPortalConflict, setCrossPortalConflict] = useState<"staff" | "patient" | undefined>();
  // Set when an agency's staff member is refused their own profile; the session stays live.
  const [agencyTermsOwed, setAgencyTermsOwed] = useState<{ contractorId: string } | undefined>();
  // A member who has just joined: "setting-up" during the bounded join wait, "unconfirmed" when the session
  // opened before every gateway admitted them (utils/justJoinedHandoff). It belongs to the join it was opened
  // for: `joinScope` names that user, practice and practitioner, and its `op` moves on whenever they change or
  // the session ends, so an answer from an earlier join or check is dropped rather than written into a later one.
  const [joinSetup, setJoinSetup] = useState<JoinSetup>("idle");
  const joinScope = useRef<JoinScope>({ op: 0 });
  const openJoinScope = useCallback((phase: JoinSetup, scope?: Omit<JoinScope, "op">): number => {
    joinScope.current = { ...scope, op: joinScope.current.op + 1 };
    setJoinSetup(phase);
    return joinScope.current.op;
  }, []);
  const settleJoinScope = useCallback((op: number | undefined, phase: JoinSetup) => {
    if (op !== undefined && joinScope.current.op === op) setJoinSetup(phase);
  }, []);
  // Counts the Check again presses that confirmed access, so what was refused while it settled is read again.
  const [joinRecovery, setJoinRecovery] = useState(0);
  const [isLoading, setIsLoading] = useState(true);
  const [organizationCheckComplete, setOrganizationCheckComplete] =
    useState(false);
  const wpOrganization = useRef<Organization | null>(null);
  const [currentOrganization, setCurrentOrganization] = useState<Organization | null>(null);
  // Single read shared by the ref + state initializers below - both must agree on the exact same
  // hydrated value (or lack thereof) on mount, so read the persisted target once rather than twice.
  const persistedActingAs = readPersistedActingAs();
  const actingAsRef = useRef<ActingAsTarget | null>(persistedActingAs);
  const [actingAs, setActingAsState] = useState<ActingAsTarget | null>(persistedActingAs);
  // WHICH SESSION AN ANSWER WAS ASKED IN. Moves on every set or clear of acting-as (the same person entered
  // again included), on sign-out, and on any change of viewer or practice. Target ids cannot tell A from A
  // again; this can, so a check answered late is applied only to the session that asked it.
  const actingAsSessionRef = useRef(0);
  const sessionScope = `${currentUser?.fhir?.id ?? ''}|${currentOrganization?.id ?? ''}`;
  const sessionScopeRef = useRef(sessionScope);
  if (sessionScopeRef.current !== sessionScope) {
    sessionScopeRef.current = sessionScope;
    actingAsSessionRef.current += 1;
  }
  // WHO THEY WERE ACTING FOR WHEN THE SESSION ENDED WITHOUT ANYBODY SAYING SO. Held beside
  // `actingAs` rather than in the banner, because the paths that end a session are not all in the
  // banner - one of them is a Patient fetch three providers away - and a notice only one writer
  // can reach is a notice most writers will forget.
  const [actingAsEnded, setActingAsEnded] = useState<{ subjectName: string } | null>(null);
  // A write held for one viewer, subject or practice is never laid over another's lists; see writeThroughHold.
  const viewerUserId = useRef<string | undefined>(undefined);
  viewerUserId.current = currentUser?.fhir?.id;
  useEffect(() => {
    setWriteThroughViewer(viewerScope(currentUser?.fhir?.id, actingAs?.relatedPersonId, currentOrganization?.id));
  }, [currentUser?.fhir?.id, actingAs?.relatedPersonId, currentOrganization?.id]);
  // Act-as "entering/validating" signal ( fast-follow A3b): true from the start of
  // useActAs().enter() until its validate GET resolves/reverts. actingAs itself is set optimistically
  // BEFORE that GET (see useActAs.tsx), so without this a bad target would flash the "Viewing X"
  // banner before the 403 reverts it. Lives here (shared context) rather than as local state inside
  // useActAs, because enter() is invoked from one call-site (ConfirmActAsDialog) while the banner
  // reads it from a separate useActAs() call-site - only shared state via this context is visible to
  // both.
  const [isActingAsEntering, setIsActingAsEntering] = useState(false);
  const pendingUserInitialization = useRef(false);
  // Holds the single in-flight token refresh so concurrent callers share one network round trip.
  // See refreshAccessToken below for why this is load-bearing rather than an optimisation.
  // Keyed by the session it was asked for (see SESSION_ID_KEY), so a later session never picks it up as its own.
  const refreshInFlight = useRef<{ origin: string | null; run: Promise<string | null> } | null>(null);

  const getCognitoGroup = useCallback(
    (practitionerRole: PractitionerRole): string | undefined => {
      if (!practitionerRole.meta?.tag) {
        return undefined;
      }

      const tag = practitionerRole.meta.tag.find(
        (tag: Coding) => tag.system === COGNITO_GROUP_TAG_SYSTEM,
      );
      return tag?.code;
    },
    [],
  );

  /**
   * THE ONLY WAY THIS FILE MAY ASK WHAT WORKSPACES SOMEBODY HAS, and it exists because asking twice
   * is how the defect came back. The switcher read one derivation and the sign-in restore read another;
   * gating the first left the second offering a workspace the token will not carry.
   *
   * PER ROLE, never once over the merged set - the grant belongs to the role's ORGANIZATION, and one
   * person can hold a clinical role at one practice and a receptionist role at another. Gating the union
   * would let either practice's settings answer for the other.
   */
  const openableWorkspacesFor = useCallback(
    (role: PractitionerRole): StaffWorkspace[] => applyPractitionerWorkspaceGate(
      getPractitionerRoleWorkspaces(role, getCognitoGroup(role)),
      role,
      currentOrganization,
    ),
    [getCognitoGroup, currentOrganization],
  );

  const availableWorkspaces = useMemo<StaffWorkspace[]>(() => {
    const workspaces = practitionerRoles
      .filter((role) => role.active !== false)
      .flatMap(openableWorkspacesFor);

    return sortStaffWorkspaces(Array.from(new Set(workspaces)));
  }, [openableWorkspacesFor, practitionerRoles]);

  const activateWorkspace = useCallback((workspace: StaffWorkspace) => {
    setSelectedWorkspace(workspace);
    setUserRole(workspace);
    authStorage.setItem(`${LOCAL_STORAGE_PREFIX}_workspace`, workspace);
  }, []);


  const isCurrentUserPractitionerRole = useCallback(
    (practitionerRole: PractitionerRole): boolean => {
      if (currentUser?.fhir?.resourceType !== "Practitioner" || !currentUser.fhir.id) {
        return false;
      }

      const practitionerId = practitionerRole.practitioner?.reference
        ?.split("/")
        .pop();

      return practitionerId === currentUser.fhir.id;
    },
    [currentUser?.fhir],
  );

  const upsertCurrentUserPractitionerRole = useCallback(
    (practitionerRole: PractitionerRole) => {
      if (!isCurrentUserPractitionerRole(practitionerRole)) {
        return;
      }

      setPractitionerRoles((currentRoles) => {
        const existingRole = currentRoles.some(
          (role) => role.id === practitionerRole.id,
        );

        return existingRole
          ? currentRoles.map((role) =>
              role.id === practitionerRole.id ? practitionerRole : role,
            )
          : [...currentRoles, practitionerRole];
      });

      setSelectedPractitionerRole((currentRole) =>
        currentRole?.id === practitionerRole.id ? practitionerRole : currentRole,
      );
    },
    [isCurrentUserPractitionerRole],
  );

  const removeCurrentUserPractitionerRole = useCallback(
    (practitionerRole: PractitionerRole) => {
      if (!isCurrentUserPractitionerRole(practitionerRole)) {
        return;
      }

      const remainingRoles = practitionerRoles.filter(
        (role) => role.id !== practitionerRole.id,
      );

      setPractitionerRoles(remainingRoles);
      setSelectedPractitionerRole((currentRole) =>
        currentRole?.id === practitionerRole.id
          ? remainingRoles.find((role) => role.active !== false) ?? remainingRoles[0]
          : currentRole,
      );
    },
    [isCurrentUserPractitionerRole, practitionerRoles],
  );

  useEffect(() => {
    if (!selectedPractitionerRole) {
      return;
    }

    authStorage.setItem(
      `${LOCAL_STORAGE_PREFIX}_practitionerRole`,
      JSON.stringify(selectedPractitionerRole),
    );
  }, [selectedPractitionerRole]);

  useEffect(() => {
    if (!isStaffExperience() || availableWorkspaces.length === 0) {
      return;
    }

    const roleDefaultWorkspace = selectedPractitionerRole
      ? getPractitionerRoleDefaultWorkspace(
          selectedPractitionerRole,
          getCognitoGroup(selectedPractitionerRole),
        )
      : undefined;
    const nextWorkspace = selectedWorkspace && availableWorkspaces.includes(selectedWorkspace)
      ? selectedWorkspace
      : roleDefaultWorkspace && availableWorkspaces.includes(roleDefaultWorkspace)
        ? roleDefaultWorkspace
        : availableWorkspaces[0];

    if (!nextWorkspace) {
      return;
    }

    if (selectedWorkspace !== nextWorkspace) {
      setSelectedWorkspace(nextWorkspace);
    }

    if (userRole !== nextWorkspace) {
      setUserRole(nextWorkspace);
    }

    authStorage.setItem(`${LOCAL_STORAGE_PREFIX}_workspace`, nextWorkspace);
  }, [
    availableWorkspaces,
    getCognitoGroup,
    selectedPractitionerRole,
    selectedWorkspace,
    userRole,
  ]);

  /**
   * A CLEAR HAS TO REACH STORAGE, AND THIS EFFECT ONLY EVER WROTE.
   *
   * `setLoggedInAs(undefined)` - which the sign-in screen already calls on both of its failure
   * branches - changed React state and left "Patient" sitting in localStorage, where the next mount
   * hydrated it straight back. "Leaves unset" and "clears" are different things, and treating them as
   * the same is what let a dead patient sign-in attempt outlive itself.
   *
   * The ref is load-bearing rather than defensive. This effect is declared BEFORE the hydration effect
   * below, so on mount it runs FIRST, with state still undefined - an unguarded removal would delete
   * the stored stamp before hydration could read it, which is the fix below reversed. Skipping exactly
   * one run leaves hydration to set the value and every later change to mirror it.
   */
  const loggedInAsHydrated = useRef(false);

  useEffect(() => {
    if (!loggedInAsHydrated.current) {
      loggedInAsHydrated.current = true;
      return;
    }

    if (loggedInAs) {
      authStorage.setItem(`${LOCAL_STORAGE_PREFIX}_loggedInAs`, loggedInAs);
    } else {
      authStorage.removeItem(`${LOCAL_STORAGE_PREFIX}_loggedInAs`);
    }
  }, [loggedInAs]);

  /**
   * WHO SIGNED IN IS A FACT ABOUT THE SESSION, NOT ABOUT THE MOUNT - and reading it back only on the
   * patient portal is what made the staff portal render nothing at all, forever.
   *
   * This used to be wrapped in `if (isPatientExperience())`, so on the staff mount `loggedInAs` stayed
   * `undefined` whatever was in storage. `resolvePortalIdentity` then computed `signedInOnThePatientSide`
   * as false, took its staff branch, and resolved the person's practitioner - for a session signed in as
   * a PATIENT, carrying a patient-scoped token. `CrossPortalGate` never rendered, because it is only
   * consulted when NOTHING resolves, and something had.
   *
   * MEASURED 2026-08-30 on an account holding both identities: every request 200, the practitioner
   * fetched fine, `loggedInAs` sitting in storage as "Patient" the whole time, and the page showing a
   * full-viewport gate and nothing else. Nothing failed, which is why no log ever pointed at it.
   *
   * It cannot change which Cognito client is used: `getClientId` branches on the mount FIRST and
   * ignores this value on the staff side. A staff sign-in still leaves the key unset, so a staff-only
   * account reads exactly as it did before - the only case this changes is the one it exists for,
   * somebody who genuinely holds both records.
   */
  useEffect(() => {
    /**
     * THE STAMP IS NOT THE ONLY RECORD OF WHO SIGNED IN, AND IT USED TO BE TREATED AS IF IT WERE.
     *
     * A reload has no sign-in, so this stamp was the single source of the value, and a session
     * carrying valid tokens but no stamp resolved nobody - straight into the fall-through written for
     * "this session belongs to the other portal", which signs out. Observed on staging 2026-08-31:
     * on the dashboard, access token in storage, full page load, back at `#/login` with no message.
     * Every session established before the stamp existed is in exactly that state, so the first
     * reload after a deploy evicts those people.
     *
     * The ID token beside it already answers the question - the two patient-side doors are two
     * different Cognito app clients and `aud` says which one minted the session. Reading it back is
     * a recovery, not a relaxation: `recoverSignedInAs` answers only for those two clients, so a
     * practitioner token still resolves nobody here and the staff branch decides staff sessions
     * exactly as before.
     *
     * IT DOES NOT REPAIR THE STAMP, AND I CHECKED RATHER THAN ASSUMED. I first wrote here that the
     * mirror effect above would write the recovered value back, so a stampless session would acquire
     * one on its first load. Walked on staging 2026-08-31 with the stamp removed and the tokens left
     * alone: the session restores correctly and the stamp stays absent, so that sentence was wrong.
     * Such a session takes this path on every load instead of once, which costs a base64 decode of a
     * token already in memory and nothing else - every other reader takes the value from state, not
     * from storage. Left alone deliberately: writing here to make a comment true would put a second
     * writer on a key that already has exactly one.
     */
    const restored = recoverSignedInAs({
      stored: authStorage.getItem(`${LOCAL_STORAGE_PREFIX}_loggedInAs`),
      idToken: authStorage.getItem(`${LOCAL_STORAGE_PREFIX}_idToken`),
      patientClientId: environment.cognitoPatientClient,
      relatedPersonClientId: environment.cognitoRelatedPersonClient,
    });

    if (restored) {
      setLoggedInAs(restored);
    }
  }, []);

  const getClientId = useCallback((signInAs?: "Patient" | "RelatedPerson") => {
    if (demoTabAtLoad) {
      const demoClient = demoClientFor(!isPatientExperience());
      if (!demoClient) throw new Error("This stack has no demo sign-in.");
      return demoClient;
    }
    if (isPatientExperience()) {
      if (signInAs === "RelatedPerson") {
        return environment.cognitoRelatedPersonClient;
      }

      return environment.cognitoPatientClient;
    } else {
      return environment.cognitoPractitionerClient;
    }
  }, []);

  const setWpOrganization = useCallback((organization: Organization | null) => {
    // ONLY FORWARD FOR THE SAME PRACTICE. Saves, reads and broadcasts answer out of order; an older version of the
    // practice held now (a delayed save answer after a newer arrival) never replaces the newer one every later
    // practice save is built from.
    const held = wpOrganization.current;
    if (organization && held?.id && held.id === organization.id && olderThan(organization, held)) return;
    if (joinScope.current.organizationId && joinScope.current.organizationId !== organization?.id) openJoinScope("idle");
    wpOrganization.current = organization;
    // Leaving a practice retires its viewer lifetime now, before any held send or answer can resume under it.
    setWriteThroughViewer(viewerScope(viewerUserId.current, actingAsRef.current?.relatedPersonId, organization?.id));
    setCurrentOrganization(organization);
    setOrganizationCheckComplete(true);
  }, [openJoinScope]);

  /**
   * ENDING AN ACTING-AS SESSION IS LOUD BY DEFAULT, AND SILENCE HAS TO BE ASKED FOR.
   *
   * The first fix for this hardened the ONE writer it went through and left the others alone,
   * and the session went on ending silently through a different path. Hardening callers one at a
   * time cannot work here: the defect is not any particular caller, it is that a silent null was
   * the cheapest thing to write. So the funnel records it, every caller inherits that, and a
   * caller that genuinely should say nothing has to declare itself.
   *
   * `announced` means SOMETHING ELSE ALREADY TOLD THEM - the person pressed Exit, or the switch
   * they were waiting on simply did not happen in front of them. It does NOT mean 'this one is
   * unimportant'.
   */
  const setActingAs = useCallback((
    target: ActingAsTarget | null,
    options?: { announced?: boolean },
  ) => {
    const previous = actingAsRef.current;
    actingAsRef.current = target;
    actingAsSessionRef.current += 1;
    setActingAsState(target);
    writePersistedActingAs(target);

    if (target) {
      // Switching in clears any standing notice: they are somewhere else now and the old one
      // would be describing a session two switches ago.
      setActingAsEnded(null);
      return;
    }

    if (previous && !options?.announced) {
      setActingAsEnded({ subjectName: previous.subjectName || 'that account' });
    }
  }, []);

  const saveTokenData = useCallback(
      (tokens: AuthenticationResultType | undefined) => {
        if (!tokens?.AccessToken || !tokens?.IdToken || !tokens?.ExpiresIn) {
          throw new Error("Missing required authentication token data.");
        }

        const currentTime = Date.now();
        const tokenExpiration = currentTime + tokens.ExpiresIn * 1000;

        authStorage.setItem(
            `${LOCAL_STORAGE_PREFIX}_accessToken`,
            tokens.AccessToken,
        );
        authStorage.setItem(`${LOCAL_STORAGE_PREFIX}_idToken`, tokens.IdToken);

        if (tokens.RefreshToken) {
          authStorage.setItem(
              `${LOCAL_STORAGE_PREFIX}_refreshToken`,
              tokens.RefreshToken,
          );
        }

        authStorage.setItem(
            `${LOCAL_STORAGE_PREFIX}_tokenExpiration`,
            tokenExpiration.toString(),
        );

        // Card 251 §1c item 20 — a server-readable hint that a session exists, so PHP can pick the
        // frame BEFORE first paint. Set here, beside the tokens, because this is the one place that
        // knows a session has just begun. Carries no secret and no PHI; see authHintCookie.ts.
        setAuthHint();
      },
      [],
  );

  const logout = useCallback(() => {
    noteSessionEndingHere();
    // Card 072 — tell the server this sign-out was DELIBERATE, so My History can say "Signed out"
    // rather than the TTL sweeper's "Session ended". Fire-and-forget, and deliberately FIRST: it needs
    // the access token, which the next line clears. It never throws and is never awaited - logging out
    // must not wait on the network (see signOutBeacon.ts for why it is `keepalive`).
    // `wpOrganization` is a REF, so reading it here is always current and needs no dependency - which
    // matters because this callback deliberately has an empty dep list. The org is REQUIRED: without
    // `X-Organization-ID` the authorizer grants a patient no roles at all and the call is silently
    // 403'd (observed on a real logout, 2026-07-31). See signOutBeacon.ts.
    //  CARD 489 — the beacon now carries a DPoP proof, which means building it is ASYNC, which means the
    // request no longer starts in this synchronous turn. `keepalive` only carries a request that has
    // already STARTED, and the reload at the end of this function would otherwise race it.
    // Hold the promise and wait for the request to be ISSUED - never answered - before reloading.
    const beaconIssued = sendSignOutBeacon(wpOrganization.current?.id);

    // REVOKED BEFORE THE SWEEP, because the sweep is what destroys the token this needs. Read here and
    // handed on: by the time the removals below have run there is nothing left to revoke, and a sign-out
    // that cleared the browser while leaving the session mintable for another seven days is the half of
    // this that nobody could see.
    //
    // Fire-and-forget for the same reason as the beacon - somebody walking away from a shared machine is
    // never held on the network. The local half has already made the session unusable HERE; this is what
    // makes it unusable anywhere.
    const refreshTokenToRevoke = authStorage.getItem(`${LOCAL_STORAGE_PREFIX}_refreshToken`);
    void revokeRefreshToken(cognitoClient, getClientId(), refreshTokenToRevoke);

    // Card 251 §1c item 20 — clear the frame hint in the same breath as the tokens. If it outlived
    // them, the login page would render with the APP's minimal header instead of the practice's real
    // one, which is precisely the "signed out into a room with no doors" state the auth-state rule
    // exists to prevent.
    clearAuthHint();

    // SWEPT BY PREFIX, NOT LISTED. This was ten `removeItem` calls plus the acting-as key below, and
    // the list was correct - it was correct every time anybody checked it. But it is hand-maintained,
    // and three leaks have already happened exactly this way: the in-memory `loggedInAs` ref, the
    // campaign CTA attribution, and the message-thread cache that left patient and practitioner NAMES
    // on the browser for whoever used it next. Each was added to the session and not to the removals,
    // and nothing failed anywhere. A sweep makes the fourth impossible rather than unlikely.
    //
    // It clears THIS portal's prefix only. Storage is namespaced by role, so a staff sign-out must not
    // evict a patient session sitting beside it - the two hold sessions at once by design. Anything
    // under the prefix that must survive a sign-out is named in `SESSION_SURVIVORS`, where the reason
    // has to be written down; there is deliberately no way to omit a key by accident.
    clearPortalSession(LOCAL_STORAGE_PREFIX, authStorage);
    // AND THE SECOND STORE, WHICH IS NOT UNDER THAT PREFIX AND SO SURVIVED EVERY SIGN-OUT UNTIL NOW.
    // `amazon-cognito-identity-js` caches its own copy of the session under
    // `CognitoIdentityServiceProvider.<clientId>.*` whenever a password sign-in succeeds. Measured on a
    // real staff browser 2026-09-02: our own keys all went, the reload correctly showed the sign-in form,
    // and five of the library's keys were still there - a refresh token among them, which lasts seven
    // days. Nothing here reads them, so the screen was honest; the front desk is a shared machine and a
    // refresh token left in its storage is a credential either way.
    // Scoped to THIS portal's app client, never the whole namespace: the patient and practitioner
    // clients share it, and the two portals hold sessions at once by design.
    // The REF, not the state: this callback has an empty dependency list, so closed-over state here is
    // whatever it was on the first render - and a related person signs in on a third app client, whose
    // keys a `getClientId()` with no argument would leave behind while clearing a client they never used.
    clearCognitoLibrarySession(getClientId(loggedInAsRef.current), localStorage);
    // The IN-MEMORY copy, and it has to be here rather than left to a re-render. The stored
    // acting-as key is under the prefix and goes with the sweep above; this ref is not. Now that
    // `fetchUserData` reads the ref, a stale one outlives the session it belongs to: sign out as a
    // patient, sign in as somebody else on the same page, and the resolver would answer with the
    // previous person's kind. Written directly rather than through `setLoggedInAs` so this does not
    // acquire a dependency on it.
    loggedInAsRef.current = undefined;

    // Card 077 S4e-2 — a campaign CTA token captured for this login must not survive past it: on a
    // shared device, a captured-but-unused token left in sessionStorage would otherwise still be
    // sitting there for whoever logs in next on this tab, wrongly attributing THEIR booking to a
    // campaign that targeted a different person. sessionStorage.setItem/reload alone does not clear
    // it - a reload (below) is not a tab close.
    clearCampaignCtaAttribution();

    // The message-thread cache is keyed per identity, so the literal-name removals above could never
    // have reached it - it survived every sign-out, leaving patient and practitioner NAMES on the
    // browser for whoever used it next. Swept by prefix rather than by name; see the module header
    // for why the sweep is not scoped to the departing identity.
    clearAllDirectThreadCaches();

    // Before the session flips off: the login page that renders in place until the reload must not spend
    // the reason a sign-out recorded.
    holdSessionEndReasonUntilReload();
    setIsLoggedIn(false);
    setCurrentUser(null);
    setPractitionerRoles([]);
    setSelectedPractitionerRole(undefined);
    setSelectedWorkspace(undefined);
    actingAsRef.current = null;
    actingAsSessionRef.current += 1;
    setActingAsState(null);
    joinScope.current = { op: joinScope.current.op + 1 };
    setJoinSetup("idle");
    // A demo tab ends its visit now, so no sign-in form on the demo client shows before the reload.
    if (demoTabAtLoad) window.dispatchEvent(new CustomEvent(DEMO_ENDED_EVENT, { detail: "SIGNED_OUT" }));

    toast.success("User successfully logged out")

    // Card 251 §1b part 3 — SIGN OUT HANDS THE USER BACK TO THE PRACTICE'S WEBSITE, and the reload is
    // what re-renders the page server-side with their real header and menu around it.
    //
    // BUT A BARE RELOAD KEEPS THE HASH, and on a shared front-desk machine that is a real leak: the
    // URL bar still reads `#/dashboard/patients/1234` after the receptionist signs out, so the next
    // person sees where the last one was - and signing in silently returns THEM to that screen.
    // Dropping the hash lands everyone on the portal page itself, which is the page the practice
    // actually sends people to.
    // `location.href = pathname` rather than `hash = ''`: clearing the hash alone does not reload in
    // every browser, and this reload is load-bearing - it is what brings the practice's chrome back.
    //
    //  CARD 489 — AND IT WAITS FOR THE SIGN-OUT BEACON TO BE ISSUED FIRST, bounded by a timeout.
    // Everything above has already happened: the tokens are gone, the state is cleared, the toast is up.
    // The only thing still outstanding is a locally-signed request leaving the browser, and `keepalive`
    // carries it the rest of the way once it has STARTED.
    // THE TIMEOUT IS THE LOAD-BEARING HALF, and it is why this does not violate the beacon's founding
    // rule. Someone walking away from a shared machine must never be held up by the network - so the
    // reload happens on whichever comes first, and a hung or blocked request costs a quarter second
    // rather than a session that stays on screen.
    // Do NOT await the beacon's RESPONSE. This waits for it to be sent, not answered; the server's reply
    // is of no interest to someone who has already left.
    const reload = () => {
      window.location.href = `${window.location.pathname}${window.location.search}`;
    };
    void Promise.race([beaconIssued, new Promise((resolve) => setTimeout(resolve, BEACON_ISSUE_TIMEOUT_MS))])
      .then(reload, reload);
  }, []);

  // `commitAllowed` is asked before anything this refresh reads, sends, writes or ends: on starting, before every
  // attempt reads the refresh token and sends it, and before the tokens are saved or a refusal signs out. Every
  // caller passes one bound to the session that asked for it (SESSION_ID_KEY, shared across tabs). Once that
  // session has ended or been replaced, here or in another tab, the refresh neither spends the replacement's
  // refresh token (which rotation would supersede) nor saves over it nor signs it out.
  const performTokenRefresh = useCallback(async (commitAllowed: () => boolean = () => true): Promise<string | null> => {
    if (!commitAllowed()) return null;
    const refreshToken = authStorage.getItem(
      `${LOCAL_STORAGE_PREFIX}_refreshToken`,
    );
    if (!refreshToken) {
      // Nothing to renew with. To the person this is indistinguishable from a refusal, and it is the
      // same sentence either way: the session ended and could not be renewed.
      recordSessionEnd("refresh-rejected");
      logout();
      throw new Error("No refresh token available.");
    }

    const clientId = getClientId(loggedInAs);

    // CARD 260 — what this refresh is allowed to claim about the browser's key.
    //
    // THE EXPIRED ACCESS TOKEN IS THE ORACLE, and it is still readable: nothing removes it from
    // storage when it expires - only the comparison against `tokenExpiration` changes - so it stays a
    // perfectly good statement of what this session was bound to.
    // Reading the key STORE instead would let a session move onto whatever key the browser happens to
    // hold, which is a token-holder improving their own binding without presenting credentials.
    const plan = planClientRefresh({
      tokenJkt: readDpopJkt(
        authStorage.getItem(`${LOCAL_STORAGE_PREFIX}_accessToken`),
      ),
      storedJkt: (await dpopKeyStore.currentThumbprint()) ?? undefined,
    });
    if (!commitAllowed()) return null;

    if (plan.kind === "key-lost") {
      if (!commitAllowed()) return null;
      // The token is bound to a key this browser can no longer produce. Do NOT mint a replacement:
      // the server refuses an unregistered key on a refresh, and that refusal THROWS inside token
      // generation - so the session ends either way. This way it ends legibly and on our terms, which is
      // the stated requirement: a key lost mid-session signs the user out cleanly.
      console.error(
        "This device can no longer prove the key its session was issued to — signing out.",
      );
      // THE ONE NOBODY CAN GUESS, and the only one whose explanation is actionable: it is specific to
      // THIS browser, so the same person on their phone is unaffected.
      recordSessionEnd("device-key-lost");
      logout();
      throw new Error("Refresh token rejected: DPoP key unavailable");
    }

    // ClientMetadata is OMITTED ENTIRELY when unbound, never sent empty. An empty or undefined
    // `dpop_jkt` reaches `planDpopBinding` as a MALFORMED thumbprint, and that refusal fails token
    // generation - turning "this session has no key" into "this user cannot stay signed in".
    const clientMetadata =
      plan.kind === "bound" ? { dpop_jkt: plan.jkt } : undefined;

    let lastError: unknown;

    for (let attempt = 0; attempt < REFRESH_RETRY_DELAYS_MS.length; attempt++) {
      if (REFRESH_RETRY_DELAYS_MS[attempt] > 0) {
        await new Promise((r) => setTimeout(r, REFRESH_RETRY_DELAYS_MS[attempt]));
      }
      // Asked again after the pause: the refresh token read next may already belong to whoever replaced us.
      if (!commitAllowed()) return null;

      // Re-read on every attempt: another tab may have refreshed (and, under rotation, superseded
      // ours) while we were backing off. Retrying with a token we know is stale would waste the
      // attempt and burn grace-period budget.
      const current =
        authStorage.getItem(`${LOCAL_STORAGE_PREFIX}_refreshToken`) ?? refreshToken;

      try {
        // GetTokensFromRefreshToken - NOT the `/oauth2/token` POST this used to make. That OAuth2
        // endpoint has NO ClientMetadata parameter at all, so a refresh through it can never carry the
        // thumbprint and every refreshed access token comes back UNBOUND. At a 30-minute access token
        // that is the whole customer base losing its binding within the hour, which would make the
        // authorizer's refusal a mass sign-out rather than a security boundary.
        // This is the other of the two paths AWS supports under refresh-token ROTATION - the auth
        // template's own comment names both - and it is the one that can speak to the pre-token trigger.
        const result = await cognitoClient.send(
          new GetTokensFromRefreshTokenCommand({
            ClientId: clientId,
            RefreshToken: current,
            ClientMetadata: clientMetadata,
          }),
        );

        const authentication = result.AuthenticationResult;
        if (!commitAllowed()) return null;

        // NO LOCAL "is the result complete" GUARD HERE, ON PURPOSE. I wrote one and mutation proved it
        // EQUIVALENT: `saveTokenData` already refuses a token set missing AccessToken, IdToken or
        // ExpiresIn, and it refuses by THROWING - which lands in the catch below with no
        // `$metadata.httpStatusCode`, i.e. on the transient path, so the ladder tries again and the live
        // session's tokens are never overwritten with undefined. A second check read as load-bearing and
        // was not. One enforcement point, and it is the one every other caller already goes through.
        saveTokenData({
          ...authentication,
          // Under refresh-token ROTATION the response carries a fresh refresh token that supersedes the
          // one we sent - persist it so the next refresh uses the current one. The fallback covers a
          // pool where rotation is off and the response omits it.
          RefreshToken: authentication?.RefreshToken ?? current,
        });

        // Reachable only because `saveTokenData` threw otherwise.
        return authentication!.AccessToken!;
      } catch (error) {
        // A logout() below rethrows through here on a later attempt; do not retry a decided session.
        if (error instanceof Error && /rejected/.test(error.message)) throw error;

        // A REFUSAL AND A BLIP ARE NOT THE SAME EVENT, and treating them alike is what signed users
        // out at random. A 4xx means Cognito looked at this token and rejected it - retrying cannot
        // change the answer, so end the session cleanly. 5xx and 429 mean it never reached a verdict.
        // AN ABSENT STATUS IS TREATED AS TRANSIENT, deliberately. The SDK surfaces a network failure
        // with no `$metadata.httpStatusCode`, and that is precisely the case this ladder exists for;
        // reading "no status" as a refusal would restore the random sign-out it was built to stop.
        const status = (error as { $metadata?: { httpStatusCode?: number } })
          ?.$metadata?.httpStatusCode;
        if (status !== undefined && status >= 400 && status < 500 && status !== 429) {
          if (!commitAllowed()) return null;
          console.error(`Refresh refused (${status}) — the session is over.`);
          recordSessionEnd("refresh-rejected");
          logout();
          throw new Error(`Refresh token rejected: ${status}`);
        }

        lastError = error;
      }
    }

    /**
     *  CARD 650 — THIS USED TO CALL `logout()`, AND IT CONTRADICTED THE LADDER THREE LINES ABOVE IT.
     *
     * By construction, every error that reaches here is one the ladder classified as **"it never reached
     * a verdict"** - a 5xx, a 429, or a network failure with no status at all. A genuine refusal already
     * returned above. Signing out here destroys a session **on the strength of learning nothing**,
     * which is exactly what Spencer ruled against on 2026-08-05: *"transport failure shouldn't log anyone
     * out. A dropped connection is not a refusal - we learned NOTHING, so nothing may be destroyed on the
     * strength of it."* That ruling is quoted in `utils/orgFetchFailure.ts` and honoured by
     * `OrganizationCheck`; **the auth path itself was still doing the thing the ruling forbids.**
     *
     * WHY IT MATTERS SO MUCH MORE HERE THAN ON THE ORG FETCH, measured 2026-08-22: the plugin's staff
     * sign-in uses **PractitionerPublicClient**, whose access token is **30 MINUTES** - not the 24 hours
     * the ConfidentialClient allows, which the product does not use from the browser. So a staff session
     * refreshes **every half hour, all day**. The retry budget is ~4 seconds (0ms - 1s - 3s), and a blip
     * lasting longer than that used to end the shift. **Four chances every two hours**, which is the
     * interval six cards independently reported.
     *
     * The tokens are LEFT IN PLACE and the caller is told the refresh failed. The next request tries
     * again. The cost of the two mistakes is not symmetric: keeping a session alive through a blip
     * shows a failed request, ending one wrongly puts a receptionist back at the login screen mid-shift
     * with no idea why.
     */
    console.error(
      "Could not reach Cognito to refresh the session — keeping it and letting the next request retry:",
      lastError,
    );
    throw lastError;
  }, [logout, saveTokenData, getClientId, loggedInAs]);

  /**
   * Refreshes the access token, collapsing concurrent callers onto ONE request.
   *
   * The mutex is a correctness requirement, not an optimisation. `getValidToken` is reached from ~24
   * call sites and only refreshes once the token has ALREADY expired, so a screen firing several requests
   * at the expiry boundary starts several refreshes at once. That is merely wasteful while a refresh
   * token is reusable - but under refresh-token ROTATION the first response invalidates the token the
   * other in-flight calls are holding, they fail, and the catch above calls logout(). The symptom is
   * users being signed out at random. Rotation is only safe with this in place.
   *
   * Access-token lifetime was cut 24h -> 30m on 2026-08-10, which is what turned "the expiry boundary is
   * hit once a day" into "every session hits it".
   */
  const refreshAccessToken = useCallback(async (): Promise<string | null> => {
    // Shared only within one session: a refresh another session started is not this one's to wait on.
    const origin = refreshOrigin();
    const sameSession = () => storedSessionId() === origin;
    if (refreshInFlight.current?.origin === origin) {
      return refreshInFlight.current.run;
    }

    // Assigned in the same tick the promise is created - nothing can interleave between the two, so a
    // second caller either sees no in-flight refresh or sees this one, never a half-set ref.
    //
    //  CARD 749 — AND THE SAME COLLAPSING ACROSS TABS, because the ref above is one per page instance.
    // Two tabs share one localStorage and therefore one ROTATING refresh token, so without this the
    // second tab's refresh fails against a token the first tab just rotated, and the catch calls
    // logout() - the "signed out at random" this function's own comment predicts. Measured: it happened
    // the moment a second tab was opened, and it removed exactly the four token keys.
    const run = withCrossTabRefreshLock(
      () => performTokenRefresh(sameSession),
      // Once the lock is held, look again: the tab that went first may already have written a good
      // token. Serialising two refreshes would otherwise just rotate twice in a row. Only if it is still
      // this session's: a token another session wrote meanwhile is not ours to hand back.
      () => {
        if (!sameSession()) return null;
        const expiresAt = parseInt(
          authStorage.getItem(`${LOCAL_STORAGE_PREFIX}_tokenExpiration`) ?? "0",
          10,
        );
        const stored = authStorage.getItem(`${LOCAL_STORAGE_PREFIX}_accessToken`);
        return stored && Date.now() < expiresAt ? stored : undefined;
      },
    );
    const entry = { origin, run };
    refreshInFlight.current = entry;

    try {
      return await run;
    } finally {
      // Cleared on FAILURE as well as success. A ref left holding a rejected promise would hand the same
      // rejection to every later caller for the life of the page, so a single network blip would become
      // a permanently unrecoverable session. Only its own entry: a later session's refresh may hold it now.
      if (refreshInFlight.current === entry) refreshInFlight.current = null;
    }
  }, [performTokenRefresh]);

  // A new token even while the stored one is still valid: one minted before the role index caught up carries
  // too few scopes, and refreshAccessToken would hand that same token back. Same lock and in-flight collapsing.
  const remintAccessToken = useCallback(async (commitAllowed?: () => boolean): Promise<string | null> => {
    const origin = refreshOrigin();
    const sameSession = () => storedSessionId() === origin && (commitAllowed?.() ?? true);
    if (refreshInFlight.current?.origin === origin) await refreshInFlight.current.run.catch(() => null);
    // Asked again after the wait: a session that ended meanwhile has nothing left to re-mint.
    if (!sameSession()) return null;
    const run = withCrossTabRefreshLock(() => performTokenRefresh(sameSession), () => undefined);
    const entry = { origin, run };
    refreshInFlight.current = entry;
    try {
      return await run;
    } finally {
      if (refreshInFlight.current === entry) refreshInFlight.current = null;
    }
  }, [performTokenRefresh]);

  // Adding a role to yourself leaves this session's workspaces and token scopes as they were at sign-in.
  useEffect(() => {
    let active = true;
    const stop = onPractitionerRolesChanged((role) => {
      if (!role) return;
      const organizationId = wpOrganization.current?.id;
      void adoptOwnNewRole(role, {
        isMine: isCurrentUserPractitionerRole,
        reMint: remintAccessToken,
        adopt: upsertCurrentUserPractitionerRole,
        stillCurrent: () => active && wpOrganization.current?.id === organizationId,
        onRefreshFailed: () =>
          toast.warning("Your clinical role is saved. Sign out and back in to open its workspace."),
      });
    });
    return () => {
      active = false;
      stop();
    };
  }, [isCurrentUserPractitionerRole, remintAccessToken, upsertCurrentUserPractitionerRole]);

  const getValidToken = useCallback(async (): Promise<string> => {
    const tokenExpiration = parseInt(
      authStorage.getItem(`${LOCAL_STORAGE_PREFIX}_tokenExpiration`) ?? "0",
      10,
    );
    const accessToken = authStorage.getItem(
      `${LOCAL_STORAGE_PREFIX}_accessToken`,
    );

    if (accessToken && Date.now() < tokenExpiration) {
      return accessToken;
    }

    const newAccessToken = await refreshAccessToken();
    if (!newAccessToken) {
      throw new Error("Failed to retrieve refreshed access token.");
    }

    return newAccessToken;
  }, [refreshAccessToken]);

  const fetchUserInfo = useCallback(async (): Promise<ICognitoUser> => {
    const token = await getValidToken();
    if (!token) throw new Error("No valid token available");

    //  CARD 477 — NO DPoP PROOF HERE, DELIBERATELY, and this note exists so nobody "completes the
    // sweep" by adding one. This is COGNITO'S OWN `/oauth2/userInfo`, not our gateway: our authorizer
    // never runs on it, nothing there reads a proof, and a `DPoP` header would only be an unrecognised
    // header on somebody else's endpoint. The rule is "every authenticated request to OUR API carries a
    // proof" - the boundary is whose server answers, not whether a Bearer token is present.
    const response = await fetch(
      `${environment.cognitoDomain}/oauth2/userInfo`,
      {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      },
    );

    if (!response.ok) throw new Error("Failed to fetch user info");
    return response.json();
  }, [getValidToken]);

  // One cheap read per gateway the workspace opens on, where the member's role and permissions reach (see
  // joinProbesFor). Only a refusal written by the gateway itself counts: a route answering for itself, even
  // with a 403, has admitted this member.
  const gatewaysAdmit = useCallback(async (signal: AbortSignal): Promise<boolean> => {
    const token = await getValidToken();
    const organizationId = wpOrganization.current?.id;
    const ask = async (url: string) => {
      const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
      if (organizationId) {
        headers["X-Organization-ID"] = organizationId;
        headers["X-Organization-Context"] = "wordpress";
      }
      Object.assign(headers, await dpopHeaderFor("GET", url));
      return akashicFetch(url, { headers, signal });
    };
    const capabilities = await ask(`${environment.apiUrl}/my-capabilities`)
      .then((response) => (response.ok ? response.json() : undefined))
      .catch(() => undefined);
    const urls: Record<keyof typeof JOIN_PROBES, string> = {
      presence: `${environment.apiUrl}/presence`,
      location: `${environment.fhirBaseApi}/Location?_count=1`,
      colleagues: `${environment.fhirIdentityApi}/colleagues`,
      "collaboration-team": `${environment.fhirClinicalApi}/collaboration-team`,
    };
    const probes = joinProbesFor(organizationId, capabilities, tokenRolesAtPractice(token, organizationId));
    const answers = await Promise.all(probes.map(async (probe) => {
      const response = await ask(urls[probe]);
      return !(response.status === 403 && Boolean(response.headers.get("x-amzn-errortype")?.trim()));
    }));
    return answers.every(Boolean);
  }, [getValidToken]);

  const fetchFhirResource = useCallback(
    async (userType: string, id: string, signal?: AbortSignal): Promise<any> => {
      const token = await getValidToken();
      if (!token) throw new Error("No valid token available");

      /*
       * THE IDENTITY FAMILY HAS ITS OWN HOST, AND THIS IS THE READ THAT PROVES IT.
       *
       * `userType` here is Practitioner, Patient or RelatedPerson - all three moved out of the base
       * stack when it hit CloudFormation's 500-resource ceiling, and each nested stack carries its own
       * gateway and its own hostname. Asking fhir-base for them does not 404: an unmatched route makes
       * API Gateway refuse the CORS PREFLIGHT with a 403, so the browser never sends the request and
       * the failure arrives as a bare network error with nothing to read.
       *
       * That is what took staff sign-in down: Cognito authenticated, this read could not be made, and
       * the caller treats a failed read as not-signed-in.
       */
      const url = `${environment.fhirIdentityApi}/${userType}/${id}`;

      const headers: HeadersInit = {
        Authorization: `Bearer ${token}`,
      };

      if (wpOrganization.current?.id) {
        headers["X-Organization-ID"] = wpOrganization.current.id;
        headers["X-Organization-Context"] = "wordpress";
      } else {
        console.warn("Fetching FHIR resource without organization context");
      }

      //  CARD 477 — THIS REQUEST IS WHY A REAL SIGN-IN COULD NOT PRODUCE A WORKING SESSION.
      //
      // It builds its headers BY HAND and calls `fetch` directly instead of going through
      // `HttpService.fetchWithAuth`, so it was the one authenticated call to our own gateway that never
      // carried a DPoP proof. Once the authorizer began refusing a BOUND token that arrives without one,
      // this exact call - the signed-in user fetching their OWN Practitioner record, at bootstrap - came
      // back 403 `DPOP_REFUSED: proof-missing`, and the caller below treats a failure here as "no user"
      // and signs the person out. Observed 2026-08-17: dashboard reached, session gone ~3 seconds later.
      //
      // THE AUTHORIZER'S LOG NAMED THE CULPRIT PRECISELY and it is worth keeping: it showed
      // `X-Organization-ID` PRESENT and `DPoP` ABSENT. Those two headers are set together in exactly one
      // place other than `HttpService` - here.
      //
      // The proof is attached rather than this being routed through `HttpService`, deliberately:
      // `HttpService` is a hook that consumes `AuthService`'s context, so calling it from inside
      // `AuthService` is a cycle. The shape to keep is that anything building `Authorization` for OUR
      // gateway also builds the proof; `noHandRolledAuthHeaders.test.ts` is what stops a fifth one.
      Object.assign(headers, await dpopHeaderFor("GET", url));

      const response = await akashicFetch(url, { headers, signal });

      if (!response.ok) {
        const errorBody = await response.text().catch(() => '');
        throw Object.assign(
          new Error(`Failed to fetch FHIR resource: ${response.status} ${response.statusText}${errorBody ? ` — ${errorBody}` : ''}`),
          { status: response.status },
        );
      }
      return response.json();
    },
    [getValidToken],
  );

  const serializeIds = useCallback((ids: string[]): string => {
    return JSON.stringify(ids);
  }, []);

  const deserializeIds = useCallback(
    (serializedIds: string | undefined): string[] => {
      if (!serializedIds) return [];

      try {
        const parsed = JSON.parse(serializedIds);
        return Array.isArray(parsed) ? parsed : [];
      } catch (error) {
        console.warn("Failed to parse custom attribute IDs:", error);
        return [];
      }
    },
    [],
  );

  const fetchUserData = useCallback(async (options?: { keepSession?: boolean }): Promise<boolean> => {
    // A refresh of a session already in use passes keepSession: a failed read then reports false and the
    // person stays signed in, rather than being signed out over a dropped request.
    let loaded = true;
    const endSession = (reason: Parameters<typeof recordSessionEnd>[0]) => {
      loaded = false;
      if (options?.keepSession) return;
      recordSessionEnd(reason);
      logout();
    };
    const cognitoUser = await fetchUserInfo();
    const practitionerIds = deserializeIds(
      cognitoUser["custom:practitionerIds"],
    );
    const patientIds = deserializeIds(cognitoUser["custom:patientIds"]);
    const relatedPersonId = cognitoUser["custom:relatedPersonId"];
    /**
     *  CARD 775 — THE ID AND THE TYPE ARE ONE DECISION, and they were two.
     *
     * WHAT USED TO BE HERE: `id` was picked first - practitioner, then patient, then related person -
     * with no reference to which portal this was, and the TYPE was picked twelve lines below with no
     * reference to anything else. For anybody holding a SINGLE identity the two agree by accident,
     * which is why it survived; for somebody holding BOTH, on the patient portal, the type was `Patient`
     * and the id was **their practitioner's**. The server refused it and the app signed itself out with
     * no message - no password to retry, because signing in is an emailed one-time code.
     *
     * AND IT IS THE FOUNDING MODEL RATHER THAN AN EDGE CASE: one human = one account whose home record
     * is a Patient. Staff at a small practice are usually patients at that practice, so the receptionist,
     * the practice manager and the physician were each locked out of their own portal.
     *
     * The fix is NOT to resolve staff to their Practitioner on the patient portal - that inverts the
     * model, where the practitioner hat is the situational part.
     */
    const identity = resolvePortalIdentity({
      isStaffMount: isStaffExperience(),
      isPatientMount: isPatientExperience(),
      // The role VOCABULARY stays here. `resolvePortalIdentity` takes booleans and returns a kind, so
      // there is never a second enumeration of these strings to drift from this one.
      // THE REF, NOT THE STATE. This runs during sign-in, and on the password path that is the same
      // tick the value was written in - see `loggedInAsRef`. Reading the state here resolves nobody,
      // and resolving nobody is a silent sign-out.
      loggedInAsPatient: loggedInAsRef.current === USER_ROLES.PATIENT,
      loggedInAsRelatedPerson: loggedInAsRef.current === USER_ROLES.RELATED_PERSON,
      practitionerIds,
      patientIds,
      relatedPersonId,
    });

    const FHIR_RESOURCE_TYPE_BY_KIND: Record<PortalIdentityKind, string> = {
      practitioner: USER_ROLES.PRACTITIONER,
      patient: USER_ROLES.PATIENT,
      relatedPerson: USER_ROLES.RELATED_PERSON,
    };

    const id = identity?.id;
    const fhirResourceType = identity && FHIR_RESOURCE_TYPE_BY_KIND[identity.kind];

    if (!fhirResourceType) {
      /**
       * OPENING ONE PORTAL USED TO SILENTLY DESTROY A SESSION BELONGING TO THE OTHER.
       *
       * None of the three branches above can match when a signed-in STAFF session is restored on the
       * patient mount, or a PATIENT session on the staff mount - each branch pairs an identity with the
       * experience it belongs to. The account is perfectly valid; it is simply the wrong door. Falling
       * through to `logout()` therefore ended a live session on a mere page load.
       *
       * AND THE COST IS NOT "CLICK BACK". There is no password - signing in is an emailed one-time
       * code. A wrong bookmark mid-shift cost an email round trip, with no warning beforehand and no
       * explanation afterwards. Measured in My History as *"Signed out"* at exactly the moment the other
       * portal was opened, so the eviction was always deliberate; only the silence was the defect.
       *
       * SO THIS IS A DISCRIMINATION, NOT A BLANKET SOFTENING. Holding an identity of the OTHER kind is
       * a recoverable situation and gets a choice. Holding NO usable identity at all is a broken session
       * and still ends immediately - offering to "keep" a session that cannot resolve anybody would be
       * an invitation to a loop.
       */
      const holding = crossPortalHolding({
        isPatientMount: isPatientExperience(),
        practitionerIds,
        patientIds,
        relatedPersonId,
      });

      if (holding) {
        // Deliberately NOT `logout()`. The session stays intact and untouched until the person
        // chooses - that is the whole fix, and the control on it is that cancelling leaves them signed
        // in. `App` renders the choice; this only reports it.
        setCrossPortalConflict(holding);
        return false;
      }

      // SIGNED IN, AND THE ACCOUNT IS MISSING SOMETHING THE APP NEEDS TO OPEN A SESSION WITH. It is
      // not the person's doing and there is nothing for them to fix, so the sentence says to try again
      // and to tell us if it repeats - which is the only useful next step for a defect this shape.
      endSession("session-incomplete");
      console.error("Unable to fetch FHIR resource: missing resource type.", { fhirResourceType, id });
      return false;
    }

    if (!id) {
      endSession("session-incomplete");
      console.error("Unable to fetch FHIR resource: missing id.", { fhirResourceType, id });
      return false;
    }

    let fhirResource;
    let joinOp: number | undefined;
    let joining = false;
    // A JOIN'S RESULT COUNTS ONLY WHILE ITS OPERATION IS CURRENT. A sign-out, another user or practitioner, or a
    // practice change moves `joinScope`; a join that ends after that, read or refused, writes nothing at all:
    // no user, roles, workspace, Terms state, storage, end reason or sign-out. Asked again after every await.
    const superseded = () => joining && joinScope.current.op !== joinOp;

    try {
      // A member who joined this practice seconds ago can be refused here until the role index catches
      // up (utils/justJoinedHandoff); only for them, the refusal is waited out, bounded.
      // The setup state is opened for this user, practice and practitioner; a read for anybody else clears it.
      const scope = { organizationId: wpOrganization.current?.id, practitionerId: id, userSub: cognitoUser.sub };
      const held = joinScope.current;
      const sameScope = held.organizationId === scope.organizationId && held.practitionerId === id && held.userSub === scope.userSub;
      joining = isJustJoined(scope.organizationId, id);
      joinOp = joining ? openJoinScope("setting-up", scope) : sameScope ? undefined : openJoinScope("idle", scope);
      const op = joinOp;
      const current = () => joinScope.current.op === op;
      fhirResource = await readWhileJoining((signal) => fetchFhirResource(fhirResourceType, id, signal), scope.organizationId, id, { reMint: () => remintAccessToken(current), admitted: gatewaysAdmit, onSettled: (admitted) => settleJoinScope(op, admitted ? "idle" : "unconfirmed") });
    } catch (error) {
      if (superseded()) return false;
      settleJoinScope(joinOp, "idle");
      // Agency staff refused their own profile here are most likely owed contractor Terms: keep the
      // session and say so, rather than ending it with a sentence that blames our gateway.
      // A join wait that ran out reads the token already held: its budget is spent, and a refresh now could
      // hang the ending past it. The grant claim is in the held token whether or not it has expired.
      const grant = (error as { status?: number })?.status === 403
        ? agencyGrantFor(
          error instanceof JoinNotReady
            ? authStorage.getItem(`${LOCAL_STORAGE_PREFIX}_accessToken`)
            : await getValidToken().catch(() => null),
          wpOrganization.current?.id,
        )
        : undefined;
      if (superseded()) return false;
      if (grant) {
        setAgencyTermsOwed(grant);
        return false;
      }
      // Just joined, and the access was still not there when the wait ran out. Their token predates the join, so
      // its missing practice proves nothing; they are told it was not ready, and that signing in again will do.
      if (error instanceof JoinNotReady) {
        endSession("join-not-ready");
        console.error("The join wait ran out before this member's own record could be read:", error);
        return false;
      }
      // Refused, and the token itself no longer names this practice: they were removed from its staff.
      // Signing in again cannot change that, so the note says so instead of blaming us.
      if ((error as { status?: number })?.status === 403
        && tokenNamesPractice(await getValidToken().catch(() => null), wpOrganization.current?.id) === false) {
        endSession("access-ended");
        return false;
      }
      // THE READ THAT OPENS THE SESSION FAILED, AND THIS ARM USED TO END IT IN SILENCE. Cognito had
      // already authenticated the person; only their own record could not be fetched. Every other exit
      // here says why, and this is the one whose cause a person can least guess at - the two live
      // examples are the authorizer refusing an unproven token, and the identity family moving to a
      // stack whose hostname the client had not been told about. Both reach the browser as a bare
      // network error with nothing on screen.
      endSession("profile-unreadable");
      console.error("Failed to fetch FHIR resource for user:", error);
      return false;
    }
    if (superseded()) return false;

    if (fhirResourceType === USER_ROLES.PRACTITIONER) {
      setCurrentUser({ cognito: cognitoUser, fhir: fhirResource.practitioner });
    } else if (fhirResourceType === USER_ROLES.PATIENT) {
      setCurrentUser({ cognito: cognitoUser, fhir: fhirResource });
    } else if (fhirResourceType === USER_ROLES.RELATED_PERSON) {
      setCurrentUser({ cognito: cognitoUser, fhir: fhirResource });
    }

    if (fhirResource.roles) {
      const nextPractitionerRoles = fhirResource.roles as PractitionerRole[];

      setPractitionerRoles(nextPractitionerRoles);

      const storedRoleJson = authStorage.getItem(
        `${LOCAL_STORAGE_PREFIX}_practitionerRole`,
      );
      let storedRoleId: string | undefined;

      if (storedRoleJson) {
        try {
          storedRoleId = (JSON.parse(storedRoleJson) as PractitionerRole)?.id;
        } catch (storedRoleError) {
          console.warn('Discarding an invalid stored practitioner role:', storedRoleError);
          authStorage.removeItem(`${LOCAL_STORAGE_PREFIX}_practitionerRole`);
        }
      }

      const storedRole = storedRoleId
        ? nextPractitionerRoles.find((role) => role.id === storedRoleId)
        : undefined;
      const nextSelectedRole = storedRole ||
        nextPractitionerRoles.find((role) => role.active !== false) ||
        nextPractitionerRoles[0];

      setSelectedPractitionerRole(nextSelectedRole);

      // Card 315 — the workspaces are whatever the ROLE says they are.  Nothing is added on top any
      // more: an implication an org cannot edit is exactly what that card removed.
      // GATED, through the same helper the switcher uses. Leaving this one un-gated reinstated the
      // defect for the person it matters most to: somebody whose ONLY workspace is Practitioner. Their
      // gated set is empty, so the effect that would have corrected the restored choice returns early
      // and the stored value stands - they land INSIDE the workspace the switcher will not offer.
      const assignedWorkspaces = sortStaffWorkspaces(Array.from(new Set(
        nextPractitionerRoles
          .filter((role) => role.active !== false)
          .flatMap(openableWorkspacesFor),
      )));
      const storedWorkspace = authStorage.getItem(
        `${LOCAL_STORAGE_PREFIX}_workspace`,
      ) as StaffWorkspace | null;
      const nextWorkspace = chooseSignInWorkspace({
        stored: storedWorkspace,
        selectedRole: nextSelectedRole,
        roles: nextPractitionerRoles.filter((role) => role.active !== false),
        assigned: assignedWorkspaces,
        groupOf: getCognitoGroup,
      });

      if (nextWorkspace) {
        setSelectedWorkspace(nextWorkspace);
        setUserRole(nextWorkspace);
        authStorage.setItem(`${LOCAL_STORAGE_PREFIX}_workspace`, nextWorkspace);
      }
    }

    if (fhirResourceType === USER_ROLES.PATIENT) {
      setUserRole(USER_ROLES.PATIENT);
    }

    if (fhirResourceType === USER_ROLES.RELATED_PERSON) {
      setUserRole(USER_ROLES.RELATED_PERSON);

      setRelatedPatientLoading(true);

      try {
        const relatedPatient = await fetchFhirResource(
          USER_ROLES.PATIENT,
          fhirResource.patient.reference.split("/")[1],
        );
        setSelectedRelatedPatient(relatedPatient);

        if (!relatedPatient) {
          // A caregiver whose person cannot be resolved is the same failure as above, one record along.
          endSession("profile-unreadable");
          console.error("The related patient this session opens against could not be resolved.");
        }
      } catch (error: any) {
        endSession("profile-unreadable");
        console.error("Failed to fetch the related patient for this session:", error);
      } finally {
        setRelatedPatientLoading(false);
      }
    }
    return loaded;
  }, [
    fetchUserInfo,
    deserializeIds,
    fetchFhirResource,
    getValidToken,
    getCognitoGroup,
    loggedInAs,
    logout,
    remintAccessToken,
    gatewaysAdmit,
    openJoinScope,
    settleJoinScope,
  ]);

  // One bounded admission check per press, for a member whose session opened before every gateway admitted them.
  // The whole check is cut off at five seconds, its token and proof included. Its answer counts only for the
  // join it was pressed in; a yes there ends the notice and asks what was refused meanwhile to be read again.
  const recheckInFlight = useRef<{ op: number; check: Promise<boolean> } | null>(null);
  const recheckJoinAccess = useCallback((): Promise<boolean> => {
    const { op } = joinScope.current;
    if (recheckInFlight.current?.op === op) return recheckInFlight.current.check;
    const organizationId = wpOrganization.current?.id;
    const check = admittedWithin(gatewaysAdmit, RECHECK_MS).then((admitted) => {
      if (joinScope.current.op !== op || wpOrganization.current?.id !== organizationId) return false;
      if (admitted) {
        settleJoinScope(op, "idle");
        setJoinRecovery((count) => count + 1);
      }
      return admitted;
    }).finally(() => {
      if (recheckInFlight.current?.check === check) recheckInFlight.current = null;
    });
    recheckInFlight.current = { op, check };
    return check;
  }, [gatewaysAdmit, settleJoinScope]);

  const login = useCallback(
    async (authenticationResult: AuthenticationResultType) => {
      // A new session, here and in every other tab: a refresh still in flight for the one before it may no
      // longer spend, save or end anything.
      authStorage.setItem(SESSION_ID_KEY, newSessionId());
      saveTokenData(authenticationResult);
      setIsLoggedIn(true);

      try {
        await fetchUserData();
      } catch (error) {
        console.error("Failed to fetch user info after login:", error);
        logout();
      }
    },
    [fetchUserData],
  );

  // Administrator access granted to the signed-in person takes effect in this session once a renewed token
  // carries it; the profile is then re-read without ever ending the session.
  // Its re-mints belong to the session that asked: once that one ends, a later try spends nobody else's token.
  const takeUpAdminGrant = useCallback(
    (organizationId: string): Promise<AdminGrantOutcome> => {
      const origin = refreshOrigin();
      return settleAdminGrant({
        organizationId,
        reMint: () => remintAccessToken(() => storedSessionId() === origin),
        reloadProfile: () => fetchUserData({ keepSession: true }),
        wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
      });
    },
    [remintAccessToken, fetchUserData],
  );

  // One re-read of the signed-in person's own profile per page load, shared by every screen that asks;
  // it keeps the session whatever the read says.
  const ownProfileRecheck = useRef<Promise<boolean> | null>(null);
  const recheckOwnProfileOnce = useCallback((): Promise<boolean> => {
    ownProfileRecheck.current ??= fetchUserData({ keepSession: true }).catch(() => false);
    return ownProfileRecheck.current;
  }, [fetchUserData]);

  const initializeUser = useCallback(async () => {
    if (pendingUserInitialization.current) {
      return;
    }

    pendingUserInitialization.current = true;

    const accessToken = authStorage.getItem(
      `${LOCAL_STORAGE_PREFIX}_accessToken`,
    );

    // Card 316 — bring the portal frame into line with the session that ACTUALLY exists.
    //
    // THIS IS WHAT CLOSES THE SURVIVES-A-RELOAD CASE. `setAuthHint` runs when a session BEGINS; a
    // reload with a session already in localStorage never called it, so a cookie that was missing,
    // expired or dropped stayed missing - and the practice's WordPress header sat above the app through
    // every reload, which is what claude-4 observed on the signed-in staff portal.
    // Runs BEFORE the network: the frame must not wait on `fetchUserData` to be right.
    syncAuthFrame(Boolean(accessToken));

    if (accessToken) {
      try {
        await fetchUserData();
      } catch (error) {
        console.error("Failed to initialize auth:", error);
        setCurrentUser(null);
      }
    } else {
      // Card 242 (B1) — NOT an error. Having no access token before you have signed in is the normal
      // state of the login screen, and this fires on every logged-out load of the most-visited surface
      // in the product. Logging it at error level is what teaches everyone - us included - that console
      // errors here are background noise, which is the habit that lets a real one go unread. Card 235's
      // whole method is reading this console.
      console.debug("No access token found. Skipping user initialization.");
    }

    setIsLoading(false);
    pendingUserInitialization.current = false;
  }, [fetchUserData]);

  useEffect(() => {
    if (organizationCheckComplete) {
      initializeUser();
    }
  }, [organizationCheckComplete, initializeUser]);

  const initiateAuth = useCallback(
    async (
      username: string,
      signInAs?: "Patient" | "RelatedPerson",
      /*
       * OPTIONAL, AND ITS ABSENCE IS THE PATH EVERY ACCOUNT HAS ALWAYS HAD. The pool has no
       * MFA, so the emailed code is not a second factor - it is the only one, and every account already
       * carries a password nothing ever asked for. Supplying one here skips the mailbox; omitting it
       * leaves the code path byte for byte as it was, which is what an account with no password set, or
       * anybody who has forgotten theirs, depends on.
       *
       * STILL `USER_AUTH`, NOT `USER_PASSWORD_AUTH`. That other flow does not forward `ClientMetadata`
       * the way this one does, so the organizationId and the DPoP thumbprint below would not reach the
       * pre-token trigger - and the token it returned would not be the token this product issues. Only
       * the PREFERRED_CHALLENGE changes.
       */
      password?: string,
    ): Promise<InitiateAuthCommandOutput> => {
      if (environment.production && password?.trim()) throw new Error(PASSWORD_SIGN_IN_OFF);
      let params: InitiateAuthCommandInput;

      // CARD 260 — establish this browser's DPoP key HERE, on the sign-in path, because this is the only
      // path allowed to create one. Never on refresh: the server refuses an unregistered key there.
      // Answers null when the browser cannot keep a key, and then the sign-in proceeds unbound.
      const dpopJkt = await dpopKeyStore.establishForSignIn();

      if (signInAs === "RelatedPerson") {
        params = {
          AuthFlow: "CUSTOM_AUTH",
          ClientId: getClientId(signInAs),
          AuthParameters: {
            USERNAME: username,
          },
          ClientMetadata: withDpopThumbprint(
            { organizationId: wpOrganization.current?.id as string },
            dpopJkt,
          ),
        };
      } else {
        // A password is only ever offered when one was typed. `trim()` rather than a truthy check,
        // because a field containing spaces is an empty field to the person looking at it, and sending
        // it would spend a rejected attempt on nothing.
        const offered = password?.trim() ? password : undefined;

        params = {
          AuthFlow: "USER_AUTH",
          ClientId: getClientId(signInAs),
          AuthParameters: {
            USERNAME: username,
            PREFERRED_CHALLENGE: offered ? "PASSWORD" : "EMAIL_OTP",
            /*
             * THE PASSWORD MUST BE SENT HERE. COGNITO'S PASSWORD FACTOR IS ONE-STEP AND THERE IS NO
             * TWO-STEP FORM OF IT.
             *
             * An earlier version of this asked for the PASSWORD challenge and withheld the password,
             * intending to answer it on `RespondToAuthChallenge` the way the emailed code is answered.
             * Cognito refuses that outright:
             *
             *     400 InvalidParameterException  "Missing required parameter PASSWORD"
             *
             * `PREFERRED_CHALLENGE: PASSWORD` is a request to mint NOW, not a request for a challenge
             * to answer later. Only EMAIL_OTP and CUSTOM_AUTH are two-step here.
             *
             * AND THE REASON THAT WAS ATTEMPTED IS A MISREADING, MEASURED AND CORRECTED. The claim was
             * that a one-step mint loses this ClientMetadata and returns a token with no custom claims.
             * Decoding a token minted exactly this way shows the opposite - `organization_roles`,
             * `organization_role_codings`, `practitioner_id`, `fhirUser` and `collaboration_member` are
             * ALL present, and the PreAuthentication trigger demonstrably reads `organizationId` from
             * this same metadata (a wrong one is refused by name).
             *
             * EXACTLY ONE CLAIM IS LOST, AND IT IS `dpop_jkt`. A password sign-in is therefore NOT
             * DPoP-bound, while the emailed-code path is. That is a real gap, it is carded, and it is
             * deliberately not hidden behind a broken sign-in: a refused password helps nobody.
             */
            ...(offered ? { PASSWORD: offered } : {}),
          },
          ClientMetadata: withDpopThumbprint(
            { organizationId: wpOrganization.current?.id as string },
            dpopJkt,
          ),
        };
      }

      return cognitoClient.send(new InitiateAuthCommand(params));
    },
    [getClientId],
  );

  /**
   * A PASSWORD SIGN-IN THAT KEEPS ITS BINDING. Separate from `initiateAuth` because it is a different
   * exchange, not a different parameter: SRP returns a challenge and the tokens are minted by the answer
   * to it, which is the only way our ClientMetadata reaches the pre-token trigger on a password path.
   *
   * The thumbprint is established HERE, on the sign-in path, for the same reason it is in `initiateAuth`
   * - this is one of the only paths allowed to create a key, and a refresh is refused an unregistered one.
   */
  const signInWithPassword = useCallback(
    async (
      username: string,
      password: string,
      signInAs?: "Patient" | "RelatedPerson",
    ): Promise<AuthenticationResultType> => {
      if (environment.production) throw new Error(PASSWORD_SIGN_IN_OFF);
      const dpopJkt = await dpopKeyStore.establishForSignIn();

      return srpPasswordSignIn({
        userPoolId: environment.cognitoUserPoolId,
        clientId: getClientId(signInAs),
        username,
        password,
        clientMetadata: withDpopThumbprint(
          { organizationId: wpOrganization.current?.id as string },
          dpopJkt,
        ),
      });
    },
    [getClientId],
  );

  const generatePassword = useCallback(() => {
    const length = 32;
    const numbers = "0123456789";
    const specialCharacters = "!@#$%^&*()_+[]{}|;:,.<>?";
    const uppercaseLetters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
    const lowercaseLetters = "abcdefghijklmnopqrstuvwxyz";

    let password = [
      numbers[Math.floor(Math.random() * numbers.length)],
      specialCharacters[Math.floor(Math.random() * specialCharacters.length)],
      uppercaseLetters[Math.floor(Math.random() * uppercaseLetters.length)],
      lowercaseLetters[Math.floor(Math.random() * lowercaseLetters.length)],
    ];

    const allCharacters =
      numbers + specialCharacters + uppercaseLetters + lowercaseLetters;
    for (let i = password.length; i < length; i++) {
      password.push(
        allCharacters[Math.floor(Math.random() * allCharacters.length)],
      );
    }

    password = password.sort(() => Math.random() - 0.5);

    return password.join("");
  }, []);

  const signUp = useCallback(
    (data: {
      email: string;
      password: string;
      firstname: string;
      lastname: string;
      phone?: string;
      dob?: string;
    }): Promise<SignUpCommandOutput> => {
      const { email, firstname, lastname, phone, dob } = data;

      const userAttributes = [
        { Name: "email", Value: email },
        { Name: "family_name", Value: lastname },
        { Name: "given_name", Value: firstname },
      ];

      // Capture phone + DOB on the Cognito user so the post-confirmation trigger can seed them onto
      // the new Patient (more identity data points => better dedup at create). Phone is stored E.164
      // (Cognito's phone_number requires it); DOB passes through as YYYY-MM-DD.
      const e164Phone = phone ? toE164(phone) : null;
      if (e164Phone) {
        userAttributes.push({ Name: "phone_number", Value: e164Phone });
      }
      if (dob) {
        userAttributes.push({ Name: "birthdate", Value: dob });
      }

      const input: SignUpCommandInput = {
        ClientId: getClientId("Patient"),
        Username: email,
        UserAttributes: userAttributes,
        ClientMetadata: {
          organizationId: wpOrganization.current?.id as string,
          resourceType: "Patient",
        },
      };

      return cognitoClient.send(new SignUpCommand(input));
    },
    [getClientId],
  );

  const confirmSignUp = useCallback(
    (username: string, code: string) => {
      const input: ConfirmSignUpCommandInput = {
        ClientId: getClientId("Patient"),
        Username: username,
        ConfirmationCode: code,
      };

      return cognitoClient.send(new ConfirmSignUpCommand(input));
    },
    [getClientId],
  );

  const resendConfirmationCode = useCallback(
    (username: string) => {
      const input: ResendConfirmationCodeCommandInput = {
        ClientId: getClientId("Patient"),
        Username: username,
      };

      return cognitoClient.send(new ResendConfirmationCodeCommand(input));
    },
    [getClientId],
  );

  const respondToAuthChallenge = useCallback(
    async (
      username: string,
      answer: string,
      challengeName: ChallengeNameType | undefined,
      session: string,
    ): Promise<RespondToAuthChallengeCommandOutput> => {
      if (environment.production && challengeName === "PASSWORD") throw new Error(PASSWORD_SIGN_IN_OFF);
      let challengeResponses: { [key: string]: string };

      if (challengeName === "CUSTOM_CHALLENGE") {
        challengeResponses = {
          USERNAME: username,
          ANSWER: answer,
        };
      } else if (challengeName === "PASSWORD") {
        // The password is ANSWERED here rather than sent on InitiateAuth, so the tokens are minted by
        // this call - the one whose ClientMetadata the pre-token trigger reads. A one-step mint returns
        // a token with none of the custom claims, and the app then signs itself out.
        challengeResponses = {
          USERNAME: username,
          PASSWORD: answer,
        };
      } else {
        challengeResponses = {
          USERNAME: username,
          EMAIL_OTP_CODE: answer,
        };
      }

      //  CARD 260 — THIS IS THE CALL THAT ISSUES THE TOKENS, so this is the ClientMetadata the pre-token
      // trigger actually receives. Both sign-in flows here are two-step (InitiateAuth returns a CHALLENGE,
      // never tokens), so a thumbprint sent only on InitiateAuth would never reach the trigger and every
      // session would come out UNBOUND - silently, because the server tolerates unbound during rollout.
      // Idempotent: the key was established at InitiateAuth and this reads it back.
      const dpopJkt = await dpopKeyStore.establishForSignIn();

      const input: RespondToAuthChallengeCommandInput = {
        ChallengeName: challengeName,
        ClientId: getClientId(loggedInAs),
        ChallengeResponses: challengeResponses,
        Session: session,
        ClientMetadata: withDpopThumbprint(
          { organizationId: wpOrganization.current?.id as string },
          dpopJkt,
        ),
      };

      return cognitoClient.send(new RespondToAuthChallengeCommand(input));
    },
    [getClientId, loggedInAs],
  );

  return {
    currentUser,
    setCurrentUser,
    takeUpAdminGrant,
    recheckOwnProfileOnce,
    userRole,
    USER_ROLES,
    practitionerRoles,
    availableWorkspaces,
    selectedPractitionerRole,
    setSelectedPractitionerRole,
    selectedWorkspace,
    setSelectedWorkspace,
    activateWorkspace,
    upsertCurrentUserPractitionerRole,
    removeCurrentUserPractitionerRole,
    selectedRelatedPatient,
    relatedPatientLoading,
    getCognitoGroup,
    isLoggedIn,
    setLoggedInAs,
    //  Card 541 — which kind of session is being held on the wrong portal, or undefined.
    crossPortalConflict,
    agencyTermsOwed,
    joinSetup,
    recheckJoinAccess,
    joinRecovery,
    isLoading,
    wpOrganization,
    currentOrganization,
    organizationCheckComplete,
    setWpOrganization,
    actingAs,
    actingAsRef,
    actingAsSessionRef,
    setActingAs,
    actingAsEnded,
    acknowledgeActingAsEnded: () => setActingAsEnded(null),
    isActingAsEntering,
    setIsActingAsEntering,
    initiateAuth,
    signInWithPassword,
    login,
    logout,
    signUp,
    confirmSignUp,
    resendConfirmationCode,
    respondToAuthChallenge,
    getValidToken,
    fetchUserInfo,
    fetchFhirResource,
    serializeIds,
    deserializeIds,
    generatePassword,
  };
};

const AuthServiceContext = createContext<
  ReturnType<typeof useAuthService> | undefined
>(undefined);

export const AuthServiceProvider = ({children,}: {
  children: Parameters<typeof AuthServiceContext.Provider>[0]["children"];
}) => {
  const authService = useAuthService();

  return (
    <AuthServiceContext.Provider value={authService}>
      {children}
    </AuthServiceContext.Provider>
  );
};

export const useAuthServiceContext = () => {
  const context = useContext(AuthServiceContext);
  if (context === undefined) {
    throw new Error(
      "useAuthServiceContext must be used within an AuthServiceProvider",
    );
  }
  return context;
};

/**
 * The same accessor, tolerant of an absent provider - for surfaces that only want to REFINE what they show
 * based on who is signed in, and must still render when they cannot find out.
 *
 *  The rule this exists to serve: **a core surface must never be breakable by a refinement.** Card 236
 * learned it once - `ClinicalNoteEditor` called the throwing scribe accessor, so a missing provider would
 * have taken down note writing entirely for an optional paid feature. Card 263 hit the same shape from the
 * other side: `EncounterDocumentation` began reading the caller's identity to decide whose clinical note
 * an encounter is, and the throwing accessor turned "we do not know who you are" into a blank screen where
 * a practitioner was documenting a visit.
 *
 * Do NOT use this for an authorization decision. Absent means UNKNOWN, and callers must choose the safe
 * reading for their own case - which is not always "deny" (see `mayWriteClinicalNote`, where refusing on
 * unknown would leave a visit nobody can document).
 */
export const useOptionalAuthServiceContext = () => useContext(AuthServiceContext);
