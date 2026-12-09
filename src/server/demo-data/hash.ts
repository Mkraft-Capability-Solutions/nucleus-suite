import { createHash } from "node:crypto";

/** 0 ≤ n < 1 from a stable hash of the inputs. */
export function unit(...parts: Array<string | number>): number {
  return createHash("sha256").update(parts.join("|")).digest().readUInt32BE(0) / 0x1_0000_0000;
}

export function pick<T>(list: readonly T[], ...seed: Array<string | number>): T {
  if (list.length === 0) throw new Error("Cannot pick from an empty list");
  return list[Math.floor(unit(...seed) * list.length)]!;
}

export function between(min: number, max: number, ...seed: Array<string | number>): number {
  return Math.round(min + unit(...seed) * (max - min));
}
