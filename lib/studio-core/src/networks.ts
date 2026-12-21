export type StudioNetwork = "testnet" | "mainnet";

export const STUDIO_NETWORKS = {
  testnet: {
    id: "testnet" as const,
    name: "Pi Testnet",
    short: "Testnet",
    horizon: "https://api.testnet.minepi.com",
    passphrase: "Pi Testnet",
    currency: "Test-π",
    canBuild: true,
  },
  mainnet: {
    id: "mainnet" as const,
    name: "Pi Mainnet",
    short: "Mainnet",
    horizon: "https://api.mainnet.minepi.com",
    passphrase: "Pi Network",
    currency: "π",
    canBuild: false,
  },
};

export function networkConfig(network: StudioNetwork) {
  return STUDIO_NETWORKS[network];
}
