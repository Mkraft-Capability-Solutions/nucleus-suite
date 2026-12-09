import { pick, unit } from "./hash";
import { packFor } from "./names";

export type Gender = "female" | "male";
export type PickedName = { first: string; last: string; gender: Gender; country: string; region: string };

/** Upper bound on retries for one index before the pack is declared exhausted. */
const MAX_ATTEMPTS = 500;

export const fullNameKey = (first: string, last: string) => `${first} ${last}`.trim().toLowerCase();

/**
 * Deterministic, collision-free name picker. The same (tenant, batch, index) always yields the same name given the
 * same set of names already taken; a full name is never handed out twice for one picker (seed `taken` with the
 * tenant's existing names so it is never reused inside the tenant).
 */
export class NamePicker {
  private readonly taken: Set<string>;

  constructor(private readonly tenant: string, private readonly batch: string, existing: Iterable<string> = []) {
    this.taken = new Set([...existing].map((name) => name.trim().toLowerCase()));
  }

  next(index: number, country: string, gender: Gender): PickedName {
    const pack = packFor(country);
    const regions = Object.keys(pack.surnames);
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
      const region = pick(regions, this.tenant, this.batch, index, attempt, "region");
      const first = pick(gender === "female" ? pack.female : pack.male, this.tenant, this.batch, index, attempt, "first");
      const last = pick(pack.surnames[region]!, this.tenant, this.batch, index, attempt, "last");
      const key = fullNameKey(first, last);
      if (this.taken.has(key)) continue;
      this.taken.add(key);
      return { first, last, gender, country: pack.country, region };
    }
    throw new Error(`Name pack ${country} exhausted for ${gender} names`);
  }

  /** Gender for an index given the female share (deterministic). */
  gender(index: number, femaleShare: number): Gender {
    return unit(this.tenant, this.batch, index, "gender") < femaleShare ? "female" : "male";
  }
}
