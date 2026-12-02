import { useMemo } from 'react';
import type { Schedule } from 'fhir/r4';
import { useNavigate } from 'react-router-dom';
import { Check, X } from 'lucide-react';
import { useAuthServiceContext, usePractitionerServiceContext } from '../../../../../services';
import { useFhirLocations } from '../../../../../hooks';
import { useServiceCatalogueBasis } from '../../../../../hooks/useServiceCatalogueBasis';
import { useFhirSchedules } from '../../../../../hooks/useFhirSchedules';
import { useStaffBookabilityContext } from '../../../../../hooks/useStaffBookabilityContext';
import { useStaffPermissionServiceContext } from '../../../../../services/StaffPermissionService';
import { formatFhirHumanName } from '../../../../../utils/fhirHumanName';
import { formatFhirPeriod } from '../../../../../utils/fhirPeriod';
import { getScheduleAvailability } from '../../../../../services/ScheduleService';
import { scheduleSiteFor } from '../../../../../utils/booking/physicalSite';
import { fhirCalendarDate, resolveBookingTimeZone, siteClockLabelFor } from '../../../../../utils/practiceTimezone';
import { formatScheduleHours } from '../../../../../utils/scheduleHours';
import { resolveAppointmentDurationMinutes } from '../../../../../config/appointmentDuration';
import { getOrganizationPolicyFlags } from '../../../../../config/bookingPolicy';
import { getScheduleSlotIncrement } from '../../../../../config/scheduleSlotIncrement';
import { blockHasOnlineStart } from '../../../../../utils/bookingAvailabilityUnion';
import { availabilityWindowsFor } from '../../../../../utils/booking/scheduleYieldsTimes';
import { isWholeCatalogue } from '../../../../../utils/booking/serviceCatalogueBasis';
import { resolveScope } from '../../../../../utils/booking/bookabilityScopes';
import { resolveProviderSetupChain } from '../../../../../utils/booking/providerSetupChain';
import BookabilityPanel from '../../../../../components/booking/BookabilityPanel';
import { scheduleLinkFor } from '../../../SchedulesPage/scheduleDrill';

// "What can patients actually book with this provider, and if not - why?"
//
// A reference point at the person's own profile, which is where someone goes when they ask the question. The
// setup chain below is the part that has never existed per-provider: the onboarding hub has a version of it,
// but only for the FIRST provider an org sets up.
//
// This is a REPORT, not an editor - every fix links back to the tab that owns that setting.
//
// MIRROR, NEVER A GATE - read-only throughout.

const scheduleCalendarDate = (value: string | undefined, zone: string | null): string | undefined => {
    if (!value || !Number.isFinite(Date.parse(value))) return undefined;
    if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
    if (zone && /^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/.test(value)) return fhirCalendarDate(value, zone);
    return undefined;
};

