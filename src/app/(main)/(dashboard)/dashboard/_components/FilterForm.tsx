import Link from "next/link";
import type { ResultsFilter } from "@/modules/analytics/service";
import { addDays } from "@/modules/analytics/service";

// The filter row shared by the analytics views (BR-35): survey, location, device,
// source and dates, submitted as a GET so every view is a shareable URL.

export const FILTER_KEYS = ["surveyId", "locationId", "deviceId", "source", "from", "to"] as const;
export type FilterParams = Partial<Record<(typeof FILTER_KEYS)[number], string>>;

export function readFilterParams(params: Record<string, string | string[] | undefined>): FilterParams {
  const filter: FilterParams = {};
  for (const key of FILTER_KEYS) {
    const value = params[key];
    if (typeof value === "string" && value !== "") filter[key] = value;
  }
  return filter;
}

type Props = {
  path: string;
  filter: ResultsFilter;
  requested: FilterParams;
  today: string;
  allLocations: boolean;
  surveys: { id: string; name: string }[];
  locations: { id: string; name: string }[];
  devices: { id: string; name: string; revokedAt: Date | null }[];
  // View settings outside the filter (such as the trend grouping) kept across submits.
  keep?: Record<string, string>;
};

export function FilterForm({ path, filter, requested, today, allLocations, surveys, locations, devices, keep = {} }: Props) {
  const preset = (days: number) =>
    `${path}?${new URLSearchParams({ ...requested, ...keep, from: addDays(today, -(days - 1)), to: today }).toString()}`;
  return (
    <form className="card filters" method="get" action={path}>
      <select className="input" name="surveyId" defaultValue={filter.surveyId ?? ""} aria-label="Survey">
        <option value="">All surveys</option>
        {surveys.map((s) => (
          <option key={s.id} value={s.id}>
            {s.name}
          </option>
        ))}
      </select>
      <select className="input" name="locationId" defaultValue={filter.locationId ?? ""} aria-label="Location">
        <option value="">{allLocations ? "All locations" : "All my locations"}</option>
        {locations.map((l) => (
          <option key={l.id} value={l.id}>
            {l.name}
          </option>
        ))}
      </select>
      <select className="input" name="deviceId" defaultValue={filter.deviceId ?? ""} aria-label="Device">
        <option value="">All devices</option>
        {devices.map((d) => (
          <option key={d.id} value={d.id}>
            {d.name}
            {d.revokedAt ? " (revoked)" : ""}
          </option>
        ))}
      </select>
      <select className="input" name="source" defaultValue={filter.source ?? ""} aria-label="Source">
        <option value="">Kiosks and links</option>
        <option value="KIOSK">Kiosks only</option>
        <option value="PUBLIC_LINK">Public links only</option>
      </select>
      <label className="check">
        From <input className="input date" type="date" name="from" defaultValue={filter.from} max={today} />
      </label>
      <label className="check">
        To <input className="input date" type="date" name="to" defaultValue={filter.to} max={today} />
      </label>
      {Object.entries(keep).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
      <button className="button">Apply</button>
      <span className="small presets">
        Last <Link href={preset(7)}>7</Link> · <Link href={preset(30)}>30</Link> · <Link href={preset(90)}>90</Link> days
      </span>
    </form>
  );
}
