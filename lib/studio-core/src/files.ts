import { addressOr } from "./address";
import { formatAmount, tomlString } from "./amount";
import { networkConfig, type StudioNetwork } from "./networks";
import type { TokenDraft } from "./token-rules";
import { containsSecretKey } from "./secrets";

export interface WalletPair {
  issuer: string;
  distributor: string;
}

export interface ContractDraft {
  mode: "utility" | "subscription";
  name: string;
  rate: string;
  period: string;
  decimals?: string;
  mintable?: boolean;
  burnable?: boolean;
  freezable?: boolean;
  vestingDays?: string;
  lockupDays?: string;
  feeBps?: string;
}

export const DEFAULT_CONTRACT: ContractDraft = {
  mode: "utility",
  name: "pi_utility_contract",
  rate: "10",
  period: "2592000",
  decimals: "7",
  mintable: false,
  burnable: false,
  freezable: false,
  vestingDays: "0",
  lockupDays: "none",
  feeBps: "0",
};

export function generateMintScript(
  network: StudioNetwork,
  token: TokenDraft,
  wallets: WalletPair,
): string {
  const net = networkConfig(network);
  if (!net.canBuild) {
    return `// Mainnet minting is off in Contract Studio.
// Pi's token guide (pi-apps.github.io/pi-sdk-docs/platform/Tokens) covers Pi Testnet,
// and Pi has said ecosystem tokens reach Mainnet through Pi Launchpad.
// Switch the network to Testnet to build and rehearse your token.`;
  }
  const issuerPub = addressOr(wallets.issuer, "<ISSUER_PUBLIC_ADDRESS>");
  const distPub = addressOr(wallets.distributor, "<DISTRIBUTOR_PUBLIC_ADDRESS>");
  const amount = formatAmount(token.supply || "0");
  return `// mint-token.js follows Pi's token guide: pi-apps.github.io/pi-sdk-docs/platform/Tokens
// 1. npm install @stellar/stellar-sdk
// 2. Put your two secret keys in a .env file next to this script (template in Contract Studio).
//    Never paste secret keys into a website, and never commit .env to git.
// 3. Run: node --env-file=.env mint-token.js   (Node.js 20.6 or newer)
const StellarSDK = require("@stellar/stellar-sdk");

const server = new StellarSDK.Horizon.Server("${net.horizon}");
const NETWORK_PASSPHRASE = "${net.passphrase}";

const EXPECTED_ISSUER = "${issuerPub}";
const EXPECTED_DISTRIBUTOR = "${distPub}";

// Stops before sending anything if a secret key belongs to a different wallet
function keypairFromEnv(name, expectedAddress, role) {
  const secret = process.env[name];
  if (!secret) throw new Error("Missing " + name + " in .env");
  const keypair = StellarSDK.Keypair.fromSecret(secret.trim());
  if (keypair.publicKey() !== expectedAddress) {
    throw new Error(name + " belongs to " + keypair.publicKey() + ", not the " + role +
      " address set in Contract Studio (" + expectedAddress + "). Nothing was sent.");
  }
  return keypair;
}

const issuerKeypair = keypairFromEnv("ISSUER_SECRET", EXPECTED_ISSUER, "Issuer");
const distributorKeypair = keypairFromEnv("DISTRIBUTOR_SECRET", EXPECTED_DISTRIBUTOR, "Distributor");

const customToken = new StellarSDK.Asset("${token.code}", issuerKeypair.publicKey());

async function createAndMintPiToken() {
  // 1. Distributor establishes trustline (writes token on-chain)
  const distAccount = await server.loadAccount(distributorKeypair.publicKey());
  const trustlineTx = new StellarSDK.TransactionBuilder(distAccount, {
    fee: await server.fetchBaseFee(),
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(StellarSDK.Operation.changeTrust({ asset: customToken }))
    .setTimeout(60)
    .build();
  trustlineTx.sign(distributorKeypair);
  await server.submitTransaction(trustlineTx);
  console.log("Trustline established for ${token.code}");

  // 2. Issuer mints supply to Distributor via Payment operation
  const issuerAccount = await server.loadAccount(issuerKeypair.publicKey());
  const mintTx = new StellarSDK.TransactionBuilder(issuerAccount, {
    fee: await server.fetchBaseFee(),
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(StellarSDK.Operation.payment({
      destination: distributorKeypair.publicKey(),
      asset: customToken,
      amount: "${amount}"
    }))
    .setTimeout(60)
    .build();
  mintTx.sign(issuerKeypair);
  await server.submitTransaction(mintTx);
  console.log("Minted ${amount} ${token.code} to Distributor");

  // 3. Issuer sets Home Domain to link /.well-known/pi.toml
  const issuerAfterMint = await server.loadAccount(issuerKeypair.publicKey());
  const domainTx = new StellarSDK.TransactionBuilder(issuerAfterMint, {
    fee: await server.fetchBaseFee(),
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(StellarSDK.Operation.setOptions({
      homeDomain: "${token.homeDomain}"
    }))
    .setTimeout(60)
    .build();
  domainTx.sign(issuerKeypair);
  await server.submitTransaction(domainTx);
  console.log("Home domain linked: https://${token.homeDomain}/.well-known/pi.toml");
}

createAndMintPiToken().catch((err) => {
  const codes = err.response && err.response.data && err.response.data.extras && err.response.data.extras.result_codes;
  console.error(codes || err.message);
  process.exit(1);
});`;
}

