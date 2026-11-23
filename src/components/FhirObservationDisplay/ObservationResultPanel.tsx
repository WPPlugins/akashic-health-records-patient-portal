import { Annotation, CodeableConcept, Observation, ObservationReferenceRange } from "fhir/r4";
import { formatDateForDisplay } from "../../lib/utils";
import { StatusBadge } from "../ui/status";
import { CHANGED_HERE_TEXT, changedHere, withheldText } from "../../utils/returnedPublication";
import "./ObservationResultPanel.css";
import { shownUnit } from "../../utils/plainUnit";
import { DATE_NOT_GIVEN, isDateNotGiven } from "../../utils/placeholderDate";
import { componentReadings, componentValueText, plainReadingName } from "../../utils/observationPanelValue";

const ABOVE = new Set(["H", "HH", "HU", ">"]);
const BELOW = new Set(["L", "LL", "LU", "<"]);

export const isLaboratoryResult = (observation: Observation): boolean =>
  (observation.category ?? []).some((category) => (category.coding ?? []).some((coding) => coding.code === "laboratory"));

export const resultName = (observation: Observation): string =>
  plainReadingName(observation, observation.code?.text || observation.code?.coding?.[0]?.display || "Result");

const conceptText = (concept: CodeableConcept): string =>
  concept.text || (concept.coding ?? []).map((coding) => coding.display || coding.code).filter(Boolean).join(", ");

const rangeText = (range: ObservationReferenceRange): string => {
  if (range.text) return range.text;
  const unit = shownUnit(range.high) || shownUnit(range.low);
  const { low, high } = { low: range.low?.value, high: range.high?.value };
  const span = low !== undefined && high !== undefined ? `${low}–${high}` : low !== undefined ? `${low} or above` : high !== undefined ? `up to ${high}` : "";
  return span ? `${span}${unit ? ` ${unit}` : ""}` : "";
};

// The flag words only for a direction the lab coded; a normal result carries no chip.
const flagOf = (observation: Observation): { words: string; tone: "bad" | "warn" } | undefined => {
  const concept = observation.interpretation?.[0];
  if (!concept) return undefined;
  const codes = (concept.coding ?? []).map((coding) => coding.code ?? "");
  if (codes.some((code) => ABOVE.has(code))) return { words: "Above the usual range", tone: "bad" };
  if (codes.some((code) => BELOW.has(code))) return { words: "Below the usual range", tone: "bad" };
  if (codes.includes("N")) return undefined;
  const words = conceptText(concept);
  return words ? { words, tone: "warn" } : undefined;
};

// A reading whose date was not given has no place on a timeline, so it is left out of the trend.
const whenOf = (observation: Observation, birthDate?: string): string | undefined => {
  const when = observation.effectiveDateTime ?? observation.effectivePeriod?.start ?? observation.issued;
  return isDateNotGiven(observation, when, birthDate) ? undefined : when;
};

// Results filed against an order carry only the test's name, so the name is the key when no code is.
const codeKey = (observation: Observation): string | undefined => {
  const coding = observation.code?.coding?.find((each) => each.code);
  if (coding) return `${coding.system ?? ""}|${coding.code}`;
  return observation.code?.text ? `text|${observation.code.text.trim().toLowerCase()}` : undefined;
};

const authorOf = (note: Annotation): string | undefined => note.authorString ?? note.authorReference?.display;

interface Point { value: number; when: string; current: boolean }

// Earlier numeric values of the same coded test, oldest first, ending with this one.
const trendOf = (observation: Observation, history: Observation[], birthDate?: string): Point[] => {
  const key = codeKey(observation);
  const at = whenOf(observation, birthDate);
  // Without a known date this reading cannot be placed after the others, so it has no trend.
  if (!key || observation.valueQuantity?.value === undefined || !at) return [];
  const points = history
    .filter((each) => each.id !== observation.id && codeKey(each) === key && each.valueQuantity?.value !== undefined && whenOf(each, birthDate))
    .filter((each) => each.status !== "entered-in-error" && each.status !== "cancelled")
    .map((each) => ({ value: each.valueQuantity!.value!, when: whenOf(each, birthDate)!, current: false }))
    .filter((each) => Date.parse(each.when) <= Date.parse(at))
    .sort((a, b) => Date.parse(a.when) - Date.parse(b.when))
    .slice(-4);
  return points.length ? [...points, { value: observation.valueQuantity.value, when: at, current: true }] : [];
};

