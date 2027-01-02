export async function invokeSorobanDeposit(params) {
  if (typeof globalThis.__sorobanDepositMock !== "function") {
    throw new Error("Soroban mock is not configured");
  }
  return globalThis.__sorobanDepositMock(params);
}
