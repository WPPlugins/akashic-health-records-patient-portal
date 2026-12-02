import { SelectControl } from "../../../components/ui/select-control";
import { Spinner } from "../../../components/ui/spinner";
import { DismissibleAlert } from '../../../components/ui/dismissible-alert';
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { formatPhoneNumber, writtenPhoneValue } from '../../../utils/phoneNumber';
import { DESK_TASK_STATUS_UNCONFIRMED, isDeskTaskStatusUnconfirmed } from '../../../utils/deskDiagnosticTasks';
import { CancelledAppointmentNotice } from '../../../components/appointments/CancelledAppointmentNotice';
import {
    Appointment,
    AppointmentParticipant,
    Bundle,
    CodeableConcept,
    Location,
    Patient,
    Practitioner,
    PractitionerRole,
    Questionnaire,
    Reference,
    Schedule,
    Slot,
    Task
} from 'fhir/r4';
import {
    CircleAlert,
    CircleCheck,
    CircleX,
    ClipboardList,
    FileText,
    LockKeyhole,
    Pencil,
    Trash2,
    X,
} from 'lucide-react';
import { getScheduleSlotIncrement, slotStartTimes, windowEndOnDay } from '../../../config/scheduleSlotIncrement';
import { slotReadWindow } from '../../../utils/booking/slotReadWindow';
import { visitReasonMissing, visitReasonToSave } from '../../../utils/booking/visitReasonToSave';
import { deskBusyRanges, nextSendStanding, pickedTimeStanding, readBusyTimes, type SendStanding } from '../../../utils/booking/busyTimes';
import { useHeldSlotBroadcast } from './useHeldSlotBroadcast';
import { toast } from 'sonner';
import {
    CustomTaskAssignmentModal,
    QuestionnaireTaskAssignmentModal,
} from '../../../components';
import { formatCustomTaskAppointmentDisplay, type AppointmentClock } from '../../../components/CustomTaskAssignmentModal/CustomTaskAssignmentModal.tsx';
import type { CustomTaskAssignmentDraft } from '../../../components/CustomTaskAssignmentModal/CustomTaskAssignmentModal.tsx';
import type { TaskPriority } from '../../../components/TaskPrioritySelect/TaskPrioritySelect';
import {
    AlertDialog,
    AlertDialogAction,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
} from '../../../components/ui/alert-dialog.tsx';
import { Button } from '../../../components/ui/button.tsx';
import {
    Select,
    SelectContent,
    SelectGroup,
    SelectItem,
    SelectLabel,
    SelectTrigger,
    SelectValue,
} from '../../../components/ui/select.tsx';
import {
    AKASHIC_TASK_APPOINTMENT_EXTENSION,
    AKASHIC_TASK_DUE_MODE_EXTENSION,
    AKASHIC_TASK_RECURRENCE_FREQUENCY_EXTENSION,
    getAkashicTaskKind,
    taskDueModePinsAnAppointment,
    getCustomTaskDueDisplay,
    getCustomTaskDueMode,
    getCustomTaskRecurrenceFrequency,
    getTaskAppointmentId,
    type PatientSearchBundle,
    useAppointmentServiceContext,
    useFhirServiceContext,
    usePatientServiceContext,
    usePractitionerRoleServiceContext,
    usePractitionerServiceContext,
    useScheduleServiceContext,
    useTaskServiceContext,
} from '../../../services';
import {
    useFhirHealthcareServices,
    useFhirLocations,
    useFhirPractitionerRoleBroadcast,
    useFhirPractitioners,
    useFhirScheduleBroadcast,
    useFhirSchedules,
} from '../../../hooks';
import { useAuthServiceContext } from '../../../services/AuthService';
import { useStaffPermissionServiceContext } from '../../../services/StaffPermissionService';
import { NoVisitServicesNotice } from './NoVisitServicesNotice';
import { canBeBookedAsClinician } from '../../../utils/booking/clinicianSeatGate';
import { fixGuidance } from '../../../utils/booking/blockerFixOwner';
import { useSeatStanding } from '../../../utils/seatStanding';
import {
    frontDeskRelaxations,
    serviceIsOfferedByNobody,
    serviceOfferedByNobodyText,
    frontDeskRemedyText,
    type FrontDeskSelection,
} from '../../../utils/booking/frontDeskRelaxations';
import { useBookingMatchService } from '../../../services/BookingMatchService';
import {
    mapPractitionerRankings,
    qualifiesForRecommendation,
    type ApiPractitionerRanking,
    type BookablePractitioner,
    type PractitionerRecommendation,
} from '../../../utils/booking/matchPractitionerSuggestions';
import {
    buildBookablePractitioners,
    type BookablePractitionerCandidate,
} from '../../../utils/booking/bookablePractitioners';
import PractitionerRecommendationCallout from '../PatientsPage/PatientPage/PatientBookAppointment/PractitionerRecommendationCallout';
import {
    mapSuggestionsToBookableServices,
    type BookableSuggestion,
} from '../../../utils/booking/matchServiceSuggestions';
import { SUGGESTION_CONFIDENCE_FLOOR } from '../../../config/suggestionFloor';
import { referralsClosedByBooking, type ReferralAboutToClose } from '../../../utils/referralsClosedByBooking';
import { useReferralWorkbenchService } from '../../../services/ReferralWorkbenchService';
import { getOrganizationPolicyFlags } from '../../../services/OrganizationService';
import { CONSENT_INSTRUMENTS, RECORDS_INSTRUMENT } from '../../../config/consentInstruments.ts';
import { bookingAuthorizationNotice } from './bookingAuthorizationNotice.ts';
import {
    resolveAppointmentDurationMinutes,
    DURATION_QUICK_PICK_MINUTES,
    formatDurationLabel,
} from '../../../config/appointmentDuration';
import { formatFhirHumanName } from '../../../utils/fhirHumanName.tsx';
import { patientHasLogin } from '../../../utils/cognitoIdentity.ts';
import { formatPreferredAvailability } from '../../../utils/appointmentAvailabilityPreference';
import { isAppointmentPlacement } from '../../../utils/appointmentPlacement';
import {
    applyReceptionistAppointmentStatus,
    arrivalDayUnavailableReason,
    careUnavailableReason,
    getReceptionistAppointmentStatus,
    RECEPTIONIST_APPOINTMENT_STATUS_OPTIONS,
} from './receptionistAppointmentStatus.ts';
import type { ReceptionistAppointmentStatus } from './receptionistAppointmentStatus.ts';
import { useTreatmentAgreements } from './useTreatmentAgreements';
import { appointmentPatientId } from '../../../utils/appointmentParticipants';
import { getScheduleBookingFlags } from '../../../services/ScheduleService.tsx';
import { getPractitionerRoleOrganizationCodings, getPractitionerRoleVisitDisplay, isBookableServiceRole } from '../../../utils/staffRoleCatalog';
import { onlySites, onlyVirtual } from '../../../utils/roomLocation';
import { isOrgWideRole } from '../../../utils/locationAssignments';
import {
    resolveBookingTimeZone,
    calendarDateInZone,
    intervalEndDate,
    viewerTimeZone,
    wallClockInZone,
    zonedWallClockToInstant,
} from '../../../utils/practiceTimezone';

/** Why a booking cannot be made at a location without a time zone, and what to correct. */
const NO_LOCATION_CLOCK =
    'This practice has no time zone set for that location, so we cannot tell what time to book. Set one on the location in Organization settings, then book.';
import { firstPhysicalSite, scheduleSiteFor } from '../../../utils/booking/physicalSite';
import { scheduleHasEnded } from '../../../utils/scheduleExpiry';
import { blockServesLocation } from '../../../utils/scheduleTelehealth';
import { offerableLocationOptions } from '../../../utils/scheduleTelehealth';
import { resolveServiceTelehealthEligible } from '../../../config/serviceTelehealthEligible';
import {
    blockIsVideoOnly,
    VIDEO_ONLY_PRACTICE_DISABLED,
    VIDEO_ONLY_SERVICE_INELIGIBLE,
} from '../../../utils/booking/videoOnlyBlock';
import { bookingServiceGateSatisfied } from '../../../utils/booking/serviceFirstBooking';
import { monthAvailability, dateUnavailableReason } from '../../../utils/booking/bookingDateAvailability';
import {
    schedulesForPractitioner, unionAvailability, scheduleCoveringDate, blocksAtChosenSite,
    blocksOfChosenKind, blocksCoveringDate,
} from '../../../utils/booking/practitionerScheduleUnion';
import {
    useOrgAuthorizationServiceContext,
    type OrgAuthorizationStatusValue,
    type OrgConsentStatusesResponse,
} from '../../../services/OrgAuthorizationService.tsx';
/* `RecordAuthorizationDialog` is deliberately NOT imported here any more. Attestation belongs at
   check-in, with the patient standing there - see the note at the agreements notice below. */
import {
    deskBookingLocation,
    deskScheduleLocationRefs as getScheduleLocationRefs,
    deskVisitSiteChoice,
    deskVisitSiteOptions,
    replaceDeskVisitLocation,
    siteForChosenBlock,
    siteForWhere,
} from '../../../utils/booking/deskVisitSite';
import { describeSelectionForIntent, type BookingIntentConflict } from '../../../utils/booking/bookingIntentConflict';
import { statedModality } from '../../../utils/booking/statedModality';
import { resolveOrgAppointmentPolicy } from '../../../config/appointmentPolicy';
import { appointmentTypes } from '../../../config/appointmentTypes';
import { relayServerFailure } from '../../../utils/fetchFailureMessage';
import { treatmentAgreementRefusal } from '../../../utils/treatmentAgreementRefusal';
import { distinguishDuplicateOptions } from '../../../utils/booking/distinguishDuplicateOptions';
import { formatDate, formatDateRange } from '../../../utils/dateUtils';
import { serviceLocationSummary } from '../../../utils/booking/serviceLocationSummary';
import { getTaskDocumentRequest, withDocumentRequestExtension } from '../../../utils/documentRequestTask';
import { useOpenVisitPatient } from '../ClinicianOverviewPage/useOpenVisitPatient';
import SelectedPatientSummary from './SelectedPatientSummary';
import { bookingPatientSeed } from './bookingPatientSeed';
import { useKeyedRead } from '../../../hooks/useKeyedRead';
import ReceptionistRegisterPatientDialog from './ReceptionistRegisterPatientDialog.tsx';
import { patientSearchResultLine } from './patientSearchResult';
import './ReceptionistBookAppointment.css';
import { bookedServiceLabel, deskSelectableServices, inactiveSelectionRefusal, serviceFieldsToSave, visitServiceIdFor } from '../../../utils/appointmentVisitService';
import { withSelectedServiceRef } from '../../../utils/booking/selectedServiceRef';
import { customTaskTitle } from '../../../utils/appointmentTasks';
import { taskName } from '../../../utils/taskName';
import { applyCustomTaskEdit } from '../../../utils/customTaskEdit';
import { appointmentFollowUpLines, visitEncounterLineOf } from '../../../utils/appointmentVersion';
import type { SaveOperation } from '../../../utils/saveOperation';
import { isRecordChanged } from '../../../utils/recordChanged';
import { isSaveRetired, useSaveScope, type SaveTransport } from '../../../utils/saveOperation';
import { bookNewAppointment } from '../../../utils/booking/bookNewAppointment';
import { HttpError } from '../../../services/HttpService';
import { newerAppointment, useAppointmentEditBasis } from '../../../hooks/useAppointmentEditBasis';
import type { StaleReason } from '../../../hooks/useEditBaseline';
import { StaleRecordNotice } from '../../../components/StaleRecordNotice/StaleRecordNotice';
import { rescheduleAppointment, RescheduleUnconfirmed } from '../../../utils/booking/rescheduleAppointment';
import {
    BookingRetiredError,
    CheckingYourBooking,
    isBookingRetired,
    isBookingUnconfirmed,
    useBookingOperation,
} from '../../../components/booking/CheckingYourBooking';
import { BookingStorageUnavailableError, type BookingOperationEntry } from '../../../utils/booking/bookingOperation';

interface ReceptionistBookAppointmentProps {
    appointment?: Appointment;
    initialSchedule?: Schedule;
    /**
 * A time range to start from on a NEW booking - the staff calendar's drag-select supplies the
 * practitioner's schedule plus the exact slot the user dragged, and losing that would make booking
 * from the calendar pointless. ISO instants. Seeded ONCE and never re-applied, so it is a starting
 * point rather than something that fights the user.
 */
    initialStart?: string;
    initialEnd?: string;
    /**
 * The patient whose chart the booking was opened from. A chart is an explicit choice, so it starts
 * picked (deck practitioner#s-appointments "Booking") and the pencil still changes it.
 */
    initialPatient?: Patient;
    assignedTasks?: Task[];
    assignedTasksLoading?: boolean;
    assignedTasksError?: string;
    /** The clock used for the booking and the schedule the new slot was saved on, when known. */
    onAppointmentCreated?: (appointment: Appointment, practiceZone?: string, savedOn?: Schedule) => void;
    /** Also given the schedule block the visit was saved on, so the next Edit opens on that block. */
    onAppointmentUpdated?: (appointment: Appointment, savedOn?: Schedule) => void;
    onAppointmentSaved?: (appointment: Appointment, previousStart?: string) => void;
    onTasksChanged?: () => void;
    onBooked?: () => void;
    onUpdated?: () => void;
    onSuccess?: (message: string) => void;
}


const formatDateOnly = (date: Date | null) =>
    date
        ? `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
        : '';

const addMonths = (date: Date, months: number) => {
    const nextDate = new Date(date);
    nextDate.setMonth(nextDate.getMonth() + months);
    return nextDate;
};

const getMonthKey = (date: Date) =>
    `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;

const getMonthLabel = (date: Date) =>
    date.toLocaleDateString('en-US', {
        month: 'long',
        year: 'numeric',
    });

const getStartOfMonth = (date: Date) => new Date(date.getFullYear(), date.getMonth(), 1);

// Radix <SelectItem> throws on an empty-string value, so the "All..." option uses this sentinel
// (mapped back to '' - the no-filter state - in the change handlers).
const ALL_FILTER_VALUE = '__all__';

const getReferenceIdFromString = (reference?: string) => {
    if (!reference) {
        return undefined;
    }

    const [, id] = reference.split('/');

    return id || reference;
};

// Slot choices and the selected answer name the practice's clock.
const formatTimeForDisplay = (time24: string, zoneLabel?: string | null) => {
    const [hours, minutes] = time24.split(':').map(Number);
    const period = hours >= 12 ? 'PM' : 'AM';
    const displayHours = hours % 12 || 12;

    return `${displayHours}:${minutes.toString().padStart(2, '0')} ${period}${zoneLabel ? ` ${zoneLabel}` : ''}`;
};

const getEndTime = (startTime: string, durationMinutes: number = 30) => {
    const [hours, minutes] = startTime.split(':').map(Number);
    const startDate = new Date();
    startDate.setHours(hours, minutes, 0, 0);
    startDate.setMinutes(startDate.getMinutes() + durationMinutes);

    return `${startDate.getHours().toString().padStart(2, '0')}:${startDate
        .getMinutes()
        .toString()
        .padStart(2, '0')}`;
};

const formatAppointmentDateInput = (value?: string) => {
    if (!value) {
        return '';
    }

    const date = new Date(value);

    return Number.isNaN(date.getTime()) ? '' : formatDateOnly(date);
};

const formatAppointmentTimeInput = (value?: string) => {
    if (!value) {
        return '';
    }

    const date = new Date(value);

    if (Number.isNaN(date.getTime())) {
        return '';
    }

    return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
};

const getAppointmentParticipantReference = (
    appointment: Appointment,
    resourceTypes: string[],
) => appointment.participant?.find((participant) =>
    resourceTypes.some((resourceType) =>
        participant.actor?.reference?.startsWith(`${resourceType}/`),
    ),
)?.actor;

const getAppointmentTypeValue = (appointment?: Appointment) =>
    appointment?.appointmentType?.coding?.find((coding) => coding.code?.trim())?.code?.trim() ||
    appointment?.appointmentType?.text?.trim() ||
    '';

const getAppointmentTypeDisplay = (appointment?: Appointment) =>
    appointment?.appointmentType?.text?.trim() ||
    appointment?.appointmentType?.coding?.find((coding) => coding.display?.trim())?.display?.trim() ||
    getAppointmentTypeValue(appointment);

const getAppointmentSlotId = (appointment?: Appointment) => {
    const slotReference = appointment?.slot?.find((slot) => slot.reference?.startsWith('Slot/'))?.reference;

    return getReferenceIdFromString(slotReference);
};

// The empty choice is the menu's prompt, so it says what can be picked rather than repeating the label.
export const BOOKING_TASK_CHOICES = [
    { label: 'Add a questionnaire or custom task', value: '' },
    { label: 'Questionnaire', value: 'questionnaire' },
    { label: 'Custom task', value: 'custom' },
];

const getErrorMessage = (error: unknown) =>
    relayServerFailure(error, 'Please try again.');

export const getPatientSecondaryText = (patient: Patient) => {
    const phone = writtenPhoneValue(patient.telecom?.find((contact) => contact.system === 'phone'));
    const email = patient.telecom?.find((contact) => contact.system === 'email')?.value;

    return [
        patient.birthDate ? `DOB: ${formatDate(patient.birthDate)}` : undefined,
        phone ? formatPhoneNumber(phone) : undefined,
        email,
    ]
        .filter(Boolean)
        .join(' • ') || 'No contact details on file';
};

export const bookingUnavailableDateLabel = (reason: ReturnType<typeof dateUnavailableReason>, serviceId?: string): string => {
    if (reason === 'day-over') return 'no times left today';
    return serviceId ? 'unavailable for this service' : 'not working';
};

export const bookingMonthDates = (selectedMonth: string, now: Date, zone: string | null) => {
    const [year, month] = selectedMonth.split('-').map(Number);
    const today = new Date(`${calendarDateInZone(now, zone ?? viewerTimeZone())}T12:00:00`);
    today.setHours(0, 0, 0, 0);
    const monthStart = new Date(year, month - 1, 1);
    const monthEnd = new Date(year, month, 0);
    const startDate = monthStart.getFullYear() === today.getFullYear() && monthStart.getMonth() === today.getMonth() ? today : monthStart;
    return Array.from({ length: Math.max(0, monthEnd.getDate() - startDate.getDate() + 1) }, (_, index) => {
        const date = new Date(startDate);
        date.setDate(startDate.getDate() + index);
        return { value: formatDateOnly(date), label: date.toLocaleDateString('en-US', { weekday: 'short' }), day: date.getDate().toString() };
    });
};

type AvailabilityEvent = {
    start: string | Date;
    end: string | Date;
};

const isTimeSlotAvailable = (
    slotTime: string,
    dateStr: string,
    availabilityEvents: AvailabilityEvent[],
    durationMinutes: number = 30,
    timeZone?: string | null,
) => {
    if (!dateStr || availabilityEvents.length === 0) {
        return false;
    }

    const now = new Date();
    const slotDateTime = timeZone
        ? zonedWallClockToInstant(dateStr, slotTime, timeZone)
        : new Date(`${dateStr}T${slotTime}:00`);
    const slotEndDateTime = new Date(slotDateTime.getTime() + durationMinutes * 60000);

    // The whole appointment [start, start+duration) must fit inside a single available window.
    return availabilityEvents.some((event) => {
        const eventStart = new Date(event.start);
        const eventEnd = new Date(event.end);

        return slotDateTime >= eventStart && slotEndDateTime <= eventEnd && slotDateTime >= now;
    });
};

type PractitionerWithRoleShell = {
    practitioner: Practitioner;
    roles: PractitionerRole[];
};

type PreparedQuestionnaireTask = {
    id: string;
    kind: 'questionnaire';
    questionnaire: Questionnaire;
    priority: TaskPriority;
};

type PreparedCustomTask = {
    id: string;
    kind: 'custom';
    taskInput: CustomTaskAssignmentDraft;
};

type PreparedTask = PreparedQuestionnaireTask | PreparedCustomTask;
type ActivePrepForm = 'questionnaire' | 'custom' | null;
type ExistingTaskDisplayStatus = 'complete' | 'unable' | 'incomplete' | 'unconfirmed';

const getQuestionnaireIdFromTask = (task: Task): string | undefined => {
    const reference = task.focus?.reference;

    return reference?.startsWith('Questionnaire/')
        ? getReferenceIdFromString(reference)
        : undefined;
};

const getExistingTaskTitle = (task: Task): string => {
    const kind = getAkashicTaskKind(task);
    const title = customTaskTitle(task);
    if (title) return title;

    if (kind === 'questionnaire') {
        return task.focus?.display?.trim() ||
            task.description?.replace(/^Complete questionnaire:\s*/i, '').trim() ||
            'Questionnaire';
    }

    return task.description?.trim() || task.code?.text?.trim() || 'Assigned task';
};

const getExistingTaskTypeLabel = (task: Task): string => {
    const kind = getAkashicTaskKind(task);

    if (kind === 'questionnaire') {
        return 'Questionnaire';
    }

    if (kind === 'custom') {
        return 'Custom task';
    }

    return 'Task';
};

const getExistingTaskDisplayStatus = (task: Task): ExistingTaskDisplayStatus => {
    if (isDeskTaskStatusUnconfirmed(task)) return 'unconfirmed';
    if (task.status === 'completed') {
        return 'complete';
    }

    if (task.status === 'failed') {
        return 'unable';
    }

    return 'incomplete';
};

const getExistingTaskStatusLabel = (task: Task): string => {
    if (isDeskTaskStatusUnconfirmed(task)) return DESK_TASK_STATUS_UNCONFIRMED;
    if (task.status === 'completed') {
        return 'Complete';
    }

    if (task.status === 'failed') {
        return 'Unable to complete';
    }

    if (task.status === 'in-progress') {
        return 'In progress';
    }

    if (task.status === 'on-hold') {
        return 'On hold';
    }

    if (task.status === 'cancelled') {
        return 'Cancelled';
    }

    return 'Incomplete';
};

const formatTaskDateForInput = (value?: string): string | undefined => {
    if (!value) {
        return undefined;
    }

    if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
        return value;
    }

    const date = new Date(value);

    return Number.isNaN(date.getTime()) ? undefined : formatDateOnly(date);
};

const getExistingCustomTaskDraft = (
    task: Task,
    appointment?: Appointment,
    clock?: AppointmentClock,
): CustomTaskAssignmentDraft => {
    const dueMode = getCustomTaskDueMode(task);
    const appointmentId = getTaskAppointmentId(task);
    const taskAppointment = appointment?.id && appointment.id === appointmentId
        ? appointment
        : undefined;

    return {
        title: taskName(task),
        instructions: task.description?.trim() || '',
        dueMode,
        dueDate:
            dueMode === 'date' || dueMode === 'recurring'
                ? formatTaskDateForInput(task.restriction?.period?.end)
                : undefined,
        recurrenceFrequency: getCustomTaskRecurrenceFrequency(task),
        appointment: taskAppointment,
        appointmentSource:
            dueMode === 'this-appointment'
                ? 'current'
                : taskAppointment
                    ? 'existing'
                    : undefined,
        appointmentDisplay: taskAppointment
            ? formatCustomTaskAppointmentDisplay(taskAppointment, clock)
            : undefined,
        documentRequest: getTaskDocumentRequest(task)?.label,
        priority: task.priority,
    };
};

const getExistingTaskDueSummary = (
    task: Task,
    appointment?: Appointment,
): string => {
    if (getAkashicTaskKind(task) !== 'custom') {
        return 'Due at this appointment';
    }

    const dueMode = getCustomTaskDueMode(task);
    const resolvedAppointment =
        dueMode === 'this-appointment' ||
        dueMode === 'next-appointment' ||
        dueMode === 'specific-appointment'
            ? appointment
            : undefined;

    return getCustomTaskDueDisplay(task, resolvedAppointment);
};

const getQuestionnaireLabel = (questionnaire: Questionnaire): string =>
    questionnaire.title?.trim() ||
    questionnaire.name?.trim() ||
    'Untitled questionnaire';

const formatTaskDate = (value?: string): string => {
    if (!value) {
        return '';
    }

    const isDateOnly = /^\d{4}-\d{2}-\d{2}$/.test(value);
    const date = isDateOnly
        ? (() => {
            const [year, month, day] = value.split('-').map(Number);
            return new Date(year, month - 1, day);
        })()
        : new Date(value);

    if (Number.isNaN(date.getTime())) {
        return value;
    }

    return date.toLocaleDateString('en-US', {
        weekday: 'short',
        month: 'short',
        day: 'numeric',
        year: 'numeric',
    });
};

const recurrenceLabels: Record<NonNullable<CustomTaskAssignmentDraft['recurrenceFrequency']>, string> = {
    daily: 'Daily',
    weekly: 'Weekly',
    monthly: 'Monthly',
    annually: 'Annually',
};

const getPreparedCustomTaskDueSummary = (taskInput: CustomTaskAssignmentDraft): string => {
    if (taskInput.dueMode === 'recurring') {
        const frequency = taskInput.recurrenceFrequency
            ? recurrenceLabels[taskInput.recurrenceFrequency]
            : 'Recurring';

        return taskInput.dueDate
            ? `${frequency} starting ${formatTaskDate(taskInput.dueDate)}`
            : frequency;
    }

    if (taskInput.dueMode === 'date') {
        return taskInput.dueDate
            ? `Due ${formatTaskDate(taskInput.dueDate)}`
            : 'Due date not set';
    }

    if (taskInput.dueMode === 'this-appointment') {
        return taskInput.appointmentDisplay
            ? `This appointment · ${taskInput.appointmentDisplay}`
            : 'Due at this appointment';
    }

    if (taskInput.dueMode === 'specific-appointment') {
        return taskInput.appointmentDisplay
            ? `Specific appointment · ${taskInput.appointmentDisplay}`
            : 'Specific appointment not selected';
    }

    if (taskInput.dueMode === 'next-appointment') {
        if (!taskInput.appointmentDisplay) {
            return 'Soonest upcoming appointment · Not scheduled yet';
        }

        return `Soonest upcoming appointment · ${taskInput.appointmentDisplay}${
            taskInput.appointmentSource === 'current' ? ' (this appointment)' : ''
        }`;
    }

    return 'Due date not set';
};

/**
 * The two blocks a practitioner can hold at ONE site read identically once the location has been
 * used up, so the list decides what to add rather than this function - only the rows that collide
 * need it, and only the list can see a collision.
 */
const getSchedulePractitionerDisplay = (
    schedule: Schedule,
    practitionersList: PractitionerWithRoleShell[],
    extractReferenceType: (reference?: Reference) => string | undefined,
    locationsList: Location[] = [],
) => {
    const practitionerActor = schedule.actor?.find((actor) => extractReferenceType(actor) === 'Practitioner');
    const roleActor = schedule.actor?.find((actor) => extractReferenceType(actor) === 'PractitionerRole');
    const roleId = getReferenceIdFromString(roleActor?.reference);
    const practitionerWithRole = practitionersList.find((item) =>
        item.roles.some((role) => role.id === roleId),
    );

    // Resolve the practitioner's name live from the loaded practitioner record; only fall back to the
    // denormalized actor/role display when no live name is available. Preferring the stored display
    // leaves the selector showing a stale name after a practitioner is renamed.
    const name = formatFhirHumanName(practitionerWithRole?.practitioner.name, {
        emptyText:
            practitionerActor?.display?.trim() ||
            roleActor?.display ||
            'Unknown Practitioner',
    });

    // A practitioner working at multiple locations has one Schedule per location, which otherwise
    // renders as identical rows in the "Available Practitioners" selector - disambiguate with the
    // schedule's location (falling back to the role's location for pre-migration schedules).
    const role = practitionerWithRole?.roles.find((item) => item.id === roleId);
    const locationRef = getScheduleLocationRefs(schedule, role)[0];
    let locationName = locationRef?.display?.trim();
    if (!locationName && locationRef?.reference) {
        const locId = getReferenceIdFromString(locationRef.reference);
        locationName = locationsList.find((loc) => loc.id === locId)?.name?.trim();
    }

    return `${name} — ${locationName || 'All locations'}`;
};

