import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import { consentPrompt, type ConsentInstrumentId } from '../../../../../config/consentInstruments.ts';
import { BOOKING_AGREEMENT_ORDER, orgAgreementName } from '../../../../../components/OrgAgreements/orgAgreements.ts';
import { announceAgreementRecorded } from '../../../../../components/OrgAgreements/agreementRecorded.ts';
import { agreementOwner, renderedViewer, useOwnerGeneration } from '../../../../../components/OrgAgreements/agreementOwner';
import AgreementDocumentDialog from '../../../../../components/OrgAgreements/AgreementDocumentDialog.tsx';
import { answerEligibilityOf } from '../../../../../utils/proxyFormAuthority';
import { isAgreementAuthorityLost, useProxyMayAnswerAgreements } from '../../../../../hooks/useProxyMayAnswerAgreements';
import { isSaveRetired, SaveRetiredError } from '../../../../../utils/saveOperation';
import { agreementSubject } from '../../../../../components/OrgAgreements/agreementSubject.ts';
import { useAuthServiceContext } from "../../../../../services/AuthService.tsx";
import {
  useOrgAuthorizationServiceContext,
  type OrgAuthorizationAgreement,
  type OrgConsentStatusesResponse,
} from "../../../../../services/OrgAuthorizationService.tsx";
import { isPermanentDenial, relayServerFailure } from "../../../../../utils/fetchFailureMessage";

// The practice agreements, asked at the booking review step: each outstanding document gets its own
// "I agree" box and a link to read it in full, and Confirm stays off until every box is ticked. The
// answers are recorded, through the same call the portal notice uses, before anything is booked.

export type SelfBookingAuthorizationGate =
  | "checking"
  // All three are already agreed: nothing renders and the booking goes ahead as before.
  | "not-required"
  // At least one outstanding agreement is not ticked yet.
  | "unanswered"
  // Every outstanding agreement is ticked; they are recorded when the patient confirms.
  | "ready"
  // The statuses could not be read, so we cannot say none are needed.
  | "unavailable";

export type SelfBookingAuthorizationRefusalCode =
  | "authorization-unanswered"
  | "authorization-unavailable"
  | "authorization-record-failed";

export class SelfBookingAuthorizationRefusal extends Error {
  readonly code: SelfBookingAuthorizationRefusalCode;
  readonly underlying?: unknown;

  constructor(code: SelfBookingAuthorizationRefusalCode, message: string, underlying?: unknown) {
    super(message);
    this.name = "SelfBookingAuthorizationRefusal";
    this.code = code;
    this.underlying = underlying;
  }
}

export type SelfBookingAuthorizationHandle = {
  // Resolves once nothing is owed or every ticked agreement reached the server; rejects with a
  // SelfBookingAuthorizationRefusal otherwise, so the caller cannot book past a failure.
  recordAnswer: () => Promise<void>;
};

export type SelfBookingAuthorizationProps = {
  organizationName: string;
  /** The practice being booked with, when it is not the portal's own. */
  organizationId?: string;
  onGateChange?: (gate: SelfBookingAuthorizationGate) => void;
  /** Staff booking from a chart: read the agreements of this patient, never the signed-in caller. Staff
   * cannot agree for the patient, so nothing is ticked or recorded; booking waits only on a refusal. */
  subjectPatientId?: string;
};

// A whitelist, so a gate state added later cannot book by default.
export const selfBookingAuthorizationSatisfied = (gate: SelfBookingAuthorizationGate): boolean =>
  gate === "not-required" || gate === "ready";

// Read structurally, so this file does not pull in the HTTP client.
const deniedOutright = (error: unknown): boolean => {
  const status = (error as { status?: unknown } | null | undefined)?.status;
  return typeof status === "number" && isPermanentDenial(status);
};

const SUBJECT_REFUSED_MESSAGE = "This patient has declined or withdrawn an agreement with the practice, so the appointment cannot be booked until they agree again.";

const DENIED_MESSAGE = "This account cannot answer these agreements on its own behalf. Your practice can record them for you.";

// Nothing ticked or recorded.
const NONE: ReadonlySet<ConsentInstrumentId> = new Set();

