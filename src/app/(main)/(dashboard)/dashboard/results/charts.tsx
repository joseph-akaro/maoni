import type { DistributionRow, Figure } from "@/modules/analytics/metrics";

// Plain SVG/HTML charts, rendered on the server: one series each, one axis,
// thin marks, a hover title on every mark, and the numbers also in text.

export function formatPercent(value: number | null): string {
  return value === null ? "–" : `${Math.round(value)}%`;
}

export function formatNps(value: number | null): string {
  if (value === null) return "–";
  const rounded = Math.round(value);
  return rounded > 0 ? `+${rounded}` : String(rounded);
}

// Change against the previous period, e.g. "+5 points" or "−3 responses".
export function formatChange(value: number | null, unit: "points" | "responses"): string | null {
  if (value === null) return null;
  const rounded = Math.round(value);
  const sign = rounded > 0 ? "+" : rounded < 0 ? "−" : "±";
  const label = Math.abs(rounded) === 1 ? unit.replace(/s$/, "") : unit;
  return `${sign}${Math.abs(rounded)} ${label}`;
}

// A headline number with the count behind it, flagged when the sample is small.
export function StatTile({
  label,
  value,
  n,
  unit,
  smallSample,
  minSample,
  change,
}: {
  label: string;
  value: string;
  n: number;
  unit: string;
  smallSample?: boolean;
  minSample?: number;
  // e.g. "+5 points vs the previous 30 days"
  change?: string | null;
}) {
  return (
    <div className="stat">
      <div className="stat-label">{label}</div>
      <div className="stat-value">{value}</div>
      <div className="stat-n">
        from {n} {n === 1 ? unit.replace(/s$/, "") : unit}
        {smallSample && n > 0 ? (
          <span className="badge warning" title={`Fewer than ${minSample} answers: treat with care`}>
            small sample
          </span>
        ) : null}
      </div>
      {change ? <div className="stat-change">{change}</div> : null}
    </div>
  );
}

export type BarPoint = { label: string; value: number | null; title: string };
// An event marked on a column (BR-31): a dashed line behind the bar and a dot above it.
export type ChartMarker = { index: number; title: string };

// Vertical bars over time. The domain always includes zero, so NPS can go negative.
export function BarChart({
  title,
  points,
  domain,
  format,
  markers = [],
}: {
  title: string;
  points: BarPoint[];
  domain: [number, number];
  format: (value: number) => string;
  markers?: ChartMarker[];
}) {
  const width = 640;
  const height = 140;
  const pad = { top: 12, right: 8, bottom: 22, left: 40 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;
  const [min, max] = [Math.min(0, domain[0]), Math.max(0, domain[1], domain[0] + 1)];
  const y = (v: number) => pad.top + ((max - v) / (max - min)) * plotH;
  const slot = plotW / Math.max(points.length, 1);
  const barW = Math.max(1, Math.min(28, slot - 2));
  const labelEvery = Math.ceil(points.length / 6);

  return (
    <figure className="chart">
      <figcaption>{title}</figcaption>
      <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={title}>
        <line className="axis" x1={pad.left} x2={width - pad.right} y1={y(0)} y2={y(0)} />
        <text className="tick" x={pad.left - 6} y={y(max) + 4} textAnchor="end">
          {format(max)}
        </text>
        {min < 0 ? (
          <text className="tick" x={pad.left - 6} y={y(min) + 4} textAnchor="end">
            {format(min)}
          </text>
        ) : null}
        <text className="tick" x={pad.left - 6} y={y(0) + 4} textAnchor="end">
          {format(0)}
        </text>
        {markers.map((m) => {
          const cx = pad.left + m.index * slot + slot / 2;
          return <line key={`line-${m.index}`} className="marker-line" x1={cx} x2={cx} y1={pad.top / 2} y2={pad.top + plotH} />;
        })}
        {points.map((p, i) => {
          const x = pad.left + i * slot + (slot - barW) / 2;
          const top = p.value === null ? y(0) : Math.min(y(p.value), y(0));
          const h = p.value === null ? 0 : Math.abs(y(p.value) - y(0));
          return (
            <g key={p.label}>
              {/* Hit target is the whole column, bigger than the bar. */}
              <rect className="hit" x={pad.left + i * slot} y={pad.top} width={slot} height={plotH}>
                <title>{p.title}</title>
              </rect>
              {p.value === null ? null : h >= 2 ? (
                <rect className="bar" x={x} y={top} width={barW} height={h} rx={Math.min(2, barW / 2)}>
                  <title>{p.title}</title>
                </rect>
              ) : (
                // A real zero (or near it) still gets a mark, unlike a period with no answers.
                <rect className="bar zero" x={x} y={y(0) - 1.5} width={barW} height={3}>
                  <title>{p.title}</title>
                </rect>
              )}
              {i % labelEvery === 0 ? (
                <text className="tick" x={pad.left + i * slot + slot / 2} y={height - 6} textAnchor="middle">
                  {p.label}
                </text>
              ) : null}
            </g>
          );
        })}
        {markers.map((m) => {
          const cx = pad.left + m.index * slot + slot / 2;
          return (
            <g key={`dot-${m.index}`}>
              <circle className="marker-hit" cx={cx} cy={pad.top / 2} r={8}>
                <title>{m.title}</title>
              </circle>
              <circle className="marker" cx={cx} cy={pad.top / 2} r={4}>
                <title>{m.title}</title>
              </circle>
            </g>
          );
        })}
      </svg>
    </figure>
  );
}

// Horizontal bars: one per answer value, with count and share in text.
export function DistributionBars({ rows }: { rows: DistributionRow[] }) {
  const top = Math.max(...rows.map((r) => r.share), 1);
  return (
    <table className="dist">
      <tbody>
        {rows.map((row) => (
          <tr key={row.key} title={`${row.label}: ${row.count} (${formatPercent(row.share)})`}>
            <th scope="row">{row.label}</th>
            <td className="dist-bar-cell">
              <span className="dist-bar" style={{ width: `${(row.share / top) * 100}%` }} />
            </td>
            <td className="num">{row.count}</td>
            <td className="num muted">{formatPercent(row.share)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function figureText(figure: Figure, kind: "csat" | "nps"): string {
  return kind === "csat" ? formatPercent(figure.value) : formatNps(figure.value);
}

// One horizontal bar on a fixed scale with zero marked, for comparing a score
// across rows (NPS bars grow left of zero when negative).
export function ScoreBar({ value, domain, title }: { value: number | null; domain: [number, number]; title: string }) {
  const [min, max] = domain;
  const at = (v: number) => ((v - min) / (max - min)) * 100;
  const zero = at(Math.max(min, Math.min(max, 0)));
  if (value === null) return <span className="score-bar empty" title={title} />;
  const end = at(value);
  return (
    <span className="score-bar" title={title}>
      {min < 0 ? <span className="score-bar-zero" style={{ left: `${zero}%` }} /> : null}
      <span
        className="score-bar-fill"
        style={{ left: `${Math.min(zero, end)}%`, width: `${Math.max(Math.abs(end - zero), 0.8)}%` }}
      />
    </span>
  );
}
