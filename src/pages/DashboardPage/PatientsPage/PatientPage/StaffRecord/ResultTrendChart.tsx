import { TREND_HEIGHT, TREND_WIDTH, type ResultTrend } from "../../../../../utils/staffResultTrend";

/** The opened result's readings as a line, the latest one marked, figures underneath. */
export const ResultTrendChart = ({ trend }: { trend: ResultTrend }) => {
    const latest = trend.points[trend.points.length - 1];

    return (
        <div className="chart-record-trend" data-testid="staff-record-trend">
            <svg viewBox={`0 0 ${TREND_WIDTH} ${TREND_HEIGHT}`} preserveAspectRatio="none" role="img" aria-label={trend.summary}>
                <polyline points={trend.points.map((point) => `${point.x},${point.y}`).join(" ")} />
                <circle cx={latest.x} cy={latest.y} r={5} />
            </svg>
            <div className="chart-record-trend-figures" aria-hidden="true">
                {trend.points.map((point, index) => (
                    <span key={point.id}>
                        {point.figure}
                        {index === 0 && <b>{trend.since}</b>}
                        {index === trend.points.length - 1 && <b>now</b>}
                    </span>
                ))}
            </div>
        </div>
    );
};

export default ResultTrendChart;
