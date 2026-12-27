// Unlock-calendar .ics export for the PLU-Lumina watchtower.
// Client-side only. Wallet addresses are shortened by default so a shared calendar
// file does not expose full public addresses.

export type UnlockEvent = {
  id: string;
  address: string;
  amount: string;
  unlockAt: string;
  status: string;
};

export const LUMINA_CALENDAR_URL = "https://plu-lumina-app.pages.dev/watchtower";

export function shortenAddress(address: string): string {
  const clean = String(address || "").trim();
  if (clean.length <= 16) return clean;
  return clean.slice(0, 6) + "..." + clean.slice(-6);
}

/** Escape text for iCalendar (RFC 5545 section 3.3.11). */
export function escapeIcsText(value: string): string {
  return String(value ?? "")
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r\n|\r|\n/g, "\\n");
}

/** Fold lines longer than 75 octets (approximated by characters for ASCII output). */
export function foldIcsLine(line: string): string {
  if (line.length <= 75) return line;
  const parts: string[] = [line.slice(0, 75)];
  let rest = line.slice(75);
  while (rest.length > 74) {
    parts.push(" " + rest.slice(0, 74));
    rest = rest.slice(74);
  }
  if (rest.length) parts.push(" " + rest);
  return parts.join("\r\n");
}

function utcStamp(date: Date): string {
  return date.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
}

function safeUid(id: string): string {
  return String(id || "unlock").replace(/[^A-Za-z0-9_.-]/g, "-").slice(0, 80);
}

/** Format a Pi amount without the pi glyph, trimmed to at most 7 decimals. */
export function formatUnlockPi(amount: string): string {
  const n = Number(String(amount ?? "").replace(/[^\d.]/g, ""));
  if (!Number.isFinite(n)) return "0";
  return String(Math.round(n * 1e7) / 1e7);
}

export type IcsOptions = {
  /** Include full wallet addresses. Default false (shortened). */
  includeFullAddresses?: boolean;
  now?: Date;
};

export function buildUnlockCalendarIcs(events: UnlockEvent[], options: IcsOptions = {}): string {
  const stamp = utcStamp(options.now ?? new Date());
  const lines: string[] = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//PLU-Lumina//Unlock Calendar//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "X-WR-CALNAME:PLU-Lumina unlock calendar",
  ];
  for (const event of events) {
    const when = new Date(event.unlockAt);
    if (Number.isNaN(when.getTime())) continue;
    const addr = options.includeFullAddresses ? event.address : shortenAddress(event.address);
    const start = utcStamp(when);
    const end = utcStamp(new Date(when.getTime() + 60 * 60 * 1000));
    lines.push(
      "BEGIN:VEVENT",
      "UID:" + safeUid(event.id) + "@plu-lumina",
      "DTSTAMP:" + stamp,
      "DTSTART:" + start,
      "DTEND:" + end,
      "SUMMARY:" + escapeIcsText("Pi unlock: " + formatUnlockPi(event.amount) + " Pi (" + event.status + ")"),
      "DESCRIPTION:" + escapeIcsText("Watched wallet " + addr + ". Read-only reminder from PLU-Lumina. " + LUMINA_CALENDAR_URL),
      "URL:" + LUMINA_CALENDAR_URL,
      "BEGIN:VALARM",
      "ACTION:DISPLAY",
      "DESCRIPTION:" + escapeIcsText("Pi unlock coming up"),
      "TRIGGER:-P1D",
      "END:VALARM",
      "END:VEVENT",
    );
  }
  lines.push("END:VCALENDAR");
  return lines.map(foldIcsLine).join("\r\n") + "\r\n";
}

export function countExportableUnlocks(events: UnlockEvent[]): number {
  return events.filter((e) => !Number.isNaN(new Date(e.unlockAt).getTime())).length;
}

// Standout: "next unlock" countdown so holders see what is coming without reading every row.
export type NextUnlock = {
  event: UnlockEvent;
  daysUntil: number;
  label: string;
};

export function findNextUnlock(events: UnlockEvent[], now: Date = new Date()): NextUnlock | null {
  const upcoming = events
    .map((event) => ({ event, time: new Date(event.unlockAt).getTime() }))
    .filter((e) => !Number.isNaN(e.time) && e.time >= now.getTime() && e.event.status !== "unlocked")
    .sort((a, b) => a.time - b.time);
  if (!upcoming.length) return null;
  const ms = upcoming[0].time - now.getTime();
  const daysUntil = Math.ceil(ms / 86_400_000);
  const label =
    ms < 3_600_000
      ? "Next unlock in under an hour"
      : ms < 86_400_000
        ? "Next unlock in " + Math.ceil(ms / 3_600_000) + " hours"
        : "Next unlock in " + daysUntil + " day" + (daysUntil === 1 ? "" : "s");
  return { event: upcoming[0].event, daysUntil, label };
}