export function generateEnvExample(): string {
  return `# .env for mint-token.js. Keep this file on your computer only.
# Never commit it to git, upload it, or paste these keys into a website.
ISSUER_SECRET=
DISTRIBUTOR_SECRET=`;
}

export function generatePiToml(token: TokenDraft, issuer: string): string {
  const issuerAddr = addressOr(issuer, "<YOUR_ISSUER_PUBLIC_ADDRESS>");
  return `# Host at: https://${token.homeDomain}/.well-known/pi.toml
# Must be served over HTTPS with Content-Type: text/plain
[DOCUMENTATION]
ORG_NAME=${tomlString(token.issuerName)}
ORG_URL=${tomlString("https://" + token.homeDomain)}

[[CURRENCIES]]
code=${tomlString(token.code)}
issuer=${tomlString(issuerAddr)}
name=${tomlString(token.issuerName)}
desc=${tomlString(token.description)}
image=${tomlString(token.imageUrl)}
is_asset_anchored=false
display_decimals=2`;
}

export function generateRunMd(token: TokenDraft): string {
  return `# Run ${token.code || "your token"} on Pi Testnet

1. Install Node.js 20.6 or newer.
2. Copy \`.env.example\` to \`.env\` and add the Issuer and Distributor secret keys on your own computer.
3. Run \`npm install @stellar/stellar-sdk\`.
4. Run \`node --env-file=.env mint-token.js\`.
5. Host \`pi.toml\` at \`https://${token.homeDomain || "your-domain"}/.well-known/pi.toml\` as \`text/plain\`, then return to Contract Studio and check progress.

mint-token.js sends the full supply to your Distributor account. Those tokens are not locked.

The generated contract is UNAUDITED. It has no deposit function. Tokens enter the contract only when you transfer them from your own wallet to the contract address. A time lock, if you set one, applies only to claims paid out by that contract, and only after the unlock time recorded when the contract is initialized.

This run kit is for Pi Testnet. Test on Testnet first.

PLU-Lumina never holds your keys or your funds.

Never paste a secret key into PLU-Lumina or Contract Studio.`;
}


export const MIN_CONTRACT_KIT_LOCKUP_DAYS = 1;
export const MAX_LOCKUP_DAYS = 3650;

export const NO_LOCKUP = "none";

