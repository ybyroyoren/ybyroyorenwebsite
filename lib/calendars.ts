// The calendars the site knows about (shared by server and client code): fixed ones, personal ones, and colours.

export type CalendarKind = "events_closed" | "events_open" | "meals" | "general" | "personal";

export interface CalendarInfo {
  /** Database id; for a fixed calendar that has no row yet, its kind. */
  id: string;
  kind: CalendarKind;
  name: string;
  googleId: string;
  color: string;
  sort: number;
}

export const FIXED_KINDS: Exclude<CalendarKind, "personal">[] = ["events_closed", "events_open", "meals", "general"];

export const FIXED_NAMES: Record<Exclude<CalendarKind, "personal">, string> = {
  events_closed: "אירועים סגורים",
  events_open: "אירועים לא סגורים",
  meals: "ארוחות פתוחות",
  general: "פגישות וכללי",
};

/** Google Calendar's own colours, so each team member can pick the very same one in Google. */
export const CALENDAR_COLORS: { value: string; name: string }[] = [
  { value: "#d50000", name: "עגבנייה" },
  { value: "#e67c73", name: "פלמינגו" },
  { value: "#f4511e", name: "מנדרינה" },
  { value: "#f6bf26", name: "בננה" },
  { value: "#33b679", name: "מרווה" },
  { value: "#0b8043", name: "בזיליקום" },
  { value: "#039be5", name: "טווס" },
  { value: "#3f51b5", name: "אוכמנייה" },
  { value: "#7986cb", name: "לבנדר" },
  { value: "#8e24aa", name: "ענב" },
  { value: "#795548", name: "קקאו" },
  { value: "#616161", name: "גרפיט" },
];

export const DEFAULT_COLOR: Record<CalendarKind, string> = {
  events_closed: "#0b8043",
  events_open: "#f6bf26",
  meals: "#3f51b5",
  general: "#039be5",
  personal: "#8e24aa",
};

/** Colours handed to new personal calendars, in turn. */
export const PERSONAL_COLORS = ["#8e24aa", "#f4511e", "#e67c73", "#795548", "#7986cb", "#33b679", "#616161", "#d50000"];

export const colorName = (value: string) => CALENDAR_COLORS.find((c) => c.value === value)?.name ?? "";

/** Black or white, whichever reads better on the colour. */
export function textOn(hex: string): string {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (!m) return "#ffffff";
  const [r, g, b] = [m[1], m[2], m[3]].map((x) => parseInt(x, 16));
  return 0.299 * r + 0.587 * g + 0.114 * b > 160 ? "#1a1712" : "#ffffff";
}

export function calendarFromRow(r: Record<string, unknown>): CalendarInfo {
  const kind = (["events_closed", "events_open", "meals", "general"].includes(String(r.kind)) ? r.kind : "personal") as CalendarKind;
  const color = String(r.color ?? "");
  return {
    id: String(r.id),
    kind,
    name: kind === "personal" ? String(r.name ?? "") : FIXED_NAMES[kind],
    googleId: String(r.google_calendar_id ?? "").trim(),
    color: /^#[0-9a-f]{6}$/i.test(color) ? color : DEFAULT_COLOR[kind],
    sort: Number(r.sort ?? 0),
  };
}

/** Every fixed calendar is always present (even before its row exists), followed by the personal ones. */
export function withFixedCalendars(rows: CalendarInfo[]): CalendarInfo[] {
  const fixed = FIXED_KINDS.map(
    (kind, i) => rows.find((r) => r.kind === kind) ?? { id: kind, kind, name: FIXED_NAMES[kind], googleId: "", color: DEFAULT_COLOR[kind], sort: i + 1 }
  );
  const personal = rows.filter((r) => r.kind === "personal").sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name, "he"));
  return [...fixed, ...personal];
}
