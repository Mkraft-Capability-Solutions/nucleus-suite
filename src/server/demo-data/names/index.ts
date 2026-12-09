import { AE } from "./ae";
import { DE } from "./de";
import { GB } from "./gb";
import { IN } from "./in";
import { SG } from "./sg";
import type { NamePack } from "./types";
import { US } from "./us";

export type { NamePack } from "./types";

export const NAME_PACKS: Readonly<Record<string, NamePack>> = { in: IN, ae: AE, gb: GB, sg: SG, de: DE, us: US };
export const SUPPORTED_COUNTRIES = Object.keys(NAME_PACKS) as [string, ...string[]];

export function packFor(country: string): NamePack {
  const pack = NAME_PACKS[country.toLowerCase()];
  if (!pack) throw new Error(`No name pack for country ${country}`);
  return pack;
}

export function packForCurrency(currency: string): NamePack | undefined {
  return Object.values(NAME_PACKS).find((pack) => pack.currency === currency.toUpperCase());
}
