import { DEFAULT_CONTRACT, type ContractDraft, type TokenDraft } from "@workspace/studio-core";

export type PioneerQuickStart = {
  id: string;
  name: string;
  blurb: string;
  token: TokenDraft;
  contract: ContractDraft;
};

export const PIONEER_QUICK_STARTS: PioneerQuickStart[] = [
  {
    id: "merchant-loyalty",
    name: "Merchant Loyalty Points",
    blurb: "SHOPPTS · 1,000,000 supply",
    token: {
      code: "SHOPPTS",
      issuerName: "Neighborhood Shop",
      description: "Loyalty points a shop awards after a purchase.",
      imageUrl: "https://example.com/shop-icon.png",
      homeDomain: "shop.example.com",
      supply: "1000000",
    },
    contract: { ...DEFAULT_CONTRACT, mintable: false, burnable: true, freezable: false },
  },
  {
    id: "community-time-lock",
    name: "Community Time-Lock",
    blurb: "TIMELOCK · claim after 30 days",
    token: {
      code: "TIMELOCK",
      issuerName: "Community Time-Lock",
      description: "Tokens lock only after you transfer them to the generated contract; claims unlock 30 days after the contract is initialized. PLU-Lumina never holds or controls them. Unaudited — test on Testnet first.",
      imageUrl: "https://example.com/time-lock-icon.png",
      homeDomain: "time-lock.example.com",
      supply: "1000000",
    },
    contract: { ...DEFAULT_CONTRACT, mintable: false, burnable: false, freezable: true, lockupDays: "30" },
  },
  {
    id: "creator-pass",
    name: "Creator Pass",
    blurb: "CREATOR · membership token",
    token: {
      code: "CREATOR",
      issuerName: "Creator Circle",
      description: "Membership pass for supporters of this creator.",
      imageUrl: "https://example.com/creator-icon.png",
      homeDomain: "creator.example.com",
      supply: "10000",
    },
    contract: { ...DEFAULT_CONTRACT, mintable: false, burnable: true, freezable: false, vestingDays: "90" },
  },
  {
    id: "event-ticket",
    name: "Event Ticket",
    blurb: "EVENTIX · fixed-cap pass",
    token: {
      code: "EVENTIX",
      issuerName: "Event Desk",
      description: "Fixed-cap event ticket pass.",
      imageUrl: "https://example.com/event-icon.png",
      homeDomain: "event.example.com",
      supply: "500",
    },
    contract: { ...DEFAULT_CONTRACT, mintable: false, burnable: true, freezable: false },
  },
];
