import { DEFAULT_CONTRACT, type ContractDraft } from "./files";
import type { TokenDraft } from "./token-rules";

export interface StarterTemplate {
  id: string;
  name: string;
  blurb: string;
  token: TokenDraft;
  contract: ContractDraft;
}

export const STARTER_TEMPLATES: StarterTemplate[] = [
  {
    id: "community",
    name: "Community / Creator Coin",
    blurb: "A fan token for a creator or community, with a locked creator allocation.",
    token: {
      code: "CREATOR",
      issuerName: "Creator Circle",
      description: "A community coin for supporters of this creator.",
      imageUrl: "https://example.com/creator-icon.png",
      homeDomain: "creator.example.com",
      supply: "1000000",
    },
    contract: { ...DEFAULT_CONTRACT, mintable: false, burnable: true, freezable: false, lockupDays: "90", vestingDays: "180" },
  },
  {
    id: "loyalty",
    name: "Local Store Loyalty Points",
    blurb: "Points a shop can award after a purchase. Fixed supply, burn when redeemed.",
    token: {
      code: "SHOPPTS",
      issuerName: "Neighborhood Shop",
      description: "Loyalty points earned on every visit to the shop.",
      imageUrl: "https://example.com/shop-icon.png",
      homeDomain: "shop.example.com",
      supply: "500000",
    },
    contract: { ...DEFAULT_CONTRACT, mintable: false, burnable: true, freezable: false, feeBps: "0" },
  },
  {
    id: "gaming",
    name: "Gaming Rewards",
    blurb: "In-game rewards with a cooldown so claims stay fair.",
    token: {
      code: "PLAYXP",
      issuerName: "Play Studio",
      description: "Rewards earned by playing and finishing matches.",
      imageUrl: "https://example.com/game-icon.png",
      homeDomain: "play.example.com",
      supply: "10000000",
    },
    contract: { ...DEFAULT_CONTRACT, mintable: false, burnable: true, freezable: false, period: "86400" },
  },
  {
    id: "meme",
    name: "Fixed-Supply Meme Coin",
    blurb: "A fixed supply meme token with no mint and no freeze switch.",
    token: {
      code: "SMILE",
      issuerName: "Smile Club",
      description: "A fixed-supply community meme token for this club.",
      imageUrl: "https://example.com/smile-icon.png",
      homeDomain: "smile.example.com",
      supply: "100000000",
    },
    contract: { ...DEFAULT_CONTRACT, mintable: false, burnable: false, freezable: false, lockupDays: "30" },
  },
  {
    id: "dao",
    name: "Club / DAO Token",
    blurb: "A club token with vesting for organizers and a public safety setup.",
    token: {
      code: "CLUB",
      issuerName: "Neighborhood Club",
      description: "Membership token for voting and club access.",
      imageUrl: "https://example.com/club-icon.png",
      homeDomain: "club.example.com",
      supply: "2100000",
    },
    contract: { ...DEFAULT_CONTRACT, mode: "subscription", name: "pi_club_membership", mintable: false, burnable: true, freezable: false, vestingDays: "365", lockupDays: "180" },
  },
];
