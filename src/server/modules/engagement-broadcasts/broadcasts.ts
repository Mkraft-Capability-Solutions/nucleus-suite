import "server-only";

import { z } from "zod";
import { sqlClient } from "@/lib/db/index";
import { picklistValues } from "@/lib/picklists";
import {
  assertPublishable,
  audiencePopulation,
  matchesAudience,
  parseAudienceRule,
  resolveAudienceOver,
  type AudienceCandidate,
} from "@/server/modules/hrms-shared/engagement-announcement-register";
import { broadcastRefusal, type BroadcastPersona } from "@/server/modules/engagement-broadcasts/broadcast-rules";
import { enforce, tenantTx, uuidOrNull, type Access } from "@/server/platform/access";
import { HttpError } from "@/server/platform/http";

export const publishBroadcastSchema = z.object({
  title: z.string().trim().min(5).max(120),
  body: z.string().trim().min(20).max(5000),
  audience: z.string().trim().min(1).max(120),
  kind: z.enum(["birthday", "joiner", "star", "referral", "project", "management"]).default("management"),
  announcementType: z.enum(picklistValues("PL_ANNOUNCEMENT_TYPE")).default("general"),
  expiresAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

export type PublishBroadcastInput = z.infer<typeof publishBroadcastSchema>;

type Actor = {
  persona: BroadcastPersona;
  employeeId: string | null;
  employeeCode: string | null;
  name: string;
  reportCount: number;
};

async function resolveActor(access: Access): Promise<Actor> {
  const employeeId = access.context.employeeId ?? null;
  const [selfRows, reportRows, userRows] = await tenantTx(access, [
    sqlClient`select employee_code, first_name, last_name from employees where tenant_id = ${access.tenantId} and id = ${employeeId}::uuid limit 1`,
    sqlClient`select count(*)::int as total from employees where tenant_id = ${access.tenantId} and manager_employee_id = ${employeeId}::uuid and status = 'active'`,
    sqlClient`select name from "user" where id = ${access.context.actorUserId} limit 1`,
  ]);
  const self = (selfRows as Array<{ employee_code: string | null; first_name: string | null; last_name: string | null }>)[0];
  const reportCount = (reportRows as Array<{ total: number }>)[0]?.total ?? 0;
  const roles = access.context.roles.map((role) => role.toLowerCase());
  const permissions = access.context.permissions;
  const persona: BroadcastPersona =
    roles.some((role) => ["owner", "super_admin", "super-admin"].includes(role)) || permissions.includes("tenant.manage")
      ? "super_admin"
      : permissions.includes("employee.write")
        ? "hr"
        : reportCount > 0
          ? "manager"
          : "employee";
  const name = self
    ? `${self.first_name ?? ""} ${self.last_name ?? ""}`.trim()
    : ((userRows as Array<{ name: string | null }>)[0]?.name ?? "");
  return { persona, employeeId, employeeCode: self?.employee_code ?? null, name: name || "Administrator", reportCount };
}

const PERSONA_LABEL: Record<BroadcastPersona, string> = {
  super_admin: "Group leadership",
  hr: "Human Resources",
  manager: "Manager",
  employee: "Employee",
};

export type BroadcastItem = {
  id: string;
  title: string;
  body: string;
  kind: string;
  announcementType: string;
  audience: string;
  audienceLabel: string;
  publishedAt: string;
  expiresAt: string | null;
  publisherName: string;
  publisherPersona: string;
  corporationWide: boolean;
  mine: boolean;
};

export type BroadcastFeed = {
  persona: BroadcastPersona;
  personaLabel: string;
  canPublish: boolean;
  /** The one audience a manager may address; null for other personas. */
  teamRule: string | null;
  reportCount: number;
  options: {
    companies: string[];
    industries: string[];
    departments: string[];
    locations: string[];
    entities: Array<{ id: string; name: string }>;
  };
  items: BroadcastItem[];
};

/** Plain-language audience, e.g. "Everyone in the group" or "Industry: Mining". */
export function describeAudience(rule: string, entityNames: ReadonlyMap<string, string>, teamNames: ReadonlyMap<string, string>): string {
  const parsed = parseAudienceRule(rule);
  if (!parsed.ok) return rule;
  if (parsed.everyone) return "Everyone in the group";
  const label: Record<string, string> = {
    company: "Company",
    industry: "Industry",
    department: "Department",
    location: "Location",
    designation: "Designation",
    entity: "Entity",
    employee: "Employees",
    team: "Team of",
  };
  return parsed.clauses
    .map((clause) => {
      const values = clause.values.map((value) =>
        clause.key === "entity" ? entityNames.get(value) ?? value : clause.key === "team" ? teamNames.get(value.toLowerCase()) ?? value : value,
      );
      return `${label[clause.key] ?? clause.key}: ${values.join(", ")}`;
    })
    .join(" · ");
}

function distinct(values: Array<string | null | undefined>): string[] {
  return [...new Set(values.map((value) => (value ?? "").trim()).filter((value) => value.length > 0))].sort();
}

/** The announcements addressed to the viewer, plus what they may publish. */
export async function listBroadcastFeed(access: Access): Promise<BroadcastFeed> {
  enforce(access.context, "employee.read", { tenantId: access.tenantId });
  const actor = await resolveActor(access);
  const population = await audiencePopulation(access);
  const today = new Date().toISOString().slice(0, 10);
  const now = new Date().toISOString();
  const [postRows, entityRows] = await tenantTx(access, [
    sqlClient`
      select id, attributes, created_at from feed_posts
      where tenant_id = ${access.tenantId} and record_status = 'active'
        and attributes->>'audience' is not null
        and (attributes->>'expires_at' is null or attributes->>'expires_at' >= ${today})
        and (attributes->>'publish_at' is null or attributes->>'publish_at' <= ${now})
      order by created_at desc limit 200
    `,
    sqlClient`select id, legal_name from legal_entities where tenant_id = ${access.tenantId} order by legal_name`,
  ]);
  const entityNames = new Map((entityRows as Array<{ id: string; legal_name: string }>).map((row) => [row.id, row.legal_name]));
  const teamNames = new Map(population.map((row) => [row.employeeCode.toLowerCase(), row.name]));
  const viewer: AudienceCandidate | null = actor.employeeId ? population.find((row) => row.id === actor.employeeId) ?? null : null;

  const items: BroadcastItem[] = [];
  for (const row of postRows as Array<{ id: string; attributes: Record<string, unknown>; created_at: unknown }>) {
    const attributes = row.attributes ?? {};
    const audience = String(attributes.audience ?? "all");
    const mine = attributes.published_by === access.context.actorUserId;
    const parsed = parseAudienceRule(audience);
    const addressed = parsed.ok && (parsed.everyone || (viewer !== null && matchesAudience(viewer, parsed.clauses)));
    if (!addressed && !mine) continue;
    const broadcast = (attributes.broadcast ?? {}) as Record<string, unknown>;
    items.push({
      id: row.id,
      title: String(attributes.title ?? ""),
      body: String(attributes.body ?? ""),
      kind: String(attributes.kind ?? "management"),
      announcementType: String(attributes.announcement_type ?? "general"),
      audience,
      audienceLabel: describeAudience(audience, entityNames, teamNames),
      publishedAt: String(attributes.publish_at ?? new Date(String(row.created_at)).toISOString()),
      expiresAt: typeof attributes.expires_at === "string" ? attributes.expires_at : null,
      publisherName: String(broadcast.publisher_name ?? "HR"),
      publisherPersona: String(broadcast.persona_label ?? (attributes.is_auto_generated ? "Automated" : "Human Resources")),
      corporationWide: parsed.ok && parsed.everyone,
      mine,
    });
    if (items.length >= 50) break;
  }

  const seesOptions = actor.persona === "super_admin" || actor.persona === "hr";
  return {
    persona: actor.persona,
    personaLabel: PERSONA_LABEL[actor.persona],
    canPublish: actor.persona !== "employee",
    teamRule: actor.persona === "manager" && actor.employeeCode ? `team:${actor.employeeCode}` : null,
    reportCount: actor.reportCount,
    options: {
      companies: seesOptions ? distinct(population.map((row) => row.groupCompany)) : [],
      industries: actor.persona === "super_admin" ? distinct(population.map((row) => row.industry)) : [],
      departments: seesOptions ? distinct(population.map((row) => row.department)) : [],
      locations: seesOptions ? distinct(population.map((row) => row.location)) : [],
      entities: seesOptions ? [...entityNames.entries()].map(([id, name]) => ({ id, name })) : [],
    },
    items,
  };
}

/**
 * Publish an announcement under the publisher's authority and notify every recipient.
 * The stored row has the same shape `publishAnnouncement` writes, so the announcement
 * register lists and tracks it like any other.
 */
export async function publishBroadcast(access: Access, input: PublishBroadcastInput, requestId: string) {
  enforce(access.context, "employee.read", { tenantId: access.tenantId });
  const actor = await resolveActor(access);
  const refusal = broadcastRefusal(actor.persona, input.audience, actor.employeeCode);
  if (refusal) {
    throw new HttpError({ status: 403, code: "FORBIDDEN", message: refusal, details: [{ field: "audience", issue: refusal }] });
  }
  const population = await audiencePopulation(access);
  const resolution = resolveAudienceOver(input.audience, population);
  assertPublishable(resolution);

  const id = crypto.randomUUID();
  const publishAt = new Date().toISOString();
  const recipients = resolution.matched.map((row) => row.id);
  const notification = {
    title: `${PERSONA_LABEL[actor.persona]}: ${input.title}`,
    body: input.body.length > 240 ? `${input.body.slice(0, 237)}...` : input.body,
    event_type: "announcement.published",
    read: false,
    announcement_id: id,
  };
  const [, , inserted] = await tenantTx(access, [
    sqlClient`
      insert into feed_posts (id, tenant_id, attributes)
      values (${id}, ${access.tenantId},
        ${JSON.stringify({
          title: input.title,
          body: input.body,
          audience: resolution.rule,
          attachment_document_id: null,
          expires_at: input.expiresAt ?? null,
          kind: input.kind,
          published_by: access.context.actorUserId,
          announcement_type: input.announcementType,
          channels: ["employee_portal"],
          publish_at: publishAt,
          acknowledgement_required: false,
          language_variants: null,
          published_version: 1,
          is_auto_generated: false,
          auto_occasion_key: null,
          broadcast: {
            persona: actor.persona,
            persona_label: PERSONA_LABEL[actor.persona],
            publisher_name: actor.name,
            recipients: recipients.length,
          },
        })}::jsonb)
    `,
    sqlClient`
      insert into audit_events (tenant_id, actor_user_id, membership_id, action, entity_type, entity_id, reason, after, request_id)
      values (${access.tenantId}, ${access.context.actorUserId}, ${access.context.membershipId},
        'engage.announce', 'feed_post', ${id}, ${`Broadcast by ${PERSONA_LABEL[actor.persona]} to ${resolution.rule}`},
        ${JSON.stringify({ audience: resolution.rule, recipients: recipients.length })}::jsonb, ${uuidOrNull(requestId)}::uuid)
    `,
    sqlClient`
      insert into notifications (tenant_id, membership_id, attributes)
      select ${access.tenantId}, m.id, ${JSON.stringify(notification)}::jsonb
      from memberships m
      where m.tenant_id = ${access.tenantId} and m.status = 'active'
        and m.employee_id = any(${recipients}::uuid[])
        and m.id <> ${access.context.membershipId}
      returning id
    `,
  ]);
  return { id, audience: resolution.rule, recipients: recipients.length, notified: (inserted as unknown[]).length };
}