const StaffPatientBookingPage = () => {
    const { practitionerState } = usePractitionerServiceContext();
    const { currentUser, currentOrganization } = useAuthServiceContext();
    const { canManage } = useStaffPermissionServiceContext();
    const navigate = useNavigate();
    const serviceBasis = useServiceCatalogueBasis();
    const healthcareServicesList = serviceBasis.services;
    const { locationsList } = useFhirLocations();
    const { schedulesList, schedulesBundle, loading, error, restricted, maySeeSchedules, loadSchedules } = useFhirSchedules({ requireCurrentCoverage: true });

    const practitionerId = practitionerState?.practitioner?.id;
    const viewingOwnSchedules = currentUser?.fhir?.resourceType === 'Practitioner' && currentUser.fhir.id === practitionerId;
    const schedulesHidden = !maySeeSchedules || (restricted && !viewingOwnSchedules);
    const schedulesChecking = loading || (!schedulesBundle && !error);
    const schedulesUnavailable = Boolean(error || (schedulesBundle && !isWholeCatalogue(schedulesBundle)));
    const policy = useMemo(() => getOrganizationPolicyFlags(currentOrganization ?? undefined), [currentOrganization]);
    const canReport = serviceBasis.state === 'complete' && !schedulesHidden && !schedulesChecking && !schedulesUnavailable;

    const bookabilityCtx = useStaffBookabilityContext({
        practitioners: practitionerState ? [practitionerState] : [],
        serviceBasis,
        locationCount: locationsList?.length ?? 0,
    });

    const chain = useMemo(
        () => (canReport && practitionerState
            ? resolveProviderSetupChain(practitionerState, schedulesList, bookabilityCtx, healthcareServicesList)
            : []),
        [canReport, practitionerState, schedulesList, bookabilityCtx, healthcareServicesList],
    );

    const scopeInput = useMemo(
        () => ({
            schedules: schedulesList,
            ctx: bookabilityCtx,
            practitionerNameById: new Map(
                practitionerId
                    ? ([[
                        practitionerId,
                        formatFhirHumanName(practitionerState?.practitioner?.name) || 'This provider',
                    ]] as [string, string][])
                    : [],
            ),
            locationNameById: new Map(
                (locationsList ?? [])
                    .filter((location) => location.id)
                    .map((location) => [
                        location.id as string,
                        location.name ?? (location.id as string),
                    ] as [string, string]),
            ),
            orgCatalogSize: healthcareServicesList.length,
            closedScheduleDetails: (schedule: Schedule) => {
                const roleId = bookabilityCtx.accessors.roleId(schedule);
                const role = practitionerState?.roles.find((candidate) => candidate.id === roleId);
                const { availableTime } = getScheduleAvailability(schedule);
                const zone = resolveBookingTimeZone({
                    site: scheduleSiteFor(schedule, role, locationsList),
                    organization: currentOrganization ?? undefined,
                });
                const { start, end } = schedule.planningHorizon ?? {};
                const firstDate = scheduleCalendarDate(start, zone);
                const lastDate = scheduleCalendarDate(end, zone);
                const period = { start: firstDate, end: lastDate };
                const startUnknown = Boolean(start && !firstDate);
                const endUnknown = Boolean(end && !lastDate);
                const periodLabel = startUnknown && endUnknown ? 'Schedule dates unavailable'
                    : startUnknown || endUnknown ? [
                        startUnknown ? 'Start date unavailable' : formatFhirPeriod({ start: firstDate }),
                        endUnknown ? 'End date unavailable' : formatFhirPeriod({ end: lastDate }),
                    ].filter(Boolean).join(' · ')
                    : formatFhirPeriod(period, ' – ');
                const clock = siteClockLabelFor(zone, period);
                // An open-ended block can include every weekday. Timestamp bounds need a schedule clock.
                const range = firstDate && lastDate ? { start: firstDate, end: lastDate } : undefined;
                const hours = formatScheduleHours(availableTime.length ? availableTime : role?.availableTime, clock, range);
                return { periodLabel, hours: start && end && !range ? `Weekly hours · ${hours}` : hours };
            },
            hasOnlineStart: (schedule: Schedule, serviceId: string | undefined) => {
                const service = healthcareServicesList.find((candidate) => candidate.id && candidate.id === serviceId);
                if (!service) return false;
                const now = bookabilityCtx.now.getTime();
                const windows = availabilityWindowsFor(bookabilityCtx.accessors.availabilityEvents(schedule)).flatMap((event) => {
                    if (!event.start || !event.end) return [];
                    const start = new Date(event.start);
                    const end = new Date(event.end);
                    return start < end ? [{ start: start.toISOString(), end: end.toISOString() }] : [];
                });
                return blockHasOnlineStart(windows, getScheduleSlotIncrement(schedule), {
                    durationMinutes: resolveAppointmentDurationMinutes(service, policy.defaultAppointmentDurationMinutes),
                    earliest: new Date(now + policy.minimumNoticeHours * 3_600_000),
                    latest: new Date(now + policy.bookingWindowDays * 86_400_000),
                });
            },
        }),
        [schedulesList, bookabilityCtx, practitionerId, practitionerState, locationsList, healthcareServicesList, currentOrganization, policy],
    );

    const scope = useMemo(
        () => practitionerId ? { kind: 'practitioner' as const, practitionerId } : undefined,
        [practitionerId],
    );
    const report = useMemo(
        () => canReport && scope ? resolveScope(scope, scopeInput) : undefined,
        [canReport, scope, scopeInput],
    );
    const canBookOnline = Boolean(report?.bookableCount);

    if (!scope) {
        return <p className="ak-empty ak-empty--compact">Select a staff member to see their booking setup.</p>;
    }

    const firstUndone = chain.find((link) => !link.done);
    const checklist = [...chain, {
        id: 'onlineBookingAvailable',
        label: 'At least one service is open for online booking',
        detail: 'Check the booking details above.',
        done: canBookOnline,
    }];
    const checklistSummary = canBookOnline
        ? 'Patients can book this provider online.'
        : firstUndone
            ? `Next step: ${firstUndone.label.toLowerCase()}.`
            : 'Patients can’t book this provider online yet.';

    return (
        <div className="ak-card ak-card--panel flex flex-col gap-4">
            <div>
                <h2 className="ak-section-title">Patient Booking</h2>
                <p className="ak-page-title__sub">
                    What patients can book with this provider through the portal, and what still needs setting up.
                </p>
            </div>

            {serviceBasis.state !== 'complete' ? (
                <div className="ak-notice flex-wrap" role="status" data-testid="services-unverified">
                    {serviceBasis.state === 'checking' ? 'Checking available services' : 'Available services could not be verified.'}
                    {serviceBasis.state === 'unavailable' && <button type="button" className="btn btn-blue ml-2" onClick={() => void serviceBasis.retry()}>Retry</button>}
                </div>
            ) : !report ? (
                <div className="ak-notice flex-wrap" role="status">
                    {schedulesHidden
                        ? "You do not have access to check this provider's schedules."
                        : schedulesChecking && !error ? 'Checking schedules' : 'Schedules could not be checked.'}
                    {!schedulesHidden && schedulesUnavailable && !loading && (
                        <button type="button" className="btn btn-blue ml-2" onClick={() => void loadSchedules(true)}>Retry</button>
                    )}
                </div>
            ) : (<>
            <BookabilityPanel
                scope={scope}
                report={report}
                canManageSection={(section) => canManage(section)}
                defaultOpen
            />

            <div>
                <div>
                    <h3 className="ak-section-title">What has to be true</h3>
                    <p className="ak-card__meta">
                        {checklistSummary}
                    </p>
                </div>
                <ul className="flex flex-col">
                    {checklist.map((link) => (
                        <li key={link.id} className="ak-row items-start">
                            <span className="mt-0.5 shrink-0" aria-hidden>
                                {link.done ? (
                                    <Check className="h-4 w-4 text-success" />
                                ) : (
                                    <X className="h-4 w-4 text-warning" />
                                )}
                            </span>
                            <span className="min-w-0">
                                <span className="block ak-row__name">
                                    {link.label}
                                    <span className="sr-only">{link.done ? ' — done' : ' — not done yet'}</span>
                                </span>
                                <span className="block ak-field-help">{link.detail}</span>
                                {!link.done && link.id === 'servicesAssigned' && canManage('staff') && (
                                    <button type="button" className="btn btn-blue-ghost-sm mt-2"
                                            onClick={() => navigate('../services', { relative: 'path' })}>
                                        Choose services
                                    </button>
                                )}
                                {!link.done && link.id === 'scheduleWithHours' && canManage('schedules') && (
                                    <button type="button" className="btn btn-blue-ghost-sm mt-2"
                                            onClick={() => navigate(...scheduleLinkFor(scope.practitionerId))}>
                                        Set up schedule
                                    </button>
                                )}
                            </span>
                        </li>
                    ))}
                </ul>
            </div>
            </>)}
        </div>
    );
};

export default StaffPatientBookingPage;