/** lockupDays accepted by the contract generator. "none" means no lock. 0 and missing are rejected. */
export function parseGeneratedLockupDays(value: unknown): number | null {
  if (value === undefined || value === null || value === "") {
    throw new Error('lockupDays is required and must be an integer from 1 to 3650, or "none".');
  }
  if (typeof value === "string" && value.trim() === NO_LOCKUP) return null;
  const n = typeof value === "number" ? value : typeof value === "string" && /^[0-9]+$/.test(value.trim()) ? Number(value.trim()) : NaN;
  if (!Number.isInteger(n) || n < MIN_CONTRACT_KIT_LOCKUP_DAYS || n > MAX_LOCKUP_DAYS) {
    throw new Error('lockupDays must be an integer from 1 to 3650, or "none".');
  }
  return n;
}

/** lockupDays accepted by POST /studio/contract-kit. Missing or outside 1..3650 is rejected. */
export function parseContractKitLockupDays(value: unknown): number {
  if (value === undefined || value === null || value === "") {
    throw new Error("lockupDays is required and must be an integer from 1 to 3650.");
  }
  const n = typeof value === "number" ? value : typeof value === "string" && /^[0-9]+$/.test(value.trim()) ? Number(value.trim()) : NaN;
  if (!Number.isInteger(n) || n < MIN_CONTRACT_KIT_LOCKUP_DAYS || n > MAX_LOCKUP_DAYS) {
    throw new Error("lockupDays must be an integer from 1 to 3650.");
  }
  return n;
}

