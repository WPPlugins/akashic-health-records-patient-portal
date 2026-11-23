import { DEFAULT_SLOT_INCREMENT_MINUTES, slotStartTimes, windowEndOnDay } from '../config/scheduleSlotIncrement';

export interface BookingBlock {
  scheduleId: string;
  practitionerRoleId: string;
  locationRef?: { reference?: string; display?: string };
  serviceRef?: { id: string; display: string };
  slotIncrement?: number;
}

export interface AvailabilityWindow {
  start: string;
  end: string;
}

export interface TaggedAvailabilityWindow extends AvailabilityWindow {
  block: BookingBlock;
}

export interface UnionAvailability {
  events: TaggedAvailabilityWindow[];
  resolveBlockForSlot: (dateStr: string, startTimeHHmm: string, bounds: StartBounds) => BookingBlock | undefined;
}

export interface StartBounds {
  durationMinutes: number;
  earliest: Date;
  latest?: Date;
}

const pad = (n: number) => String(n).padStart(2, '0');
const localIso = (d: Date) =>
  `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;

// Every reader keys a window by the date it starts on, so a window that runs past local midnight is cut
// there: otherwise the later day is never offered (a block read in another zone's clock often crosses it).
function splitAtLocalMidnight(window: AvailabilityWindow): AvailabilityWindow[] {
  const end = new Date(window.end);
  let start = new Date(window.start);
  const pieces: AvailabilityWindow[] = [];
  for (;;) {
    const nextMidnight = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 1);
    if (!(nextMidnight < end)) break;
    pieces.push({ start: pieces.length ? localIso(start) : window.start, end: localIso(nextMidnight) });
    start = nextMidnight;
  }
  pieces.push({ start: pieces.length ? localIso(start) : window.start, end: window.end });
  return pieces;
}
export function buildUnionAvailability(
  perBlock: { block: BookingBlock; events: AvailabilityWindow[] }[],
): UnionAvailability {
  // Flatten all events from all blocks, tagging each with its source block
  const events: TaggedAvailabilityWindow[] = perBlock.flatMap(({ block, events: blockEvents }) =>
    blockEvents.flatMap(splitAtLocalMidnight).map((e) => ({
      ...e,
      block,
    })),
  );

  // The block whose own window offered the time, so the label, review and booking name the schedule that offered it.
  const resolveBlockForSlot = (dateStr: string, startTimeHHmm: string, bounds: StartBounds): BookingBlock | undefined =>
    events.find((window) => windowStarts(window, dateStr, bounds).includes(startTimeHHmm))?.block;

  return {
    events,
    resolveBlockForSlot,
  };
}

/**
 * The times one window offers on a day: on its own block's grid, with the whole visit inside the window and the
 * time within the booking bounds. The date list, the Time list and the booked block all read this one rule.
 */
export function windowStarts(
  window: AvailabilityWindow & { block: Pick<BookingBlock, 'slotIncrement'> },
  dateStr: string,
  bounds: StartBounds,
): string[] {
  const opens = localIso(new Date(window.start));
  const closes = localIso(new Date(window.end));
  if (opens.slice(0, 10) !== dateStr) return [];
  const opensAt = new Date(window.start).getTime();
  const closesAt = new Date(window.end).getTime();
  const to = windowEndOnDay(dateStr, closes.slice(0, 10), closes.slice(11, 16));
  return slotStartTimes(opens.slice(11, 16), to, window.block.slotIncrement ?? DEFAULT_SLOT_INCREMENT_MINUTES).filter((slot) => {
    const at = new Date(`${dateStr}T${slot}:00`).getTime();
    return at >= opensAt && at + bounds.durationMinutes * 60_000 <= closesAt
      && at >= bounds.earliest.getTime() && (!bounds.latest || at <= bounds.latest.getTime());
  });
}

/** Whether this block can offer any start under the same rules as the patient date list. */
export function blockHasOnlineStart(events: AvailabilityWindow[], slotIncrement: number, bounds: StartBounds): boolean {
  return events.some((event) => splitAtLocalMidnight(event).some((window) =>
    windowStarts({ ...window, block: { slotIncrement } }, localIso(new Date(window.start)).slice(0, 10), bounds).length > 0,
  ));
}
