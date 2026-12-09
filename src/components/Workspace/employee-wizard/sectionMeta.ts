import type { CSSProperties } from "react";
import { BookOpen, Briefcase, Building2, Contact, Fingerprint, GraduationCap, HardHat, HeartPulse, Home, Landmark, Scale, ShieldCheck, Users, UserRound, Wallet, Baby, Factory, Coins, Library, type LucideIcon } from "lucide-react";
import type { GroupId, WizardSection } from "./steps";

/** Icon and hue token for every wizard section and group (each icon is used once). */
export type Meta = { icon: LucideIcon; hue: string };

const HUE = (n: number) => `var(--hue-${n})`;
const HUE_WASH = (n: number) => `var(--hue-${n}-wash)`;

const SECTION_META: Record<WizardSection["id"], { icon: LucideIcon; hue: number }> = {
  identity: { icon: Fingerprint, hue: 1 },
  family: { icon: Users, hue: 2 },
  contact: { icon: Contact, hue: 3 },
  address: { icon: Home, hue: 4 },
  placement: { icon: Building2, hue: 5 },
  labour: { icon: Scale, hue: 6 },
  site: { icon: HardHat, hue: 7 },
  medical: { icon: HeartPulse, hue: 8 },
  pay: { icon: Wallet, hue: 1 },
  bank: { icon: Landmark, hue: 2 },
  statutory: { icon: ShieldCheck, hue: 3 },
  nominees: { icon: BookOpen, hue: 4 },
  dependants: { icon: Baby, hue: 5 },
  education: { icon: GraduationCap, hue: 6 },
  experience: { icon: Briefcase, hue: 7 },
};

const GROUP_META: Record<GroupId, { icon: LucideIcon; hue: number }> = {
  personal: { icon: UserRound, hue: 1 },
  employment: { icon: Factory, hue: 5 },
  pay: { icon: Coins, hue: 2 },
  background: { icon: Library, hue: 6 },
};

export function sectionMeta(id: WizardSection["id"]): Meta & { wash: string } {
  const meta = SECTION_META[id];
  return { icon: meta.icon, hue: HUE(meta.hue), wash: HUE_WASH(meta.hue) };
}

export function groupMeta(id: GroupId): Meta & { wash: string } {
  const meta = GROUP_META[id];
  return { icon: meta.icon, hue: HUE(meta.hue), wash: HUE_WASH(meta.hue) };
}

/** Style prop carrying only custom properties: `--hue` and `--hue-wash` feed the module CSS. */
export function hueStyle(meta: { hue: string; wash: string }): CSSProperties {
  return { "--hue": meta.hue, "--hue-wash": meta.wash } as CSSProperties;
}

/** Style prop for a 0–100 meter: the CSS scales the fill from `--pct`. */
export function pctStyle(pct: number): CSSProperties {
  return { "--pct": Math.max(0, Math.min(100, pct)) } as CSSProperties;
}