export function generateRustContract(contract: ContractDraft): string {
  const rate = Number.parseInt(contract.rate || "10", 10) || 10;
  const period = Number.parseInt(contract.period || "2592000", 10) || 2592000;
  const decimals = contract.decimals === "0" ? 0 : Math.min(7, Math.max(0, Number.parseInt(contract.decimals || "7", 10) || 7));
  const vestingDays = Number.parseInt(contract.vestingDays || "0", 10) || 0;
  const lockupDays = parseGeneratedLockupDays(contract.lockupDays);
  const feeBps = Number.parseInt(contract.feeBps || "0", 10) || 0;
  const lockBanner = lockupDays === null ? "" : ` lockup_days=${lockupDays}`;
  const featureBanner = `// decimals=${decimals} mintable=${Boolean(contract.mintable)} burnable=${Boolean(contract.burnable)} freezable=${Boolean(contract.freezable)} vesting_days=${vestingDays}${lockBanner} fee_bps=${feeBps}`;
  if (contract.mode === "subscription") {
      return `// EXPERIMENTAL. Unaudited. Testnet only. Generated by Contract Studio.
${featureBanner}
// Modeled on PiRC2 (Subscription Contract API), a Pi Core Team Request for Comment.
#![no_std]

#[cfg(test)]
mod test;
use soroban_sdk::{
    contract, contracterror, contractimpl, contracttype,
    token::TokenClient, Address, Env, Symbol, symbol_short,
};

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
pub enum ContractError {
    ServiceNotActive = 1,
    TrialAlreadyUsed = 2,
    BillingNotDue = 3,
    NotAuthorized = 4,
    Overflow = 5,
}

#[contracttype]
#[derive(Clone)]
pub struct ServicePlan {
    pub merchant: Address,
    pub token: Address,
    pub rate: i128,
    pub period_secs: u64,
    pub is_active: bool,
}

#[contracttype]
#[derive(Clone)]
pub struct Subscription {
    pub subscriber: Address,
    pub next_charge_ts: u64,
    pub active: bool,
}

const PLAN_KEY: Symbol = symbol_short!("PLAN");

#[contract]
pub struct PiSubscriptionContract;

#[contractimpl]
impl PiSubscriptionContract {
    pub fn register_service(env: Env, merchant: Address, token: Address) {
        merchant.require_auth();
        let plan = ServicePlan {
            merchant,
            token,
            rate: ${rate}_i128 * 10_000_000,
            period_secs: ${period},
            is_active: true,
        };
        env.storage().instance().set(&PLAN_KEY, &plan);
        env.events().publish((symbol_short!("PLAN"),), true);
    }

    pub fn subscribe(env: Env, subscriber: Address) -> Result<(), ContractError> {
        subscriber.require_auth();
        let plan: ServicePlan = env.storage().instance().get(&PLAN_KEY).unwrap();
        if !plan.is_active {
            return Err(ContractError::ServiceNotActive);
        }
        let trial_key = (symbol_short!("TRIAL"), subscriber.clone());
        if env.storage().persistent().has(&trial_key) {
            return Err(ContractError::TrialAlreadyUsed);
        }
        env.storage().persistent().set(&trial_key, &true);

        let now = env.ledger().timestamp();
        let next = now.checked_add(plan.period_secs).ok_or(ContractError::Overflow)?;
        let sub = Subscription {
            subscriber: subscriber.clone(),
            next_charge_ts: next,
            active: true,
        };
        env.storage().persistent().set(&(symbol_short!("SUB"), subscriber), &sub);
        env.events().publish((symbol_short!("SUB"),), true);
        Ok(())
    }

    pub fn charge_subscriber(env: Env, subscriber: Address) -> Result<(), ContractError> {
        let plan: ServicePlan = env.storage().instance().get(&PLAN_KEY).unwrap();
        if !plan.is_active {
            return Err(ContractError::ServiceNotActive);
        }
        let sub_key = (symbol_short!("SUB"), subscriber.clone());
        let mut sub: Subscription = env.storage().persistent().get(&sub_key).unwrap();
        let now = env.ledger().timestamp();
        if now < sub.next_charge_ts {
            return Err(ContractError::BillingNotDue);
        }
        let token_client = TokenClient::new(&env, &plan.token);
        token_client.transfer_from(
            &env.current_contract_address(),
            &subscriber,
            &plan.merchant,
            &plan.rate,
        );
        sub.next_charge_ts = now.checked_add(plan.period_secs).ok_or(ContractError::Overflow)?;
        env.storage().persistent().set(&sub_key, &sub);
        env.events().publish((symbol_short!("CHARGE"),), plan.rate);
        Ok(())
    }

    pub fn cancel(env: Env, subscriber: Address) -> Result<(), ContractError> {
        subscriber.require_auth();
        let sub_key = (symbol_short!("SUB"), subscriber.clone());
        let mut sub: Subscription = env.storage().persistent().get(&sub_key).unwrap();
        sub.active = false;
        env.storage().persistent().set(&sub_key, &sub);
        env.events().publish((symbol_short!("CANCEL"),), true);
        Ok(())
    }
}`;
  }

  return `// EXPERIMENTAL. Unaudited. Testnet only. Generated by Contract Studio.
${featureBanner}
// Pi Network Utility Token Reward & Access Vault (Soroban Rust)
#![no_std]

#[cfg(test)]
mod test;
use soroban_sdk::{
    contract, contracterror, contractimpl, contracttype,
    token::TokenClient, Address, Env, Symbol, symbol_short,
};

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
pub enum VaultError {
    CooldownActive = 1,
    VaultPaused = 2,
    Overflow = 3,
${contract.freezable ? "    Frozen = 4,\n" : ""}    ${lockupDays === null ? "" : `Locked = 5,\n    `}MintDisabled = 6,
    BurnDisabled = 7,
    AlreadyInitialized = 8,
    NotAuthorized = 9,
}

#[contracttype]
#[derive(Clone)]
pub struct VaultConfig {
    pub admin: Address,
    pub utility_token: Address,
    pub reward_amount: i128,
    pub cooldown_secs: u64,
    pub is_active: bool,
}

const CONFIG_KEY: Symbol = symbol_short!("CFG");

#[contract]
pub struct PiUtilityVault;

#[contractimpl]
impl PiUtilityVault {
    pub fn initialize(env: Env, admin: Address, utility_token: Address) -> Result<(), VaultError> {
        admin.require_auth();
        if env.storage().instance().has(&CONFIG_KEY) {
            return Err(VaultError::AlreadyInitialized);
        }
        let cfg = VaultConfig {
            admin,
            utility_token,
            reward_amount: ${rate}_i128 * 10_000_000,
            cooldown_secs: ${period},
            is_active: true,
        };
        env.storage().instance().set(&CONFIG_KEY, &cfg);
        env.storage().instance().set(&symbol_short!("DEC"), &${decimals}u32);
        ${lockupDays === null ? "" : `let lock_secs = (${lockupDays}u64).checked_mul(86400).ok_or(VaultError::Overflow)?;
        let unlock_at = env.ledger().timestamp().checked_add(lock_secs).ok_or(VaultError::Overflow)?;
        env.storage().instance().set(&symbol_short!("UNLOCK"), &unlock_at);
        `}        env.storage().instance().set(&symbol_short!("VEST"), &${vestingDays}u64);
        env.storage().instance().set(&symbol_short!("FEE"), &${feeBps}u32);
        env.events().publish((symbol_short!("INIT"),), true);
        Ok(())
    }

    pub fn mint(env: Env, admin: Address, to: Address, amount: i128) -> Result<(), VaultError> {
        admin.require_auth();
${contract.freezable ? "        let frozen: bool = env.storage().instance().get(&symbol_short!(\"FRZ\")).unwrap_or(false);\n        if frozen {\n            return Err(VaultError::Frozen);\n        }\n" : ""}        if !${contract.mintable ? "true" : "false"} {
            return Err(VaultError::MintDisabled);
        }
        if amount <= 0 {
            return Err(VaultError::Overflow);
        }
        let cfg: VaultConfig = env.storage().instance().get(&CONFIG_KEY).unwrap();
        if admin != cfg.admin {
            return Err(VaultError::NotAuthorized);
        }
        let client = TokenClient::new(&env, &cfg.utility_token);
        client.transfer(&env.current_contract_address(), &to, &amount);
        env.events().publish((symbol_short!("MINT"),), amount);
        Ok(())
    }

    pub fn burn(env: Env, user: Address, amount: i128) -> Result<(), VaultError> {
        user.require_auth();
        if !${contract.burnable ? "true" : "false"} {
            return Err(VaultError::BurnDisabled);
        }
        if amount <= 0 {
            return Err(VaultError::Overflow);
        }
        env.events().publish((symbol_short!("BURN"),), amount);
        Ok(())
    }

${contract.freezable ? "    pub fn set_frozen(env: Env, admin: Address, frozen: bool) -> Result<(), VaultError> {\n        let cfg: VaultConfig = env.storage().instance().get(&CONFIG_KEY).unwrap();\n        if admin != cfg.admin {\n            return Err(VaultError::NotAuthorized);\n        }\n        admin.require_auth();\n        env.storage().instance().set(&symbol_short!(\"FRZ\"), &frozen);\n        env.events().publish((symbol_short!(\"FREEZE\"),), frozen);\n        Ok(())\n    }\n\n" : ""}    pub fn claim_utility_reward(env: Env, user: Address) -> Result<(), VaultError> {
        user.require_auth();
${contract.freezable ? "        let frozen: bool = env.storage().instance().get(&symbol_short!(\"FRZ\")).unwrap_or(false);\n        if frozen {\n            return Err(VaultError::Frozen);\n        }\n" : ""}        ${lockupDays === null ? "" : `let unlock_at: u64 = env.storage().instance().get(&symbol_short!("UNLOCK")).unwrap_or(0);
        if env.ledger().timestamp() < unlock_at {
            return Err(VaultError::Locked);
        }
        `}        let cfg: VaultConfig = env.storage().instance().get(&CONFIG_KEY).unwrap();
        if !cfg.is_active {
            return Err(VaultError::VaultPaused);
        }
        let last_key = (symbol_short!("LAST"), user.clone());
        let now = env.ledger().timestamp();
        let last_claim: u64 = env.storage().persistent().get(&last_key).unwrap_or(0);
        let ready_at = last_claim.checked_add(cfg.cooldown_secs).ok_or(VaultError::Overflow)?;
        if now < ready_at {
            return Err(VaultError::CooldownActive);
        }
        let fee_bps: u32 = env.storage().instance().get(&symbol_short!("FEE")).unwrap_or(0);
        let fee = cfg.reward_amount.checked_mul(fee_bps as i128).ok_or(VaultError::Overflow)? / 10_000;
        let payout = cfg.reward_amount.checked_sub(fee).ok_or(VaultError::Overflow)?;
        let client = TokenClient::new(&env, &cfg.utility_token);
        client.transfer(&env.current_contract_address(), &user, &payout);
        env.storage().persistent().set(&last_key, &now);
        env.events().publish((symbol_short!("CLAIM"),), payout);
        Ok(())
    }
}`;
}