const EditableReceptionistBookAppointment = ({
    appointment: shownAppointment,
    initialSchedule,
    initialStart,
    initialEnd,
    initialPatient,
    assignedTasks = [],
    assignedTasksLoading = false,
    assignedTasksError,
    onAppointmentCreated,
    onAppointmentUpdated,
    onAppointmentSaved,
    onTasksChanged,
    onBooked,
    onUpdated,
    onSuccess,
}: ReceptionistBookAppointmentProps) => {
    // A reloaded appointment, read by id; an older copy shown later never replaces it.
    const [reopened, setReopened] = useState<Appointment | undefined>();
    const appointment = newerAppointment(reopened, shownAppointment);
    const {
        fetchPatient,
        searchPatients,
    } = usePatientServiceContext();
    const openVisitPatient = useOpenVisitPatient();
    const { transformFromFhirPractitionerRole } = usePractitionerRoleServiceContext();
    const { practitionersList } = usePractitionerServiceContext();
    const {
        schedulesList,
        fetchSlots,
        fetchHeldTimes,
        createSlot,
        releaseBookingHold,
        transformToFhirSlot,
        getScheduleAvailabilityEvents,
    } = useScheduleServiceContext();
    const {
        unpackBundle,
        filterAndUnpackBundle,
        extractReferenceType,
        extractReferenceId,
        createReferenceObject,
    } = useFhirServiceContext();
    const { createAppointment, updateAppointment, fetchAppointment } = useAppointmentServiceContext();
    // - renamed on destructure because this file already has a `getStatus`-shaped vocabulary for
    // appointments, and two "status" readers one line apart is how the wrong one gets called.
    const { getConsentStatuses } = useOrgAuthorizationServiceContext();
    const {
        createCustomTask,
        createQuestionnaireTask,
        updateTask,
        deleteTask,
    } = useTaskServiceContext();

    const isEditMode = Boolean(appointment?.id);
    const fieldIdBase = useId();
    const fieldId = (name: string) => `${fieldIdBase}-${name}`;
    const patientFieldId = fieldId('patient');
    const patientResultsId = fieldId('patient-results');
    const reasonFieldId = fieldId('reason');
    const typeFieldId = fieldId('type');
    const serviceFieldId = fieldId('service');
    const locationFilterFieldId = fieldId('location-filter');
    const visitSiteFieldId = fieldId('visit-site');
    const roleFilterFieldId = fieldId('role-filter');
    const practitionerFieldId = fieldId('practitioner');
    const videoGuidanceId = fieldId('video-guidance');
    const statusFieldId = fieldId('status');
    const requestIsPending = Boolean(appointment && getReceptionistAppointmentStatus(appointment) === 'pending');
    const descriptionFieldId = fieldId('description');
    const monthFieldId = fieldId('month');
    const dateFieldId = fieldId('date');
    const durationFieldId = fieldId('duration');
    const timeFieldId = fieldId('time');
    const [registerOpen, setRegisterOpen] = useState(false);
    /**
     * PLACING IS NOT EDITING, AND THE DIALOG HAS TO SAY WHICH ONE THIS IS.
     *
     * A time-window request reaches the desk carrying a reason and the patient's general availability
     * and no practitioner at all, because deciding who they see is the practice's half of that mode.
     * The details dialog already calls the action `Place appointment`; this form called itself
     * `Edit Appointment` and offered `Save Changes`, so one item wore two words a click apart.
     */
    const isPlacement = useMemo(() => isAppointmentPlacement(appointment), [appointment]);
    /** The only instruction the patient gave. It must stay on screen while the desk chooses for them. */
    const statedAvailability = useMemo(
        () => formatPreferredAvailability(appointment),
        [appointment],
    );

    // All three agreements in one round trip, read for the SUBJECT patient and never the signed-in caller.
    const readSubjectConsent = useCallback(async (patientId: string) => {
        try {
            return await getConsentStatuses(patientId);
        } catch (error) {
            // Fails closed: "we could not find out" must never read as "yes", and the banner says the check failed.
            console.error('Failed to read the clinical-authorization status for the patient being booked:', error);
            throw error;
        }
    }, [getConsentStatuses]);


    const [patientSearch, setPatientSearch] = useState('');
    const [isPatientSearchOpen, setIsPatientSearchOpen] = useState(false);
    const [activePatientIndex, setActivePatientIndex] = useState(-1);
    const patientSearchBlurTimer = useRef<number>();
    const cancelPatientSearchBlur = useCallback(() => {
        window.clearTimeout(patientSearchBlurTimer.current);
        patientSearchBlurTimer.current = undefined;
    }, []);
    useEffect(() => cancelPatientSearchBlur, [cancelPatientSearchBlur]);
    // The box as last settled; the search runs for this term, never for each keystroke.
    const [patientSearchTerm, setPatientSearchTerm] = useState('');
    const [selectedPatient, setSelectedPatient] = useState<Patient | null>(null);

    // - THE CLINICAL AUTHORIZATION FOR THE PATIENT BEING BOOKED
    //
    // MEASURED, not inferred: this file contained ZERO occurrences of `authoriz`, `consent` or `attest`.
    // The patient self-booking flow asks; this one - a separate, parallel implementation, and the one a
    // practice actually lives in because the front desk books most appointments - never asked at all.
    //
    // AND THE FAILURE LANDS ON SOMEONE ELSE, LATER. The appointment exists; the practitioner discovers
    // at the visit that they cannot open the clinical record. That is the exact report this whole
    // programme started from - a refusal surfacing to a clinician for a reason nobody put in front of the
    // patient.
    //
    // READ FOR THE SUBJECT PATIENT, NEVER THE CALLER. `getStatus(patientId)` sends `?patient=`, which the
    // server answers for that patient after checking they are affiliated with this organization. Reading
    // it for the signed-in receptionist would gate on the RECEPTIONIST's own record - wrong in both
    // directions at once: it would block every booking for a staff member who has no authorization of their
    // own, and wave through every patient once one staff member had one.
    // THE WHOLE PICTURE, BESIDE THE ONE STATUS THE GATE READS: the gate and its refusal sentences stay
    // keyed on the HIPAA Authorization while the notice is keyed on all three.
    // Keyed on the patient id: another patient's answer reads as pending here, never as theirs.
    const [subjectReadAttempt, setSubjectReadAttempt] = useState(0);
    const subjectRead = useKeyedRead(selectedPatient?.id, readSubjectConsent, subjectReadAttempt);
    const subjectPending = subjectRead.status === 'pending';
    const subjectConsent: 'unknown' | OrgConsentStatusesResponse =
        subjectRead.status === 'ready' ? subjectRead.value : 'unknown';
    const subjectAuthorization: 'unknown' | OrgAuthorizationStatusValue =
        subjectRead.status === 'ready' ? subjectRead.value.instruments[RECORDS_INSTRUMENT] : 'unknown';



    const [selectedSchedule, setSelectedSchedule] = useState<Schedule | null>(null);
    /**
     * The SITE the desk chose in the practitioner picker, which is not the same thing as the site of
     * the block currently selected - the date effect below re-points that one.
     *
     * It is held rather than derived for a reason that bites: deriving it from `selectedSchedule` would
     * let the re-point change the narrowing and the narrowing change the re-point, which oscillates once
     * an "all locations" block is in the mix. Set in `handleScheduleChange`, which every manual and
     * recommended pick already funnels through, and cleared wherever the practitioner is cleared.
     * `undefined` narrows nothing, so an edit-mode booking seeded straight into `selectedSchedule`
     * behaves exactly as it did before.
     */
    const [chosenSiteId, setChosenSiteId] = useState<string | undefined>(undefined);
    // The block the desk picked or the edit opened on; the day's re-pointing never moves it.
    const [chosenBlock, setChosenBlock] = useState<Schedule | null>(null);
    const [selectedPractitioner, setSelectedPractitioner] = useState<{
        name: string;
        role: string;
    } | null>(null);
    const [practitionerRole, setPractitionerRole] = useState<PractitionerRole | null>(null);
    const [practitioner, setPractitioner] = useState<Practitioner | undefined>();
    // Defaults to Routine - the ~90% case for a receptionist booking; they only change it for walk-in/emergency.
    const [selectedAppointmentType, setSelectedAppointmentType] = useState('ROUTINE');
    // Holds the selected HealthcareService id (a service offered by the chosen schedule block).
    const [selectedVisitService, setSelectedVisitService] = useState('');
    // Whether somebody picked a service here; until they do, an edit keeps the visit's own.
    const [serviceTouched, setServiceTouched] = useState(false);

    /**
 * THE REASON-FOR-VISIT ASSIST AT THE FRONT DESK.
 *
 * Spencer, 2026-08-26, on being told it was patient-self-booking only: *"Damn, I thought we'd
 * added that in for the receptionist too. Yes, I want that added for the receptionist as well."*
 *
 * THE DESK IS THE SURFACE THAT WANTED IT MOST. Turning a layperson's words into a service is
 * what a receptionist does on the phone all day, from the caller's own sentence - and unlike the
 * patient they are doing it for somebody else, at speed, while the caller waits.
 *
 * SUGGEST-ONLY, AND OPTIONAL HERE UNLIKE THE PATIENT FLOW. The patient's version is a required
 * CLICK inside a step machine, because a patient who does not know the catalogue has nowhere
 * else to start. The desk does know it, has no step machine, and is fast - so this offers itself
 * and never blocks. A tap routes through `handleVisitServiceChange`, the same funnel the manual
 * picker uses, so nothing downstream can tell which way the service was chosen.
 */
    const { matchService, matchPractitioner, checkIntent } = useBookingMatchService();
    const [serviceSuggestions, setServiceSuggestions] = useState<BookableSuggestion[]>([]);
    const [suggestLoading, setSuggestLoading] = useState(false);
    const [suggestTried, setSuggestTried] = useState(false);
    const [practitionerRankings, setPractitionerRankings] = useState<ApiPractitionerRanking[]>([]);
    const [practitionerSuggestLoading, setPractitionerSuggestLoading] = useState(false);
    const [practitionerSuggestTried, setPractitionerSuggestTried] = useState(false);
    const [selectedStatus, setSelectedStatus] = useState<ReceptionistAppointmentStatus>(() => {
        // A pending request stays pending through an edit; staff confirm it by choosing Booked.
        return appointment ? getReceptionistAppointmentStatus(appointment) : 'booked';
    });
    const [description, setDescription] = useState(appointment?.description || '');
    const [reasonForVisit, setReasonForVisit] = useState(appointment?.reasonCode?.[0]?.text || '');

    // The modality they stated in their own words, for the reminder beside the Where control. Local and
    // deterministic - no model, no call that can fail open, and the quote is the matched text so it is
    // verbatim by construction rather than by a rule somebody has to keep.
    const statedModalityHint = useMemo(() => statedModality(reasonForVisit), [reasonForVisit]);
    const [selectedMonth, setSelectedMonth] = useState(getMonthKey(new Date()));
    const [selectedDate, setSelectedDate] = useState('');
    const { wpOrganization, currentOrganization, currentUser, userRole, USER_ROLES } = useAuthServiceContext();
    // A new booking's operation, per patient: a registered patient whose booking is unknown keeps this record,
    // and reopening the desk for them checks it before another time can be booked.
    const deskBooking = useBookingOperation({
        opening: 'desk-booking',
        practice: currentOrganization?.id,
        patient: selectedPatient?.id,
    });
    deskBooking.onBooked((recovered) => {
        setBookedAppointment(recovered);
        onAppointmentCreated?.(recovered);
        // A booking recovered after its reply was lost says so the same way a direct one does.
        toast.success('Appointment booked.', { position: 'top-right', duration: 8000 });
        onSuccess?.('Appointment booked.');
    });
    // Which hat the person is wearing right now, not which groups they belong to. The own-schedule seed
    // below is for a clinician booking onto their own calendar, and that is a question about the active
    // workspace - somebody who is both a clinician and an admin is not one while they are in Admin.
    const { activeWorkspace, canManage } = useStaffPermissionServiceContext();
    const { readPatientReferralQueue } = useReferralWorkbenchService();
    // Booking advances this patient's open inbound referral and retires its front-desk row. That is the
    // design; what was missing is that the person doing it was never told, so a referral left a
    // colleague's queue with nobody having decided to close it.
    //
    // Keyed on the id alone for exactly the reason spelled out above this: a dependency on the patient
    // OBJECT turns an open dialog into a fetch per render while somebody is on the phone.
    const [referralsToClose, setReferralsToClose] = useState<ReferralAboutToClose[]>([]);
    // The referral read failed, so whether booking closes one is unknown and is said so.
    const [referralsUnknown, setReferralsUnknown] = useState(false);
    // The queue was not read in full, so a referral this booking closes may be missing from the list.
    const [referralsIncomplete, setReferralsIncomplete] = useState(false);
    // The patient and practice the referral answer belongs to. Any other reads as still checking, so one
    // patient's referrals are never shown while another's are being read.
    const [referralsScope, setReferralsScope] = useState<string | undefined>();
    const referralScope = selectedPatient?.id ? `${currentOrganization?.id ?? ''}/${selectedPatient.id}` : undefined;
    const referralsChecking = Boolean(referralScope) && referralsScope !== referralScope;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed on the id ON PURPOSE, as above.
    useEffect(() => {
        let cancelled = false;
        const patientId = selectedPatient?.id;
        setReferralsUnknown(false);
        setReferralsIncomplete(false);
        setReferralsToClose([]);
        if (!patientId) {
            return () => { cancelled = true; };
        }
        const organizationId = currentOrganization?.id;
        const scope = `${organizationId ?? ''}/${patientId}`;
        // No practice to scope the read to: unknown, rather than a queue read under whatever practice
        // the transport happens to hold.
        if (!organizationId) {
            setReferralsUnknown(true);
            setReferralsScope(scope);
            return () => { cancelled = true; };
        }
        void (async () => {
            try {
                const { rows, incomplete } = await readPatientReferralQueue(patientId, organizationId);
                if (!cancelled) {
                    setReferralsToClose(referralsClosedByBooking(rows, organizationId));
                    setReferralsIncomplete(incomplete);
                    setReferralsScope(scope);
                }
            } catch {
                if (!cancelled) {
                    setReferralsToClose([]);
                    setReferralsUnknown(true);
                    setReferralsScope(scope);
                }
            }
        })();
        return () => { cancelled = true; };
    }, [selectedPatient?.id, currentOrganization?.id]);

    // Editing can begin care, so those statuses wait on the server's `mayTreat` here as at check-in.
    const { agreements: careAgreements, recheck: recheckCareAgreements } = useTreatmentAgreements(
        isEditMode && appointment ? appointmentPatientId(appointment) : undefined,
        wpOrganization.current?.id,
        isEditMode,
    );
    const [selectedTime, setSelectedTime] = useState('');
    const [selectedEndTime, setSelectedEndTime] = useState('');
    const [selectedDurationMinutes, setSelectedDurationMinutes] = useState(60);
    const [availabilityEvents, setAvailabilityEvents] = useState<AvailabilityEvent[]>([]);
    const [slotReadAttempt, setSlotReadAttempt] = useState(0);
    const [submitting, setSubmitting] = useState(false);
    const [confirmingCompletion, setConfirmingCompletion] = useState(false);
    const [submissionLabel, setSubmissionLabel] = useState(isEditMode ? 'Updating...' : 'Booking...');
    /**
     * WHAT THE SERVER SAID WHEN IT REFUSED THE BOOKING, ON THE SCREEN RATHER THAN IN THE CONSOLE.
     *
     * MEASURED three times at the desk: a booking the server declines answers 403 with copy it wrote
     * for the reader - *"This service cannot be delivered by video. Please book it in person, or
     * contact the practice."* - and the dialog did not change. The handler calls `toast.error`, and
     * nothing arrives: sonner's container is mounted and stays empty, so the only trace is two console
     * lines. A receptionist with a patient on the phone presses Book again, and I did exactly that.
     *
     * THE TOAST STAYS BELOW and this does not replace it. Two reasons. It is not this card's business
     * to fix whatever is wrong with the toaster, and if that is repaired the toast is still the right
     * thing for the SUCCESS path. But a refusal the desk has to act on does not belong in a corner for
     * four seconds - it belongs beside the button they pressed, and staying until they have read it.
     *
     * It carries the SERVER'S sentence through `relayServerFailure`, never a re-written guess: the
     * server knows which rule refused and this dialog does not.
     */
    const [bookingRefusal, setBookingRefusal] = useState<string | null>(null);
    const [taskAssignmentAction, setTaskAssignmentAction] = useState('');
    const [activePrepForm, setActivePrepForm] = useState<ActivePrepForm>(null);
    const [preparedTasks, setPreparedTasks] = useState<PreparedTask[]>([]);
    const [bookedAppointment, setBookedAppointment] = useState<Appointment | null>(null);
    const [taskAssignmentError, setTaskAssignmentError] = useState<string | undefined>();
    /**
 * THE ONE THING THE ASSIST MAY SAY ABOUT A SELECTION THAT CONTRADICTS THE REASON GIVEN.
 *
 * The reason text is consumed once, to suggest a service, and then discarded. Everything chosen
 * after it is narrowed against constraints that know nothing about the sentence that started it - so
 * a booking can be completely valid and completely wrong, with every field legal on its own and
 * nothing anywhere disagreeing when a stated video visit quietly becomes an in-person one.
 *
 * Measured at this desk 2026-08-29: reason "she wants a video visit from home", selection Physical
 * examination in person, and the appointment was created with no request made and nothing said.
 *
 * IT IS A CONFIRM, NOT A GATE. The first press shows what was noticed and does not book; the second
 * books. `acknowledgedSelection` is what makes the second press mean "yes, I know" - keyed on the
 * SELECTION, so changing any part of it asks again rather than carrying an old acknowledgement onto
 * a booking nobody looked at.
 */
    const [intentConflict, setIntentConflict] = useState<BookingIntentConflict | undefined>();
    const [acknowledgedSelection, setAcknowledgedSelection] = useState<string | undefined>();
    const [existingTasks, setExistingTasks] = useState<Task[]>(assignedTasks);
    const [editingExistingTask, setEditingExistingTask] = useState<Task | undefined>();
    const [taskPendingDeletion, setTaskPendingDeletion] = useState<Task | undefined>();
    const [taskMutationId, setTaskMutationId] = useState<string | undefined>();
    const [taskMutationError, setTaskMutationError] = useState<string | undefined>();
    const [initializingEdit, setInitializingEdit] = useState(isEditMode);
    const [editInitializationError, setEditInitializationError] = useState<string | undefined>();
    // The appointment as this edit opened on it; a newer one saved elsewhere marks it stale, never refills it.
    const editBasis = useAppointmentEditBasis(appointment);
    // An edit's save belongs to this appointment and the person signed in; another of either retires it, and its
    // busy state goes with it.
    // A new booking belongs to the patient it was asked for: choosing another, or another person signing in, retires it.
    const editScope = useSaveScope(appointment?.status === 'cancelled' ? `${appointment.id}:cancelled` : appointment?.id ?? (selectedPatient?.id ? `new-booking:${selectedPatient.id}` : undefined), () => {
        setSubmitting(false);
        setConfirmingCompletion(false);
        setSubmissionLabel(appointment ? 'Updating...' : 'Booking...');
    });
    // A save saved with something left unfinished on the schedule.
    const [savedWithFollowUps, setSavedWithFollowUps] = useState<string[]>([]);
    // Why nothing more is saved from this opening until it is reloaded: a refused or unconfirmed save.
    const [staleOpening, setStaleOpening] = useState<StaleReason | null>(null);
    // What a save that did not go through did to the visit's own record, said beside the failure until the next save.
    const [failedVisitRecordLine, setFailedVisitRecordLine] = useState<string | undefined>();
    const [reloading, setReloading] = useState(false);
    const [reloadError, setReloadError] = useState<string | undefined>();
    const [selectedRoleFilter, setSelectedRoleFilter] = useState('');
    const [selectedLocationFilter, setSelectedLocationFilter] = useState('');
    // Choosing a practitioner row or Where makes the destination responsible for the saved Location.
    const [whereTouched, setWhereTouched] = useState(false);
    // Set when the desk narrows the practitioner list by location itself, rather than by picking a row.
    const [siteFiltered, setSiteFiltered] = useState(false);

    const scrollAnchorRef = useRef<HTMLDivElement | null>(null);

    /**
 * - THE SCROLL CONTAINER IS A TAB STOP ONLY WHILE IT ACTUALLY SCROLLS.
 *
 * A `<div>` with `overflow-y: auto` is scrollable with a wheel and, in Chromium, NOT with a keyboard:
 * it takes no focus, so arrows/PageDown/End go nowhere. At a 720px-tall viewport the authorization
 * gate sits below the fold, and a keyboard-only receptionist could not bring it into view at all.
 * That gate records the patient's authorization to treat, so what does not get made is the
 * practice's legal record of consent - and it fails silently, because the screen has no reason to say
 * "scroll down" to a mouse user who can already see it.
 *
 * WHY IT IS CONDITIONAL RATHER THAN A PLAIN `tabIndex={0}`, which is the obvious fix: a permanent
 * tab stop appears on every viewport, including the tall ones where the dialog does not scroll at all
 * and there is nothing to reach. That trades one accessibility defect for a stray stop everybody
 * meets the container is focusable exactly when focusing it would DO something.
 *
 * Observed rather than reasoned: `scrollHeight 745 / clientHeight 589` at 720px (scrollable), and no
 * overflow at 900px. The ResizeObserver watches the container AND its content, because the dialog
 * grows as the form is filled - a one-shot measurement on mount is wrong the moment a service is
 * chosen and the practitioner list appears.
 */
    const bodyRef = useRef<HTMLDivElement | null>(null);
    const [bodyScrolls, setBodyScrolls] = useState(false);

    useEffect(() => {
        const el = bodyRef.current;
        if (!el || typeof ResizeObserver === 'undefined') return;

        const measure = () => setBodyScrolls(el.scrollHeight > el.clientHeight + 1);
        measure();

        const observer = new ResizeObserver(measure);
        observer.observe(el);
        // The content box, not just the viewport box: filling the form is what makes it overflow.
        for (const child of Array.from(el.children)) observer.observe(child);

        return () => observer.disconnect();
    });

    const prepTaskSequenceRef = useRef(0);
    const initializedEditAppointmentIdRef = useRef<string | undefined>();
    const initialScheduleIdRef = useRef<string | undefined>();

    const { error: schedulesLoadError } = useFhirSchedules({ refreshOnMount: true });
    useFhirScheduleBroadcast();
    const { error: practitionersLoadError } = useFhirPractitioners({ refreshOnMount: true });
    useFhirPractitionerRoleBroadcast();
    const { locationsList, loading: sitesLoading, error: sitesError, loadLocations } = useFhirLocations();
    const { healthcareServicesList, healthcareServicesBundle, loading: servicesLoading, error: servicesError } = useFhirHealthcareServices();

    const appointmentTypeOptions = useMemo(() => {
        const currentTypeValue = getAppointmentTypeValue(appointment);
        const currentTypeDisplay = getAppointmentTypeDisplay(appointment);

        if (
            !currentTypeValue ||
            appointmentTypes.some((type) => type.code === currentTypeValue)
        ) {
            return appointmentTypes;
        }

        return [
            ...appointmentTypes,
            {
                code: currentTypeValue,
                display: currentTypeDisplay || currentTypeValue,
            },
        ];
    }, [appointment]);
    // Visit service ("what is performed") is gated to the services the selected schedule offers.
    // If a schedule declares none, fall back to the full catalog rather than blocking.
    // The services this schedule block offers = its Schedule.actor HealthcareService refs, resolved against the
    // org's HealthcareService list. Falls back to all org services if the block declares none.
    // Service-first: Visit Service is a PRIMARY filter (chosen before the practitioner). Options = the org's
    // services, narrowed to the selected location when one is chosen; picking a service narrows the practitioner
    // list below (see filteredSchedules).
    // The edited visit's own current service, which it may keep after the practice switches it off.
    const currentVisitServiceId = useMemo(
        () => (isEditMode ? visitServiceIdFor(appointment, healthcareServicesList) || undefined : undefined),
        [appointment, healthcareServicesList, isEditMode],
    );
    const visitServiceOptions = useMemo(() => {
        const choosable = deskSelectableServices(healthcareServicesList, currentVisitServiceId);
        if (!selectedLocationFilter) return choosable;
        return choosable.filter((service) => {
            const locs = service.location ?? [];
            return (
                locs.length === 0 ||
                locs.some((loc) => loc.reference?.split('/').pop() === selectedLocationFilter)
            );
        });
    }, [healthcareServicesList, selectedLocationFilter, currentVisitServiceId]);
    const noBookableServices = Boolean(healthcareServicesBundle) && !servicesLoading && !servicesError
        && deskSelectableServices(healthcareServicesList, currentVisitServiceId).length === 0;
    const visitServiceOptionIds = useMemo(() => new Set(visitServiceOptions.map((service) => service.id as string)), [visitServiceOptions]);
    /**
     * TWO SERVICES THAT READ THE SAME ARE A CHOICE NOBODY CAN MAKE - the same rule the practitioner
     * rows already follow, one field earlier in the same dialog.
     *
     * MEASURED at Great River: **Consultation appears twice**, and the two are not equivalent. One is
     * scoped to two hospitals and offers four practitioners; the other is scoped to nothing and is
     * answered with *"Nobody at this practice currently offers Consultation"*. A receptionist picking
     * from that list is guessing, and half the time they guess into a dead end.
     *
     * Only the rows that collide gain the detail, which is the helper's whole point: a suffix on every
     * row costs a scannable list to say something six of the seven rows did not need said.
     */
    const visitServiceLabels = useMemo(
        () => distinguishDuplicateOptions(visitServiceOptions, {
            key: (service) => service.id as string,
            label: (service) => service.name ?? '',
            detail: (service) => serviceLocationSummary(service, locationsList),
        }),
        [visitServiceOptions, locationsList],
    );

    const selectedService = healthcareServicesList.find((service) => service.id === selectedVisitService);
    // Spencer, 2026-08-03: "Service shouldn't be optional in the booking flow, it's what determines which
    // location and practitioners the appointment can be booked with." The patient flow already worked this
    // way (bookingFlowSteps orders service before location/practitioner); this is the receptionist half.
    // Edit is exempt - see the helper's header for why stranding legacy appointments is the worse failure.
    const serviceGateSatisfied = bookingServiceGateSatisfied({
        selectedServiceId: selectedVisitService,
        isEditMode,
    });
    // - may this booking proceed at all?
    //
    // BOOKING NO LONGER WAITS ON AN UNANSWERED AGREEMENT. A ruling superseded the answer this
    // predicate used to encode: the receptionist books over the phone, and an agreement nobody has
    // answered yet no longer refuses the booking - only a DECLINE or a WITHDRAWAL does. Check-in is
    // where an unanswered agreement still has to be resolved before care, and the receptionist
    // triage list already carries that status.
    //
    // WHY A DECLINE OR WITHDRAWAL STILL REFUSES, UNCHANGED BY THAT RULING. Spencer, in his own
    // words: "A patient can not be treated without all 3 things agreed to. Declining any of them
    // would prevent treatment. This means on decline any appointments need cancelled with that
    // org." A booking made into a decline is one the same rule requires to be cancelled the
    // moment it exists, so creating it is not a kindness to anybody.
    //
    // THE HALF THAT MAKES THIS SAFE, WHICH MUST NEVER BE STATED WITHOUT: the desk can always
    // record an answer for somebody who cannot or will not use the portal - the incapacitated,
    // the elderly, the tech-averse. They sign the paper form in the office and the receptionist
    // attests it at check-in.
    //
    // THE CAPTURE IS NOT ON THIS SCREEN, DELIBERATELY, and that is the seam rather than an
    // omission. Booking is the PHONE moment: the patient is on the other end of a line or not
    // involved at all, and attesting for somebody who is not in the room is the one thing an
    // attestation must never be. So the notice above NAMES the path instead of offering the
    // control - see `bookingAuthorizationNotice`.
    //
    // A REFUSAL AND A WITHDRAWAL ARE TOLD APART, where one predicate used to cover both. The
    // desk can act on neither, but for opposite reasons a receptionist has to hear: a decline is
    // a decision the patient made about care, a withdrawal is a permission they took back. One
    // sentence for two states sent the same person to do the same wrong thing about either.
    //
    // AND THE GATE IS ON THE SERVER TOO, which is the half that was missing entirely - see
    // `enforceConsentAnswered` in the api's appointment-booking-flags. This screen stopping is a
    // courtesy to the receptionist; the server refusing is the boundary.
    //
    // EDIT MODE IS EXEMPT, deliberately and unchanged - an appointment that already exists has
    // already been created, and blocking a receptionist from moving its time would punish the
    // patient for a gap in our flow rather than close it.
    //
    // 'unknown' IS THE READ FAILING, not a patient who has answered nothing, and it fails closed
    // for its own reason: "we could not find out" must never read as "no decline".
    const declinedInstrument = subjectConsent !== 'unknown'
        && CONSENT_INSTRUMENTS.some((id) => subjectConsent.instruments[id] === 'declined');

    const withdrawnInstrument = subjectConsent !== 'unknown'
        && CONSENT_INSTRUMENTS.some((id) => subjectConsent.instruments[id] === 'withdrawn');

    const authorizationSatisfied =
        isEditMode || (subjectConsent !== 'unknown' && !declinedInstrument && !withdrawnInstrument);

    // The patient's own name, because the panel's lines are sentences about a person rather than
    // labels: "Marcus Reed declined Consent to Treat" is what a desk can act on. The fallback keeps
    // them grammatical for the moment before a patient is chosen.
    const bookingNotice = useMemo(
        () => subjectPending ? null : bookingAuthorizationNotice(
            subjectConsent,
            formatFhirHumanName(selectedPatient?.name, { emptyText: 'This patient' }),
            !selectedPatient || patientHasLogin(selectedPatient),
        ),
        [subjectPending, subjectConsent, selectedPatient],
    );

    // Effective appointment duration for the chosen service: per-service override org default 1 hour.
    const orgDefaultDurationMinutes = getOrganizationPolicyFlags(
        wpOrganization.current ?? undefined,
    ).defaultAppointmentDurationMinutes;
    const effectiveDurationMinutes = resolveAppointmentDurationMinutes(selectedService, orgDefaultDurationMinutes);

    // When the chosen service (or org default) changes, reset the duration to the new effective default; the
    // receptionist can still override it below. Keep the end time in sync with the chosen start + duration.
    useEffect(() => {
        setSelectedDurationMinutes(effectiveDurationMinutes);
    }, [effectiveDurationMinutes]);
    useEffect(() => {
        if (selectedTime) {
            setSelectedEndTime(getEndTime(selectedTime, selectedDurationMinutes));
        }
    }, [selectedTime, selectedDurationMinutes]);
    const preparedQuestionnaireIds = useMemo(
        () => preparedTasks.flatMap((preparedTask) =>
            preparedTask.kind === 'questionnaire' && preparedTask.questionnaire.id
                ? [preparedTask.questionnaire.id]
                : [],
        ),
        [preparedTasks],
    );
    const existingQuestionnaireIds = useMemo(
        () => existingTasks.flatMap((task) => {
            if (getAkashicTaskKind(task) !== 'questionnaire') {
                return [];
            }

            const questionnaireId = getQuestionnaireIdFromTask(task);

            return questionnaireId ? [questionnaireId] : [];
        }),
        [existingTasks],
    );
    const editingQuestionnaireId = editingExistingTask &&
        getAkashicTaskKind(editingExistingTask) === 'questionnaire'
        ? getQuestionnaireIdFromTask(editingExistingTask)
        : undefined;
    const excludedQuestionnaireIds = useMemo(
        () => Array.from(new Set([
            ...preparedQuestionnaireIds,
            ...existingQuestionnaireIds.filter(
                (questionnaireId) => questionnaireId !== editingQuestionnaireId,
            ),
        ])),
        [editingQuestionnaireId, existingQuestionnaireIds, preparedQuestionnaireIds],
    );

    useEffect(() => {
        if (isEditMode) {
            setExistingTasks(assignedTasks);
        }
    }, [assignedTasks, isEditMode]);

    useEffect(() => {
        setEditingExistingTask(undefined);
        setTaskPendingDeletion(undefined);
        setTaskMutationError(undefined);
    }, [appointment?.id]);

    // (B41) - which of this month's dates the CHOSEN practitioner can actually be booked on.
    // The availability windows are already in hand the moment a practitioner is selected; the dialog only
    // ever consulted them one date at a time, AFTER the date had been picked and the slots fetched.
    // This answers "does this practitioner work that day", not "is there a free time" - a fully-booked
    // day stays enabled and the existing message explains it. See the module for why that direction.

    const selectableSchedules = useMemo(
        () => schedulesList.filter((schedule): schedule is Schedule & { id: string } => Boolean(schedule.id)),
        [schedulesList],
    );

    const getScheduleRole = useCallback((schedule: Schedule): PractitionerRole | undefined => {
        const roleRef = schedule.actor?.find((a) => extractReferenceType(a) === 'PractitionerRole');
        const roleId = getReferenceIdFromString(roleRef?.reference);
        if (!roleId) return undefined;
        for (const item of practitionersList) {
            const role = item.roles.find((r) => r.id === roleId);
            if (role) return role;
        }
        return undefined;
    }, [extractReferenceType, practitionersList]);

    const getEligibleVisitSites = useCallback(
        (role?: PractitionerRole) => deskVisitSiteOptions(locationsList, role, selectedService),
        [locationsList, selectedService],
    );
    const scheduleEndedAtSite = useCallback(
        (schedule: Schedule, site?: Location, now?: Date) => scheduleHasEnded(
            schedule, resolveBookingTimeZone({ site, organization: currentOrganization }), now,
        ),
        [currentOrganization],
    );

    const seatStanding = useSeatStanding();
    const bookableSchedules = useMemo(
        () => selectableSchedules.filter((s) => {
            if (s.active === false || !getScheduleBookingFlags(s).allowBooking) return false;
            // Exclude schedules owned by a deactivated practitioner (PractitionerRole.active === false). The
            // schedule is preserved and reappears automatically once they're reactivated.
            const role = getScheduleRole(s);
            if (role && role.active === false) return false;
            if (s.planningHorizon?.end) {
                const sites = getScheduleLocationRefs(s, role).length === 0 ? getEligibleVisitSites(role) : [];
                const now = new Date();
                // An All locations block remains offered while it is still running at an eligible site.
                const ended = sites.length > 0
                    ? sites.every((site) => scheduleEndedAtSite(s, site, now))
                    : scheduleEndedAtSite(s, scheduleSiteFor(s, role, locationsList), now);
                if (ended) return false;
            }
            // AND EXCLUDE ANYBODY WITHOUT A CLINICIAN SEAT. Until this line the only eligibility test was
            // "does this schedule list this service?", so attaching a clinical service to a receptionist's
            // schedule made them bookable - offered, selected, written, and never refused.
            return canBeBookedAsClinician(s, role, seatStanding);
        }),
        [selectableSchedules, getScheduleRole, seatStanding, locationsList, getEligibleVisitSites, scheduleEndedAtSite],
    );

    const roleFilterOptions = useMemo(() => {
        const seen = new Set<string>();
        const options: { code: string; display: string }[] = [];
        for (const schedule of bookableSchedules) {
            const role = getScheduleRole(schedule);
            if (!role) continue;
            for (const coding of getPractitionerRoleOrganizationCodings(role)) {
                if (!coding.code || seen.has(coding.code)) continue;
                if (!isBookableServiceRole({ code: coding.code })) continue;
                seen.add(coding.code);
                options.push({ code: coding.code, display: coding.display || coding.code });
            }
        }
        return options;
    }, [bookableSchedules, getScheduleRole]);

    // Location a schedule is for: the Schedule's own Location actor (new model), falling back to the role's
    // location for schedules saved before location moved onto the Schedule.
    const locationFilterOptions = useMemo(() => {
        const roleFiltered = selectedRoleFilter
            ? bookableSchedules.filter((s) => {
                const role = getScheduleRole(s);
                return role && getPractitionerRoleOrganizationCodings(role).some((c) => c.code === selectedRoleFilter);
            })
            : bookableSchedules;
        const seen = new Set<string>();
        const options: { id: string; display: string }[] = [];
        let hasAllLocationsRole = false;
        for (const schedule of roleFiltered) {
            const role = getScheduleRole(schedule);
            if (!role) continue;
            const roleLocations = getScheduleLocationRefs(schedule, role);
            // No explicit site refs anywhere (neither the schedule nor the role) - bookable at the org's
            // full location list below, but ONLY if the role actually says it covers every site. Card
            // 256: offering a practitioner at every site because their record is incomplete is the
            // booking-surface form of that fail-open. Mirrors PatientBookAppointment's copy of this
            // block, and is behaviour-identical until the backfill lands.
            if (roleLocations.length === 0) {
                if (isOrgWideRole(role)) hasAllLocationsRole = true;
                continue;
            }
            for (const locRef of roleLocations) {
                const locId = getReferenceIdFromString(locRef.reference);
                if (!locId || seen.has(locId)) continue;
                seen.add(locId);
                options.push({ id: locId, display: locRef.display || locId });
            }
        }
        if (hasAllLocationsRole) {
            for (const loc of onlySites(locationsList)) {
                if (!loc.id || seen.has(loc.id)) continue;
                seen.add(loc.id);
                options.push({ id: loc.id, display: loc.name || loc.id });
            }
        }
        // - a practice that does not offer video should not be offered "Video visit" and then
        // refused. Shared with the patient picker so the two cannot drift.
        //
        // - and neither should a service that cannot be DELIVERED by video. Resolved per
        // candidate role, not from the org default alone: lets a practitioner override
        // eligibility for a service their practice defaults off, and keying on the default would hide
        // video from the one practitioner who explicitly enabled it. `some` is the honest quantifier -
        // this list is a UNION over the candidate schedules, so the option belongs if ANY of them can
        // deliver it that way; the block and practitioner narrowing happens further down the flow.
        const serviceAllowsVideo =
            selectedService !== undefined &&
            roleFiltered.some((schedule) =>
                resolveServiceTelehealthEligible(selectedService, getScheduleRole(schedule)),
            );

        return offerableLocationOptions(
            options,
            onlyVirtual(locationsList)[0]?.id,
            resolveOrgAppointmentPolicy(wpOrganization.current ?? undefined).telehealthEnabled,
            serviceAllowsVideo,
        );
    }, [bookableSchedules, getScheduleRole, getScheduleLocationRefs, selectedRoleFilter, locationsList, wpOrganization, selectedService]);

    /**
 * WHERE THE CHOSEN BLOCK CAN HAPPEN - which, on a block that also offers video, is a MODALITY choice.
 *
 * The row above is a FILTER: it narrows the practitioner list, so it correctly disappears once a
 * practitioner is chosen. The Location control was inside it, and that is the defect - it is not
 * only a filter. Telehealth is a Location here, so it is also the single place anybody can say a
 * visit happens by video, and `resolveBookingLocationRef` reads exactly this value. With it hidden,
 * a block carrying both actors falls back to actor order, which is the PHYSICAL site.
 *
 * The person the own-schedule seed is CORRECT for - a clinician booking their own visit - was the
 * one person who could never say "video", and the booking succeeded silently as in-person.
 * An earlier fix stopped the seed firing for the wrong person; it did not give the right person the control back.
 *
 * SCOPED TO THE SELECTED BLOCK, not the union above, because that is what the question means once a
 * practitioner is chosen: not "which sites could I filter by" but "where does THIS block happen".
 * A block with one location yields one option and nothing renders, so an in-person booking is still
 * one step and no new field appears - that is control 2.
 *
 * Video eligibility is resolved against THIS block's own role rather than `some` across candidates,
 * which is the stricter and more accurate question now that there is exactly one candidate.
 */
    const chosenBlockLocationOptions = useMemo(() => {
        if (!selectedSchedule) return [];
        const role = getScheduleRole(selectedSchedule);
        const seen = new Set<string>();
        const options: { id: string; display: string }[] = [];
        for (const ref of getScheduleLocationRefs(selectedSchedule, role)) {
            const id = getReferenceIdFromString(ref.reference);
            if (!id || seen.has(id)) continue;
            seen.add(id);
            options.push({
                id,
                display: ref.display || locationsList.find((loc) => loc.id === id)?.name || id,
            });
        }
        return offerableLocationOptions(
            options,
            onlyVirtual(locationsList)[0]?.id,
            resolveOrgAppointmentPolicy(wpOrganization.current ?? undefined).telehealthEnabled,
            selectedService !== undefined && resolveServiceTelehealthEligible(selectedService, role),
        );
    }, [
        selectedSchedule,
        getScheduleRole,
        getScheduleLocationRefs,
        locationsList,
        wpOrganization,
        selectedService,
    ]);

    // A new visit on an All locations row needs a physical destination. Keep this choice visible
    // even if the date later re-points to a more specific block at that site.
    const bookingBlock = chosenBlock ?? selectedSchedule;
    const bookingRole = bookingBlock ? getScheduleRole(bookingBlock) ?? practitionerRole ?? undefined : undefined;
    const needsVisitSite = Boolean((!isEditMode || isPlacement) && bookingBlock
        && getScheduleLocationRefs(bookingBlock, bookingRole).length === 0);
    const visitSiteOptions = useMemo(() => needsVisitSite
        ? getEligibleVisitSites(bookingRole)
        : [], [needsVisitSite, getEligibleVisitSites, bookingRole]);
    const nowForSiteExpiry = new Date();
    const endedVisitSiteIds = new Set(bookingBlock
        ? visitSiteOptions.filter((site) => scheduleEndedAtSite(bookingBlock, site, nowForSiteExpiry)).map((site) => site.id)
        : []);
    const visitSiteId = deskVisitSiteChoice(visitSiteOptions, selectedLocationFilter);
    const siteMissing = needsVisitSite && !visitSiteId;
    const visitSiteEnded = endedVisitSiteIds.has(visitSiteId);
    const visitSiteEndedMessage = 'This schedule has ended at the selected location. Choose another location or practitioner.';
    const locationForTimes = needsVisitSite ? visitSiteId : selectedLocationFilter;
    const canShowDateAndTime = Boolean(serviceGateSatisfied && selectedSchedule && selectedAppointmentType && !siteMissing && !visitSiteEnded);
    const canShowPrepItems = Boolean(selectedPatient && canShowDateAndTime && selectedDate && selectedTime);
    const prepItemsTitle = isEditMode ? 'Patient tasks' : 'Optional patient tasks';

    const visitSite = visitSiteOptions.find((site) => site.id === visitSiteId);
    const getBookingClockSite = useCallback(
        (schedule: Schedule, role?: PractitionerRole) => {
            if (visitSite && getScheduleLocationRefs(schedule, role).length === 0) return visitSite;
            return scheduleSiteFor(schedule, role, locationsList);
        },
        [visitSite, locationsList],
    );

    // The date picker and its times must share the site's calendar, including the hour around midnight.
    const practiceZone = useMemo(() => {
        if (!selectedSchedule) return null;
        const site = getBookingClockSite(selectedSchedule, practitionerRole ?? undefined);
        return resolveBookingTimeZone({ site, organization: currentOrganization });
    }, [selectedSchedule, practitionerRole, getBookingClockSite, currentOrganization]);
    useEffect(() => {
        if (!practiceZone || isEditMode) return;
        const now = new Date();
        const siteMonth = calendarDateInZone(now, practiceZone).slice(0, 7);
        setSelectedMonth(month => month === getMonthKey(now) ? siteMonth : month);
    }, [practiceZone, isEditMode]);

    const monthOptions = useMemo(
        () => {
            const today = new Date(`${calendarDateInZone(new Date(), practiceZone ?? viewerTimeZone())}T12:00:00`);
            return Array.from({ length: 12 }).map((_, index) => {
                const date = addMonths(getStartOfMonth(today), index);

                return {
                    value: getMonthKey(date),
                    label: getMonthLabel(date),
                };
            });
        },
        [practiceZone],
    );

    const dateOptions = useMemo(() => bookingMonthDates(selectedMonth, new Date(), practiceZone), [selectedMonth, practiceZone]);

    /**
 * Drop a location choice ONLY once the filters stop offering it - and never merely because some
 * other filter moved.
 *
 * WHY THIS IS NOT COSMETIC: a location choice is a MODALITY choice here. Telehealth is a Location
 * on this project, so "Video Visit" in the location control is the only way a front desk can say
 * a visit happens by video - `resolveBookingLocationRef` reads exactly this value, and with it
 * empty a block carrying both actors falls back to actor order, which is the PHYSICAL site.
 *
 * `handleRoleFilterChange` used to clear it unconditionally. So: choose Video Visit, then narrow
 * by role to find the right clinician, and the visit silently became in person - no warning, no
 * changed label, and the location control reading "All locations" again several steps later.
 * The clearing was defensible in intent (a location the new filter no longer offers must not
 * linger) and wrong in reach, because narrowing by role usually leaves the location perfectly
 * valid.
 *
 * Keyed on `locationFilterOptions` rather than re-deriving the rule, deliberately. That memo
 * already IS the answer to "what locations are on offer right now" - it accounts for the role
 * filter, the org telehealth policy, the service's video eligibility and the org-wide-role
 * fallback. A second copy in the handler would have to reproduce all four and would drift.
 */
    useEffect(() => {
        if (!selectedLocationFilter) return;
        if (locationFilterOptions.some((option) => option.id === selectedLocationFilter)) return;
        if (chosenBlockLocationOptions.some((option) => option.id === selectedLocationFilter)) return;
        if (visitSiteOptions.some((option) => option.id === selectedLocationFilter)) return;
        setSelectedLocationFilter('');
    }, [locationFilterOptions, chosenBlockLocationOptions, selectedLocationFilter, visitSiteOptions]);

    // An edit shows where the visit is until someone changes Where. The video option appears only once the
    // visit's service is known, so a seed taken earlier is cleared above; this puts it back.
    useEffect(() => {
        if (!isEditMode || whereTouched || !appointment) return;
        const booked = getReferenceIdFromString(
            getAppointmentParticipantReference(appointment, ['Location'])?.reference,
        );
        if (booked && booked !== selectedLocationFilter && chosenBlockLocationOptions.some((option) => option.id === booked)) {
            setSelectedLocationFilter(booked);
        }
    }, [isEditMode, whereTouched, appointment, chosenBlockLocationOptions, selectedLocationFilter]);

    /**
     * ONE PREDICATE, TAKEN AS PARAMETERS RATHER THAN CLOSING OVER THE SELECTED STATE.
     *
     * It reads exactly as it did when it was inline; the only change is that the three narrowings
     * arrive as arguments. That is what lets the empty-picker explanation below re-run THIS function
     * with one of them dropped, instead of asking the matcher a parallel question and hoping the two
     * agree. A remedy the desk is offered has therefore already been proved against the list the desk
     * is about to see.
     */
    const scheduleMatchesSelection = useCallback(
        (schedule: Schedule, selection: FrontDeskSelection): boolean => {
            const role = getScheduleRole(schedule);
            if (selection.role) {
                if (!role) return false;
                if (!getPractitionerRoleOrganizationCodings(role).some((c) => c.code === selection.role)) return false;
            }
            if (selection.location) {
                if (!role) return false;
                const roleLocations = getScheduleLocationRefs(schedule, role);
                // A role scoped to "All locations" (empty) practices at every site but never by video; video
                // needs the block to name the video location, as the server checks.
                const blockLocationIds = roleLocations.map((loc) => getReferenceIdFromString(loc.reference));
                if (!blockServesLocation(schedule, blockLocationIds, selection.location, onlyVirtual(locationsList)[0]?.id)) {
                    return false;
                }
                if (roleLocations.length === 0) {
                    const site = locationsList.find((location) => location.id === selection.location);
                    if (site && scheduleEndedAtSite(schedule, site)) return false;
                }
            }
            // Service-first: only schedules that OFFER the selected service (its HealthcareService actor ref).
            // The service is REQUIRED for a new booking (Spencer, 2026-08-03) - it is what determines which
            // locations and practitioners are bookable, so an unnarrowed list is the wrong starting point,
            // not a permissive one. Mirrors the patient flow, where `bookablePractitioners` returns [] until
            // a service is chosen. On EDIT the schedule is seeded directly rather than picked from here, so
            // an empty option list never strands an existing appointment.
            if (selection.service) {
                const offersService = (schedule.actor ?? []).some(
                    (ref) => ref.reference === `HealthcareService/${selection.service}`,
                );
                if (!offersService) return false;
            }
            return true;
        },
        [getScheduleRole, getScheduleLocationRefs, locationsList, scheduleEndedAtSite],
    );

    const deskSelection = useMemo<FrontDeskSelection>(
        () => ({
            role: selectedRoleFilter || undefined,
            location: locationForTimes || undefined,
            service: selectedVisitService || undefined,
        }),
        [selectedRoleFilter, locationForTimes, selectedVisitService],
    );

    const filteredSchedules = useMemo(() => {
        // No service chosen on a NEW booking => no practitioners to offer yet. The service is the first
        // narrowing, not an optional one.
        if (!serviceGateSatisfied) return [];
        return bookableSchedules.filter((schedule) => scheduleMatchesSelection(schedule, deskSelection));
    }, [bookableSchedules, scheduleMatchesSelection, deskSelection, serviceGateSatisfied]);
    // An edit opens on the visit's own site, but moving the visit to another site is an edit too, so the
    // picker also lists blocks at other sites. Times still come only from the site of the chosen block.
    const pickerSchedules = useMemo(() => {
        if (!isEditMode || siteFiltered || !serviceGateSatisfied) return filteredSchedules;
        const anySite = { ...deskSelection, location: undefined };
        return bookableSchedules.filter((schedule) => scheduleMatchesSelection(schedule, anySite));
    }, [isEditMode, siteFiltered, serviceGateSatisfied, filteredSchedules, deskSelection, bookableSchedules, scheduleMatchesSelection]);
    // A seeded practitioner the narrowed list does not hold is still listed, so the field can name them.
    const practitionerPickerSchedules = useMemo(
        () => (selectedSchedule?.id && !pickerSchedules.some((schedule) => schedule.id === selectedSchedule.id)
            ? [selectedSchedule, ...pickerSchedules]
            : pickerSchedules),
        [pickerSchedules, selectedSchedule],
    );

    /**
     * ONE LABEL PER ROW, AND THE EXTRA DETAIL ONLY WHERE TWO ROWS WOULD READ THE SAME.
     *
     * The label is already disambiguated by location, which covers a practitioner working at two
     * sites. It does not cover TWO BLOCKS AT ONE SITE - measured at the desk, where
     * `Dr. Practitioner One - West Burlington Hospital` was offered twice with nothing to choose
     * between, and a receptionist cannot know which diary they are booking into.
     *
     * The block's own dates are the distinguishing fact, and they are the answer to the question the
     * reader actually has. A row that is already unique keeps the label it has, so the list stays
     * scannable and the suffix appears next to its twin, where it explains itself.
     */
    const practitionerOptionLabels = useMemo(
        () => distinguishDuplicateOptions(pickerSchedules, {
            key: (schedule) => schedule.id as string,
            label: (schedule) => getSchedulePractitionerDisplay(
                schedule,
                practitionersList,
                extractReferenceType,
                locationsList,
            ),
            detail: (schedule) => formatDateRange(
                schedule.planningHorizon?.start,
                schedule.planningHorizon?.end,
            ) || undefined,
        }),
        [pickerSchedules, practitionersList, extractReferenceType, locationsList],
    );

    /**
     * WHY A ROW IN THIS LIST CANNOT BE BOOKED, on the row, instead of after the form is filled in.
     *
     * The desk chose a follow-up consultation, was offered one practitioner - "Dr. Practitioner One -
     * Video Visit" - and pressed Book with a patient on the phone, and the server answered *"This
     * service cannot be delivered by video."* It was the only option, so the service was unbookable at
     * that moment and the dialog never said so.
     *
     * THE SERVER GATE IS RIGHT AND IS NOT TOUCHED. What is wrong is a list that offers what the gate
     * will refuse. The rule is read from the same resolver the Location control uses, per candidate
     * role rather than from the org default, so a practitioner who enabled video for a service their
     * practice defaults off still appears.
     *
     * DISABLED WITH THE REASON RATHER THAN HIDDEN, which is the standing pattern here (a practitioner
     * declining patient messages is shown disabled and says why). Hiding the only practitioner who
     * covers a service teaches the desk that nobody offers it, which is a different and worse untruth.
     */
    const scheduleVideoRefusals = useMemo(() => {
        const refusals = new Map<string, string>();
        const virtualLocationId = onlyVirtual(locationsList)[0]?.id;
        if (!selectedService || !virtualLocationId) return refusals;

        const orgOffersTelehealth = resolveOrgAppointmentPolicy(
            wpOrganization.current ?? undefined,
        ).telehealthEnabled;

        for (const schedule of pickerSchedules) {
            const role = getScheduleRole(schedule);
            const locationIds = getScheduleLocationRefs(schedule, role).map((ref) =>
                getReferenceIdFromString(ref.reference),
            );
            if (!blockIsVideoOnly(locationIds, virtualLocationId)) continue;

            if (!orgOffersTelehealth) {
                refusals.set(schedule.id as string, VIDEO_ONLY_PRACTICE_DISABLED);
            } else if (!resolveServiceTelehealthEligible(selectedService, role)) {
                refusals.set(schedule.id as string, VIDEO_ONLY_SERVICE_INELIGIBLE);
            }
        }

        return refusals;
    }, [pickerSchedules, getScheduleRole, getScheduleLocationRefs, locationsList, selectedService, wpOrganization]);

    const videoGuidance = [...scheduleVideoRefusals.values()].includes(VIDEO_ONLY_PRACTICE_DISABLED)
        ? fixGuidance('ORG_TELEHEALTH_DISABLED', canManage('organization')).text
        : undefined;

    /**
     * The one sentence the FIELD can state, for the case the card was raised on: every practitioner
     * offered is one this booking cannot use. Stating it on the trigger costs no click to read, which
     * is the same reason the "choose a visit service first" placeholder is there.
     *
     * Only when they all agree on why. Two rows refused for different reasons is not one sentence, and
     * inventing a summary for it would say less than the rows do.
     */
    const everyPractitionerRefused = useMemo(() => {
        if (pickerSchedules.length === 0) return undefined;
        if (scheduleVideoRefusals.size !== pickerSchedules.length) return undefined;
        const reasons = new Set(scheduleVideoRefusals.values());
        return reasons.size === 1 ? [...reasons][0] : undefined;
    }, [pickerSchedules, scheduleVideoRefusals]);

    /**
     * WHAT TO TRY WHEN THE PICKER IS EMPTY - and nothing at all the rest of the time.
     *
     * Gated on `serviceGateSatisfied` because an unchosen service is not a dead end: the list is empty
     * because the question has not been narrowed yet, and the picker already says so. Speaking there
     * would be the alert fatigue this card was raised against.
     */
    const deskRemedy = useMemo(() => {
        if (!serviceGateSatisfied) return undefined;
        const countMatching = (selection: FrontDeskSelection) =>
            bookableSchedules.filter((s) => scheduleMatchesSelection(s, selection)).length;

        /*
 * A CATALOGUE GAP AND A BUSY DIARY ARE DIFFERENT PROBLEMS AND USED TO SHARE ONE SENTENCE.
 *
 * "Try a different visit service" is the right remedy when other services work here. It is the
 * wrong sentence entirely when NOBODY offers the chosen one anywhere, because it asks a
 * receptionist to work around a setup gap as though it were an afternoon that happens to be full -
 * and no amount of changing the time or the location will open it.
 *
 * Measured at the main test practice: seven services in the catalogue, two attached to any schedule
 * block. Five of seven empty pickers were the chain working correctly, and the desk could not say
 * so - which is why a partly-wired catalogue reads as a working one until somebody picks the
 * service nobody wired.
 *
 * Asked FIRST, because it is the more specific answer: when it is true the relaxation list has
 * nothing useful to add, and offering both would put a remedy that cannot work underneath one that
 * explains why.
 */
        if (serviceIsOfferedByNobody(deskSelection, countMatching)) {
            return serviceOfferedByNobodyText(
                selectedService?.name?.trim() || 'this visit service',
            );
        }

        return frontDeskRemedyText(frontDeskRelaxations(deskSelection, countMatching));
    }, [
        serviceGateSatisfied,
        deskSelection,
        bookableSchedules,
        scheduleMatchesSelection,
        selectedService,
    ]);

    useEffect(() => {
        const loadError = schedulesLoadError || practitionersLoadError;

        if (!isEditMode || !loadError) {
            return;
        }

        setInitializingEdit(false);
        setEditInitializationError(loadError);
    }, [isEditMode, practitionersLoadError, schedulesLoadError]);

    useEffect(() => {
        if (!appointment?.id) {
            setInitializingEdit(false);
            return;
        }

        if (
            initializedEditAppointmentIdRef.current === appointment.id ||
            schedulesList.length === 0 ||
            practitionersList.length === 0
        ) {
            return;
        }

        let active = true;

        const initializeEditForm = async () => {
            setInitializingEdit(true);
            setEditInitializationError(undefined);

            try {
                const patientReference = getAppointmentParticipantReference(
                    appointment,
                    ['Patient'],
                );
                const patientId = getReferenceIdFromString(patientReference?.reference);

                if (!patientId) {
                    throw new Error('This appointment has no patient.');
                }

                const nextPatient = await fetchPatient(patientId);
                const practitionerReference = getAppointmentParticipantReference(
                    appointment,
                    ['Practitioner', 'PractitionerRole'],
                );
                const practitionerReferenceType = practitionerReference
                    ? extractReferenceType(practitionerReference)
                    : undefined;
                const practitionerReferenceId = getReferenceIdFromString(
                    practitionerReference?.reference,
                );

                /*
                 * A TIME-WINDOW REQUEST NAMES NOBODY, AND THAT ABSENCE IS THE FEATURE.
                 *
                 * A request-only practice picks one of two variants. Preferred-slot carries a
                 * practitioner and a held slot, so everything below resolves and the desk approves what
                 * the patient chose. Preferred days & times carries a reason and the patient's general
                 * availability and nothing else, precisely because the PRACTICE is the one that decides
                 * who they see and when.
                 *
                 * This form used to treat that as a fault: with no practitioner on the appointment it
                 * threw "The appointment practitioner is not available for scheduling." and left the desk
                 * a dialog with no fields and one Close button. So the one variant whose whole purpose is
                 * that the practice chooses was the one variant with no way to choose.
                 *
                 * Placing seeds what the request DOES say - the patient, the reason, the service - and
                 * leaves practitioner, date and time unset, so the ordinary choosing cascade renders and
                 * a person picks them. Nothing is auto-filled: seeding the first available practitioner
                 * would make the screen work and delete the reason the practice chose this mode.
                 *
                 * A practitioner who IS named and cannot be found is still an error. That is a
                 * deactivated or unschedulable person, which is a different thing from nobody at all.
                 *
                 * `isPlacement` is the component-scope memo over the same appointment, so the form's
                 * wording and this bootstrap can never disagree about which of the two this is.
                 */
                const resolveScheduling = () => {
                    const practitionerWithRoles = practitionersList.find((item) => {
                        if (practitionerReferenceType === 'Practitioner') {
                            return item.practitioner.id === practitionerReferenceId;
                        }

                        if (practitionerReferenceType === 'PractitionerRole') {
                            return item.roles.some((role) => role.id === practitionerReferenceId);
                        }

                        return false;
                    });

                    if (!practitionerWithRoles) {
                        throw new Error('This clinician is not available for booking.');
                    }

                    const roleIds = new Set(
                        practitionerWithRoles.roles
                            .map((role) => role.id)
                            .filter((roleId): roleId is string => Boolean(roleId)),
                    );
                    const nextSchedule = initialSchedule || schedulesList.find((schedule) =>
                        schedule.actor?.some((actor) => {
                            const actorType = extractReferenceType(actor);
                            const actorId = getReferenceIdFromString(actor.reference);

                            if (actorType === 'Practitioner') {
                                return actorId === practitionerWithRoles.practitioner.id;
                            }

                            return actorType === 'PractitionerRole' && Boolean(actorId && roleIds.has(actorId));
                        }),
                    );

                    if (!nextSchedule) {
                        throw new Error("We could not find this clinician's schedule.");
                    }

                    const scheduleRoleReference = nextSchedule.actor?.find(
                        (actor) => extractReferenceType(actor) === 'PractitionerRole',
                    );
                    const scheduleRoleId = getReferenceIdFromString(
                        scheduleRoleReference?.reference,
                    );
                    const nextPractitionerRole = practitionerWithRoles.roles.find(
                        (role) => role.id === scheduleRoleId,
                    ) || practitionerWithRoles.roles[0];

                    if (!nextPractitionerRole) {
                        throw new Error('This clinician cannot take bookings at this practice.');
                    }

                    const nextDate = formatAppointmentDateInput(appointment.start);
                    const nextStartTime = formatAppointmentTimeInput(appointment.start);
                    const nextEndTime = formatAppointmentTimeInput(appointment.end) || getEndTime(nextStartTime);

                    if (!nextDate || !nextStartTime) {
                        throw new Error('This appointment has no valid date and time.');
                    }

                    return {
                        practitionerWithRoles,
                        nextSchedule,
                        nextPractitionerRole,
                        scheduleRoleReference,
                        nextDate,
                        nextStartTime,
                        nextEndTime,
                    };
                };

                const scheduling = isPlacement ? undefined : resolveScheduling();

                if (!active) {
                    return;
                }

                initializedEditAppointmentIdRef.current = appointment.id;
                editBasis.open(appointment);
                setSelectedPatient(nextPatient);
                setPatientSearch(formatFhirHumanName(nextPatient.name, { emptyText: 'Selected patient' }));

                if (scheduling) {
                    setSelectedSchedule(scheduling.nextSchedule);
                    setChosenBlock(scheduling.nextSchedule);
                    setPractitionerRole(scheduling.nextPractitionerRole);
                    setPractitioner(scheduling.practitionerWithRoles.practitioner);
                    setSelectedPractitioner({
                        name: formatFhirHumanName(
                            scheduling.practitionerWithRoles.practitioner.name,
                            { emptyText: practitionerReference?.display || 'Unknown Practitioner' },
                        ),
                        role:
                            scheduling.scheduleRoleReference?.display ||
                            scheduling.nextSchedule.specialty?.[0]?.text ||
                            'Practitioner',
                    });
                }
                setSelectedAppointmentType(getAppointmentTypeValue(appointment));
                setSelectedVisitService(visitServiceIdFor(appointment, healthcareServicesList));
                setSelectedStatus(getReceptionistAppointmentStatus(appointment));
                setDescription(appointment.description || '');
                setReasonForVisit(appointment.reasonCode?.[0]?.text || '');
                setWhereTouched(false);
                setSiteFiltered(false);
                setChosenSiteId(undefined);
                setSelectedLocationFilter(
                    getReferenceIdFromString(
                        getAppointmentParticipantReference(appointment, ['Location'])?.reference,
                    ) ?? '',
                );
                if (scheduling) {
                    setSelectedMonth(getMonthKey(new Date(appointment.start as string)));
                    setSelectedDate(scheduling.nextDate);
                    setSelectedTime(scheduling.nextStartTime);
                    setSelectedEndTime(scheduling.nextEndTime);
                    appointmentSeedRef.current = { start: appointment.start as string, end: appointment.end };
                    initialScheduleIdRef.current = scheduling.nextSchedule.id;
                }
            } catch (error) {
                console.error('Failed to initialize receptionist appointment editor:', error);

                if (active) {
                    setEditInitializationError(getErrorMessage(error));
                }
            } finally {
                if (active) {
                    setInitializingEdit(false);
                }
            }
        };

        void initializeEditForm();

        return () => {
            active = false;
        };
    }, [
        appointment,
        extractReferenceType,
        fetchPatient,
        initialSchedule,
        practitionersList,
        schedulesList,
    ]);

    // The catalogue can arrive after the edit form was filled; map the visit's service once it does.
    useEffect(() => {
        if (!isEditMode || serviceTouched || selectedVisitService || healthcareServicesList.length === 0) return;
        const mapped = visitServiceIdFor(appointment, healthcareServicesList);
        if (mapped) setSelectedVisitService(mapped);
    }, [appointment, healthcareServicesList, isEditMode, selectedVisitService, serviceTouched]);

    // Seed a NEW booking from a calendar drag-select: the practitioner's schedule plus the exact time the
    // user dragged. Runs at most once - a re-seed would overwrite a deliberate change and make the form
    // feel possessed. The edit path has its own initialisation above and is deliberately excluded.
    //
    // The SERVICE is intentionally NOT seeded: the calendar knows the practitioner and the time, not what
    // the visit is for, and that is the one answer this flow now requires. If the service the user then
    // picks is not offered by the dragged schedule, handleVisitServiceChange clears the practitioner -
    // correct behaviour, because the service is what decides who can be booked.
    /**
 * SEED THE BOOKER'S OWN ANSWERS: themselves, and the patient they are in a visit with.
 *
 * Spencer, 2026-08-25: *"if we keep the option it should default to that practitioner and the
 * patient theyre in an encounter with if in an encounter."*
 *
 * What it replaces: the dialog opened with NOTHING chosen and offered every practitioner in the
 * practice, with nothing marking which one was you - while the page behind it was already filtered
 * to your own calendar. So a clinician standing on their own day had to find themselves in a list
 * of colleagues, and the likeliest slip was booking onto somebody else's calendar while the page
 * above still said their name.
 *
 * SimplePractice is the comparison Spencer asked about and it supports keeping the control: a
 * clinician there lands on their OWN calendar and books from it, because the product is built for
 * practices where the clinician is often the scheduler. The capability is right; the blank field
 * was the defect.
 *
 * SEEDS, NEVER OVERRIDES - the same rule as the drag-select seed below it and the appointments
 * page's own-schedule seed. It runs once, only while the field is still empty, so a re-render, a
 * re-fetch or a WebSocket update cannot yank the form off a deliberate choice.
 * A receptionist or admin has no own-practitioner to find and is left exactly as before: the
 * picker is their normal path and must not be disturbed.
 * Editing an existing appointment is excluded, like every other seed here.
 */
    /**
 * THE PATIENT HALF of Spencer's ruling - seeded immediately, because it depends on nothing else.
 *
 * Only while a VISIT IS OPEN, and only the visit's own Encounter.subject: a chart on screen
 * is not a visit, and with no visit open nothing is guessed.
 */
    const seededOwnPatientRef = useRef(false);
    // Which seed chose the patient, while it stands: a chart's own patient first, else the open visit's.
    const [seededFrom, setSeededFrom] = useState<'chart' | 'open-visit' | undefined>();
    useEffect(() => {
        if (isEditMode || seededOwnPatientRef.current) return;
        const seed = bookingPatientSeed(initialPatient, openVisitPatient);
        if (!seed) return;

        seededOwnPatientRef.current = true;
        if (!selectedPatient) {
            setSelectedPatient(seed.patient);
            setSeededFrom(seed.from);
        }
    }, [initialPatient, openVisitPatient, isEditMode]);

    const seededInitialRangeRef = useRef(false);
    // The instants a seeded booking opened on, re-read on the practice clock once that clock is known.
    const appointmentSeedRef = useRef<{ start: string; end?: string; shown?: string } | null>(null);
    useEffect(() => {
        if (isEditMode || seededInitialRangeRef.current || !initialStart) {
            return;
        }
        seededInitialRangeRef.current = true;

        if (initialSchedule) {
            setSelectedSchedule(initialSchedule);
            setChosenBlock(initialSchedule);
        }
        const startDate = formatAppointmentDateInput(initialStart);
        const startTime = formatAppointmentTimeInput(initialStart);
        setSelectedMonth(getMonthKey(new Date(initialStart)));
        setSelectedDate(startDate);
        setSelectedTime(startTime);
        setSelectedEndTime(
            (initialEnd ? formatAppointmentTimeInput(initialEnd) : '') || getEndTime(startTime),
        );
        appointmentSeedRef.current = { start: initialStart, end: initialEnd };
    }, [isEditMode, initialStart, initialEnd, initialSchedule]);

    useEffect(() => {
        const timeout = window.setTimeout(() => setPatientSearchTerm(patientSearch.trim()), 250);
        return () => window.clearTimeout(timeout);
    }, [patientSearch]);

    // searchPatients hides inactive records and says how many, so a hidden match is never "not found".
    const readPatientSearch = useCallback(async (term: string) => {
        try {
            const bundle: Bundle<Patient> = await searchPatients(term);
            return {
                patients: unpackBundle(bundle) as Patient[],
                excludedInactiveCount: (bundle as Partial<PatientSearchBundle>).excludedInactiveCount ?? 0,
                excludedMergedCount: (bundle as Partial<PatientSearchBundle>).excludedMergedCount ?? 0,
            };
        } catch (error) {
            console.error('Failed to load patients for appointment booking:', error);
            throw error;
        }
    }, [searchPatients, unpackBundle]);

    // Keyed on the settled term: an older query answering late is dropped, never listed under a newer one.
    const patientSearchRead = useKeyedRead(
        !isEditMode && !selectedPatient && patientSearchTerm ? patientSearchTerm : undefined,
        readPatientSearch,
    );
    const patientSearchPending = patientSearchTerm !== patientSearch.trim() || patientSearchRead.status === 'pending';
    const patientSearchResults = patientSearchRead.status === 'ready' ? patientSearchRead.value.patients : [];
    const excludedInactiveCount = patientSearchRead.status === 'ready' ? patientSearchRead.value.excludedInactiveCount : 0;
    const excludedMergedCount = patientSearchRead.status === 'ready' ? patientSearchRead.value.excludedMergedCount : 0;
    const patientError = patientSearchRead.status === 'failed' ? 'Could not load patients. Try again.' : undefined;

    useEffect(() => {
        if (!selectedPatient || isEditMode) {
            return;
        }

        window.requestAnimationFrame(() => {
            scrollAnchorRef.current?.scrollIntoView({
                behavior: 'smooth',
                block: 'end',
            });
        });
    // Only the task card grows under the reader now; the rest of the form is drawn from the start.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [
        activePrepForm,
        preparedTasks.length,
        taskAssignmentError,
    ]);

    /**
 * EVERY BLOCK THIS PRACTITIONER WORKS, each with its own windows.
 *
 * THE DEFECT THIS REPLACES, measured in a browser on 2026-08-27. This effect used to read the ONE
 * `selectedSchedule`, so a clinician with two periods had one of them invisible here:
 *
 * Schedules page, Thursday "9:00am - 11:00pm - Scheduled - Consultation"
 * this picker "Thu, 27 - not working" aria-disabled="true"
 *
 * The control was in the same list - Monday, from the FIRST period, was offered, and Saturday, covered
 * by nothing, was correctly refused. So availability was not broken; it was reading one period.
 * Extra hours could be saved and never booked, and the practice finds that out from a patient rather
 * than from the product.
 *
 * The patient flow already unioned its blocks (`bookingAvailabilityUnion.ts`). This is the same
 * question asked the same way on the staff side, so the two halves cannot answer it differently.
 *
 * THE SITE IS RESOLVED PER BLOCK, which the single-schedule version could not do. The clock a
 * block's hours are written in is its own physical site's, and a practitioner working two sites has
 * two clocks - taking the selected schedule's site would have written the other block's hours in the
 * wrong zone.
 */
    const practitionerSchedulesWithEvents = useMemo(() => {
        const practitionerId = practitioner?.id;
        if (!practitionerId) return [];

        const mine = schedulesForPractitioner(filteredSchedules, practitionerId, (schedule) =>
            getReferenceIdFromString(getScheduleRole(schedule)?.practitioner?.reference),
        );

        const perBlock = mine.map((schedule) => {
            const role = getScheduleRole(schedule);
            if (!role) return { schedule, siteId: undefined, events: [] as Array<AvailabilityEvent & { extendedProps?: { type?: string } }> };

            // `onlySites`, never `[0]`: a video-enabled schedule carries TWO Location actors, the
            // physical site and the org's virtual one, and a virtual Location has no clock of its own.
            // Taking the first would hand a telehealth schedule the virtual Location and fall through to
            // the org zone - right by luck for a single-site practice, wrong for a multi-site one.
            const scheduleSite = firstPhysicalSite(getScheduleLocationRefs(schedule, role), locationsList);

            return {
                schedule,
                siteId: scheduleSite?.id,
                events: getScheduleAvailabilityEvents(
                    schedule,
                    transformFromFhirPractitionerRole(role),
                    getBookingClockSite(schedule, role),
                ) as Array<AvailabilityEvent & { extendedProps?: { type?: string } }>,
            };
        });

        // AND THE UNION STOPS AT THE SITE THE DESK CHOSE.
        //
        // The picker lists one row per BLOCK and names the site on it. Unioning every block this person
        // works offered days that only their OTHER hospital's block covers, then offered that block's
        // hours under the row the desk had picked - and selecting such a day removed the Where field
        // rather than correcting it, so the booking was confirmed from a summary naming no site at all.
        // The server accepts it: nothing there compares a time to the schedule it is booked on.
        //
        // Narrowing by SITE rather than to the chosen block is what keeps the defect this union exists
        // for fixed - two periods at ONE site still union, which is the 2026-08-27 case.
        // A video-only block and an in-person block never share a day's hours: the row the desk picked books
        // one kind of visit, and a block of the other kind would file it where the server refuses it.
        const virtualLocationId = onlyVirtual(locationsList)[0]?.id;
        const videoOnly = (schedule: Schedule) => blockIsVideoOnly(
            getScheduleLocationRefs(schedule, getScheduleRole(schedule)).map((ref) => getReferenceIdFromString(ref.reference)),
            virtualLocationId,
        );
        return blocksAtChosenSite(blocksOfChosenKind(perBlock, chosenBlock, videoOnly), chosenSiteId);
    }, [filteredSchedules, practitioner, getScheduleRole, getScheduleAvailabilityEvents, transformFromFhirPractitionerRole, getScheduleLocationRefs, locationsList, chosenSiteId, chosenBlock, getBookingClockSite]);

    useEffect(() => {
        if (!selectedSchedule || !practitionerRole) {
            setAvailabilityEvents([]);
            return;
        }

        // Only true availability windows are bookable. getScheduleAvailabilityEvents also emits time-off
        // ('not-available') marker events into the same array; without dropping them, isTimeSlotAvailable
        // treats a time-off block as a bookable window and offers slots inside declared time off. That
        // filter lives in `unionAvailability`, shared with the bookability bands so the two cannot drift.
        setAvailabilityEvents(unionAvailability(practitionerSchedulesWithEvents));
    }, [practitionerSchedulesWithEvents, practitionerRole, selectedSchedule]);

    /**
 * THE DAY IS FILED AGAINST THE BLOCK THAT ACTUALLY COVERS IT.
 *
 * A Thursday selected from the union must be booked on a block that covers Thursday.
 *
 * It re-points ONLY when a different block owns the date. Setting it unconditionally would fight
 * the user's own choice on a day two blocks share, and re-pointing to the same value every render is
 * how an effect loops.
 */
    useEffect(() => {
        // One block left still re-points: a selected block the narrowing dropped, such as one that cannot
        // hold the chosen video visit, must not stay behind.
        if (!selectedDate || practitionerSchedulesWithEvents.length === 0) return;

        const owner = scheduleCoveringDate(practitionerSchedulesWithEvents, selectedDate, { chosen: selectedSchedule, time: selectedTime, zone: practiceZone });
        if (!owner || owner.id === selectedSchedule?.id) return;

        setSelectedSchedule(owner);

        const ownerRole = getScheduleRole(owner);
        if (ownerRole && ownerRole.id !== practitionerRole?.id) {
            setPractitionerRole(ownerRole);
        }
    }, [selectedDate, selectedTime, practiceZone, practitionerSchedulesWithEvents, selectedSchedule, practitionerRole, getScheduleRole]);

    const newerThanEdit = editBasis.newer;
    // A newer version saved elsewhere while this is open marks it changed, as a refused save does.
    const staleReason: StaleReason | null = staleOpening ?? (newerThanEdit ? 'changed' : null);

    // Reload record: the appointment as saved now, read by id, opens a new edit of it and discards this one's changes.
    const reloadEditedAppointment = async () => {
        const appointmentId = appointment?.id;
        if (!appointmentId) return;
        setConfirmingCompletion(false);
        editScope.renew();
        const reading = editScope.start();
        setReloading(true);
        setReloadError(undefined);
        try {
            const fresh = await reading.step(() => fetchAppointment(appointmentId, true, reading.transport));
            if (fresh?.resourceType !== 'Appointment' || fresh.id !== appointmentId) throw new Error('Not this appointment');
            initializedEditAppointmentIdRef.current = undefined;
            setStaleOpening(null);
            setSavedWithFollowUps([]);
            setFailedVisitRecordLine(undefined);
            setReopened(fresh);
            onAppointmentUpdated?.(fresh);
        } catch (error) {
            if (isSaveRetired(error) || !reading.belongs()) return;
            setReloadError('We could not load this appointment. Press Reload record to try again.');
        } finally {
            if (reading.belongs()) setReloading(false);
        }
    };

    // Keep the selected day's practice clock on every slot, including local staff.
    const practiceZoneNotice = useMemo(() => {
        if (!selectedSchedule || !practitionerRole || !selectedDate) return null;
        if (!practiceZone) return null;

        const noon = zonedWallClockToInstant(selectedDate, '12:00', practiceZone);

        return new Intl.DateTimeFormat('en-US', { timeZone: practiceZone, timeZoneName: 'short' })
            .formatToParts(noon).find((p) => p.type === 'timeZoneName')?.value ?? practiceZone;
    }, [selectedSchedule, practitionerRole, selectedDate, practiceZone]);

    // A task's visit uses the same named clock as the slots beside it.
    const appointmentClock = useMemo<AppointmentClock | undefined>(
        () => practiceZone ? { timeZone: practiceZone, named: Boolean(practiceZoneNotice) } : undefined,
        [practiceZone, practiceZoneNotice],
    );
    const editingCustomTaskDraft = useMemo(
        () => editingExistingTask && getAkashicTaskKind(editingExistingTask) === 'custom'
            ? getExistingCustomTaskDraft(editingExistingTask, appointment, appointmentClock)
            : undefined,
        [appointment, editingExistingTask, appointmentClock],
    );

    // The clock the dates and times are drawn on, and the one the write reads the choice back on. With no
    // practice clock the write is refused; the viewer's clock only gives that refusal something to sit beside.
    const gridZone = practiceZone ?? viewerTimeZone();

    // The picker offers all of these blocks' windows. Held times from one block cover only its own hours.
    const busySchedules = useMemo(() => {
        if (!selectedSchedule?.id || !selectedDate) return [];
        const covering = blocksCoveringDate(practitionerSchedulesWithEvents, selectedDate, gridZone);
        return covering.length ? covering.map(({ schedule }) => schedule) : [selectedSchedule];
    }, [gridZone, practitionerSchedulesWithEvents, selectedDate, selectedSchedule]);
    const slotKey = busySchedules.length
        ? `${busySchedules.map(({ id }) => id).sort().join(',')}|${selectedDate}|${gridZone}`
        : undefined;
    const readSlots = useCallback(async (key: string) => {
        const [, date, zone] = key.split('|');
        const { start, end } = slotReadWindow(date, [zone]);
        try {
            // Every block's Slots and held-time read have to succeed before the picker offers a time.
            return await readBusyTimes(busySchedules, start, end, {
                fetchSlots, fetchHeldTimes, unpack: (bundle) => filterAndUnpackBundle(bundle, 'Slot') as Slot[],
            });
        } catch (error) {
            console.error('Failed to load slots:', error);
            throw error;
        }
    }, [busySchedules, fetchSlots, fetchHeldTimes, filterAndUnpackBundle]);
    // Failed is not free.
    const slotRead = useKeyedRead(slotKey, readSlots, slotReadAttempt);
    const slots = useMemo(() => (slotRead.status === 'ready' ? slotRead.value.slots : []), [slotRead]);
    const heldTimes = useMemo(() => (slotRead.status === 'ready' ? slotRead.value.held : []), [slotRead]);
    const slotsFailed = slotRead.status === 'failed';
    const loadingSlots = slotRead.status === 'pending';
    // A booking or cancellation on any block contributing to the picker can change the list.
    useHeldSlotBroadcast((slot) => {
        if (slotKey && busySchedules.some(({ id }) => slot.schedule?.reference === `Schedule/${id}`)) {
            setSlotReadAttempt((attempt) => attempt + 1);
        }
    });

    const bookableDates = useMemo(
        () => monthAvailability(
            dateOptions.map((option) => option.value),
            availabilityEvents,
            { now: new Date(), durationMinutes: selectedDurationMinutes, timeZone: gridZone },
        ),
        [dateOptions, availabilityEvents, selectedDurationMinutes, gridZone],
    );

    // A booking that opened on an existing time shows it on the practice clock once that clock is known,
    // and again if it resolves differently, until someone picks another date or time.
    useEffect(() => {
        const seed = appointmentSeedRef.current;
        if (!seed || !practiceZone) return;
        if (seed.shown && seed.shown !== `${selectedDate} ${selectedTime}`) {
            appointmentSeedRef.current = null;
            return;
        }
        const start = new Date(seed.start);
        const date = calendarDateInZone(start, practiceZone);
        const time = wallClockInZone(start, practiceZone);
        seed.shown = `${date} ${time}`;
        setSelectedMonth(date.slice(0, 7));
        setSelectedDate(date);
        setSelectedTime(time);
        setSelectedEndTime(seed.end ? wallClockInZone(new Date(seed.end), practiceZone) : getEndTime(time));
    }, [practiceZone, selectedDate, selectedTime]);


    const selectedPatientLine = selectedPatient
        ? [formatFhirHumanName(selectedPatient.name, { emptyText: 'Selected patient' }), patientSearchResultLine(selectedPatient)]
            .filter(Boolean).join(' · ')
        : '';
    const canShowPatientSearchDropdown = isPatientSearchOpen && patientSearch.trim().length > 0 && !selectedPatient;
    const hasPatientSearchResults = !patientSearchPending && patientSearchResults.length > 0;
    const activePatientId = canShowPatientSearchDropdown && hasPatientSearchResults && patientSearchResults[activePatientIndex]
        ? `${patientResultsId}-${activePatientIndex}`
        : undefined;
    useEffect(() => {
        if (activePatientId) document.getElementById(activePatientId)?.scrollIntoView?.({ block: 'nearest' });
    }, [activePatientId]);

    // The blocks' busy Slots and the practitioner's held time; a visit being moved keeps its own time
    // while its own host is the practitioner being booked, on whichever of their Schedules it moves to.
    const busyRanges = useMemo(() => deskBusyRanges({
        slots,
        held: heldTimes,
        appointment,
        originalSlotId: getAppointmentSlotId(appointment),
        practitionerId: practitioner?.id,
        selectedDate,
        dayStartMs: selectedDate ? zonedWallClockToInstant(selectedDate, '00:00', gridZone).getTime() : undefined,
    }), [appointment, gridZone, heldTimes, practitioner?.id, selectedDate, slots]);

    /**
     * THE DESK'S CANDIDATE STARTS COME FROM THE BLOCK, THE SAME WAY THE PATIENT'S DO.
     *
     * This walked a hand-typed 96-entry ladder of quarter-hours across the whole day and kept whatever
     * survived the availability check. That was invisible while every grid was a fixed step - but the
     * increment is now a choice the practice makes on the schedule block, 10, 15, 20 or 30, and the
     * patient's grid reads it. A fixed ladder here means the two surfaces DISAGREE ABOUT WHICH START
     * TIMES EXIST: on a block set to 30 the desk would still offer 9:15, book it, and the patient would
     * never have been able to choose that time for themselves.
     *
     * ONE INCREMENT, FROM `selectedSchedule`, because that is the block the appointment is filed against -
     * the effect above re-points it to whichever block actually covers the chosen date. The patient's
     * flow derives one per WINDOW instead, because an "any location" date there can span two blocks that
     * chose differently; here the day already belongs to one.
     *
     * THE FILTERS BELOW ARE UNCHANGED. Generating a start says only that the block offers it; whether the
     * service fits before the window closes and whether the time is already taken are the same two
     * questions asked the same way.
     */
    const blockStartTimes = useMemo(() => {
        const increment = getScheduleSlotIncrement(selectedSchedule);
        const seen = new Set<string>();
        const wallClock = (value: string | Date) => wallClockInZone(new Date(value), gridZone);
        const dateOf = (value: string | Date) => calendarDateInZone(new Date(value), gridZone);

        for (const event of availabilityEvents) {
            if (dateOf(event.start) !== selectedDate) continue;

            // The end goes through windowEndOnDay so an all-day window, which closes at the NEXT
            // midnight, is not reduced to the same 00:00 it opened at.
            const endOnDay = windowEndOnDay(
                selectedDate,
                dateOf(event.end),
                wallClock(event.end),
            );

            for (const time of slotStartTimes(wallClock(event.start), endOnDay, increment)) {
                // Two windows can overlap on one day; the same start offered twice is one choice.
                seen.add(time);
            }
        }

        return Array.from(seen).sort();
    }, [availabilityEvents, gridZone, selectedDate, selectedSchedule]);

    const availableTimeOptions = useMemo(
        () =>
            blockStartTimes
                .filter((time) => {
                    const [h, m] = time.split(':').map(Number);
                    const candStart = h * 60 + m;
                    const candEnd = candStart + selectedDurationMinutes;
                    // Exclude any grid start whose [start, start+duration) overlaps a busy range.
                    return !busyRanges.some((r) => candStart < r.endMin && r.startMin < candEnd);
                })
                .filter((time) => isTimeSlotAvailable(time, selectedDate, availabilityEvents, selectedDurationMinutes, gridZone))
                .map((time) => ({
                    value: time,
                    label: formatTimeForDisplay(time, practiceZoneNotice),
                    end: getEndTime(time, selectedDurationMinutes),
                })),
        [availabilityEvents, blockStartTimes, busyRanges, gridZone, selectedDate, selectedDurationMinutes, practiceZoneNotice],
    );

    const pickStanding = pickedTimeStanding(slotRead.status, selectedTime, availableTimeOptions.map(({ value }) => value));
    // A details-only edit can keep the exact stored interval on its original schedule, even off the current grid.
    const keepsOwnTime = Boolean(appointment?.id && !isPlacement && selectedSchedule?.id
        && selectedSchedule.id === initialScheduleIdRef.current && practiceZone && selectedDate && selectedTime && selectedEndTime
        && zonedWallClockToInstant(selectedDate, selectedTime, practiceZone).getTime() === Date.parse(appointment.start ?? '')
        && zonedWallClockToInstant(intervalEndDate(selectedDate, selectedTime, selectedEndTime), selectedEndTime, practiceZone).getTime()
            === Date.parse(appointment.end ?? ''));
    const pickedTimeUnavailable = pickStanding === 'retire-pick' && !keepsOwnTime;
    const timeCanBeSaved = slotRead.status === 'ready' && (keepsOwnTime || pickStanding === 'actionable');
    const sendTimeStanding: SendStanding = {
        epoch: JSON.stringify([slotKey, slotReadAttempt, selectedSchedule?.id, selectedDurationMinutes, selectedEndTime]),
        standing: timeCanBeSaved ? 'actionable' : pickStanding,
        picked: selectedTime,
    };
    const sendTimeStandingRef = useRef(sendTimeStanding);
    sendTimeStandingRef.current = nextSendStanding(sendTimeStandingRef.current, sendTimeStanding);

    const requireBookableTime = () => {
        if (timeCanBeSaved) return true;
        setBookingRefusal('Check the available times and choose a time before saving.');
        return false;
    };
    const timesChanged = 'Available times changed. Check the time and try again.';
    const admitTimeHold = (transport: SaveTransport, timeAtPress: SendStanding): SaveTransport => ({
        ...transport,
        admit: (phase) => {
            transport.admit(phase);
            if (phase !== 'answer' && timeAtPress !== sendTimeStandingRef.current) throw new Error(timesChanged);
        },
    });

    const resetPreparedTaskState = () => {
        setTaskAssignmentAction('');
        setActivePrepForm(null);
        setPreparedTasks([]);
        setBookedAppointment(null);
        setTaskAssignmentError(undefined);
    };

    const getNextPrepTaskId = (kind: PreparedTask['kind']) => {
        prepTaskSequenceRef.current += 1;
        return `${kind}-${Date.now()}-${prepTaskSequenceRef.current}`;
    };

    const handleTaskAssignmentAction = (value: string) => {
        setTaskAssignmentAction('');
        setTaskAssignmentError(undefined);
        setTaskMutationError(undefined);
        setEditingExistingTask(undefined);

        if (value === 'questionnaire') {
            setActivePrepForm('questionnaire');
        }

        if (value === 'custom') {
            setActivePrepForm('custom');
        }
    };

    const handlePrepareQuestionnaire = (questionnaire: Questionnaire, priority: TaskPriority) => {
        const alreadyPrepared = preparedTasks.some(
            item => item.kind === 'questionnaire' && item.questionnaire.id === questionnaire.id,
        );

        if (alreadyPrepared) {
            toast.info('That questionnaire is already included.', {
                position: 'top-right',
            });
            return;
        }

        setPreparedTasks(current => [
            ...current,
            {
                id: getNextPrepTaskId('questionnaire'),
                kind: 'questionnaire',
                questionnaire,
                priority,
            },
        ]);
    };

    const handlePrepareCustomTask = (taskInput: CustomTaskAssignmentDraft) => {
        setPreparedTasks(current => [
            ...current,
            {
                id: getNextPrepTaskId('custom'),
                kind: 'custom',
                taskInput,
            },
        ]);
    };

    const removePreparedTask = (preparedTaskId: string) => {
        setPreparedTasks(current => current.filter(item => item.id !== preparedTaskId));
        setTaskAssignmentError(undefined);
    };

    const replaceExistingTask = (updatedTask: Task) => {
        setExistingTasks((currentTasks) =>
            currentTasks.map((task) =>
                task.id === updatedTask.id ? updatedTask : task,
            ),
        );
    };

    const handleEditExistingTask = (task: Task) => {
        if (task.status === 'completed' || !task.id) {
            return;
        }

        if (getAkashicTaskKind(task) === 'legacy') {
            toast.info('This task can be removed here, but must be edited from the patient Tasks view.', {
                position: 'top-right',
            });
            return;
        }

        setActivePrepForm(null);
        setTaskAssignmentAction('');
        setTaskAssignmentError(undefined);
        setTaskMutationError(undefined);
        setEditingExistingTask(task);
    };

    const handleUpdateExistingCustomTask = async (
        taskInput: CustomTaskAssignmentDraft,
    ) => {
        const task = editingExistingTask;

        if (!task?.id || getAkashicTaskKind(task) !== 'custom') {
            throw new Error('We could not open this task. Try again.');
        }

        if (task.status === 'completed') {
            throw new Error('Completed tasks are read-only.');
        }

        // As on create: a next-appointment task stores its mode alone, so the resolver follows
        // whichever visit is soonest. Pinning it here froze it to one visit.
        const pinsAnAppointment = taskDueModePinsAnAppointment(taskInput.dueMode);
        const taskAppointment = !pinsAnAppointment
            ? undefined
            : taskInput.appointmentSource === 'current' ||
                (taskInput.appointment?.id && taskInput.appointment.id === appointment?.id)
                ? appointment
                : taskInput.appointment;
        const requiresAppointment =
            taskInput.dueMode === 'this-appointment' ||
            taskInput.dueMode === 'specific-appointment';

        if (requiresAppointment && !taskAppointment?.id) {
            throw new Error('Select the appointment this task belongs to.');
        }

        const appointmentReference = taskAppointment?.id
            ? createReferenceObject(
                'Appointment',
                taskAppointment.id,
                formatCustomTaskAppointmentDisplay(taskAppointment),
            )
            : undefined;
        const preservedExtensions = (task.extension || []).filter(
            (extension) =>
                extension.url !== AKASHIC_TASK_DUE_MODE_EXTENSION &&
                extension.url !== AKASHIC_TASK_RECURRENCE_FREQUENCY_EXTENSION &&
                extension.url !== AKASHIC_TASK_APPOINTMENT_EXTENSION,
        );
        const nextExtensions: NonNullable<Task['extension']> = withDocumentRequestExtension([
            ...preservedExtensions,
            {
                url: AKASHIC_TASK_DUE_MODE_EXTENSION,
                valueCode: taskInput.dueMode,
            },
            ...(taskInput.dueMode === 'recurring' && taskInput.recurrenceFrequency
                ? [
                    {
                        url: AKASHIC_TASK_RECURRENCE_FREQUENCY_EXTENSION,
                        valueCode: taskInput.recurrenceFrequency,
                    },
                ]
                : []),
            ...(appointmentReference
                ? [
                    {
                        url: AKASHIC_TASK_APPOINTMENT_EXTENSION,
                        valueReference: appointmentReference,
                    },
                ]
                : []),
        ], taskInput.documentRequest);
        const nextBasedOn = [
            ...(task.basedOn || []).filter(
                (reference) => !reference.reference?.startsWith('Appointment/'),
            ),
            ...(appointmentReference ? [appointmentReference] : []),
        ];
        const resolvedDueDate = taskAppointment?.start ||
            (taskInput.dueMode === 'date' || taskInput.dueMode === 'recurring'
                ? taskInput.dueDate
                : undefined);
        const nextRestriction: NonNullable<Task['restriction']> = {
            ...(task.restriction || {}),
            ...(task.restriction?.period
                ? { period: { ...task.restriction.period } }
                : {}),
        };

        if (resolvedDueDate) {
            nextRestriction.period = {
                ...(nextRestriction.period || {}),
                end: resolvedDueDate,
            };
        } else if (nextRestriction.period) {
            const remainingPeriod = { ...nextRestriction.period };
            delete remainingPeriod.end;
            nextRestriction.period = Object.keys(remainingPeriod).length > 0
                ? remainingPeriod
                : undefined;
        }

        const hasRestriction = Boolean(
            nextRestriction.repetitions ||
            nextRestriction.recipient?.length ||
            nextRestriction.period?.start ||
            nextRestriction.period?.end,
        );

        setTaskMutationId(task.id);
        setTaskMutationError(undefined);

        try {
            const updatedTask = await updateTask(applyCustomTaskEdit(task, {
                title: taskInput.title,
                instructions: taskInput.instructions,
                priority: taskInput.priority,
                extension: nextExtensions,
                basedOn: nextBasedOn.length > 0 ? nextBasedOn : undefined,
                restriction: hasRestriction ? nextRestriction : undefined,
                lastModified: new Date().toISOString(),
            }));

            if (appointment?.id && (taskAppointment?.id === appointment.id || !pinsAnAppointment)) {
                replaceExistingTask(updatedTask);
            } else {
                setExistingTasks((currentTasks) =>
                    currentTasks.filter((currentTask) => currentTask.id !== updatedTask.id),
                );
            }
            toast.success('Task updated.', {
                position: 'top-right',
            });
            onTasksChanged?.();
        } catch (error) {
            const message = `We could not update the task. ${getErrorMessage(error)}`;
            setTaskMutationError(message);
            throw new Error(message);
        } finally {
            setTaskMutationId(undefined);
        }
    };

    const handleUpdateExistingQuestionnaireTask = async (
        questionnaire: Questionnaire,
        priority: TaskPriority,
    ) => {
        const task = editingExistingTask;

        if (!task?.id || getAkashicTaskKind(task) !== 'questionnaire') {
            throw new Error('We could not open this questionnaire task. Try again.');
        }

        if (task.status === 'completed') {
            throw new Error('Completed tasks are read-only.');
        }

        if (!questionnaire.id) {
            throw new Error('Select a saved questionnaire.');
        }

        const questionnaireTitle = getQuestionnaireLabel(questionnaire);

        setTaskMutationId(task.id);
        setTaskMutationError(undefined);

        try {
            const updatedTask = await updateTask({
                ...task,
                description: `Complete questionnaire: ${questionnaireTitle}`,
                priority,
                focus: createReferenceObject(
                    'Questionnaire',
                    questionnaire.id,
                    questionnaireTitle,
                ),
                lastModified: new Date().toISOString(),
            });

            replaceExistingTask(updatedTask);
            toast.success('Questionnaire task updated.', {
                position: 'top-right',
            });
            onTasksChanged?.();
        } catch (error) {
            const message = `We could not update the questionnaire task. ${getErrorMessage(error)}`;
            setTaskMutationError(message);
            throw new Error(message);
        } finally {
            setTaskMutationId(undefined);
        }
    };

    const handleDeleteExistingTask = async () => {
        const task = taskPendingDeletion;

        if (!task?.id || task.status === 'completed') {
            setTaskPendingDeletion(undefined);
            return;
        }

        setTaskMutationId(task.id);
        setTaskMutationError(undefined);

        try {
            await deleteTask(task);
            setExistingTasks((currentTasks) =>
                currentTasks.filter((currentTask) => currentTask.id !== task.id),
            );

            if (editingExistingTask?.id === task.id) {
                setEditingExistingTask(undefined);
            }

            setTaskPendingDeletion(undefined);
            toast.success('Task deleted.', {
                position: 'top-right',
            });
            onTasksChanged?.();
        } catch (error) {
            const message = `We could not delete the task. ${getErrorMessage(error)}`;
            setTaskMutationError(message);
            toast.error(message, {
                position: 'top-right',
            });
        } finally {
            setTaskMutationId(undefined);
        }
    };

    const closePatientSearch = () => {
        cancelPatientSearchBlur();
        setIsPatientSearchOpen(false);
        setActivePatientIndex(-1);
    };

    const handlePatientSearchKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === 'Escape' && canShowPatientSearchDropdown) {
            event.preventDefault();
            closePatientSearch();
            return;
        }
        if (selectedPatient || !patientSearch.trim() || !hasPatientSearchResults) return;

        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            setIsPatientSearchOpen(true);
            const direction = event.key === 'ArrowDown' ? 1 : -1;
            const count = patientSearchResults.length;
            setActivePatientIndex((index) => {
                if (index < 0) return direction === 1 ? 0 : count - 1;
                return (index + direction + count) % count;
            });
        } else if (event.key === 'Enter' && activePatientId) {
            event.preventDefault();
            handleSelectPatient(patientSearchResults[activePatientIndex]);
        }
    };

    // The first patient keeps the visit already filled in; a different patient is a new booking.
    const handleSelectPatient = (patient: Patient) => {
        if (selectedPatient && selectedPatient.id !== patient.id) {
            setSelectedRoleFilter('');
            setSelectedLocationFilter('');
            handleClearSelectedPractitioner();
        }
        resetPreparedTaskState();
        setSeededFrom(undefined);
        setSelectedPatient(patient);
        setPatientSearch(formatFhirHumanName(patient.name, { emptyText: 'Selected patient' }));
        closePatientSearch();
    };

    const handleClearSelectedPatient = () => {
        if (bookedAppointment || isEditMode) {
            return;
        }

        resetPreparedTaskState();
        setSeededFrom(undefined);
        setSelectedPatient(null);
        setPatientSearch('');
        closePatientSearch();
        setSelectedRoleFilter('');
        setSelectedLocationFilter('');
        handleClearSelectedPractitioner();
    };

    function handleClearSelectedPractitioner() {
        if (bookedAppointment) {
            return;
        }

        setSelectedSchedule(null);
        setChosenSiteId(undefined);
        setChosenBlock(null);
        setSelectedPractitioner(null);
        setPractitionerRole(null);
        setPractitioner(undefined);
        setSelectedAppointmentType('');
        setSelectedVisitService('');
        setSelectedMonth(getMonthKey(new Date()));
        setSelectedDate('');
        setSelectedTime('');
        setSelectedEndTime('');
        setAvailabilityEvents([]);
    }

    /**
 * Change WHO, keeping WHY and WHAT - because the service is upstream of the practitioner, not
 * downstream of them.
 *
 * `handleClearSelectedPractitioner` above resets the whole visit, which is right when the PATIENT
 * changes: a new patient is a new booking. It is wrong for changing the clinician, where the desk
 * has already answered the two questions that decide who is even offered. Clearing them sends the
 * booker back to the start of the form for correcting one field.
 *
 * IT ALSO FIXED A SECOND-ORDER BUG. `handleVisitServiceChange` sets the new service and then, when
 * the selected block does not offer it, called the full reset - which cleared the service that had
 * just been chosen. So picking a service the current practitioner does not provide silently emptied
 * the field instead of changing who was available.
 *
 * Date, time and slots DO go: they belong to the block being abandoned, and a time from somebody
 * else's calendar is the one thing here that must never survive.
 */
    function handleChangeSelectedPractitioner() {
        if (bookedAppointment) {
            return;
        }

        setSelectedSchedule(null);
        setChosenSiteId(undefined);
        setChosenBlock(null);
        setSelectedPractitioner(null);
        setPractitionerRole(null);
        setPractitioner(undefined);
        setSelectedMonth(getMonthKey(new Date()));
        setSelectedDate('');
        setSelectedTime('');
        setSelectedEndTime('');
        setAvailabilityEvents([]);
    }

    // Changing the service can invalidate an already-chosen practitioner - the service is what decides
    // which practitioners are bookable, so a schedule that does not offer the new service must not stay
    // selected underneath it. Mirrors handleRoleFilterChange directly below, which solved the identical
    // problem for the role filter. Without this, seeding a practitioner (the calendar drag path) and then
    // choosing a service would leave a selection that `filteredSchedules` no longer contains.
    /**
 * THE CANDIDATE SET IS THE DESK'S OWN PICKER LIST, AND THAT IS THE WHOLE OF CONTROL ②.
 *
 * The receptionist and a patient do not see the same services - self-booking is a per-service
 * tri-state and the desk can book things a patient cannot. An assistant fed the wrong list would
 * turn a suggestion into a privilege escalation wearing a helpful hat.
 *
 * `mapSuggestionsToBookableServices` honours ONLY ids present in the options it is handed and
 * takes the DISPLAY from that option rather than from the model - so passing
 * `visitServiceOptions`, the list the manual Select renders, makes it structurally impossible
 * for this to surface something the front desk could not have chosen by hand. It is the same
 * property that drops a hallucinated or stale id.
 *
 * NO ERROR BRANCH, DELIBERATELY. `matchService` fails open to `[]` on anything - an unreachable
 * model, a refusal, a timeout - and the desk simply picks a service the way it always did. Being
 * told that an optional convenience failed is worse than not noticing it did.
 */
    const runServiceSuggest = useCallback(async () => {
        const reason = reasonForVisit.trim();
        if (!reason) return;

        setSuggestLoading(true);
        setSuggestTried(true);

        const api = await matchService(reason);

        setServiceSuggestions(mapSuggestionsToBookableServices(
            api.suggestions,
            visitServiceOptions.map((service) => ({
                id: service.id as string,
                display: service.name ?? (service.id as string),
            })),
            { minConfidence: SUGGESTION_CONFIDENCE_FLOOR, maxSuggestions: 4 },
        ));
        setSuggestLoading(false);
    }, [reasonForVisit, matchService, visitServiceOptions]);

    /**
 * The practitioners this desk could book for the chosen service, ORG-WIDE.
 *
 * DELIBERATELY NOT `filteredSchedules`, and this is the one judgement in this half. Location and
 * role are the receptionist's own NARROWING, not a permission - they can be cleared with one click.
 * `bookableSchedules` is the desk's authority on who may be booked at all (it already carries the
 * clinician-seat gate), so ranking over it means the assist can never surface somebody the front
 * desk could not have chosen by hand, which is control 2. Every id the model returns is then
 * grounded back against this same list by `mapPractitionerRankings`, so a hallucinated or stale one
 * is dropped rather than rendered.
 *
 * Location-invariant on purpose, mirroring the patient flow: a location toggle must not re-rank.
 * It reframes the DISPLAY site (`preferLocationId`) and flags a suggestion as cross-location, and
 * that is all.
 */
    const bookablePractitionersForRank = useMemo<BookablePractitioner[]>(() => {
        if (!selectedVisitService) return [];
        const locationNameById = new Map<string, string>();
        for (const loc of locationsList) {
            if (loc.id) locationNameById.set(loc.id, loc.name || loc.id);
        }
        const candidates: BookablePractitionerCandidate[] = bookableSchedules
            .filter((schedule) =>
                (schedule.actor ?? []).some(
                    (ref) => ref.reference === `HealthcareService/${selectedVisitService}`,
                ),
            )
            .map((schedule) => {
                const role = getScheduleRole(schedule);
                const practitionerActorRef = schedule.actor?.find(
                    (ref) => extractReferenceType(ref) === 'Practitioner',
                );
                return {
                    practitionerRoleId: role?.id,
                    // The same source the manual practitioner Select renders.
                    display: practitionerActorRef?.display || 'Unknown Practitioner',
                    specialty: role?.specialty,
                    locationRefs: getScheduleLocationRefs(schedule, role),
                };
            });
        return buildBookablePractitioners(candidates, {
            locationNameById,
            preferLocationId: selectedLocationFilter || undefined,
        });
    }, [
        selectedVisitService,
        selectedLocationFilter,
        bookableSchedules,
        getScheduleRole,
        getScheduleLocationRefs,
        extractReferenceType,
        locationsList,
    ]);

    /**
 * ASKED FOR, NEVER AUTOMATIC - and that is the deliberate difference from the patient flow.
 *
 * The patient's version re-fetches whenever the typed reason changes, because a patient who does
 * not know the practice needs the help volunteered. A receptionist types fast with a caller on the
 * line, so the same wiring would put a Bedrock round trip behind every keystroke. This is one call
 * per press, and it matches the service half in the same dialog rather than introducing a second
 * idiom two fields apart.
 *
 * `qualifiesForRecommendation` still guards it: with fewer than two candidates there is nothing to
 * disambiguate, and with one specialty and no name in the reason there is no question to ask.
 *
 * NO ERROR BRANCH, same as the service half. `matchPractitioner` fails open to `[]`, so an
 * unreachable model and a genuine no-match arrive identically and neither is actionable at a desk.
 */
    const runPractitionerSuggest = useCallback(async () => {
        const reason = reasonForVisit.trim();
        if (!reason || !selectedVisitService) return;

        setPractitionerSuggestLoading(true);
        setPractitionerSuggestTried(true);

        if (!qualifiesForRecommendation(bookablePractitionersForRank, reason)) {
            setPractitionerRankings([]);
            setPractitionerSuggestLoading(false);
            return;
        }

        const rankings = await matchPractitioner(reason, selectedVisitService);
        setPractitionerRankings(rankings);
        setPractitionerSuggestLoading(false);
    }, [reasonForVisit, selectedVisitService, bookablePractitionersForRank, matchPractitioner]);

    // Pure and location-dependent, so switching the location filter re-marks what is cross-location
    // WITHOUT re-ranking. Display, specialty and site always come from the bookable list, never the API.
    const practitionerRecommendations = useMemo<PractitionerRecommendation[]>(
        () =>
            mapPractitionerRankings(practitionerRankings, bookablePractitionersForRank, {
                selectedLocationId: selectedLocationFilter || undefined,
            }),
        [practitionerRankings, bookablePractitionersForRank, selectedLocationFilter],
    );

    const handleVisitServiceChange = (nextVisitService: string) => {
        setServiceTouched(true);
        setSelectedVisitService(nextVisitService);
        // A new service invalidates the ranking - it was computed for the old one, and leaving it on
        // screen would offer practitioners against a service they may not provide.
        setPractitionerRankings([]);
        setPractitionerSuggestTried(false);

        if (nextVisitService && selectedSchedule) {
            const offersService = (selectedSchedule.actor ?? []).some(
                (ref) => ref.reference === `HealthcareService/${nextVisitService}`,
            );
            if (!offersService) {
                handleChangeSelectedPractitioner();
            }
        }
    };

    const handleRoleFilterChange = (roleCode: string) => {
        setSelectedRoleFilter(roleCode);
        // The location is NOT cleared here - see the effect above locationFilterOptions. Clearing it
        // unconditionally silently turned a video booking into an in-person one.
        if (roleCode && selectedSchedule) {
            const role = getScheduleRole(selectedSchedule);
            if (!role || !getPractitionerRoleOrganizationCodings(role).some((c) => c.code === roleCode)) {
                handleClearSelectedPractitioner();
            }
        }
    };

    const handleLocationFilterChange = (locationId: string) => {
        setSelectedLocationFilter(locationId);
        if (isEditMode) {
            setWhereTouched(true);
            setSiteFiltered(Boolean(locationId));
        }
        if (locationId && selectedSchedule) {
            const role = getScheduleRole(selectedSchedule);
            // "All locations" (no Location on the schedule) practices everywhere, so it stays selected for
            // any chosen site; only clear when the schedule has an explicit site that doesn't match.
            const roleLocations = getScheduleLocationRefs(selectedSchedule, role);
            const matchesLocation =
                Boolean(role) &&
                (roleLocations.length === 0 ||
                    roleLocations.some((loc) => getReferenceIdFromString(loc.reference) === locationId));
            if (!matchesLocation) {
                handleClearSelectedPractitioner();
            }
        }
    };

    const handleScheduleChange = (scheduleId: string, recommendedSite?: string) => {
        const schedule = schedulesList.find((item) => item.id === scheduleId);

        if (!schedule) {
            toast.error('We could not find this schedule.', { position: 'top-right' });
            return;
        }

        const practitionerRoleRef: Reference | undefined = schedule.actor?.find(
            (reference) => extractReferenceType(reference) === 'PractitionerRole',
        );
        const practitionerRef: Reference | undefined = schedule.actor?.find(
            (reference) => extractReferenceType(reference) === 'Practitioner',
        );
        const extractedPractitionerRoleId = practitionerRoleRef
            ? extractReferenceId(practitionerRoleRef)
            : undefined;
        const practitionerRoleId = Array.isArray(extractedPractitionerRoleId)
            ? extractedPractitionerRoleId[0]
            : extractedPractitionerRoleId;
        const practitionerId = getReferenceIdFromString(practitionerRef?.reference);

        const practitionerWithRoles = practitionersList.find((item) =>
            practitionerRoleId
                ? item.roles.some((role) => role.id === practitionerRoleId)
                : item.practitioner.id === practitionerId,
        );

        if (!practitionerWithRoles) {
            toast.error('We could not find the clinician for this schedule.', { position: 'top-right' });
            return;
        }

        const nextPractitionerRole = practitionerWithRoles.roles.find(
            (role) => role.id === practitionerRoleId,
        ) || practitionerWithRoles.roles[0];

        if (!nextPractitionerRole) {
            toast.error('We could not find this clinician at this practice.', { position: 'top-right' });
            return;
        }

        const nextPractitioner = practitionerWithRoles.practitioner;
        const practitionerName = formatFhirHumanName(nextPractitioner.name, {
            emptyText:
                practitionerRoleRef?.display ||
                practitionerRef?.display ||
                'Unknown Practitioner',
        });

        const blockRefs = getScheduleLocationRefs(schedule, nextPractitionerRole);
        const blockSite = firstPhysicalSite(blockRefs, locationsList)?.id;
        if (isEditMode && appointment) {
            const bookedSite = getReferenceIdFromString(getAppointmentParticipantReference(appointment, ['Location'])?.reference);
            const filteredSite = recommendedSite ?? (siteFiltered ? selectedLocationFilter : '');
            const site = siteForChosenBlock(bookedSite, blockRefs, locationsList, filteredSite);
            setSelectedLocationFilter(site);
            setWhereTouched(true);
        }
        setSelectedSchedule(schedule);
        setChosenBlock(schedule);
        setChosenSiteId(blockSite);
        setPractitionerRole(nextPractitionerRole);
        setPractitioner(nextPractitioner);
        setSelectedPractitioner({
            name: practitionerName,
            role:
                practitionerRoleRef?.display ||
                schedule.specialty?.[0]?.text ||
                'Practitioner',
        });
        setSelectedDate('');
        setSelectedTime('');
        setSelectedEndTime('');
    };

    /**
 * Taking a suggestion routes through the SAME handlers a manual pick uses, never a raw setter, so
 * nothing downstream can tell which way the practitioner was chosen - the same property the service
 * half has.
 *
 * The cross-location branch is why this is not a one-liner. The candidate set is org-wide, so a
 * suggestion can name somebody the current location filter excludes; selecting them without moving
 * the filter would leave the dialog showing a practitioner its own picker no longer lists. Moving
 * the filter first goes through `handleLocationFilterChange`, which reconciles the rest.
 */
    const handlePractitionerRecommendationSelect = (rec: PractitionerRecommendation) => {
        if (rec.crossLocation && rec.locationId) {
            handleLocationFilterChange(rec.locationId);
        }
        // Prefer a block at the suggested site; fall back to any bookable block for that role, because an
        // org-wide role carries no site of its own and must still be selectable.
        const scheduleForRec =
            bookableSchedules.find(
                (schedule) =>
                    getScheduleRole(schedule)?.id === rec.practitionerRoleId &&
                    (schedule.actor ?? []).some(
                        (ref) => ref.reference === `HealthcareService/${selectedVisitService}`,
                    ) &&
                    (!rec.locationId ||
                        getScheduleLocationRefs(schedule, getScheduleRole(schedule)).some(
                            (loc) => getReferenceIdFromString(loc.reference) === rec.locationId,
                        )),
            ) ??
            bookableSchedules.find(
                (schedule) => getScheduleRole(schedule)?.id === rec.practitionerRoleId,
            );
        if (scheduleForRec?.id) {
            handleScheduleChange(scheduleForRec.id, rec.crossLocation ? rec.locationId : undefined);
        }
    };

    /**
 * THE PRACTITIONER HALF of Spencer's ruling - *"it should default to that practitioner"*.
 *
 * IT HAS TO WAIT FOR THE SERVICE, and that is why this is not one seed with the patient. The
 * Practitioner control is `value={selectedSchedule?.id}` and is DISABLED until `serviceGateSatisfied`
 * - the funnel is service, then location, then who. Seeding `practitionerRole` alone renders
 * nothing at all; a first version of this did exactly that and would have shipped as a no-op.
 * So it seeds the SCHEDULE, through the same handler the picker uses, at the moment the options
 * first exist.
 *
 * What it fixes: the list is every practitioner in the practice - one entry per role and location,
 * with nothing marking which is you - while the page behind the dialog is already filtered to your
 * own calendar. A clinician had to find themselves among colleagues, and the likeliest slip was
 * booking onto somebody else's day while the page above still said their name.
 *
 * SEEDS, NEVER OVERRIDES. Once only, and only while the field is empty, so choosing a colleague
 * deliberately sticks.
 * If the chosen service is not one this clinician offers, they are simply not in
 * `filteredSchedules` and nothing is seeded. That is correct: the service decides who can be booked.
 *
 * "A RECEPTIONIST OR ADMIN MATCHES NOBODY" WAS AN ASSUMPTION, AND IT IS FALSE. That sentence used
 * to stand where the workspace check below is, and it was the whole guard. Receptionists and admins
 * DO have Practitioner records and DO have schedules - the Schedules page says so in its own subtitle,
 * "operational coverage for practitioners, receptionists, and administrators" - so a receptionist
 * booking a Consultation matched themselves and the dialog filled in "Spencer Fraise - Receptionist"
 * as the clinician. Observed in a browser 2026-08-27.
 *
 * It seeded the wrong person AND hid the location control, because the Location/Role row renders only
 * while `!selectedPractitioner`. On a block offered by video the virtual Location was sitting in that
 * list, correct and unreachable - so no video visit could be booked from the front desk at all.
 * Two defects, one line.
 *
 * The guard is now what the paragraph above always meant: seed only for somebody ACTING AS a
 * clinician. `activeWorkspace ?? userRole` is the established way to ask that - the same expression
 * `DashboardPage` calls `activeUserRole` - so a clinician who is also an admin is not seeded while
 * they are wearing the admin hat, which is the case a Cognito-group check would get wrong.
 */
    const seededOwnPractitionerRef = useRef(false);
    useEffect(() => {
        if (isEditMode || seededOwnPractitionerRef.current) return;
        if ((activeWorkspace ?? userRole) !== USER_ROLES.PRACTITIONER) return;
        if (!serviceGateSatisfied || selectedSchedule) return;
        if (filteredSchedules.length === 0 || !currentUser?.fhir?.id) return;

        const mine = filteredSchedules.find((schedule) => {
            const actor = schedule.actor?.find(
                (reference) => extractReferenceType(reference) === 'Practitioner',
            );
            return getReferenceIdFromString(actor?.reference) === currentUser.fhir?.id;
        });

        seededOwnPractitionerRef.current = true;
        if (mine?.id) handleScheduleChange(mine.id);
    }, [serviceGateSatisfied, filteredSchedules, selectedSchedule, currentUser, isEditMode, activeWorkspace, userRole, USER_ROLES]);

    // Said beside the label whenever the chosen practitioner is the one booking, however it was chosen
    // (deck practitioner#s-appointments "Booking": "said out loud rather than silently prefilled").
    const practitionerIsYou = Boolean(currentUser?.fhir?.id) && getReferenceIdFromString(
        selectedSchedule?.actor?.find((reference) => extractReferenceType(reference) === 'Practitioner')?.reference,
    ) === currentUser?.fhir?.id;

    const handleTimeChange = (time: string) => {
        setSelectedTime(time);
        setSelectedEndTime(getEndTime(time, selectedDurationMinutes));
    };

    const createAppointmentPayload = (): Appointment | undefined => {
        if (!selectedPatient || !practitioner || !selectedAppointmentType || !selectedDate || !selectedTime || !selectedEndTime || visitReasonMissing(isEditMode, reasonForVisit)) {
            return undefined;
        }

        // No clock, no instant. This is called from a render and from a preview as well as from the
        // write, so it answers `undefined` and the submit path states the refusal.
        if (!practiceZone) {
            return undefined;
        }

        const selectedType = appointmentTypeOptions.find((type) => type.code === selectedAppointmentType);
        const typeDisplay = selectedType?.display || selectedAppointmentType;
        const start = zonedWallClockToInstant(selectedDate, selectedTime, practiceZone).toISOString();
        const end = zonedWallClockToInstant(intervalEndDate(selectedDate, selectedTime, selectedEndTime), selectedEndTime, practiceZone).toISOString();
        const durationMinutes = Math.max(
            1,
            Math.round((new Date(end).getTime() - new Date(start).getTime()) / 60000),
        );

        const appointmentType: CodeableConcept = {
            coding: [
                {
                    system: 'http://terminology.hl7.org/CodeSystem/v2-0276',
                    code: selectedAppointmentType,
                    display: typeDisplay,
                },
            ],
            text: typeDisplay,
        };

        const preservedParticipants = appointment?.participant?.filter((participant) => {
            const reference = participant.actor?.reference;

            return !reference?.startsWith('Patient/') &&
                !reference?.startsWith('Practitioner/') &&
                !reference?.startsWith('PractitionerRole/');
        }) || [];
        const participants: AppointmentParticipant[] = [
            ...preservedParticipants,
            {
                actor: createReferenceObject(
                    'Practitioner',
                    practitioner.id as string,
                    formatFhirHumanName(practitioner.name),
                ),
                status: 'accepted',
                required: 'required',
            },
            {
                actor: createReferenceObject(
                    'Patient',
                    selectedPatient.id as string,
                    formatFhirHumanName(selectedPatient.name),
                ),
                status: 'accepted',
                required: 'required',
            },
        ];

        // Record the organization-scoped PractitionerRole alongside the Practitioner so the booking is
        // queryable via actor=PractitionerRole/... - the server's established-patient detection
        // (require-new-patient-exam-first) relies on it; a bare Practitioner participant is invisible to it.
        if (practitionerRole?.id) {
            participants.push({
                actor: createReferenceObject(
                    'PractitionerRole',
                    practitionerRole.id,
                    getPractitionerRoleVisitDisplay(practitionerRole),
                ),
                status: 'accepted',
                required: 'required',
            });
        }

        // Time-only edits keep the booked site. A new booking, placement, or explicit destination
        // uses the same schedule as the new Slot, including when that schedule has no fixed site.
        const resolvesLocation = !isEditMode || isPlacement || whereTouched;
        const savedParticipants = resolvesLocation
            ? replaceDeskVisitLocation(participants, deskBookingLocation(
                selectedSchedule ? getScheduleLocationRefs(selectedSchedule, practitionerRole ?? undefined) : [],
                locationForTimes || ((!isEditMode || isPlacement) ? chosenSiteId ?? '' : ''),
                practitionerRole,
                locationsList,
            ))
            : participants;

        const baseAppointmentPayload: Appointment = {
            ...(appointment || {}),
            resourceType: 'Appointment',
            status: appointment?.status || 'booked',
            appointmentType,
            // Visit service ("what is performed"): the chosen HealthcareService's type + category, or on
            // an edit where nobody changed it, the visit's own - even one the catalogue cannot match.
            ...serviceFieldsToSave({ selectedService, appointment, isEditMode, serviceTouched }),
            start,
            end,
            ...(!isEditMode && { created: new Date().toISOString() }),
            participant: savedParticipants,
            minutesDuration: durationMinutes,
        };
        // A new booking or a changed service names the catalogue service chosen; an unchanged edit keeps what the visit has.
        const servicePayload = selectedService?.id && (!isEditMode || serviceTouched)
            ? withSelectedServiceRef(baseAppointmentPayload, selectedService.id)
            : baseAppointmentPayload;
        const appointmentPayload: Appointment = isEditMode
            ? (selectedStatus === 'pending' ? servicePayload : applyReceptionistAppointmentStatus(servicePayload, selectedStatus))
            : { ...servicePayload, status: 'booked' };
        const trimmedDescription = description.trim();

        if (trimmedDescription) {
            appointmentPayload.description = trimmedDescription;
        } else {
            delete appointmentPayload.description;
        }

        const reasonCode = visitReasonToSave(appointment?.reasonCode, reasonForVisit);
        if (reasonCode) {
            appointmentPayload.reasonCode = reasonCode;
        } else {
            delete appointmentPayload.reasonCode;
        }

        return appointmentPayload;
    };

    // `operation`: the save these tasks follow. Each task is admitted before it is sent, so a task after the editor
    // closed or the person changed is never sent; one already sent still answers into the result.
    const assignPreparedTasks = async (
        appointment: Appointment,
        taskItems: PreparedTask[],
        operation?: SaveOperation,
    ): Promise<PreparedTask[]> => {
        if (!selectedPatient) {
            return taskItems;
        }

        const failedItems: PreparedTask[] = [];

        for (const [index, taskItem] of taskItems.entries()) {
            if (operation && !operation.belongs()) {
                // Not sent: still to do, for whoever opens this visit next.
                failedItems.push(...taskItems.slice(index));
                break;
            }
            try {
                if (taskItem.kind === 'questionnaire') {
                    await createQuestionnaireTask({
                        patient: selectedPatient,
                        questionnaire: taskItem.questionnaire,
                        appointment,
                        priority: taskItem.priority,
                        transport: operation?.transport,
                    });
                } else {
                    const customTaskInput = taskItem.taskInput;
                    const taskAppointment =
                        customTaskInput.appointmentSource === 'current' ||
                        (customTaskInput.appointment?.id &&
                            customTaskInput.appointment.id === appointment.id)
                            ? appointment
                            : customTaskInput.appointment;

                    await createCustomTask({
                        patient: selectedPatient,
                        title: customTaskInput.title,
                        instructions: customTaskInput.instructions,
                        dueMode: customTaskInput.dueMode,
                        dueDate: customTaskInput.dueDate,
                        recurrenceFrequency: customTaskInput.recurrenceFrequency,
                        appointment: taskAppointment,
                        documentRequest: customTaskInput.documentRequest,
                        priority: customTaskInput.priority,
                        transport: operation?.transport,
                    });
                }
            } catch (taskError) {
                console.error(`Failed to assign ${taskItem.kind} task after booking:`, taskError);
                failedItems.push(taskItem);
            }
        }

        return failedItems;
    };

    const requireVisitSite = () => {
        if (bookingBlock && visitSite && scheduleEndedAtSite(bookingBlock, visitSite)) {
            toast.error(visitSiteEndedMessage, { position: 'top-right' });
            return false;
        }
        if (!siteMissing) return true;
        toast.error('Choose a location for this visit before saving.', { position: 'top-right' });
        return false;
    };

    const handleBookAppointment = async () => {
        if (bookedAppointment) {
            return;
        }

        if (activePrepForm) {
            toast.error('Add or cancel the open task before booking the appointment.', {
                position: 'top-right',
            });
            return;
        }

        if (!selectedPatient || !selectedSchedule || !practitioner || !selectedDate || !selectedTime || !selectedEndTime) {
            toast.error('Some visit details are missing. Fill them in and try again.', {
                position: 'top-right',
            });
            return;
        }
        if (!requireVisitSite() || !requireBookableTime()) return;
        const timeAtPress = sendTimeStandingRef.current;

        // A service the practice switched off is booked only as an edited visit's own; the server refuses it too.
        const inactiveRefusal = inactiveSelectionRefusal({ selectedService, currentServiceId: currentVisitServiceId, isEditMode });
        if (inactiveRefusal) {
            toast.error(inactiveRefusal, { position: 'top-right' });
            return;
        }

        // - THE GATE. Its POSITION is the answer to "what is released": nothing is taken.
        //
        // It refuses above the slot creation below, so a refused booking never holds a slot at all.
        // Gating after the slot exists would leave one held for a patient who then declined, and lean on
        // the orphan sweep to free it - correct eventually, and wrong at the desk while it lasts.
        //
        // THIS IS A UI GATE AND IT IS NOT THE WHOLE ENFORCEMENT. Stated plainly rather than implied: the
        // server RECORDS the authorization (attest is a real, audited write) but does not today refuse an
        // Appointment for an unauthorized organization. Making it do so is a server ruling with its own
        // consequences for the book-now-agree-at-the-visit flow, and it is not this card.
        if (!authorizationSatisfied) {
            toast.error(
                subjectPending
                    ? 'This patient’s agreements are still being checked, so the appointment was not booked.'
                    : subjectAuthorization === 'unknown'
                    ? 'We could not check this patient’s authorization, so the appointment was not booked.'
                    /* The old sentence here - "has not authorized... Record it below" - named a control
                       this dialog no longer has. TWO non-unknown states reach this branch: a document
                       nobody has answered yet, and a withdrawal, which is the patient's own decision and
                       cannot be re-captured by the desk. A decline reaches it too, because a patient
                       who refused care cannot be booked - the same decline cancels every appointment
                       with this practice, so a booking would create a row whose only future is to be
                       cancelled.
                       This comment claimed the withdrawal was the only one, which was true for a day
                       before the predicate above changed and the prose did not.
                       It says "an agreement" rather than "this practice's access" because the gate reads
                       all three now: withdrawing Consent to Treat reaches this branch too, and naming
                       access would describe the wrong document. The panel above names which one. */
                    /* IT NAMES THE CAPTURE PATH, AND THAT IS THE RULING RATHER THAN A KINDNESS. Blocking
                       is only safe because the desk can record an answer for somebody who cannot or will
                       not use the portal - so a refusal that says only "no" has lost half the design and
                       leaves the front desk with nothing to do. */
                    : 'This patient declined or withdrew one of this practice’s agreements, so the appointment was not booked. They can change their answer in their portal, or have it recorded at the desk.',
                { position: 'top-right' },
            );
            return;
        }

        // WITHOUT THE PRACTICE'S CLOCK THERE IS NO SUCH THING AS "2:00 PM", so this refuses rather
        // than guessing - the quiet-hours precedent, and the opposite of what this dialog used to do,
        // which was to silently use the browser's clock and store the wrong moment. It names what is
        // missing and where to set it, per the one denial rule.
        if (!practiceZone) {
            toast.error(NO_LOCATION_CLOCK, { position: 'top-right' });
            return;
        }

        // ASKED BEFORE ANYTHING IS TAKEN, for the same reason the authorization gate sits where it does:
        // no slot is held for a booking the desk is about to reconsider.
        //
        // THE SELECTION IS READ OFF THE PAYLOAD THAT IS ABOUT TO BE POSTED, never off the form a second
        // time. A parallel reading could disagree with what actually gets booked, and then the check
        // would be checking something nobody is doing.
        const intentPreview = describeSelectionForIntent(createAppointmentPayload(), locationsList);

        // The check is the first wait. Held before it and checked after it, so a booking read off this form never
        // starts under whichever patient or viewer replaced it; the booking keeps its own deadline below.
        const asked = editScope.start();
        try {
            if (intentPreview) {
                const key = JSON.stringify(intentPreview);

                if (key !== acknowledgedSelection) {
                    setSubmitting(true);
                    setSubmissionLabel('Checking...');
                    const conflict = await checkIntent(reasonForVisit, intentPreview);
                    if (!asked.belongs()) return;
                    setSubmitting(false);

                    // `undefined` is silence and is the commonest correct answer - it is also what every
                    // failure returns, on both sides, so an outage books exactly as it does today.
                    if (conflict) {
                        setIntentConflict(conflict);
                        setAcknowledgedSelection(key);
                        return;
                    }

                    setAcknowledgedSelection(key);
                }
            }
        } finally {
            asked.retire();
        }

        setIntentConflict(undefined);
        setSubmitting(true);
        // Cleared as the attempt STARTS, so a retry that works takes the refusal off the screen and
        // a reader is never looking at the answer to a question they have already asked again.
        setBookingRefusal(null);
        setSubmissionLabel('Booking...');
        setTaskAssignmentError(undefined);
        // Started before the first wait, so a booking whose asker was replaced meanwhile finishes under nobody.
        const operation = editScope.start();
        let begun: BookingOperationEntry | undefined;

        try {
            // Kept before the Slot or the booking is sent; an earlier booking for this patient still unknown is checked instead.
            const bookingOperation = await deskBooking.begin();
            begun = bookingOperation;
            if (!operation.belongs() || timeAtPress !== sendTimeStandingRef.current) {
                if (operation.belongs()) setBookingRefusal(timesChanged);
                await deskBooking.abandonIfUnsent(bookingOperation);
                return;
            }
            const slotData = {
                status: 'busy' as const,
                start: zonedWallClockToInstant(selectedDate, selectedTime, practiceZone).toISOString(),
                end: zonedWallClockToInstant(intervalEndDate(selectedDate, selectedTime, selectedEndTime), selectedEndTime, practiceZone).toISOString(),
                comment: 'Slot created for receptionist-booked appointment',
                overbooked: false,
            };

            const booking = await bookNewAppointment({
                operation,
                hold: () => createSlot(transformToFhirSlot(slotData, selectedSchedule), undefined,
                    admitTimeHold(operation.transport, timeAtPress)),
                create: async (newSlot) => {
                    try {
                        const appointmentPayload = createAppointmentPayload();

                        if (!appointmentPayload) {
                            throw new Error('Some visit details are missing. Try again.');
                        }

                        // No slot rollback here: Appointment/post.ts frees the orphaned slot itself
                        // (releaseOrphanedBookingSlots).
                        const sent = { ...appointmentPayload, slot: [{ reference: `Slot/${newSlot.id}` }] };
                        const result = await deskBooking.send(bookingOperation, (operationId) =>
                            createAppointment(sent, undefined, undefined, undefined, operationId));
                        if (result.kind === 'retired') throw new BookingRetiredError();
                        return result.appointment;
                    } catch (appointmentError: unknown) {
                        console.error('Appointment creation error:', appointmentError);
                        throw appointmentError;
                    }
                },
                publish: (createdAppointment) => {
                    setBookedAppointment(createdAppointment);
                    onAppointmentCreated?.(createdAppointment, practiceZone ?? undefined, selectedSchedule);
                    if (preparedTasks.length > 0) setSubmissionLabel('Assigning tasks...');
                },
                tasks: preparedTasks,
                assign: assignPreparedTasks,
            });
            // The booking and any task sent stand; nothing more is shown for a dialog or person no longer on screen.
            if (booking.kind === 'retired') return;

            if (preparedTasks.length > 0) {
                const failedTaskItems = booking.failedTasks;

                if (failedTaskItems.length > 0) {
                    const failureMessage = `The appointment was booked, but ${failedTaskItems.length} ${failedTaskItems.length === 1 ? 'task was' : 'tasks were'} not assigned.`;

                    setPreparedTasks(failedTaskItems);
                    setTaskAssignmentError(
                        `${failureMessage} Retry the remaining task assignments or close and assign them from the patient's Tasks tab.`,
                    );
                    toast.error(failureMessage, {
                        position: 'top-right',
                    });
                    return;
                }

                setPreparedTasks([]);
            }

            const successMessage = preparedTasks.length > 0
                ? 'Appointment booked and tasks sent.'
                : 'Appointment booked.';

            // The booking dialog closes as this appears, so it stays long enough to be read.
            toast.success(successMessage, {
                position: 'top-right',
                duration: 8000,
            });

            onSuccess?.(successMessage);
            onBooked?.();
        } catch (error: unknown) {
            if (isSaveRetired(error) || !operation.belongs()) return;
            // Not known to be made or refused: the check below stands in for the form until it is.
            if (isBookingUnconfirmed(error) || isBookingRetired(error)) return;
            if (error instanceof BookingStorageUnavailableError) {
                setBookingRefusal(error.message);
                return;
            }
            console.error('Failed to create appointment:', error);
            // ON THE SCREEN FIRST. See `bookingRefusal`: the toast below has never arrived on this
            // surface, and this is the half the reader actually sees.
            setBookingRefusal(getErrorMessage(error));
            toast.error(`We could not book the appointment. ${getErrorMessage(error)}`, {
                position: 'top-right',
            });
        } finally {
            await deskBooking.abandonIfUnsent(begun);
            if (operation.belongs()) {
                setSubmitting(false);
                setSubmissionLabel('Booking...');
            }
        }
    };

    const handleUpdateExistingAppointment = async (completionConfirmed: boolean) => {
        if (!appointment || appointment.status === 'cancelled' || bookedAppointment || submitting || staleReason) {
            return;
        }

        if (activePrepForm || editingExistingTask) {
            toast.error('Save or cancel the open task editor before updating the appointment.', {
                position: 'top-right',
            });
            return;
        }

        if (taskMutationId) {
            toast.error('Wait for the task update to finish before saving the appointment.', {
                position: 'top-right',
            });
            return;
        }

        if (!selectedPatient || !selectedSchedule || !practitioner || !selectedDate || !selectedTime || !selectedEndTime) {
            toast.error('Some visit details are missing. Fill them in and try again.', {
                position: 'top-right',
            });
            return;
        }
        if (!requireVisitSite() || !requireBookableTime()) return;
        const timeAtPress = sendTimeStandingRef.current;

        const appointmentPayload = createAppointmentPayload();

        if (!appointmentPayload?.id) {
            toast.error('We could not open this appointment for changes. Try again.', {
                position: 'top-right',
            });
            return;
        }

        const basis = editBasis.current() ?? appointment;
        if (appointmentPayload.status === 'fulfilled' && basis.status !== 'fulfilled' && !completionConfirmed) {
            setConfirmingCompletion(true);
            return;
        }

        setSubmitting(true);
        setSubmissionLabel('Updating...');
        setFailedVisitRecordLine(undefined);
        setTaskAssignmentError(undefined);
        setBookingRefusal(null);

        const operation = editScope.start();

        try {
            const desiredStart = appointmentPayload.start as string;
            const desiredEnd = appointmentPayload.end as string;
            const timingChanged =
                new Date(basis.start || '').getTime() !== new Date(desiredStart).getTime() ||
                new Date(basis.end || '').getTime() !== new Date(desiredEnd).getTime();
            const scheduleChanged = selectedSchedule.id !== initialScheduleIdRef.current;

            const { saved: updatedAppointment, followUps } = await rescheduleAppointment({
                basis,
                payload: appointmentPayload,
                newTime: timingChanged || scheduleChanged
                    ? transformToFhirSlot(
                        {
                            status: 'busy' as const,
                            start: desiredStart,
                            end: desiredEnd,
                            comment: 'Slot updated for receptionist-edited appointment',
                            overbooked: false,
                        },
                        selectedSchedule,
                    )
                    : undefined,
                operation,
                recovery: () => editScope.start(),
                deps: {
                    createHold: (slot, transport) => createSlot(slot, undefined, admitTimeHold(transport, timeAtPress)),
                    releaseBookingHold,
                    updateAppointment,
                    readStored: (id, transport) => fetchAppointment(id, true, transport),
                },
                isDefiniteRefusal: (error) => error instanceof HttpError && error.status < 500,
            });
            if (!operation.belongs()) return;

            editBasis.open(updatedAppointment);
            setBookedAppointment(updatedAppointment);
            onAppointmentSaved?.(updatedAppointment, basis.start);
            onAppointmentUpdated?.(updatedAppointment, selectedSchedule);
            // What the save left unfinished is shown beside it at once, so a later task failure never hides it.
            if (followUps.length > 0) setSavedWithFollowUps(appointmentFollowUpLines(followUps));

            if (preparedTasks.length > 0) {
                setSubmissionLabel('Assigning tasks...');
                const failedTaskItems = await assignPreparedTasks(
                    updatedAppointment,
                    preparedTasks,
                    operation,
                );
                // Nothing more is shown or closed for an editor no longer on screen; the save and any task sent stand.
                if (!operation.belongs()) return;

                if (failedTaskItems.length > 0) {
                    const failureMessage = `The appointment was updated, but ${failedTaskItems.length} ${failedTaskItems.length === 1 ? 'task was' : 'tasks were'} not assigned.`;

                    setPreparedTasks(failedTaskItems);
                    setTaskAssignmentError(
                        `${failureMessage} Retry the remaining task assignments or close and assign them from the patient's Tasks tab.`,
                    );
                    toast.error(failureMessage, {
                        position: 'top-right',
                    });
                    return;
                }

                setPreparedTasks([]);
            }

            // What the save left unfinished stays in the editor, beside the saved appointment, until it is closed.
            if (followUps.length > 0) return;

            const successMessage = preparedTasks.length > 0
                ? 'Appointment updated and tasks sent.'
                : 'Appointment updated.';

            toast.success(successMessage, {
                position: 'top-right',
            });
            onSuccess?.(successMessage);
            onUpdated?.();
        } catch (error: unknown) {
            // Nothing is shown for an edit no longer on screen.
            if (isSaveRetired(error) || !operation.belongs()) return;
            console.error('Failed to update appointment:', error);
            setFailedVisitRecordLine(visitEncounterLineOf(error));
            // Refused or unconfirmed: said once, and nothing is sent again from this opening until it is reloaded.
            if (isRecordChanged(error)) {
                setStaleOpening(error.outOfDate ? 'outOfDate' : 'changed');
                return;
            }
            if (error instanceof RescheduleUnconfirmed) {
                setStaleOpening('unconfirmed');
                return;
            }
            const refusal = treatmentAgreementRefusal(error);
            if (refusal) {
                setBookingRefusal(refusal);
                void recheckCareAgreements();
            }
            toast.error(refusal ?? `We could not update the appointment. ${getErrorMessage(error)}`, {
                position: 'top-right',
            });
        } finally {
            // Another opening's busy state is its own.
            if (operation.belongs()) {
                setSubmitting(false);
                setSubmissionLabel('Updating...');
            }
        }
    };

    const handleRetryTaskAssignments = async () => {
        if (!bookedAppointment || preparedTasks.length === 0) {
            return;
        }

        setSubmitting(true);
        setSubmissionLabel('Assigning tasks...');
        setTaskAssignmentError(undefined);
        const operation = editScope.start();

        try {
            const failedTaskItems = await assignPreparedTasks(
                bookedAppointment,
                preparedTasks,
                operation,
            );
            if (!operation.belongs()) return;

            if (failedTaskItems.length > 0) {
                const failureMessage = `${failedTaskItems.length} ${failedTaskItems.length === 1 ? 'task still needs' : 'tasks still need'} to be assigned.`;
                setPreparedTasks(failedTaskItems);
                setTaskAssignmentError(
                    `${failureMessage} You can retry again or close and assign from the patient's Tasks tab.`,
                );
                toast.error(failureMessage, {
                    position: 'top-right',
                });
                return;
            }

            setPreparedTasks([]);
            const successMessage = isEditMode
                ? 'Appointment updated and tasks sent.'
                : 'Appointment booked and tasks sent.';

            toast.success(successMessage, {
                position: 'top-right',
            });
            onSuccess?.(successMessage);

            if (isEditMode) {
                onUpdated?.();
            } else {
                onBooked?.();
            }
        } finally {
            if (operation.belongs()) {
                setSubmitting(false);
                setSubmissionLabel(isEditMode ? 'Updating...' : 'Booking...');
            }
        }
    };


    if (appointment?.status === 'cancelled') return <CancelledAppointmentNotice />;

    if (!isEditMode && deskBooking.recovery) {
        return (
            <div className="ahr-receptionist-book-appointment" data-booking-state="checking">
                <div className="ahr-receptionist-book-appointment__header">
                    <p className="ahr-receptionist-book-appointment__title ahr-overlay-title">Book appointment</p>
                </div>
                <div className="ahr-receptionist-book-appointment__body">
                    <CheckingYourBooking control={deskBooking} onDone={() => onBooked?.()} />
                </div>
            </div>
        );
    }

    return (
        <div className="ahr-receptionist-book-appointment">
            <div className="ahr-receptionist-book-appointment__header">
                <p className="ahr-receptionist-book-appointment__title ahr-overlay-title">
                    {isPlacement ? 'Place appointment' : isEditMode ? 'Edit appointment' : 'Book appointment'}
                </p>
            </div>

            {/* Card 705 — see the bodyScrolls note above. `undefined` rather than `-1` when it does not
                scroll: -1 would still change what `focus()` can target, and the point is that a dialog
                which fits on screen behaves exactly as it did before. */}
            <div
                ref={bodyRef}
                className="ahr-receptionist-book-appointment__body"
                tabIndex={bodyScrolls ? 0 : undefined}
                role={bodyScrolls ? 'group' : undefined}
                aria-label={bodyScrolls ? 'Appointment details' : undefined}
            >
                {initializingEdit && (
                    <div className="ahr-receptionist-book-appointment__initializing">
                        <Spinner />
                        Loading appointment details…
                    </div>
                )}

                {editInitializationError && (
                    <DismissibleAlert status="error">
                        {editInitializationError}
                    </DismissibleAlert>
                )}

                {!initializingEdit && !isEditMode && (
                    <section className="ak-card ahr-bk-card" aria-label="Patient">
                        <div className="ahr-bk-card__title">
                            Patient
                            <button
                                type="button"
                                className="ak-link"
                                onClick={() => setRegisterOpen(true)}
                            >
                                Register new patient
                            </button>
                        </div>

                        {selectedPatient && seededFrom ? (
                            <SelectedPatientSummary
                                name={formatFhirHumanName(selectedPatient.name, { emptyText: 'Selected patient' })}
                                secondary={getPatientSecondaryText(selectedPatient)}
                                fromOpenVisit={seededFrom === 'open-visit'}
                                canChange
                                onChange={handleClearSelectedPatient}
                            />
                        ) : (
                            <>
                                <label className="ahr-bk-label" htmlFor={patientFieldId}>
                                    Search existing patients
                                </label>
                                <div className="ahr-receptionist-patient-search">
                                    {/* The chosen patient stays in the field; typing over them searches again. */}
                                    <input
                                        id={patientFieldId}
                                        className="ahr-bk-field"
                                        placeholder="Name, full phone number, or date of birth"
                                        value={selectedPatient ? selectedPatientLine : patientSearch}
                                        autoComplete="new-password"
                                        autoCorrect="off"
                                        autoCapitalize="off"
                                        spellCheck={false}
                                        role="combobox"
                                        aria-autocomplete="list"
                                        aria-expanded={canShowPatientSearchDropdown}
                                        aria-controls={canShowPatientSearchDropdown ? patientResultsId : undefined}
                                        aria-activedescendant={activePatientId}
                                        disabled={Boolean(bookedAppointment)}
                                        onKeyDown={handlePatientSearchKeyDown}
                                        onBlur={() => {
                                            cancelPatientSearchBlur();
                                            patientSearchBlurTimer.current = window.setTimeout(closePatientSearch, 150);
                                        }}
                                        onChange={(event) => {
                                            const typed = event.target.value;
                                            if (selectedPatient) handleClearSelectedPatient();
                                            setPatientSearch(typed);
                                            setActivePatientIndex(-1);
                                            setIsPatientSearchOpen(true);
                                        }}
                                        onFocus={(event) => {
                                            cancelPatientSearchBlur();
                                            if (selectedPatient) {
                                                event.currentTarget.select();
                                                return;
                                            }
                                            if (patientSearch.trim()) {
                                                setIsPatientSearchOpen(true);
                                            }
                                        }}
                                    />

                                    {canShowPatientSearchDropdown && (
                                        <div className="ahr-receptionist-patient-search__results" id={patientResultsId}
                                            role="listbox" aria-label="Matching patients" aria-busy={patientSearchPending}>
                                            {patientSearchPending ? (
                                                <div className="ahr-receptionist-patient-search__empty" role="status">
                                                    Searching patients...
                                                </div>
                                            ) : patientError ? (
                                                <div className="ahr-receptionist-patient-search__empty" role="alert">
                                                    {patientError}
                                                </div>
                                            ) : hasPatientSearchResults ? (
                                                patientSearchResults.map((patient, index) => (
                                                    <button
                                                        key={patient.id}
                                                        id={`${patientResultsId}-${index}`}
                                                        type="button"
                                                        role="option"
                                                        aria-selected={index === activePatientIndex}
                                                        tabIndex={-1}
                                                        className="ahr-receptionist-patient-search__result"
                                                        onMouseDown={(event) => event.preventDefault()}
                                                        onClick={() => handleSelectPatient(patient)}
                                                    >
                                                        <span className="ahr-receptionist-patient-search__name">
                                                            {formatFhirHumanName(patient.name, { emptyText: 'Unnamed patient' })}
                                                        </span>
                                                        <span className="ahr-receptionist-patient-search__sub">
                                                            {getPatientSecondaryText(patient)}
                                                        </span>
                                                    </button>
                                                ))
                                            ) : excludedInactiveCount > 0 ? (
                                                // The search matched and hid inactive records; only a `replaced-by` link is called a merge.
                                                <div className="ahr-receptionist-patient-search__empty">
                                                    {excludedMergedCount > 0
                                                        ? (excludedMergedCount === 1
                                                            ? 'A matching patient record was found, but it was merged into another account. Search for that account instead.'
                                                            : `${excludedMergedCount} matching patient records were found, but they were merged into other accounts. Search for those accounts instead.`)
                                                        : (excludedInactiveCount === 1
                                                            ? 'A matching patient record was found, but it is inactive and cannot be booked. Ask an administrator to reactivate it.'
                                                            : `${excludedInactiveCount} matching patient records were found, but they are inactive and cannot be booked. Ask an administrator to reactivate them.`)}
                                                </div>
                                            ) : (
                                                <div className="ahr-receptionist-patient-search__empty">
                                                    No matching patients found.
                                                </div>
                                            )}
                                        </div>
                                    )}
                                </div>
                            </>
                        )}
                    </section>
                )}

                {/* Gate before what it gates, and only a real refusal or a heads-up: never on every booking. */}
                {!isEditMode && selectedPatient?.id && subjectPending && (
                    <p className="ahr-bk-note" role="status" data-testid="receptionist-booking-authorization-checking">
                        Checking this patient’s agreements…
                    </p>
                )}
                {!isEditMode && selectedPatient?.id && bookingNotice && (
                    <div
                        className={subjectConsent === 'unknown' ? 'ak-notice ak-notice--error ahr-bk-notice--failed' : 'ahr-bk-notice'}
                        data-testid="receptionist-booking-authorization"
                        id="receptionist-booking-authorization-notice"
                    >
                        <p className="ahr-bk-notice__title">
                            {bookingNotice.title}
                        </p>
                        {bookingNotice.lines.length > 0 && (
                            <ul>
                                {bookingNotice.lines.map((line) => (
                                    <li key={line.instrument} data-testid={`receptionist-booking-authorization-${line.instrument}`}>
                                        {line.heading}
                                    </li>
                                ))}
                            </ul>
                        )}
                        <p>
                            {bookingNotice.consequence}
                        </p>
                        {subjectConsent === 'unknown' && (
                            <button
                                type="button"
                                className="btn btn-blue-ghost"
                                onClick={() => setSubjectReadAttempt((attempt) => attempt + 1)}
                            >
                                Try again
                            </button>
                        )}
                    </div>
                )}

                {!initializingEdit && selectedPatient && (
                    <section className="ak-card ahr-bk-card" aria-label="Appointment details">
                        <div className="ahr-bk-card__title">Appointment details</div>

                        {/* Booking advances this patient's open inbound referral; it says so rather than asking. */}
                        {selectedPatient && (referralsChecking ? (
                            <p className="ahr-bk-note" data-testid="booking-referrals-checking">
                                Loading…
                            </p>
                        ) : (
                            <>
                                {referralsUnknown && (
                                    <p className="ahr-bk-note" data-testid="booking-referrals-unknown">
                                        Open referrals could not be checked. Booking this visit may close a referral for this patient.
                                    </p>
                                )}
                                {referralsToClose.length > 0 && (
                                    <p
                                        className="ahr-bk-note"
                                        data-testid="booking-closes-referral"
                                    >
                                        {referralsToClose.length === 1
                                            ? `Booking this visit will close the referral${referralsToClose[0].from ? ` from ${referralsToClose[0].from}` : ''}.`
                                            : `Booking this visit will close ${referralsToClose.length} open referrals for this patient.`}
                                    </p>
                                )}
                                {referralsIncomplete && (
                                    <p className="ahr-bk-note" data-testid="booking-referrals-incomplete">
                                        {referralsToClose.length > 0
                                            ? 'Not every open referral could be checked. Booking this visit may close others for this patient too.'
                                            : 'Not every open referral could be checked. Booking this visit may close a referral for this patient.'}
                                    </p>
                                )}
                            </>
                        ))}

                        <div className="ahr-bk-stack">
                            {isEditMode && selectedPatient && (
                                <SelectedPatientSummary
                                    name={formatFhirHumanName(selectedPatient.name, { emptyText: 'Selected patient' })}
                                    secondary={getPatientSecondaryText(selectedPatient)}
                                    fromOpenVisit={false}
                                    canChange={false}
                                    onChange={handleClearSelectedPatient}
                                />
                            )}

                            {/* A time-window request's only instruction stays beside the pickers. */}
                            {statedAvailability && (
                                <div className="ahr-receptionist-selected-patient">
                                    <div>
                                        <span className="ahr-bk-label">Patient is available</span>
                                        <div className="text-sm">{statedAvailability}</div>
                                    </div>
                                </div>
                            )}

                            <div>
                                <label className="ahr-bk-label" htmlFor={reasonFieldId}>
                                    Reason for visit{!isEditMode && <> <span className="ahr-bk-req">*</span></>}
                                </label>
                                <textarea
                                    id={reasonFieldId}
                                    className="ahr-bk-field"
                                    value={reasonForVisit}
                                    onChange={(e) => setReasonForVisit(e.target.value)}
                                    rows={2}
                                    placeholder="Why is the patient coming in?"
                                />

                                {/* Offered, never required; gone once a service is chosen. */}
                                {!selectedVisitService && (
                                    <div className="ahr-bk-assist">
                                        <button
                                            type="button"
                                            className="ahr-bk-ghost"
                                            disabled={!reasonForVisit.trim() || suggestLoading}
                                            onClick={() => void runServiceSuggest()}
                                        >
                                            {suggestLoading ? "Finding..." : "Suggest a service"}
                                        </button>
                                    </div>
                                )}

                                {!selectedVisitService && serviceSuggestions.filter((suggestion) => visitServiceOptionIds.has(suggestion.id)).map((suggestion) => (
                                    <button
                                        key={suggestion.id}
                                        type="button"
                                        onClick={() => handleVisitServiceChange(suggestion.id)}
                                        className="ahr-bk-suggestion"
                                    >
                                        <span className="ahr-bk-suggestion__name">{suggestion.display}</span>
                                        <span className="ahr-bk-suggestion__why">{suggestion.rationale}</span>
                                    </button>
                                ))}

                                {/* A no-match run says so once, quietly; it is never a failure. */}
                                {!selectedVisitService && suggestTried && !suggestLoading
                                    && serviceSuggestions.length === 0 && (
                                    <p className="ahr-bk-note">
                                        No suggestion for that reason - choose the visit service below.
                                    </p>
                                )}
                            </div>

                            <div className="ahr-bk-row">
                                <div>
                                    <label className="ahr-bk-label" htmlFor={typeFieldId}>
                                        Appointment type <span className="ahr-bk-req">*</span>
                                    </label>
                                    <Select
                                        value={selectedAppointmentType}
                                        disabled={Boolean(bookedAppointment)}
                                        onValueChange={(nextAppointmentType) => {
                                            setSelectedAppointmentType(nextAppointmentType);

                                            if (!isEditMode) {
                                                setSelectedDate('');
                                                setSelectedTime('');
                                                setSelectedEndTime('');
                                            }
                                        }}
                                    >
                                        <SelectTrigger id={typeFieldId} className="ahr-bk-field">
                                            <SelectValue placeholder="Select appointment type" />
                                        </SelectTrigger>
                                        <SelectContent className="bg-white text-sm">
                                            <SelectGroup>
                                                <SelectLabel>Appointment type</SelectLabel>
                                                {appointmentTypeOptions.map((type) => (
                                                    <SelectItem key={type.code} value={type.code}>
                                                        {type.display}
                                                    </SelectItem>
                                                ))}
                                            </SelectGroup>
                                        </SelectContent>
                                    </Select>
                                </div>

                                <div>
                                    <label className="ahr-bk-label" htmlFor={serviceFieldId}>
                                        Visit service <span className="ahr-bk-req">*</span>
                                    </label>
                                    <Select
                                        value={selectedVisitService}
                                        disabled={Boolean(bookedAppointment)}
                                        onValueChange={handleVisitServiceChange}
                                    >
                                        <SelectTrigger id={serviceFieldId} className="ahr-bk-field">
                                            <SelectValue placeholder={(isEditMode && !serviceTouched && bookedServiceLabel(appointment)) || "Select a visit service"} />
                                        </SelectTrigger>
                                        <SelectContent className="bg-white text-sm">
                                            <SelectGroup>
                                                <SelectLabel>Visit service</SelectLabel>
                                                {visitServiceOptions.map((service) => (
                                                    <SelectItem key={service.id} value={service.id as string}>
                                                        {visitServiceLabels.get(service.id as string) ?? service.name}
                                                        {service.active === false ? ' (inactive)' : ''}
                                                    </SelectItem>
                                                ))}
                                            </SelectGroup>
                                        </SelectContent>
                                    </Select>
                                    {noBookableServices && <NoVisitServicesNotice canAddServices={canManage('organization')} />}
                                </div>
                            </div>

                            {/* Filters narrow the practitioner list, so they appear with the service and go with a choice. */}
                            {selectedVisitService && !selectedPractitioner &&
                                (locationFilterOptions.length > 1 || roleFilterOptions.length > 0) && (
                                <div className="ahr-bk-row">
                                    {locationFilterOptions.length > 1 && (
                                        <div>
                                            <label className="ahr-bk-label" htmlFor={locationFilterFieldId}>
                                                Filter by Location
                                            </label>
                                            <Select value={selectedLocationFilter || ALL_FILTER_VALUE} onValueChange={(value) => handleLocationFilterChange(value === ALL_FILTER_VALUE ? '' : value)}>
                                                <SelectTrigger id={locationFilterFieldId} className="ahr-bk-field">
                                                    <SelectValue placeholder="All locations" />
                                                </SelectTrigger>
                                                <SelectContent className="bg-white text-sm">
                                                    <SelectGroup>
                                                        <SelectItem value={ALL_FILTER_VALUE}>All locations</SelectItem>
                                                        {locationFilterOptions.map((opt) => (
                                                            <SelectItem key={opt.id} value={opt.id}>
                                                                {opt.display}
                                                            </SelectItem>
                                                        ))}
                                                    </SelectGroup>
                                                </SelectContent>
                                            </Select>
                                        </div>
                                    )}
                                    {roleFilterOptions.length > 0 && (
                                        <div>
                                            <label className="ahr-bk-label" htmlFor={roleFilterFieldId}>
                                                Filter by Role <span className="ahr-bk-opt">(optional)</span>
                                            </label>
                                            <Select value={selectedRoleFilter || ALL_FILTER_VALUE} onValueChange={(value) => handleRoleFilterChange(value === ALL_FILTER_VALUE ? '' : value)}>
                                                <SelectTrigger id={roleFilterFieldId} className="ahr-bk-field">
                                                    <SelectValue placeholder="All roles" />
                                                </SelectTrigger>
                                                <SelectContent className="bg-white text-sm">
                                                    <SelectGroup>
                                                        <SelectItem value={ALL_FILTER_VALUE}>All roles</SelectItem>
                                                        {roleFilterOptions.map((opt) => (
                                                            <SelectItem key={opt.code} value={opt.code}>
                                                                {opt.display}
                                                            </SelectItem>
                                                        ))}
                                                    </SelectGroup>
                                                </SelectContent>
                                            </Select>
                                        </div>
                                    )}
                                </div>
                            )}

                            {selectedPractitioner && needsVisitSite && (
                                <div className="space-y-1">
                                    <label htmlFor={visitSiteFieldId} className="ahr-bk-label">
                                        Visit location <span className="ahr-bk-req">*</span>
                                    </label>
                                    <Select
                                        value={visitSiteId}
                                        disabled={!visitSiteOptions.length || submitting || Boolean(bookedAppointment)}
                                        onValueChange={(value) => {
                                            setWhereTouched(true);
                                            setSelectedLocationFilter(value);
                                            setSelectedDate('');
                                            setSelectedTime('');
                                            setSelectedEndTime('');
                                        }}
                                    >
                                        <SelectTrigger id={visitSiteFieldId} className="ahr-bk-field" aria-required="true">
                                            <SelectValue placeholder="Choose a location" />
                                        </SelectTrigger>
                                        <SelectContent className="bg-white text-sm">
                                            {visitSiteOptions.map((site) => (
                                                <SelectItem key={site.id} value={site.id} disabled={endedVisitSiteIds.has(site.id)}>
                                                    {site.name || site.id}{endedVisitSiteIds.has(site.id) && ' · Schedule ended'}
                                                </SelectItem>
                                            ))}
                                        </SelectContent>
                                    </Select>
                                    {!visitSiteOptions.length && (
                                        <p className="ahr-bk-note" role="status">
                                            {sitesLoading ? 'Loading locations…' : sitesError
                                                ? 'We could not load the visit locations.'
                                                : 'No visit location is available for this service and clinician. Choose another service or clinician.'}
                                        </p>
                                    )}
                                    {!visitSiteOptions.length && sitesError && !sitesLoading && (
                                        <Button type="button" variant="outline" onClick={() => void loadLocations(true)}>Try again</Button>
                                    )}
                                    {visitSiteEnded && (
                                        <p className="ahr-bk-note" role="status">
                                            {visitSiteEndedMessage}
                                        </p>
                                    )}
                                </div>
                            )}

                            {/* Where, and on a video-capable block this is the modality; only when the block offers more than one. */}
                            {selectedPractitioner && !needsVisitSite && chosenBlockLocationOptions.length > 1 && (
                                <div>
                                    <label
                                        htmlFor="booking-where"
                                        className="ahr-bk-label"
                                    >
                                        Where <span className="ahr-bk-req">*</span>
                                    </label>
                                    <Select
                                        value={!selectedLocationFilter || selectedLocationFilter === chosenBlockLocationOptions[0].id ? ALL_FILTER_VALUE : selectedLocationFilter}
                                        onValueChange={(value) => {
                                            setWhereTouched(true);
                                            setSelectedLocationFilter(siteForWhere(value, ALL_FILTER_VALUE, chosenBlockLocationOptions));
                                        }}
                                    >
                                        <SelectTrigger id="booking-where" className="ahr-bk-field">
                                            <SelectValue placeholder="Choose where" />
                                        </SelectTrigger>
                                        <SelectContent className="bg-white text-sm">
                                            <SelectGroup>
                                                {/* The default is the block's own physical site, as an untouched form books. */}
                                                <SelectItem value={ALL_FILTER_VALUE}>
                                                    {chosenBlockLocationOptions[0].display}
                                                </SelectItem>
                                                {chosenBlockLocationOptions.slice(1).map((opt) => (
                                                    <SelectItem key={opt.id} value={opt.id}>
                                                        {opt.display}
                                                    </SelectItem>
                                                ))}
                                            </SelectGroup>
                                        </SelectContent>
                                    </Select>
                                    {/* Their own words back beside an unchanged control; it never pre-answers it. */}
                                    {statedModalityHint && (
                                        <p className="ahr-bk-note">
                                            You said “{statedModalityHint.quote}”.
                                        </p>
                                    )}
                                </div>
                            )}
                            {/* With video off nothing else on this form mentions it, so the desk is told once why there is no video choice. */}
                            {selectedPractitioner && chosenBlockLocationOptions.length <= 1
                                && !resolveOrgAppointmentPolicy(wpOrganization.current ?? undefined).telehealthEnabled && (
                                <p className="ahr-bk-note">
                                    Video visits are turned off for this practice, so this visit is in person. An admin can turn them on in Booking &amp; reminders.
                                </p>
                            )}

                            <div>
                                {/* Offered above the picker, never required, and gone once someone is chosen. */}
                                {!selectedSchedule && (
                                    <>
                                        <PractitionerRecommendationCallout
                                            recommendations={practitionerRecommendations}
                                            onSelect={handlePractitionerRecommendationSelect}
                                            label="Recommended for this reason"
                                        />
                                        {/* With one candidate there is nothing to disambiguate, so no button. */}
                                        {practitionerRecommendations.length === 0
                                            && bookablePractitionersForRank.length > 1 && (
                                            <div className="ahr-bk-assist ahr-bk-assist--above">
                                                <button
                                                    type="button"
                                                    className="ahr-bk-ghost"
                                                    disabled={
                                                        !reasonForVisit.trim()
                                                        || !serviceGateSatisfied
                                                        || practitionerSuggestLoading
                                                    }
                                                    onClick={() => void runPractitionerSuggest()}
                                                >
                                                    {practitionerSuggestLoading
                                                        ? 'Finding...'
                                                        : 'Suggest a practitioner'}
                                                </button>
                                            </div>
                                        )}
                                        {practitionerSuggestTried
                                            && !practitionerSuggestLoading
                                            && practitionerRecommendations.length === 0 && (
                                            <p className="ahr-bk-note ahr-bk-note--above">
                                                No suggestion for that reason - choose the
                                                practitioner below.
                                            </p>
                                        )}
                                    </>
                                )}
                                <label className="ahr-bk-label" htmlFor={practitionerFieldId}>
                                    Practitioner <span className="ahr-bk-req">*</span>
                                    {practitionerIsYou && <span className="ahr-booking-seed-tag">you</span>}
                                </label>
                                {/* The prerequisite is stated on the field, not only inside it. */}
                                <Select
                                    value={selectedSchedule?.id || ''}
                                    onValueChange={handleScheduleChange}
                                    disabled={!serviceGateSatisfied || Boolean(bookedAppointment)}
                                >
                                    <SelectTrigger id={practitionerFieldId} className="ahr-bk-field" aria-describedby={videoGuidance ? videoGuidanceId : undefined}>
                                        <SelectValue
                                            placeholder={serviceGateSatisfied
                                                ? everyPractitionerRefused
                                                    ? `Nobody can take this booking - ${everyPractitionerRefused}`
                                                    : 'Select a practitioner'
                                                : 'Choose a visit service first'}
                                        />
                                    </SelectTrigger>
                                    <SelectContent className="bg-white text-sm text-start w-full">
                                        <SelectGroup>
                                            <SelectLabel>Available practitioners</SelectLabel>
                                            {practitionerPickerSchedules.length > 0 ? (
                                                practitionerPickerSchedules.map((schedule) => {
                                                    const refusal = scheduleVideoRefusals.get(schedule.id as string);
                                                    const label = practitionerOptionLabels.get(schedule.id as string)
                                                        ?? getSchedulePractitionerDisplay(
                                                            schedule,
                                                            practitionersList,
                                                            extractReferenceType,
                                                            locationsList,
                                                        );
                                                    return (
                                                        <SelectItem
                                                            key={schedule.id}
                                                            value={schedule.id as string}
                                                            disabled={!!refusal}
                                                        >
                                                            {refusal ? `${label} - ${refusal}` : label}
                                                        </SelectItem>
                                                    );
                                                })
                                            ) : (
                                                // Before the service narrows the list, "none available" would be false.
                                                <SelectItem disabled value="no-practitioners">
                                                    {serviceGateSatisfied
                                                        ? 'No practitioners available'
                                                        : 'Choose a visit service first'}
                                                </SelectItem>
                                            )}
                                        </SelectGroup>
                                    </SelectContent>
                                </Select>
                                {videoGuidance && <p id={videoGuidanceId} className="ahr-bk-note">{videoGuidance}</p>}
                                {/* The remedy sits outside the closed list, and only when one change would open it. */}
                                {filteredSchedules.length === 0 && deskRemedy && (
                                    <p className="ahr-bk-note">{deskRemedy}</p>
                                )}
                            </div>

                            {isEditMode && (
                                <div>
                                    <label className="ahr-bk-label" htmlFor={statusFieldId}>
                                        Appointment status <span className="ahr-bk-req">*</span>
                                    </label>
                                    <Select
                                        value={selectedStatus}
                                        onValueChange={(nextStatus) =>
                                            setSelectedStatus(nextStatus as ReceptionistAppointmentStatus)
                                        }
                                    >
                                        <SelectTrigger id={statusFieldId} className="ahr-bk-field">
                                            <SelectValue placeholder="Select appointment status" />
                                        </SelectTrigger>
                                        <SelectContent className="bg-white text-sm">
                                            <SelectGroup>
                                                <SelectLabel>Appointment status</SelectLabel>
                                                {requestIsPending && (
                                                    <SelectItem value="pending">Requested — not confirmed yet</SelectItem>
                                                )}
                                                {RECEPTIONIST_APPOINTMENT_STATUS_OPTIONS.map((status) => {
                                                    // Said on the option, as at check-in, rather than removed.
                                                    // The status it already has never carries a timing hint.
                                                    const unavailable = appointment && status.value !== selectedStatus
                                                        ? arrivalDayUnavailableReason(appointment, status.value, practiceZone)
                                                            ?? careUnavailableReason(appointment, status.value, careAgreements)
                                                        : undefined;
                                                    return (
                                                        <SelectItem key={status.value} value={status.value} disabled={Boolean(unavailable)}>
                                                            {unavailable
                                                                ? `${status.label} (${unavailable})`
                                                                : requestIsPending && status.value === 'booked' ? 'Booked — confirms this visit' : status.label}
                                                        </SelectItem>
                                                    );
                                                })}
                                            </SelectGroup>
                                        </SelectContent>
                                    </Select>
                                </div>
                            )}

                            <div>
                                <label className="ahr-bk-label" htmlFor={descriptionFieldId}>
                                    Description
                                </label>
                                <input
                                    id={descriptionFieldId}
                                    className="ahr-bk-field"
                                    value={description}
                                    onChange={(event) => setDescription(event.target.value)}
                                    placeholder="Add an appointment description"
                                    disabled={submitting || Boolean(bookedAppointment)}
                                />
                            </div>
                        </div>
                    </section>
                )}

                {!initializingEdit && selectedPatient && (
                    <section className="ak-card ahr-bk-card" aria-label="Date & time">
                        <div className="ahr-bk-card__title">Date &amp; time</div>

                        <div className="ahr-bk-stack">
                            <div className="ahr-bk-row">
                                <div>
                                    <label className="ahr-bk-label" htmlFor={monthFieldId}>
                                        Month <span className="ahr-bk-req">*</span>
                                    </label>
                                    <Select
                                        value={selectedMonth}
                                        disabled={Boolean(bookedAppointment)}
                                        onValueChange={(nextMonth) => {
                                            setSelectedMonth(nextMonth);
                                            setSelectedDate('');
                                            setSelectedTime('');
                                            setSelectedEndTime('');
                                        }}
                                    >
                                        <SelectTrigger id={monthFieldId} className="ahr-bk-field">
                                            <SelectValue placeholder="Select month" />
                                        </SelectTrigger>
                                        <SelectContent className="bg-white text-sm">
                                            <SelectGroup>
                                                <SelectLabel>Appointment month</SelectLabel>
                                                {monthOptions.map((month) => (
                                                    <SelectItem key={month.value} value={month.value}>
                                                        {month.label}
                                                    </SelectItem>
                                                ))}
                                            </SelectGroup>
                                        </SelectContent>
                                    </Select>
                                </div>

                                <div>
                                    <label className="ahr-bk-label" htmlFor={dateFieldId}>
                                        Date <span className="ahr-bk-req">*</span>
                                    </label>
                                    {/* The dates are the chosen practitioner's, so the field says what it waits on. */}
                                    <Select
                                        value={selectedDate}
                                        disabled={!canShowDateAndTime || Boolean(bookedAppointment)}
                                        onValueChange={(nextDate) => {
                                            setSelectedDate(nextDate);
                                            setSelectedTime('');
                                            setSelectedEndTime('');
                                        }}
                                    >
                                        <SelectTrigger id={dateFieldId} className="ahr-bk-field">
                                            <SelectValue
                                                placeholder={canShowDateAndTime
                                                    ? 'Select appointment date'
                                                    : !selectedAppointmentType
                                                        ? 'Choose an appointment type first'
                                                        : 'Choose a practitioner first'}
                                            />
                                        </SelectTrigger>
                                        <SelectContent className="bg-white text-sm">
                                            <SelectGroup>
                                                <SelectLabel>Appointment date</SelectLabel>
                                                {dateOptions.map((date) => {
                                                    // A date the practitioner cannot start on stays listed, greyed, saying which reason.
                                                    const bookable = bookableDates.bookable.has(date.value);
                                                    const reason = bookable
                                                        ? undefined
                                                        : dateUnavailableReason(date.value, availabilityEvents, {
                                                            now: new Date(),
                                                            durationMinutes: selectedDurationMinutes,
                                                            timeZone: gridZone,
                                                        });
                                                    return (
                                                        <SelectItem
                                                            key={date.value}
                                                            value={date.value}
                                                            disabled={!bookable}
                                                        >
                                                            {date.label}, {date.day}
                                                            {!bookable && (
                                                                <span className="text-muted-foreground">
                                                                    {' · '}{bookingUnavailableDateLabel(reason, deskSelection.service)}
                                                                </span>
                                                            )}
                                                        </SelectItem>
                                                    );
                                                })}
                                            </SelectGroup>
                                        </SelectContent>
                                    </Select>
                                </div>
                            </div>

                            {canShowDateAndTime && bookableDates.reason === 'no-hours-at-all' && (
                                <p className="ahr-bk-note ahr-bk-note--error" data-testid="no-hours-at-all">
                                    This practitioner has no booking hours set at this location. Choose a
                                    different practitioner or location above.
                                </p>
                            )}
                            {canShowDateAndTime && bookableDates.reason === 'none-left-this-month' && (
                                <p className="ahr-bk-note" data-testid="none-left-this-month">
                                    No remaining dates this month. Try a later month.
                                </p>
                            )}

                            {canShowDateAndTime && !practiceZone && (
                                <div className="ahr-bk-notice">
                                    <p className="ahr-bk-notice__title" data-testid="desk-zone-missing">{NO_LOCATION_CLOCK}</p>
                                </div>
                            )}

                            {selectedDate && practiceZoneNotice && (
                                <p
                                    className="ahr-bk-note"
                                    data-testid="viewer-timezone-notice"
                                >
                                    Times are shown in the practice&rsquo;s time zone ({practiceZoneNotice}).
                                    After booking, visits are shown in your local time.
                                </p>
                            )}

                            <div className="ahr-bk-row">
                                <div>
                                    <label className="ahr-bk-label" htmlFor={durationFieldId}>
                                        Appointment duration
                                    </label>
                                    <SelectControl
                                        id={durationFieldId}
                                        className="ahr-bk-field"
                                        disabled={Boolean(bookedAppointment)}
                                        value={String(selectedDurationMinutes)}
                                        options={[
                                            ...DURATION_QUICK_PICK_MINUTES.map((minutes) => ({
                                                label: formatDurationLabel(minutes),
                                                value: String(minutes),
                                            })),
                                            ...(DURATION_QUICK_PICK_MINUTES.includes(selectedDurationMinutes)
                                                ? []
                                                : [
                                                      {
                                                          label: formatDurationLabel(selectedDurationMinutes),
                                                          value: String(selectedDurationMinutes),
                                                      },
                                                  ]),
                                        ]}
                                        onChange={(value) => {
                                            const minutes = parseInt(value, 10) || 0;
                                            setSelectedDurationMinutes(minutes);
                                            if (selectedTime) setSelectedEndTime(getEndTime(selectedTime, minutes));
                                        }}
                                    />
                                </div>
                                <div>
                                    <label className="ahr-bk-label" htmlFor={timeFieldId}>
                                        Available time <span className="ahr-bk-req">*</span>
                                    </label>
                                    <Select
                                        value={pickedTimeUnavailable ? '' : selectedTime}
                                        onValueChange={handleTimeChange}
                                        disabled={!selectedDate || siteMissing || visitSiteEnded || loadingSlots || slotsFailed || availableTimeOptions.length === 0 || Boolean(bookedAppointment)}
                                    >
                                        <SelectTrigger id={timeFieldId} className="ahr-bk-field">
                                            <SelectValue
                                                placeholder={!selectedDate
                                                    ? 'Choose a date first'
                                                    : loadingSlots
                                                        ? 'Loading available times...'
                                                        : slotsFailed
                                                            ? 'Times not loaded'
                                                            : availableTimeOptions.length === 0
                                                                ? 'No times this date'
                                                                : 'Select an available time'}
                                            />
                                        </SelectTrigger>
                                        <SelectContent className="ahr-bk-time-options bg-white text-sm">
                                            <SelectGroup>
                                                <SelectLabel>Available times</SelectLabel>
                                                {availableTimeOptions.map((time) => (
                                                    <SelectItem key={time.value} value={time.value}>
                                                        {time.label}
                                                    </SelectItem>
                                                ))}
                                                {/* A time already booked stays showable while it is being edited. */}
                                                {keepsOwnTime && pickStanding === 'retire-pick' && (
                                                    <SelectItem value={selectedTime}>
                                                        {formatTimeForDisplay(selectedTime, practiceZoneNotice)}
                                                    </SelectItem>
                                                )}
                                            </SelectGroup>
                                        </SelectContent>
                                    </Select>
                                </div>
                            </div>

                            {pickedTimeUnavailable && (
                                <p className="ahr-bk-note" role="status">
                                    That time is no longer available. Choose another time.
                                </p>
                            )}

                            {selectedDate && slotsFailed && (
                                <div className="ak-notice ak-notice--error ahr-bk-notice--failed" role="alert" data-testid="booking-times-failed">
                                    <p className="ahr-bk-notice__title">Available times could not be loaded for this date.</p>
                                    <p>Nothing is offered until the booked times are known.</p>
                                    <button
                                        type="button"
                                        className="btn btn-blue-ghost"
                                        onClick={() => setSlotReadAttempt((attempt) => attempt + 1)}
                                    >
                                        Try again
                                    </button>
                                </div>
                            )}
                            {selectedDate && !loadingSlots && !slotsFailed && availableTimeOptions.length === 0 && (
                                <p className="ahr-bk-note" data-testid="booking-no-times">
                                    No times on this date. Choose another date.
                                </p>
                            )}
                        </div>
                    </section>
                )}

                {canShowPrepItems && (
                    <section className="ak-card ahr-bk-card" aria-label={prepItemsTitle}>
                            <div className="ahr-bk-card__title">
                                {prepItemsTitle}

                                {!bookedAppointment && (
                                    <div className="ahr-bk-task-action">
                                        <SelectControl
                                            label="Assign a task"
                                            hideLabelFromVision
                                            value={taskAssignmentAction}
                                            options={BOOKING_TASK_CHOICES}
                                            onChange={handleTaskAssignmentAction}
                                            disabled={
                                                submitting ||
                                                Boolean(activePrepForm) ||
                                                Boolean(editingExistingTask) ||
                                                Boolean(taskMutationId)
                                            }
                                            className="ahr-bk-field"
                                        />
                                    </div>
                                )}
                            </div>

                        <div className="ahr-bk-stack">
                            <p className="ahr-bk-note">
                                {isEditMode
                                    ? 'Review the tasks assigned to this appointment or assign additional tasks. Completed tasks remain visible and are read-only.'
                                    : 'Add any questionnaires or custom tasks the patient should receive with this appointment. Tasks are assigned only after the appointment is booked.'}
                            </p>

                            {assignedTasksError && isEditMode && (
                                <DismissibleAlert status="error">
                                    {assignedTasksError}
                                </DismissibleAlert>
                            )}

                            {taskMutationError && (
                                <DismissibleAlert status="error">
                                    {taskMutationError}
                                </DismissibleAlert>
                            )}

                            {taskAssignmentError && (
                                <DismissibleAlert status="warning">
                                    {taskAssignmentError}
                                </DismissibleAlert>
                            )}

                            {isEditMode && assignedTasksLoading && existingTasks.length === 0 && (
                                <div className="flex items-center gap-2 ak-field-help">
                                    <Spinner />
                                    <span>Loading assigned tasks…</span>
                                </div>
                            )}

                            {isEditMode && existingTasks.length > 0 && (
                                <div className="ahr-receptionist-appointment-task-list">
                                    {existingTasks.map((task, index) => {
                                        const taskKind = getAkashicTaskKind(task);
                                        const taskType = getExistingTaskTypeLabel(task);
                                        const displayStatus = getExistingTaskDisplayStatus(task);
                                        const isCompleted = task.status === 'completed';
                                        const isTaskBusy = taskMutationId === task.id;

                                        return (
                                            <article
                                                key={task.id || `${taskType}-${index}`}
                                                className="ahr-receptionist-appointment-task"
                                            >
                                                <div
                                                    className="ahr-receptionist-appointment-task__icon"
                                                    aria-hidden="true"
                                                >
                                                    {taskType === 'Questionnaire' ? (
                                                        <FileText size={17} />
                                                    ) : (
                                                        <ClipboardList size={17} />
                                                    )}
                                                </div>

                                                <div className="ahr-receptionist-appointment-task__content">
                                                    <div className="ahr-receptionist-appointment-task__top-row">
                                                        <div>
                                                            <span className="ahr-receptionist-appointment-task__type">
                                                                {taskType}
                                                            </span>
                                                            <h4>{getExistingTaskTitle(task)}</h4>
                                                        </div>

                                                        <span
                                                            className={`ahr-receptionist-modal-status ahr-receptionist-modal-status--${displayStatus}`}
                                                        >
                                                            {displayStatus === 'complete' ? (
                                                                <CircleCheck size={16} />
                                                            ) : displayStatus === 'unable' ? (
                                                                <CircleX size={16} />
                                                            ) : (
                                                                <CircleAlert size={16} />
                                                            )}
                                                            {getExistingTaskStatusLabel(task)}
                                                        </span>
                                                    </div>

                                                    {displayStatus !== 'unconfirmed' && <div className="ahr-receptionist-appointment-task__due">
                                                        {getExistingTaskDueSummary(task, appointment)}
                                                    </div>}

                                                    {displayStatus === 'unable' && (
                                                        <div className="ahr-receptionist-appointment-task__unable-reason">
                                                            <strong>Patient explanation</strong>
                                                            <p>
                                                                {task.statusReason?.text?.trim() ||
                                                                    'No explanation was provided.'}
                                                            </p>
                                                        </div>
                                                    )}

                                                    <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
                                                        {isCompleted ? (
                                                            <span className="inline-flex items-center gap-1 ak-field-help">
                                                                <LockKeyhole size={13} />
                                                                Completed tasks are read-only
                                                            </span>
                                                        ) : displayStatus === 'unconfirmed' ? null : (
                                                            <>
                                                                {taskKind !== 'legacy' && (
                                                                    <Button
                                                                        type="button"
                                                                        variant="outline"
                                                                        size="sm"
                                                                        className="rounded gap-1.5"
                                                                        onClick={() => handleEditExistingTask(task)}
                                                                        disabled={
                                                                            submitting ||
                                                                            Boolean(taskMutationId) ||
                                                                            Boolean(activePrepForm) ||
                                                                            Boolean(editingExistingTask)
                                                                        }
                                                                    >
                                                                        <Pencil className="h-3.5 w-3.5" />
                                                                        Edit
                                                                    </Button>
                                                                )}
                                                                <Button
                                                                    type="button"
                                                                    variant="ghost"
                                                                    size="sm"
                                                                    className="rounded gap-1.5 text-destructive"
                                                                    onClick={() => setTaskPendingDeletion(task)}
                                                                    aria-label="Delete this assigned task"
                                                                    disabled={
                                                                        submitting ||
                                                                        Boolean(taskMutationId) ||
                                                                        Boolean(activePrepForm) ||
                                                                        Boolean(editingExistingTask)
                                                                    }
                                                                >
                                                                    <Trash2 className="h-3.5 w-3.5" />
                                                                    {isTaskBusy ? 'Deleting…' : 'Delete'}
                                                                </Button>
                                                            </>
                                                        )}
                                                    </div>
                                                </div>
                                            </article>
                                        );
                                    })}
                                </div>
                            )}

                            {editingExistingTask &&
                                getAkashicTaskKind(editingExistingTask) === 'questionnaire' &&
                                selectedPatient && (
                                    <QuestionnaireTaskAssignmentModal
                                        key={`edit-questionnaire-${editingExistingTask.id}`}
                                        isOpen
                                        patient={selectedPatient}
                                        presentation="inline"
                                        submitLabel="Save task"
                                        formTitle="Edit questionnaire task"
                                        formDescription="Select the questionnaire this open task should use."
                                        initialQuestionnaireId={editingQuestionnaireId}
                                        initialPriority={editingExistingTask.priority}
                                        excludedQuestionnaireIds={excludedQuestionnaireIds}
                                        onPrepared={handleUpdateExistingQuestionnaireTask}
                                        onClose={() => {
                                            setEditingExistingTask(undefined);
                                            setTaskMutationError(undefined);
                                        }}
                                    />
                                )}

                            {editingExistingTask &&
                                getAkashicTaskKind(editingExistingTask) === 'custom' &&
                                selectedPatient &&
                                editingCustomTaskDraft && (
                                    <CustomTaskAssignmentModal
                                        key={`edit-custom-${editingExistingTask.id}`}
                                        isOpen
                                        patient={selectedPatient}
                                        presentation="inline"
                                        submitLabel="Save task"
                                        formTitle="Edit custom task"
                                        formDescription="Update the instructions or due setting for this open task."
                                        allowThisAppointment
                                        currentAppointment={appointment}
                                        appointmentClock={appointmentClock}
                                        initialDraft={editingCustomTaskDraft}
                                        soonestAppointmentHelpText="Due at the patient's earliest upcoming appointment. This may be before or after this appointment."
                                        onPrepared={handleUpdateExistingCustomTask}
                                        onClose={() => {
                                            setEditingExistingTask(undefined);
                                            setTaskMutationError(undefined);
                                        }}
                                    />
                                )}

                            {activePrepForm === 'questionnaire' && selectedPatient && (
                                <QuestionnaireTaskAssignmentModal
                                    isOpen
                                    patient={selectedPatient}
                                    presentation="inline"
                                    submitLabel="Add questionnaire"
                                    excludedQuestionnaireIds={excludedQuestionnaireIds}
                                    onPrepared={handlePrepareQuestionnaire}
                                    onClose={() => setActivePrepForm(null)}
                                />
                            )}

                            {activePrepForm === 'custom' && selectedPatient && (
                                <CustomTaskAssignmentModal
                                    isOpen
                                    patient={selectedPatient}
                                    presentation="inline"
                                    submitLabel="Add custom task"
                                    formTitle="Custom task"
                                    allowThisAppointment
                                    currentAppointment={createAppointmentPayload()}
                                    appointmentClock={appointmentClock}
                                    soonestAppointmentHelpText={
                                        isEditMode
                                            ? "Due at the patient's earliest upcoming appointment. This may be before or after this appointment."
                                            : "Due at the patient's earliest upcoming appointment. This may occur before the appointment you're booking."
                                    }
                                    onPrepared={handlePrepareCustomTask}
                                    onClose={() => setActivePrepForm(null)}
                                />
                            )}

                            {preparedTasks.length > 0 && (
                                <div className="space-y-2">
                                    {preparedTasks.map((preparedTask) => {
                                        const isQuestionnaire = preparedTask.kind === 'questionnaire';
                                        const title = isQuestionnaire
                                            ? getQuestionnaireLabel(preparedTask.questionnaire)
                                            : preparedTask.taskInput.instructions;
                                        const dueSummary = isQuestionnaire
                                            ? 'Due at this appointment'
                                            : getPreparedCustomTaskDueSummary(preparedTask.taskInput);

                                        return (
                                            <div
                                                key={preparedTask.id}
                                                className="ahr-receptionist-selected-patient"
                                            >
                                                <div className="flex min-w-0 items-start gap-2">
                                                    {isQuestionnaire ? (
                                                        <FileText className="h-4 w-4 mt-0.5 shrink-0" />
                                                    ) : (
                                                        <ClipboardList className="h-4 w-4 mt-0.5 shrink-0" />
                                                    )}
                                                    <div className="min-w-0">
                                                        <div className="text-xs font-medium text-muted-foreground">
                                                            {isQuestionnaire ? 'Questionnaire' : 'Custom task'}
                                                        </div>
                                                        <div className="break-words text-sm font-medium">
                                                            {title}
                                                        </div>
                                                        <div className="ak-field-help">
                                                            {dueSummary}
                                                        </div>
                                                    </div>
                                                </div>

                                                {!bookedAppointment && (
                                                    <Button
                                                        type="button"
                                                        variant="ghost"
                                                        size="icon"
                                                        className="rounded cursor-pointer shrink-0"
                                                        onClick={() => removePreparedTask(preparedTask.id)}
                                                        disabled={submitting}
                                                        aria-label={`Remove ${isQuestionnaire ? 'questionnaire' : 'custom task'}`}
                                                    >
                                                        <X className="h-4 w-4" />
                                                    </Button>
                                                )}
                                            </div>
                                        );
                                    })}
                                </div>
                            )}

                            {!assignedTasksLoading &&
                                existingTasks.length === 0 &&
                                preparedTasks.length === 0 &&
                                !activePrepForm &&
                                !editingExistingTask && (
                                    <p className="ak-field-help">
                                        {isEditMode
                                            ? 'No tasks are assigned to this appointment.'
                                            : 'No optional tasks added.'}
                                    </p>
                                )}
                        </div>
                    </section>
                )}

                <div ref={scrollAnchorRef} aria-hidden="true" />
            </div>

            {!initializingEdit && (
                <div className="ahr-receptionist-book-appointment__footer">
                    {bookedAppointment ? (
                        <>
                            <div className="ahr-bk-go">
                                <Button
                                    type="button"
                                    className="btn btn-blue-ghost"
                                    disabled={submitting}
                                    onClick={() => {
                                        if (isEditMode) {
                                            onUpdated?.();
                                        } else {
                                            onBooked?.();
                                        }
                                    }}
                                >
                                    Close
                                </Button>
                                {preparedTasks.length > 0 && (
                                    <Button
                                        type="button"
                                        className="btn btn-blue"
                                        disabled={submitting}
                                        onClick={handleRetryTaskAssignments}
                                    >
                                        {submitting ? submissionLabel : 'Retry task assignments'}
                                    </Button>
                                )}
                            </div>
                        </>
                    ) : (
                        <>
                            {/* What was noticed, above the button that would commit it; Book again goes ahead. */}
                            {intentConflict && (
                                <div
                                    id="receptionist-booking-intent-notice"
                                    role="status"
                                    className="ahr-bk-notice"
                                >
                                    <p className="ahr-bk-notice__title">{intentConflict.message}</p>
                                    <p>
                                        They said <q>{intentConflict.quote}</q>, and this books{' '}
                                        {intentConflict.selected}.
                                    </p>
                                    <p className="ahr-bk-notice__fine">
                                        Change it above, or press Book again to go ahead.
                                    </p>
                                </div>
                            )}
                            {/* The refusal beside the control it blocks; the submit path still enforces it. */}
                            {canShowDateAndTime && !practiceZone && (
                                <div
                                    id="receptionist-booking-timezone-notice"
                                    role="status"
                                    className="ahr-bk-notice"
                                >
                                    <p className="ahr-bk-notice__title">
                                        This location has no time zone set, so we cannot tell what time to book.
                                    </p>
                                    <p>
                                        Set one on the location in Organization settings, then book.
                                    </p>
                                </div>
                            )}
                            {isEditMode && (
                                <StaleRecordNotice
                                    reason={staleReason ?? undefined}
                                    onReload={() => void reloadEditedAppointment()}
                                    reloading={reloading || submitting}
                                />
                            )}
                            {isEditMode && staleReason && reloadError && (
                                <p className="ahr-bk-notice" role="alert">{reloadError}</p>
                            )}
                            {isEditMode && failedVisitRecordLine && (
                                <p className="ahr-bk-notice" role="alert" data-testid="appointment-visit-record-outcome">{failedVisitRecordLine}</p>
                            )}
                            {savedWithFollowUps.length > 0 && (
                                <div className="ahr-bk-notice" role="status" data-testid="appointment-saved-with-follow-up">
                                    <p className="ahr-bk-notice__title">The appointment was saved.</p>
                                    {savedWithFollowUps.map((line) => <p key={line}>{line}</p>)}
                                </div>
                            )}
                            {/* The server's refusal stays where the person who pressed Book is looking. */}
                            {bookingRefusal && (
                                <DismissibleAlert status="error">
                                    {bookingRefusal}
                                </DismissibleAlert>
                            )}
                            <div className="ahr-bk-go">
                                <Button
                                    type="button"
                                    className="btn btn-green"
                                    aria-describedby={
                                        canShowDateAndTime && !practiceZone
                                            ? 'receptionist-booking-timezone-notice'
                                            : !authorizationSatisfied && selectedPatient?.id && !subjectPending
                                            ? 'receptionist-booking-authorization-notice'
                                            : intentConflict
                                              ? 'receptionist-booking-intent-notice'
                                              : undefined
                                    }
                                    title={
                                        selectedPatient?.id && subjectPending
                                            ? 'Checking this patient’s agreements.'
                                            : selectedPatient?.id && subjectAuthorization === 'unknown'
                                            ? 'We could not check this patient’s authorization. Try again in a moment.'
                                            : selectedPatient?.id && withdrawnInstrument
                                                ? 'This patient withdrew this practice’s access. It has to come from them — in their portal, or on a form signed here and recorded at check-in.'
                                            : selectedPatient?.id && declinedInstrument
                                                ? 'This patient refused one of this practice’s agreements, so they cannot be treated here. That is their decision to change, not the desk’s.'
                                                : undefined
                                    }
                                    disabled={
                                        // The visible half of the gates the submit path enforces.
                                        // authorizationSatisfied NO LONGER MEANS ALL THREE ARE AGREED: like the server's mayBook, a decline, withdrawal or unreadable status refuses.
                                        !selectedPatient ||
                                        !authorizationSatisfied ||
                                        siteMissing ||
                                        visitSiteEnded ||
                                        (canShowDateAndTime && !practiceZone) ||
                                        !timeCanBeSaved ||
                                        visitReasonMissing(isEditMode, reasonForVisit) ||
                                        submitting ||
                                        loadingSlots ||
                                        slotsFailed ||
                                        Boolean(activePrepForm) ||
                                        Boolean(editingExistingTask) ||
                                        Boolean(taskMutationId) ||
                                        Boolean(bookedAppointment) ||
                                        // Nothing more is saved from an opening refused, unconfirmed or changed elsewhere.
                                        Boolean(staleReason)
                                    }
                                    onClick={isEditMode ? () => void handleUpdateExistingAppointment(false) : handleBookAppointment}
                                >
                                    {submitting
                                        ? submissionLabel
                                        : isPlacement
                                            ? 'Place appointment'
                                            : isEditMode ? 'Save changes' : 'Book'}
                                </Button>
                            </div>
                        </>
                    )}
                </div>
            )}

            <ReceptionistRegisterPatientDialog
                open={registerOpen}
                onOpenChange={setRegisterOpen}
                onRegistered={(patient) => {
                    setRegisterOpen(false);
                    if (patient.id) handleSelectPatient(patient);
                }}
            />


            <AlertDialog
                open={confirmingCompletion && !staleReason}
                onOpenChange={(open) => {
                    if (open) return;
                    setConfirmingCompletion(false);
                    const saved = editBasis.current() ?? appointment;
                    if (saved) setSelectedStatus(getReceptionistAppointmentStatus(saved));
                }}
            >
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <AlertDialogTitle>Mark this visit completed?</AlertDialogTitle>
                        <AlertDialogDescription>Confirm that this visit took place.</AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <AlertDialogCancel className="btn btn-blue-ghost">Keep current status</AlertDialogCancel>
                        <AlertDialogAction
                            className="btn btn-blue"
                            onClick={(event) => {
                                event.preventDefault();
                                setConfirmingCompletion(false);
                                void handleUpdateExistingAppointment(true);
                            }}
                        >
                            Mark completed
                        </AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>

            <AlertDialog
                open={Boolean(taskPendingDeletion)}
                onOpenChange={(open) => {
                    if (!open && !taskMutationId) {
                        setTaskPendingDeletion(undefined);
                    }
                }}
            >
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <AlertDialogTitle>Delete assigned task?</AlertDialogTitle>
                        <AlertDialogDescription>
                            {taskPendingDeletion
                                ? `Delete “${getExistingTaskTitle(taskPendingDeletion)}” from this appointment? This cannot be undone.`
                                : 'Delete this task from the appointment?'}
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <AlertDialogCancel className="btn btn-amber" disabled={Boolean(taskMutationId)}>
                            Keep the task
                        </AlertDialogCancel>
                        <AlertDialogAction
                            variant="destructive"
                            disabled={Boolean(taskMutationId)}
                            onClick={(event) => {
                                event.preventDefault();
                                void handleDeleteExistingTask();
                            }}
                        >
                            {taskMutationId === taskPendingDeletion?.id
                                ? 'Deleting…'
                                : 'Delete task'}
                        </AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
        </div>
    );
};

const ReceptionistBookAppointment = (props: ReceptionistBookAppointmentProps) =>
    props.appointment?.status === 'cancelled'
        ? <CancelledAppointmentNotice />
        : <EditableReceptionistBookAppointment {...props} />;

export default ReceptionistBookAppointment;
