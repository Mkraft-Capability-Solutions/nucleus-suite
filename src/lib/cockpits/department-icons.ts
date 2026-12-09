import type { LucideIcon } from "lucide-react";
import {
  Banknote, Boxes, Briefcase, Building2, Code2, Cog, Compass, ConciergeBell, Factory, FlaskConical, Globe, HardHat,
  Headphones, Layers, Lightbulb, Megaphone, Package, Puzzle, Scale, ShieldCheck, ShoppingCart, Target, Truck, Users, Wrench,
} from "lucide-react";

/** Department family recognised from a department name; drives the legend icon only, never data. */
export type DepartmentFamily =
  | "engineering" | "sales" | "marketing" | "finance" | "people" | "operations" | "support" | "frontOffice"
  | "safety" | "legal" | "quality" | "research" | "logistics" | "stores" | "machining" | "manufacturing"
  | "maintenance" | "other";

/** Name fragments (lower-case) that identify a family, checked in order (first match wins). */
const FAMILY_MATCHERS: ReadonlyArray<readonly [DepartmentFamily, readonly string[]]> = [
  ["frontOffice", ["front office", "reception", "front desk", "concierge"]],
  ["safety", ["safety", "ehs", "hse", "health & safety"]],
  ["stores", ["store", "inventory", "warehouse"]],
  ["logistics", ["logistic", "supply", "procure", "transport", "dispatch"]],
  ["machining", ["machin", "cnc", "lathe", "tooling"]],
  ["maintenance", ["maintenance", "repair", "upkeep"]],
  ["manufacturing", ["manufactur", "plant", "production", "factory", "assembly"]],
  ["engineering", ["engineer", "technolog", "software", "develop", "product", "it", "data"]],
  ["people", ["human", "hr", "people", "talent", "recruit"]],
  ["sales", ["sales", "business dev", "commercial"]],
  ["marketing", ["market", "brand", "communicat"]],
  ["finance", ["financ", "account", "payroll", "treasur"]],
  ["support", ["support", "customer", "service", "success"]],
  ["legal", ["legal", "complian", "risk"]],
  ["quality", ["quality", "qa", "qc", "audit"]],
  ["research", ["research", "r&d", "lab", "science"]],
  ["operations", ["operation", "admin", "facilit"]],
];

export const DEPARTMENT_ICONS: Readonly<Record<DepartmentFamily, LucideIcon>> = {
  engineering: Code2, sales: ShoppingCart, marketing: Megaphone, finance: Banknote, people: Users,
  operations: Briefcase, support: Headphones, frontOffice: ConciergeBell, safety: HardHat, legal: Scale,
  quality: ShieldCheck, research: FlaskConical, logistics: Truck, stores: Package, machining: Cog,
  manufacturing: Factory, maintenance: Wrench, other: Building2,
};

/** Spare icons, in order, handed out when two departments would otherwise share an icon in one chart. */
const SPARE_ICONS: readonly LucideIcon[] = [Boxes, Layers, Compass, Target, Globe, Lightbulb, Puzzle];

export function departmentFamily(name: string): DepartmentFamily {
  const value = ` ${name.toLowerCase().replace(/[^a-z&]+/g, " ")} `;
  for (const [family, fragments] of FAMILY_MATCHERS) {
    if (fragments.some((fragment) => (fragment.length <= 3 ? value.includes(` ${fragment} `) : value.includes(fragment)))) return family;
  }
  return "other";
}

/** One icon per department, never repeated within the list: family icon first, else the next unused icon. */
export function assignDepartmentIcons(names: readonly string[]): LucideIcon[] {
  const used = new Set<LucideIcon>();
  const pool = [...SPARE_ICONS, ...Object.values(DEPARTMENT_ICONS)];
  return names.map((name) => {
    const preferred = DEPARTMENT_ICONS[departmentFamily(name)];
    const icon = used.has(preferred) ? pool.find((candidate) => !used.has(candidate)) ?? preferred : preferred;
    used.add(icon);
    return icon;
  });
}