export function generateCargoToml(name: string): string {
  const crate = /^[a-z][a-z0-9_]*$/.test(name) ? name : "pi_utility_contract";
  return `[package]
name = "${crate}"
version = "0.1.0"
edition = "2021"

[lib]
crate-type = ["cdylib"]

[dependencies]
soroban-sdk = "21.0.0"

[dev-dependencies]
soroban-sdk = { version = "21.0.0", features = ["testutils"] }`;
}

export function generateContractTests(contract: ContractDraft): string {
  if (contract.mode === "subscription") {
    return `#![cfg(test)]
use super::*;
use soroban_sdk::{testutils::Address as _, Address, Env};

#[test]
fn register_and_subscribe() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register_contract(None, PiSubscriptionContract);
    let client = PiSubscriptionContractClient::new(&env, &contract_id);
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);
    let subscriber = Address::generate(&env);
    client.register_service(&merchant, &token);
    client.subscribe(&subscriber);
}

#[test]
#[should_panic]
fn second_trial_fails() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register_contract(None, PiSubscriptionContract);
    let client = PiSubscriptionContractClient::new(&env, &contract_id);
    let merchant = Address::generate(&env);
    let token = Address::generate(&env);
    let subscriber = Address::generate(&env);
    client.register_service(&merchant, &token);
    client.subscribe(&subscriber);
    client.subscribe(&subscriber);
}`;
  }
  const lockupDays = parseGeneratedLockupDays(contract.lockupDays);
  const lockTests = lockupDays !== null ? `
#[test]
fn claim_before_unlock_fails() {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().with_mut(|li| li.timestamp = 1_700_000_000);
    let admin = Address::generate(&env);
    let token = env.register_stellar_asset_contract(admin.clone());
    let contract_id = env.register_contract(None, PiUtilityVault);
    let client = PiUtilityVaultClient::new(&env, &contract_id);
    client.initialize(&admin, &token);
    let user = Address::generate(&env);
    let unlock_at = 1_700_000_000u64 + (${lockupDays}u64 * 86400);
    env.ledger().with_mut(|li| li.timestamp = unlock_at - 1);
    let result = client.try_claim_utility_reward(&user);
    assert_eq!(result, Err(Ok(VaultError::Locked)));
}

#[test]
fn claim_after_unlock_succeeds() {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().with_mut(|li| li.timestamp = 1_700_000_000);
    let admin = Address::generate(&env);
    let token = env.register_stellar_asset_contract(admin.clone());
    let token_admin = StellarAssetClient::new(&env, &token);
    let contract_id = env.register_contract(None, PiUtilityVault);
    let client = PiUtilityVaultClient::new(&env, &contract_id);
    client.initialize(&admin, &token);
    token_admin.mint(&contract_id, &1_000_000_000);
    let user = Address::generate(&env);
    let unlock_at = 1_700_000_000u64 + (${lockupDays}u64 * 86400);
    env.ledger().with_mut(|li| li.timestamp = unlock_at);
    client.claim_utility_reward(&user);
}
` : `
#[test]
fn claim_immediately_succeeds() {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().with_mut(|li| li.timestamp = 1_700_000_000);
    let admin = Address::generate(&env);
    let token = env.register_stellar_asset_contract(admin.clone());
    let token_admin = StellarAssetClient::new(&env, &token);
    let contract_id = env.register_contract(None, PiUtilityVault);
    let client = PiUtilityVaultClient::new(&env, &contract_id);
    client.initialize(&admin, &token);
    token_admin.mint(&contract_id, &1_000_000_000);
    let user = Address::generate(&env);
    client.claim_utility_reward(&user);
}
`;
  const freezeTests = contract.freezable ? `
#[test]
fn freeze_blocks_claims_until_unfrozen() {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().with_mut(|li| li.timestamp = 1_700_000_000);
    let admin = Address::generate(&env);
    let token = env.register_stellar_asset_contract(admin.clone());
    let token_admin = StellarAssetClient::new(&env, &token);
    let contract_id = env.register_contract(None, PiUtilityVault);
    let client = PiUtilityVaultClient::new(&env, &contract_id);
    client.initialize(&admin, &token);
    token_admin.mint(&contract_id, &1_000_000_000);
    let user = Address::generate(&env);
    let ready = 1_700_000_000u64 + ${lockupDays === null ? 0 : lockupDays * 86400}u64;
    env.ledger().with_mut(|li| li.timestamp = ready);
    let outsider = Address::generate(&env);
    assert_eq!(client.try_set_frozen(&outsider, &true), Err(Ok(VaultError::NotAuthorized)));
    client.set_frozen(&admin, &true);
    assert_eq!(client.try_set_frozen(&outsider, &false), Err(Ok(VaultError::NotAuthorized)));
    assert_eq!(client.try_claim_utility_reward(&user), Err(Ok(VaultError::Frozen)));
    let tokens = TokenClient::new(&env, &token);
${contract.mintable ? "    assert_eq!(client.try_mint(&admin, &user, &1), Err(Ok(VaultError::Frozen)));\n" : ""}    assert_eq!(tokens.balance(&user), 0);
    assert_eq!(tokens.balance(&contract_id), 1_000_000_000);
    client.set_frozen(&admin, &false);
    client.claim_utility_reward(&user);
${contract.mintable ? "    assert_eq!(client.try_mint(&outsider, &user, &1), Err(Ok(VaultError::NotAuthorized)));\n" : ""}    assert!(tokens.balance(&user) > 0);
}
` : "";
  const mintTests = contract.mintable && !contract.freezable ? `
#[test]
fn mint_requires_initialized_admin() {
    let env = Env::default();
    env.mock_all_auths();
    let admin = Address::generate(&env);
    let token = env.register_stellar_asset_contract(admin.clone());
    let contract_id = env.register_contract(None, PiUtilityVault);
    let client = PiUtilityVaultClient::new(&env, &contract_id);
    client.initialize(&admin, &token);
    StellarAssetClient::new(&env, &token).mint(&contract_id, &100);
    let outsider = Address::generate(&env);
    assert_eq!(client.try_mint(&outsider, &outsider, &1), Err(Ok(VaultError::NotAuthorized)));
    assert_eq!(TokenClient::new(&env, &token).balance(&outsider), 0);
    client.mint(&admin, &outsider, &1);
    assert_eq!(TokenClient::new(&env, &token).balance(&outsider), 1);
}
` : "";
  return `#![cfg(test)]
use super::*;
use soroban_sdk::{testutils::{Address as _, Ledger}, token::StellarAssetClient, Address, Env};

#[test]
fn initialize_vault() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register_contract(None, PiUtilityVault);
    let client = PiUtilityVaultClient::new(&env, &contract_id);
    let admin = Address::generate(&env);
    let token = Address::generate(&env);
    client.initialize(&admin, &token);
}

#[test]
fn reinitialize_fails() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register_contract(None, PiUtilityVault);
    let client = PiUtilityVaultClient::new(&env, &contract_id);
    let admin = Address::generate(&env);
    let token = Address::generate(&env);
    client.initialize(&admin, &token);
    let result = client.try_initialize(&admin, &token);
    assert_eq!(result, Err(Ok(VaultError::AlreadyInitialized)));
}
${lockTests}${freezeTests}${mintTests}`;
}