const Spark = ({ points }: { points: Point[] }) => {
  const values = points.map((point) => point.value);
  const [min, max] = [Math.min(...values), Math.max(...values)];
  const x = (index: number) => 10 + (280 * index) / (points.length - 1);
  const y = (value: number) => (max === min ? 45 : 80 - (70 * (value - min)) / (max - min));
  const last = points[points.length - 1];
  return (
    <div className="observation-result-spark">
      <svg viewBox="0 0 300 90" preserveAspectRatio="none" aria-hidden="true">
        <polyline points={points.map((point, index) => `${x(index)},${y(point.value)}`).join(" ")} fill="none"
          stroke="currentColor" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
        <circle cx={x(points.length - 1)} cy={y(last.value)} r="6" fill="currentColor" />
      </svg>
      <ol className="observation-result-spark__values">
        {points.map((point, index) => (
          <li key={`${point.when}-${index}`}>
            {point.value}
            {point.current ? <b>now</b> : index === 0 ? <b>{new Date(point.when).getFullYear()}</b> : null}
          </li>
        ))}
      </ol>
    </div>
  );
};

interface ObservationResultPanelProps {
  observation: Observation;
  history?: Observation[];
  /** The patient's birth date: an imported reading dated before it reads as Date not given. */
  birthDate?: string;
}

export const ObservationResultPanel = ({ observation, history = [], birthDate }: ObservationResultPanelProps) => {
  const performer = observation.performer?.find((each) => each.display)?.display;
  const when = whenOf(observation, birthDate);
  const quantity = observation.valueQuantity;
  const unit = shownUnit(quantity);
  const value = quantity?.value !== undefined ? `${quantity.comparator ?? ""}${quantity.value}` : componentValueText(observation) ?? componentReadings(observation);
  const range = observation.referenceRange?.map(rangeText).find(Boolean);
  const flag = flagOf(observation);
  const trend = trendOf(observation, history, birthDate);
  const notes = (observation.note ?? []).filter((note) => note.text);

  return (
    <div className="observation-result">
      {performer || when || isDateNotGiven(observation, observation.effectiveDateTime, birthDate) ? (
        <p className="observation-result__who">{[performer, when ? formatDateForDisplay(when) : isDateNotGiven(observation, observation.effectiveDateTime, birthDate) && DATE_NOT_GIVEN].filter(Boolean).join(" · ")}</p>
      ) : null}
      {observation.status !== "final" ? <StatusBadge status={observation.status} /> : null}
      <div className="ak-card ak-card--panel observation-result__value">
        <span className="ak-metric__value">
          {value ?? withheldText(observation) ?? "No value recorded"}
          {value !== undefined && quantity && unit ? <span className="observation-result__unit">{unit}</span> : null}
        </span>
        {quantity?.value !== undefined && !unit ? <span className="ak-metric__label">No unit given</span> : null}
        {range ? <span className="ak-metric__label">Usual range {range}</span> : null}
        {value !== undefined && changedHere(observation) ? <span className="ak-metric__label" data-testid="observation-changed-here">{CHANGED_HERE_TEXT}</span> : null}
        {flag ? <span className={`ak-pill ak-pill--${flag.tone}`}>{flag.words}</span> : null}
      </div>
      {trend.length ? (
        <section aria-label="Over time">
          <h3 className="ak-caption">Over time</h3>
          <Spark points={trend} />
        </section>
      ) : null}
      {notes.map((note, index) => (
        <section key={index} aria-label={authorOf(note) ? `What ${authorOf(note)} said` : "Note"}>
          <h3 className="ak-caption">{authorOf(note) ? `What ${authorOf(note)} said` : "Note"}</h3>
          <div className="observation-result__note">
            {note.text}
            {note.time ? <span className="observation-result__stamp">{formatDateForDisplay(note.time)}</span> : null}
          </div>
        </section>
      ))}
    </div>
  );
};
