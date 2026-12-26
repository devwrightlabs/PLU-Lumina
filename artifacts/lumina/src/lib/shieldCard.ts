export const SHIELD_CARD_URL = "https://plu-lumina-app.pages.dev/shield";
export const RECENT_SCANS_KEY = "lumina_recent_scans_v1";

export type ShieldFinding = { level: string; message: string };

export type ShieldCardInput = {
  target: string;
  findings: ShieldFinding[];
  scannedAt?: Date;
};

export type ShieldRisk = "LOW" | "MEDIUM" | "HIGH";

export function summarizeShieldRisk(findings: ShieldFinding[]): { risk: ShieldRisk; score: number } {
  const levels = findings.map((f) => String(f.level || "").toLowerCase());
  const high = levels.filter((l) => l === "high").length;
  const medium = levels.filter((l) => l === "medium").length;
  if (high > 0) {
    return { risk: "HIGH", score: Math.max(5, 100 - high * 28 - medium * 10) };
  }
  if (medium > 0) {
    return { risk: "MEDIUM", score: Math.max(35, 78 - medium * 12) };
  }
  return { risk: "LOW", score: 92 };
}

export function trimShieldTarget(target: string, max = 42): string {
  const clean = target.replace(/\s+/g, " ").trim();
  if (clean.length <= max) return clean || "unspecified target";
  const head = Math.max(8, Math.floor((max - 1) * 0.55));
  const tail = Math.max(6, max - 1 - head);
  return clean.slice(0, head) + "…" + clean.slice(-tail);
}

export function topShieldFinding(findings: ShieldFinding[]): string {
  const ranked = [...findings].sort((a, b) => rank(b.level) - rank(a.level));
  const top = ranked[0]?.message?.trim();
  return top || "No risk findings";
}

function rank(level: string): number {
  const l = String(level || "").toLowerCase();
  if (l === "high") return 3;
  if (l === "medium") return 2;
  if (l === "low") return 1;
  return 0;
}

export function formatShieldSafetyCard(input: ShieldCardInput): string {
  const { risk, score } = summarizeShieldRisk(input.findings);
  const target = trimShieldTarget(input.target);
  const finding = topShieldFinding(input.findings);
  return [
    "PLU-Lumina Shield Check",
    "Risk: " + risk,
    "Score: " + score + "/100",
    "Target: " + target,
    "Findings: " + finding,
    SHIELD_CARD_URL,
  ].join(" • ");
}

export type RecentScan = {
  target: string;
  risk: ShieldRisk;
  score: number;
  finding: string;
  at: string;
};

export function readRecentScans(storage: Pick<Storage, "getItem"> | null | undefined): RecentScan[] {
  if (!storage) return [];
  try {
    const raw = storage.getItem(RECENT_SCANS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((row): row is RecentScan => Boolean(row && typeof row === "object" && typeof (row as RecentScan).target === "string"))
      .slice(0, 5);
  } catch {
    return [];
  }
}

export function rememberRecentScan(
  storage: Pick<Storage, "getItem" | "setItem">,
  scan: RecentScan,
): RecentScan[] {
  const next = [scan, ...readRecentScans(storage).filter((row) => row.target !== scan.target)].slice(0, 5);
  storage.setItem(RECENT_SCANS_KEY, JSON.stringify(next));
  return next;
}

export function clearRecentScans(storage: Pick<Storage, "removeItem">): void {
  storage.removeItem(RECENT_SCANS_KEY);
}
