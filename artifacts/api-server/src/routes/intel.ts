import { Router, type IRouter } from "express";
import { buildSimplePdf, containsSecretKey, inspectAddress, type StudioNetwork } from "@workspace/studio-core";
import {
  checkShield,
  loadAccount,
  loadLockups,
  loadPayments,
  loadPrice,
  loadWhaleAlerts,
} from "../lib/intel/horizon";

const router: IRouter = Router();

function asNetwork(value: unknown): StudioNetwork {
  return value === "mainnet" ? "mainnet" : "testnet";
}

function rejectSecrets(body: unknown, res: { status: (n: number) => { json: (b: unknown) => void } }): boolean {
  if (containsSecretKey(body)) {
    res.status(400).json({ error: "Secret keys never go into PLU-Lumina." });
    return true;
  }
  return false;
}

function parseAddresses(value: unknown): string[] {
  const list = Array.isArray(value) ? value : typeof value === "string" ? value.split(/[\s,]+/) : [];
  return list.map((item) => inspectAddress(item)).filter((item) => item.ok).map((item) => item.value);
}

router.post("/intel/history", async (req, res) => {
  if (rejectSecrets(req.body, res)) return;
  const { network, address } = req.body as { network?: string; address?: string };
  const inspected = inspectAddress(address ?? "");
  if (!inspected.ok) {
    res.status(400).json({ error: inspected.message || "Paste a Pi wallet address that starts with G." });
    return;
  }
  const result = await loadPayments(asNetwork(network), inspected.value);
  res.json(result);
});

router.post("/intel/receipts", async (req, res) => {
  if (rejectSecrets(req.body, res)) return;
  const { network, address, format } = req.body as { network?: string; address?: string; format?: string };
  const inspected = inspectAddress(address ?? "");
  if (!inspected.ok) {
    res.status(400).json({ error: inspected.message || "Paste a Pi wallet address that starts with G." });
    return;
  }
  const loaded = await loadPayments(asNetwork(network), inspected.value);
  const price = await loadPrice();
  if (format === "pdf") {
    const pdf = buildSimplePdf("PLU-Lumina Pi receipts", [
      "Non-custodial export. PLU-Lumina never holds funds.",
      `Address: ${inspected.value}`,
      `Network: ${asNetwork(network)}`,
      `Sandbox data: ${loaded.sandbox ? "yes" : "no"}`,
      ...loaded.payments.map(
        (p) => `${p.createdAt} ${p.direction} ${p.amount} PI  USD ${(Number(p.amount) * price.usd).toFixed(2)}`,
      ),
    ]);
    res.setHeader("content-type", "application/pdf");
    res.setHeader("content-disposition", 'attachment; filename="lumina-receipts.pdf"');
    res.send(Buffer.from(pdf));
    return;
  }
  const header = "date,direction,amount_pi,usd_estimate,from,to,hash,memo,sandbox";
  const rows = loaded.payments.map((p) =>
    [p.createdAt, p.direction, p.amount, (Number(p.amount) * price.usd).toFixed(2), p.from, p.to, p.hash, p.memo, loaded.sandbox]
      .map((v) => `"${String(v).replace(/"/g, '""')}"`)
      .join(","),
  );
  res.setHeader("content-type", "text/csv");
  res.setHeader("content-disposition", 'attachment; filename="lumina-tax.csv"');
  res.send([header, ...rows].join("\n"));
});

router.post("/intel/shield", (req, res) => {
  if (rejectSecrets(req.body, res)) return;
  res.json(checkShield(req.body as { text?: string; url?: string; address?: string }));
});

router.post("/intel/watchtower", async (req, res) => {
  if (rejectSecrets(req.body, res)) return;
  const addresses = parseAddresses((req.body as { addresses?: unknown }).addresses);
  if (addresses.length === 0) {
    res.status(400).json({ error: "Add at least one valid Pi wallet address." });
    return;
  }
  const network = asNetwork((req.body as { network?: string }).network);
  const [lockups, whales] = await Promise.all([
    loadLockups(network, addresses),
    loadWhaleAlerts(network, addresses),
  ]);
  res.json({
    addresses,
    lockups: lockups.events,
    alerts: whales.alerts,
    sandbox: lockups.sandbox || whales.sandbox,
  });
});

router.post("/intel/portfolio", async (req, res) => {
  if (rejectSecrets(req.body, res)) return;
  const addresses = parseAddresses((req.body as { addresses?: unknown }).addresses);
  if (addresses.length === 0) {
    res.status(400).json({ error: "Add at least one valid Pi wallet address." });
    return;
  }
  const network = asNetwork((req.body as { network?: string }).network);
  const price = await loadPrice();
  const wallets = [];
  let totalPi = 0;
  let sandbox = price.sandbox;
  for (const address of addresses) {
    const account = await loadAccount(network, address);
    sandbox = sandbox || account.sandbox;
    const pi = Number(account.balance);
    totalPi += pi;
    wallets.push({
      address,
      balance: account.balance,
      usd: Number((pi * price.usd).toFixed(2)),
      active: account.active,
      unreachable: account.unreachable,
    });
  }
  res.json({
    wallets,
    totalPi: totalPi.toFixed(7),
    totalUsd: Number((totalPi * price.usd).toFixed(2)),
    priceUsd: price.usd,
    series: price.series,
    sandbox,
    notice: "Read-only valuation. PLU-Lumina never holds Pi or any other asset.",
  });
});

export default router;