export function generateSorobanCli(network: StudioNetwork, contractName: string, lockupDays: number | null = null): string {
  const net = networkConfig(network);
  if (!net.canBuild) {
    return `# Mainnet contract deploys are off in Contract Studio.
# Pi's smart contracts are rolling out in stages; deploy on Testnet,
# and get an independent audit before any Mainnet use.`;
  }
  return `# EXPERIMENTAL. UNAUDITED. Test on Pi Testnet first.
# Pi hasn't published a Soroban RPC endpoint we could confirm:
# check the RPC URL below against Pi's docs before relying on it.
#
# The contract has no deposit function. Tokens enter the contract only when
# you transfer them from your own wallet to the contract address.
${lockupDays === null ? "" : "# The time lock applies only to claims paid out by this contract, starting\n# from the unlock time recorded once at initialization.\n"}# PLU-Lumina never holds your keys or your funds.

# 1. Build WASM smart contract
soroban contract build

# 2. Configure Pi Testnet network
soroban network add pi-testnet \\
  --rpc-url https://api.testnet.minepi.com/soroban/rpc \\
  --network-passphrase "${net.passphrase}"

# 3. Store the deployer key in the CLI's keystore. It asks for the secret,
#    so the key never lands in your shell history.
soroban keys add issuer --secret-key

# 4. Deploy the contract from the Issuer / Admin wallet
soroban contract deploy \\
  --wasm target/wasm32-unknown-unknown/release/${contractName}.wasm \\
  --source issuer \\
  --network pi-testnet`;
}

