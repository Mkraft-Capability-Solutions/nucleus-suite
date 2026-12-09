import { ROW_GROUPS, SECTIONS, type RowGroupId, type SectionId } from "./fields";

/** One titled card of the review stage: a field section or a repeating-row group. */
export type WizardSection = { id: SectionId | RowGroupId; kind: "fields" | "rows"; titleKey: string; fallback: string };

export type GroupId = "personal" | "employment" | "pay" | "background";

/** One page of the review stage: several sections shown together as cards. */
export type WizardGroup = { id: GroupId; titleKey: string; fallback: string; sections: readonly WizardSection[] };

const SECTION_BY_ID: ReadonlyMap<string, WizardSection> = new Map([
  ...SECTIONS.map((section): [string, WizardSection] => [section.id, { id: section.id, kind: "fields", titleKey: section.titleKey, fallback: section.fallback }]),
  ...ROW_GROUPS.map((group): [string, WizardSection] => [group.id, { id: group.id, kind: "rows", titleKey: group.titleKey, fallback: group.fallback }]),
]);

function sections(ids: ReadonlyArray<SectionId | RowGroupId>): WizardSection[] {
  return ids.map((id) => {
    const section = SECTION_BY_ID.get(id);
    if (!section) throw new Error(`Unknown wizard section: ${id}`);
    return section;
  });
}

/**
 * The review stage in four pages. Every field section and repeating-row group appears in exactly one
 * group (asserted in steps.test.ts), so regrouping never drops a field.
 */
export const WIZARD_GROUPS: readonly WizardGroup[] = [
  { id: "personal", titleKey: "grp_personal", fallback: "Personal", sections: sections(["identity", "family", "contact", "address"]) },
  { id: "employment", titleKey: "grp_employment", fallback: "Employment and placement", sections: sections(["placement", "labour", "site", "medical"]) },
  { id: "pay", titleKey: "grp_pay", fallback: "Pay and statutory", sections: sections(["pay", "bank", "statutory", "nominees"]) },
  { id: "background", titleKey: "grp_background", fallback: "Background", sections: sections(["dependants", "education", "experience"]) },
];

/** Every section in display order (group by group). */
export const WIZARD_STEPS: readonly WizardSection[] = WIZARD_GROUPS.flatMap((group) => group.sections);

const GROUP_BY_SECTION: ReadonlyMap<string, GroupId> = new Map(WIZARD_GROUPS.flatMap((group) => group.sections.map((section): [string, GroupId] => [section.id, group.id])));

/** The group that holds a section (the first group when the id is unknown). */
export function groupOfSection(sectionId: string): GroupId {
  return GROUP_BY_SECTION.get(sectionId) ?? FIRST_GROUP_ID;
}

export const FIRST_GROUP_ID: GroupId = WIZARD_GROUPS[0]!.id;
export const FIRST_STEP_ID: WizardSection["id"] = WIZARD_STEPS[0]!.id;
