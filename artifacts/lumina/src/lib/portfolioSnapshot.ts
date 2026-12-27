// Shareable portfolio snapshot PNG card for PLU-Lumina.
// Privacy: "Hide exact Pi amounts" is ON by default. Full wallet addresses are never drawn.
// Pi only: no dollar values and no pi glyph.

export const PORTFOLIO_SNAPSHOT_URL = "https://plu-lumina-app.pages.dev/portfolio";
export const SNAPSHOT_WIDTH = 1080;
export const SNAPSHOT_HEIGHT = 1080;
export const SEED_PHRASE_REMINDER = "Non-custodial: PLU-Lumina never asks for your seed phrase. Never share it.";

export type SnapshotInput = {
  totalPi: string;
  walletCount: number;
  asOf: Date;
  hideExactAmounts: boolean;
  sandbox?: boolean;
};

export function formatPiAmount(value: string | number): string {
  const n = Number(String(value ?? "").replace(/[^\d.]/g, ""));
  if (!Number.isFinite(n)) return "0";
  return (Math.round(n * 100) / 100).toLocaleString("en-US", { maximumFractionDigits: 2 });
}

/** Coarse bucket so a shared card shows scale without the exact balance. */
export function piRangeLabel(value: string | number): string {
  const n = Number(String(value ?? "").replace(/[^\d.]/g, ""));
  if (!Number.isFinite(n) || n <= 0) return "No Pi balance";
  if (n < 10) return "Under 10 Pi";
  if (n < 100) return "10 - 100 Pi";
  if (n < 1000) return "100 - 1,000 Pi";
  if (n < 10000) return "1,000 - 10,000 Pi";
  return "10,000+ Pi";
}

export function snapshotHeadline(input: SnapshotInput): string {
  return input.hideExactAmounts ? piRangeLabel(input.totalPi) : formatPiAmount(input.totalPi) + " Pi";
}

export function snapshotLines(input: SnapshotInput): string[] {
  const wallets = Math.max(0, Math.trunc(input.walletCount || 0));
  return [
    "PLU-Lumina portfolio snapshot",
    snapshotHeadline(input),
    wallets + " public wallet" + (wallets === 1 ? "" : "s") + " · read-only",
    "As of " + input.asOf.toISOString().slice(0, 16).replace("T", " ") + " UTC",
    input.sandbox ? "Sandbox price or chain data is in use." : "",
    SEED_PHRASE_REMINDER,
    PORTFOLIO_SNAPSHOT_URL,
  ].filter(Boolean);
}

export function renderPortfolioSnapshot(input: SnapshotInput): string {
  const canvas = document.createElement("canvas");
  canvas.width = SNAPSHOT_WIDTH;
  canvas.height = SNAPSHOT_HEIGHT;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas is unavailable");
  const bg = ctx.createLinearGradient(0, 0, SNAPSHOT_WIDTH, SNAPSHOT_HEIGHT);
  bg.addColorStop(0, "#141910");
  bg.addColorStop(1, "#1C2416");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, SNAPSHOT_WIDTH, SNAPSHOT_HEIGHT);
  ctx.strokeStyle = "#E2B15A";
  ctx.lineWidth = 6;
  ctx.strokeRect(40, 40, SNAPSHOT_WIDTH - 80, SNAPSHOT_HEIGHT - 80);

  ctx.fillStyle = "#E2B15A";
  ctx.font = "700 56px Georgia, serif";
  ctx.fillText("PLU-Lumina", 100, 170);
  ctx.fillStyle = "#8FA584";
  ctx.font = "500 36px sans-serif";
  ctx.fillText("Read-only portfolio snapshot", 100, 230);

  ctx.fillStyle = "#F6E7C8";
  ctx.font = "800 110px sans-serif";
  ctx.fillText(snapshotHeadline(input), 100, 440);
  if (input.hideExactAmounts) {
    ctx.fillStyle = "#8FA584";
    ctx.font = "500 32px sans-serif";
    ctx.fillText("Exact Pi amount hidden", 100, 500);
  }

  const lines = snapshotLines(input).slice(2);
  let y = input.hideExactAmounts ? 610 : 560;
  for (const line of lines) {
    const reminder = line === SEED_PHRASE_REMINDER;
    ctx.fillStyle = reminder ? "#E2B15A" : line.startsWith("http") ? "#8FA584" : "#F3EDE1";
    ctx.font = reminder ? "600 34px sans-serif" : line.startsWith("http") ? "500 30px sans-serif" : "500 36px sans-serif";
    const words = line.split(" ");
    let current = "";
    const wrapped: string[] = [];
    for (const w of words) {
      const next = current ? current + " " + w : w;
      if (ctx.measureText(next).width > SNAPSHOT_WIDTH - 200 && current) {
        wrapped.push(current);
        current = w;
      } else current = next;
    }
    if (current) wrapped.push(current);
    for (const part of wrapped) {
      ctx.fillText(part, 100, y);
      y += 48;
    }
    y += 18;
  }
  return canvas.toDataURL("image/png");
}