const SelfBookingAuthorization = forwardRef<SelfBookingAuthorizationHandle, SelfBookingAuthorizationProps>(
  ({ organizationName, organizationId, onGateChange, subjectPatientId }, ref) => {
    const { getConsentStatuses, getAgreement, agree } = useOrgAuthorizationServiceContext();
    const { actingAs, currentUser, wpOrganization } = useAuthServiceContext();
    const subjectName = actingAs?.subjectName?.trim() || undefined;
    // Whose booking answers these are. Statuses, ticks and recorded answers are kept for their owner only, withheld the
    // moment the viewer, practice or person changes, and not restored on returning to an earlier one.
    const owner = agreementOwner(renderedViewer(currentUser), organizationId ?? wpOrganization?.current?.id, actingAs, subjectPatientId);
    const owned = useOwnerGeneration(owner);
    const [consentBy, setConsentBy] = useState<{ generation: number; value: OrgConsentStatusesResponse } | null>(null);
    const consent = consentBy?.generation === owned.generation ? consentBy.value : null;
    const [loadErrorBy, setLoadErrorBy] = useState<{ generation: number; value: { message: string; retryable: boolean } } | null>(null);
    const loadError = loadErrorBy?.generation === owned.generation ? loadErrorBy.value : null;
    // The practice this booking is for: answers started for one are never sent to another. Whether this viewer may
    // answer is published by the status read below, and read again before each answer is sent.
    const { limitation, begin, answering, readEligibility } = useProxyMayAnswerAgreements(subjectName ?? 'them', organizationId ?? '', {
      scope: [organizationId ?? '', subjectPatientId ?? ''].join('|'),
      read: (transport) => getConsentStatuses(subjectPatientId, organizationId, transport),
    });
    const [attempt, setAttempt] = useState(0);
    const [tickedBy, setTickedBy] = useState<{ generation: number; set: ReadonlySet<ConsentInstrumentId> }>({ generation: owned.generation, set: NONE });
    const ticked = tickedBy.generation === owned.generation ? tickedBy.set : NONE;
    // Agreed here already. The status read is a search that lags, so these are held locally.
    const [recordedBy, setRecordedBy] = useState<{ generation: number; set: ReadonlySet<ConsentInstrumentId> }>({ generation: owned.generation, set: NONE });
    const recorded = recordedBy.generation === owned.generation ? recordedBy.set : NONE;
    // The version the patient read, pinned when they agree; kept only for the practice and person it was read for.
    const documentsFor = [organizationId ?? '', actingAs?.subjectPatientId ?? '', subjectPatientId ?? ''].join('|');
    const documentsRef = useRef<{ key: string; read: Partial<Record<ConsentInstrumentId, OrgAuthorizationAgreement>> }>({ key: documentsFor, read: {} });
    if (documentsRef.current.key !== documentsFor) documentsRef.current = { key: documentsFor, read: {} };
    const [openInstrument, setOpenInstrument] = useState<ConsentInstrumentId | null>(null);
    // The text and any failure carry the document they were read for, so one agreement's words never
    // show under another's title - agreeing there ticks the box of the one on screen.
    const [openDocument, setOpenDocument] = useState<{ instrument: ConsentInstrumentId; document: OrgAuthorizationAgreement } | null>(null);
    const [documentError, setDocumentError] = useState<{ instrument: ConsentInstrumentId; message: string } | null>(null);
    // The read behind what is open; closing retires it, as does a change of practice, person or viewer.
    const readerRef = useRef<{ belongs: () => boolean; retire: () => void } | null>(null);

    useEffect(() => {
      let cancelled = false;
      const forGeneration = owned.current();
      setConsentBy(null);
      setLoadErrorBy(null);
      const read = readEligibility();
      (async () => {
        try {
          const statuses = await getConsentStatuses(subjectPatientId, organizationId, read.transport);
          // Only the newest read in scope is used at all; an overtaken one changes nothing on screen.
          if (cancelled || !read.publish(answerEligibilityOf(statuses))) return;
          setConsentBy({ generation: forGeneration, value: statuses });
        } catch (err) {
          if (cancelled || !read.publish({ status: 'unavailable' })) return;
          console.error("Failed to load org-authorization status for self-booking:", err);
          const denied = deniedOutright(err);
          setLoadErrorBy({ generation: forGeneration, value: denied
            ? { message: DENIED_MESSAGE, retryable: false }
            : {
              message: "We have to know which agreements are still needed before the appointment is booked, so booking is paused until this loads.",
              retryable: true,
            } });
        }
      })();
      return () => {
        cancelled = true;
      };
      // A different person acted for is a different answer: read again.
    }, [getConsentStatuses, organizationId, subjectPatientId, attempt, readEligibility, owned.current, owner]);

    const pending = useMemo(
      () => (consent
        ? BOOKING_AGREEMENT_ORDER.filter((id) => consent.instruments[id] !== 'active' && !recorded.has(id))
        : []),
      [consent, recorded],
    );

    const refusedBySubject = useMemo(
      () => !!consent && BOOKING_AGREEMENT_ORDER.some((id) => consent.instruments[id] === 'declined' || consent.instruments[id] === 'withdrawn'),
      [consent],
    );

    const gate: SelfBookingAuthorizationGate = useMemo(() => {
      if (loadError) return "unavailable";
      if (!consent) return "checking";
      if (subjectPatientId) return refusedBySubject ? "unanswered" : "not-required";
      if (consent.mayTreat) return "not-required";
      if (pending.length === 0) return recorded.size > 0 ? "not-required" : "unanswered";
      // Ticks given while answering was allowed do not make the booking ready once it no longer is.
      return pending.every((id) => ticked.has(id)) && answering === 'may' ? "ready" : "unanswered";
    }, [loadError, consent, pending, recorded, ticked, subjectPatientId, refusedBySubject, answering]);

    const onGateChangeRef = useRef(onGateChange);
    useEffect(() => {
      onGateChangeRef.current = onGateChange;
    });
    useEffect(() => {
      onGateChangeRef.current?.(gate);
    }, [gate]);

    const setTick = useCallback((instrument: ConsentInstrumentId, on: boolean) => {
      setTickedBy((current) => {
        const generation = owned.current();
        const next = new Set(current.generation === generation ? current.set : NONE);
        if (on) next.add(instrument);
        else next.delete(instrument);
        return { generation, set: next };
      });
    }, [owned.current]);

    const openAgreement = useCallback(async (instrument: ConsentInstrumentId) => {
      readerRef.current?.retire();
      const reading = begin();
      readerRef.current = reading;
      const cache = documentsRef.current;
      setOpenInstrument(instrument);
      setOpenDocument(null);
      setDocumentError(null);
      try {
        const document = await getAgreement(organizationId, instrument, reading.transport);
        if (!reading.belongs() || documentsRef.current !== cache) return;
        cache.read[instrument] = document;
        setOpenDocument({ instrument, document });
      } catch (error) {
        if (isSaveRetired(error) || !reading.belongs()) return;
        console.error('Failed to read the agreement text:', error);
        setDocumentError({ instrument, message: 'This document could not be loaded. Close this and try again in a moment.' });
      }
    }, [begin, getAgreement, organizationId]);

    const closeAgreement = useCallback(() => {
      readerRef.current?.retire();
      readerRef.current = null;
      setOpenInstrument(null);
      setOpenDocument(null);
      setDocumentError(null);
    }, []);
    // A document open for one practice or person is not left open for another.
    useEffect(() => closeAgreement, [documentsFor, closeAgreement]);

    const recordAnswer = useCallback(async () => {
      if (gate === "not-required") return;

      if (gate === "checking" || gate === "unavailable") {
        throw new SelfBookingAuthorizationRefusal(
          "authorization-unavailable",
          `We could not check ${organizationName}'s agreements, so we cannot book this appointment yet.`,
        );
      }

      if (gate === "unanswered" && subjectPatientId) {
        throw new SelfBookingAuthorizationRefusal("authorization-unanswered", SUBJECT_REFUSED_MESSAGE);
      }

      if (gate === "unanswered" && limitation && pending.length > 0) {
        throw new SelfBookingAuthorizationRefusal("authorization-unanswered", limitation);
      }

      if (gate === "unanswered") {
        throw new SelfBookingAuthorizationRefusal(
          "authorization-unanswered",
          pending.length === 0
            ? `${organizationName} cannot provide care yet, so this appointment cannot be booked. Please contact the practice.`
            : `Tick each agreement ${organizationName} needs before booking: ${pending.map(orgAgreementName).join(', ')}.`,
        );
      }

      // One at a time, and each success is kept, so a retry only sends what did not land. Access is confirmed
      // afresh before every answer, and the run stops the moment what it was started for changes.
      const operation = begin();
      const cache = documentsRef.current;
      const forGeneration = owned.current();
      const forOwner = owner;
      for (const instrument of pending) {
        try {
          const document = cache.read[instrument] ?? await getAgreement(organizationId, instrument, operation.transport);
          if (!operation.belongs() || documentsRef.current !== cache) throw new SaveRetiredError();
          cache.read[instrument] = document;
          await operation.admitSend();
          await agree({
            captureMethod: 'portal-pending',
            agreedVersion: document.version,
            instrument,
          }, organizationId, operation.transport);
          operation.admit();
          if (owned.current() !== forGeneration) throw new SaveRetiredError();
          setRecordedBy((current) => ({ generation: forGeneration, set: new Set(current.generation === forGeneration ? current.set : NONE).add(instrument) }));
          announceAgreementRecorded(instrument, forOwner);
        } catch (error) {
          if (isAgreementAuthorityLost(error)) {
            throw new SelfBookingAuthorizationRefusal("authorization-record-failed", "This appointment was not booked. Your access could not be confirmed to answer these agreements for them. Contact the practice for help.", error);
          }
          if (isSaveRetired(error)) {
            throw new SelfBookingAuthorizationRefusal(
              "authorization-record-failed",
              "This appointment was not booked. What it was being booked for changed before its agreements were answered.",
              error,
            );
          }
          console.error('Failed to record the agreement while booking:', error);
          const denied = deniedOutright(error);
          const reason = denied
            ? DENIED_MESSAGE
            : relayServerFailure(error, `Your agreement to the ${orgAgreementName(instrument)} could not be recorded. Please try again.`);
          throw new SelfBookingAuthorizationRefusal(
            "authorization-record-failed",
            `This appointment was not booked. ${reason}`,
            error,
          );
        }
      }
    }, [gate, organizationName, organizationId, pending, getAgreement, agree, subjectPatientId, limitation, begin, owned.current, owner]);

    useImperativeHandle(ref, () => ({ recordAnswer }), [recordAnswer]);

    if (gate === "not-required") {
      return null;
    }

    if (gate === "unavailable" && loadError) {
      return (
        <div
          className="self-booking-agreements self-booking-agreements--failed"
          data-testid="self-booking-authorization-unavailable"
        >
          <p className="self-booking-agreements__title">
            We could not check {organizationName}&apos;s agreements
          </p>
          <p>{loadError.message}</p>
          {loadError.retryable && (
            <button type="button" className="btn" onClick={() => setAttempt((n) => n + 1)}>
              Try again
            </button>
          )}
        </div>
      );
    }

    if (gate === "checking") {
      return (
        <p className="self-booking-agreements__checking" data-testid="self-booking-authorization-checking">
          Checking {organizationName}&apos;s agreements&hellip;
        </p>
      );
    }

    if (subjectPatientId) {
      return (
        <div className="self-booking-agreements self-booking-agreements--failed" data-testid="self-booking-authorization-refused">
          <p className="self-booking-agreements__title">This patient has declined or withdrawn an agreement with {organizationName}</p>
          <p>The appointment cannot be booked until they agree again.</p>
        </div>
      );
    }

    return (
      <div className="self-booking-agreements" data-testid="self-booking-authorization">
        <p className="self-booking-agreements__title">
          {pending.length === 0
            ? `${organizationName} cannot provide care${subjectName ? ` for ${subjectName}` : ''} yet`
            : `${organizationName} needs ${pending.length === 1 ? 'one agreement' : `${pending.length === 2 ? 'two' : 'three'} agreements`}${subjectName ? ` for ${subjectName}` : ''}`}
        </p>
        {pending.length === 0 && (
          <p>Please contact the practice before booking.</p>
        )}
        {limitation && pending.length > 0 && (
          <p data-testid="self-booking-authorization-limitation">{limitation}</p>
        )}
        {pending.map((instrument) => (
          <div key={instrument} className="self-booking-agreements__option">
            {limitation ? <span>{orgAgreementName(instrument)}</span> : <>
            <input
              type="checkbox"
              id={`self-booking-agree-${instrument}`}
              data-testid={`self-booking-agree-${instrument}`}
              checked={ticked.has(instrument)}
              onChange={(event) => setTick(instrument, event.target.checked)}
            />
            <label htmlFor={`self-booking-agree-${instrument}`}>{consentPrompt(instrument)}</label>
            </>}
            <button
              type="button"
              className="self-booking-agreements__read"
              data-testid={`self-booking-read-${instrument}`}
              aria-label={`Read the ${orgAgreementName(instrument)}`}
              onClick={() => void openAgreement(instrument)}
            >
              Read it
            </button>
          </div>
        ))}

        {openInstrument && (
          <AgreementDocumentDialog
            open
            instrument={openInstrument}
            organizationName={organizationName}
            text={openDocument?.instrument === openInstrument ? openDocument.document.text ?? null : null}
            version={openDocument?.instrument === openInstrument ? openDocument.document.version : undefined}
            loadError={documentError?.instrument === openInstrument ? documentError.message : null}
            // Agreeing in the document ticks its box; it is recorded with the others on Confirm.
            onAgree={() => {
              setTick(openInstrument, true);
              closeAgreement();
            }}
            onClose={closeAgreement}
            subject={agreementSubject(actingAs, currentUser)}
            limitation={limitation}
          />
        )}
      </div>
    );
  },
);

SelfBookingAuthorization.displayName = "SelfBookingAuthorization";

export default SelfBookingAuthorization;