export function generateSdkHtml(token: TokenDraft, rate: string): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>${token.issuerName || token.code} — Pi dApp</title>
  <script src="https://sdk.minepi.com/pi-sdk.js"><\/script>
</head>
<body>
  <h1>${token.issuerName || token.code} (${token.code})</h1>
  <button id="login-btn">Connect Pi Wallet</button>
  <button id="pay-btn" disabled>Unlock Utility (${rate} Pi)</button>
  <pre id="status"></pre>
  <script>
    Pi.init({ version: "2.0" });
    const log = (msg) => document.getElementById("status").textContent += msg + "\\n";

    document.getElementById("login-btn").onclick = async () => {
      const auth = await Pi.authenticate(["username", "payments"], (p) => log("Incomplete: " + p.identifier));
      const res = await fetch("/pi/auth/v1/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ accessToken: auth.accessToken })
      });
      const user = await res.json();
      log("Verified Pioneer UID: " + user.uid);
      document.getElementById("pay-btn").disabled = false;
    };
  <\/script>
</body>
</html>`;
}

export function buildRunKit(network: StudioNetwork, token: TokenDraft, wallets: WalletPair) {
  const files = {
    "mint-token.js": generateMintScript(network, token, wallets),
    ".env.example": generateEnvExample(),
    "pi.toml": generatePiToml(token, wallets.issuer),
    "RUN.md": generateRunMd(token),
  };
  for (const [name, content] of Object.entries(files)) {
    if (containsSecretKey(content)) {
      throw new Error(`Generated file ${name} contained a secret-looking string`);
    }
  }
  return files;
}

export function buildContractKit(network: StudioNetwork, contract: ContractDraft) {
  parseGeneratedLockupDays(contract.lockupDays);
  const files = {
    "Cargo.toml": generateCargoToml(contract.name),
    "src/lib.rs": generateRustContract(contract),
    "src/test.rs": generateContractTests(contract),
    "DEPLOY.md": generateSorobanCli(network, contract.name, parseGeneratedLockupDays(contract.lockupDays)),
  };
  for (const [name, content] of Object.entries(files)) {
    if (containsSecretKey(content)) {
      throw new Error(`Generated file ${name} contained a secret-looking string`);
    }
  }
  return files;
}
