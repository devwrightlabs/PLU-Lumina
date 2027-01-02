const isSandbox = process.env["LUMINA_SANDBOX"] === "true";

export const NETWORK_CONFIG = Object.freeze({
  isSandbox,
  horizonUrl: process.env["PI_HORIZON_URL"] ?? (
    isSandbox
      ? "https://api.testnet.minepi.com"
      : "https://api.mainnet.minepi.com"
  ),
  sorobanRpcUrl: process.env["PI_SOROBAN_RPC_URL"] ?? (
    isSandbox
      ? "https://soroban-rpc.testnet.minepi.com"
      : "https://soroban-rpc.mainnet.minepi.com"
  ),
  networkPassphrase: process.env["PI_NETWORK_PASSPHRASE"] ?? (
    isSandbox
      ? "Pi Testnet ; December 2019"
      : "Pi Network ; May 2021"
  ),
});
