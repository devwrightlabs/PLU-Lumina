import { inspectAddress, type StudioNetwork } from "@workspace/studio-core";

export interface ChainPayment {
  id: string;
  hash: string;
  createdAt: string;
  from: string;
  to: string;
  amount: string;
  asset: "PI";
  memo: string;
  direction: "in" | "out" | "self";
}

export interface LockupEvent {
  id: string;
  address: string;
  amount: string;
  unlockAt: string;
  status: "locked" | "unlocking" | "unlocked";
}

export interface WhaleAlert {
  id: string;
  address: string;
  amount: string;
  direction: "in" | "out";
  counterparty: string;
  kind: "whale" | "exchange";
  createdAt: string;
  note: string;
}

const EXCHANGE_HINTS = ["GEXCHANGE", "GOKX", "GBINANCE"];

function hashSeed(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function sandboxPayments(address: string, network: StudioNetwork): ChainPayment[] {
  const seed = hashSeed(`${network}:${address}`);
  const other = inspectAddress(address).value;
  return [0, 1, 2, 3, 4].map((i) => {
    const amount = (((seed >> i) % 9000) / 10 + 1).toFixed(7);
    const inbound = i % 2 === 0;
    const day = 20 - i;
    return {
      id: `sbx-${seed}-${i}`,
      hash: `sandbox${seed.toString(16)}${i}`.padEnd(64, "0").slice(0, 64),
      createdAt: `2026-12-${String(Math.max(day, 1)).padStart(2, "0")}T12:0${i}:00Z`,
      from: inbound ? "GSANDBOXCOUNTERPARTYAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" : other,
      to: inbound ? other : "GSANDBOXCOUNTERPARTYAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
      amount,
      asset: "PI" as const,
      memo: inbound ? "Sandbox inbound Pi" : "Sandbox outbound Pi",
      direction: inbound ? "in" : "out",
    };
  });
}

export function sandboxLockups(address: string): LockupEvent[] {
  const seed = hashSeed(address);
  return [
    {
      id: `lock-${seed}-1`,
      address,
      amount: ((seed % 500) + 25).toFixed(7),
      unlockAt: "2027-01-15T00:00:00Z",
      status: "locked",
    },
    {
      id: `lock-${seed}-2`,
      address,
      amount: ((seed % 80) + 5).toFixed(7),
      unlockAt: "2026-12-28T00:00:00Z",
      status: "unlocking",
    },
  ];
}

export function sandboxBalance(address: string): string {
  return (((hashSeed(address) % 25000) + 100) / 10).toFixed(7);
}

export function classifyWhale(payment: ChainPayment, watched: string): WhaleAlert | null {
  const amount = Number(payment.amount);
  const counterparty = payment.direction === "in" ? payment.from : payment.to;
  const exchange = EXCHANGE_HINTS.some((hint) => counterparty.includes(hint.slice(1, 6))) || amount >= 5000;
  if (amount < 1000 && !exchange) return null;
  return {
    id: `alert-${payment.id}`,
    address: watched,
    amount: payment.amount,
    direction: payment.direction === "out" ? "out" : "in",
    counterparty,
    kind: exchange ? "exchange" : "whale",
    createdAt: payment.createdAt,
    note: exchange
      ? "Large movement that matches the exchange-watch pattern. Confirm the counterparty in your Pi Wallet."
      : "Whale-sized Pi movement on a watched wallet.",
  };
}

export function sandboxPriceSeries(): { t: string; usd: number }[] {
  return Array.from({ length: 14 }, (_, i) => ({
    t: `2026-12-${String(i + 7).padStart(2, "0")}`,
    usd: Number((0.42 + Math.sin(i / 2) * 0.04 + i * 0.003).toFixed(4)),
  }));
}
