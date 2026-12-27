import test from "node:test";
import assert from "node:assert/strict";
import {
  buildUnlockCalendarIcs,
  escapeIcsText,
  findNextUnlock,
  foldIcsLine,
  shortenAddress,
} from "../src/lib/unlockCalendar.ts";
import { piRangeLabel, snapshotHeadline, snapshotLines, SEED_PHRASE_REMINDER } from "../src/lib/portfolioSnapshot.ts";

const events = [
  { id: "lock-1", address: "GABCDEFGHIJKLMNOPQRSTUVWXYZ234567", amount: "120.5000000", unlockAt: "2027-01-15T00:00:00Z", status: "locked" },
  { id: "lock-2", address: "GZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZ", amount: "8.25", unlockAt: "2026-12-28T00:00:00Z", status: "unlocking" },
  { id: "bad", address: "G1", amount: "1", unlockAt: "not-a-date", status: "locked" },
];

test("ics export has calendar envelope, CRLF endings, one event per valid unlock, and a 1-day alarm", () => {
  const ics = buildUnlockCalendarIcs(events, { now: new Date("2026-12-27T00:00:00Z") });
  assert.ok(ics.startsWith("BEGIN:VCALENDAR\r\n"));
  assert.ok(ics.endsWith("END:VCALENDAR\r\n"));
  assert.equal((ics.match(/BEGIN:VEVENT/g) || []).length, 2);
  assert.ok(ics.includes("DTSTART:20270115T000000Z"));
  assert.ok(ics.includes("TRIGGER:-P1D"));
  assert.ok(ics.includes("SUMMARY:Pi unlock: 120.5 Pi (locked)"));
  assert.equal(ics.includes("$"), false);
  assert.equal(ics.includes("\u03c0"), false);
});

test("ics shortens wallet addresses unless full addresses are requested", () => {
  const short = buildUnlockCalendarIcs(events);
  assert.equal(short.includes("GABCDEFGHIJKLMNOPQRSTUVWXYZ234567"), false);
  assert.ok(short.includes("GABCDE...234567"));
  const full = buildUnlockCalendarIcs(events, { includeFullAddresses: true });
  assert.ok(full.includes("GABCDEFGHIJKLMNOPQRSTUVWXYZ234567"));
  assert.equal(shortenAddress("GSHORT"), "GSHORT");
});

test("ics escapes delimiters and folds long lines", () => {
  assert.equal(escapeIcsText("a;b,c\\d\ne"), "a\\;b\\,c\\\\d\\ne");
  const folded = foldIcsLine("X".repeat(160));
  for (const line of folded.split("\r\n")) assert.ok(line.length <= 75);
});

test("next unlock countdown picks the earliest upcoming unlock", () => {
  const next = findNextUnlock(events, new Date("2026-12-27T00:00:00Z"));
  assert.equal(next.event.id, "lock-2");
  assert.equal(next.label, "Next unlock in 1 day");
  assert.equal(findNextUnlock(events, new Date("2027-02-01T00:00:00Z")), null);
});

test("snapshot hides exact Pi amounts by default and never includes addresses or dollars", () => {
  assert.equal(snapshotHeadline({ totalPi: "1234.5", walletCount: 2, asOf: new Date(), hideExactAmounts: true }), "1,000 - 10,000 Pi");
  assert.equal(snapshotHeadline({ totalPi: "1234.5", walletCount: 2, asOf: new Date(), hideExactAmounts: false }), "1,234.5 Pi");
  assert.equal(piRangeLabel("0"), "No Pi balance");
  assert.equal(piRangeLabel("4"), "Under 10 Pi");
  const lines = snapshotLines({ totalPi: "1234.5", walletCount: 2, asOf: new Date("2026-12-27T07:00:00Z"), hideExactAmounts: true }).join(" ");
  assert.equal(lines.includes("1234"), false);
  assert.equal(lines.includes("$"), false);
  assert.equal(lines.includes("\u03c0"), false);
  assert.ok(lines.includes(SEED_PHRASE_REMINDER));
  assert.ok(lines.includes("2 public wallets"));
});
