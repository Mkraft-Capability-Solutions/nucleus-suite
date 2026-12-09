"use client";

import OverflowTabs from "@/components/Common/OverflowTabs";
import { useCallback, useEffect, useState } from "react";
import { FileText, Megaphone, Pin } from "lucide-react";
import {
  DialogBody, DialogButton, DialogFrame, Eyebrow, FactList, InlineError, KitDialog, SkeletonStack, StatTiles,
} from "@/components/ui/dialog-kit";
import { failureMessage, readJson, useT, type Translate } from "./engagement-client";
import CMSAnnouncementsTab, { CMS_NS, type Announcement, type AnnouncementTypeOption } from "./CMSAnnouncementsTab";
import CMSPoliciesTab, { type PolicyDoc } from "./CMSPoliciesTab";

/**
 * Content studio (kit "viewer", 90% × 90%). Loads the CMS announcement feed, the policy library and the audience
 * contract (announcement types and the departments real employees belong to), then renders the two tabs beside a
 * summary of what is live and what the signed-in person may change.
 */

const NS = CMS_NS;
const BYTES_PER_MEGABYTE = 1024 * 1024;
type Tab = "announcements" | "policies";
type Toast = (title: string, message: string, tone: "success" | "error") => void;

type AnnouncementsEnvelope = { data: Announcement[]; meta: { canManage: boolean } };
type PoliciesEnvelope = { data: PolicyDoc[]; meta: { canManage: boolean; categories: string[]; maxBytes: number } };
type AudienceEnvelope = { data: { dimensions: { departments: string[] }; contract: { types: AnnouncementTypeOption[] } } };

type Loaded = {
  announcements: Announcement[];
  canManageAnnouncements: boolean;
  policies: PolicyDoc[];
  canManagePolicies: boolean;
  categories: string[];
  maxBytes: number;
  types: AnnouncementTypeOption[];
  departments: string[];
};
type State = { status: "loading" } | { status: "error"; message: string } | { status: "ready"; data: Loaded };

export default function CMSModal({ isOpen, onClose, showToast }: { isOpen: boolean; onClose: () => void; showToast?: (title: string, message: string, tone: string) => void }) {
  const { t, locale } = useT();
  const [tab, setTab] = useState<Tab>("announcements");
  const [state, setState] = useState<State>({ status: "loading" });

  const load = useCallback(async (signal?: AbortSignal): Promise<State> => {
    const [ann, pol, aud] = await Promise.all([
      readJson<AnnouncementsEnvelope>("/api/v1/announcements?view=cms", signal),
      readJson<PoliciesEnvelope>("/api/v1/documents/policies", signal),
      readJson<AudienceEnvelope>("/api/v1/announcement-register?view=audience&rule=all", signal),
    ]);
    const failed = [ann, pol, aud].find((result) => !result.ok);
    if (failed) return { status: "error", message: failureMessage(failed, t, t(`${NS}.text_load_failed`, "Content could not be loaded.")) };
    return {
      status: "ready",
      data: {
        announcements: ann.body?.data ?? [],
        canManageAnnouncements: Boolean(ann.body?.meta?.canManage),
        policies: pol.body?.data ?? [],
        canManagePolicies: Boolean(pol.body?.meta?.canManage),
        categories: pol.body?.meta?.categories ?? [],
        maxBytes: pol.body?.meta?.maxBytes ?? 0,
        types: aud.body?.data?.contract?.types ?? [],
        departments: aud.body?.data?.dimensions?.departments ?? [],
      },
    };
  }, [t]);

  useEffect(() => {
    if (!isOpen) return undefined;
    const controller = new AbortController();
    load(controller.signal).then(setState).catch(() => undefined);
    return () => controller.abort();
  }, [isOpen, load]);

  const refresh = useCallback(async () => {
    setState(await load());
  }, [load]);

  const onToast: Toast = (title, message, tone) => showToast?.(title, message, tone);
  const data = state.status === "ready" ? state.data : null;

  return (
    <KitDialog archetype="viewer" open={isOpen} onClose={onClose} labelledBy="cms-title">
      {isOpen ? (
        <DialogFrame
          as="div"
          titleId="cms-title"
          title={t(`${NS}.CMSModal_text_2`, "Content studio")}
          subtitle={t(`${NS}.CMSModal_text_3`, "Publish announcements and manage policy documents")}
          icon={Megaphone}
          hue={3}
          onClose={onClose}
          closeLabel={t(`${NS}.CMSModal_title_4`, "Close")}
          progress={(
            <OverflowTabs>
              <button type="button" role="tab" aria-selected={tab === "announcements"} onClick={() => setTab("announcements")}>
                <Megaphone size={16} aria-hidden="true" />
                {t(`${NS}.text_tab_announcements`, "Announcements ({count})", { count: data?.announcements.length ?? 0 })}
              </button>
              <button type="button" role="tab" aria-selected={tab === "policies"} onClick={() => setTab("policies")}>
                <FileText size={16} aria-hidden="true" />
                {t(`${NS}.text_tab_policies`, "Policies ({count})", { count: data?.policies.length ?? 0 })}
              </button>
            </OverflowTabs>
          )}
          status={{ tone: state.status === "loading" ? "loading" : state.status === "error" ? "failed" : "idle", text: state.status === "loading" ? t(`${NS}.text_loading`, "Loading content…") : state.status === "error" ? state.message : t(`${NS}.text_foot`, "Every publish, pin, upload and removal is saved on the server before it shows here.") }}
          actions={<DialogButton onClick={onClose}>{t(`${NS}.CMSModal_title_4`, "Close")}</DialogButton>}
        >
          <DialogBody asideWidth="sm" asideLabel={t(`${NS}.text_summary_label`, "Content summary")} aside={data ? <StudioSummary data={data} t={t} locale={locale} /> : <SkeletonStack shapes={["card", "line", "line"]} label={t(`${NS}.text_loading`, "Loading content…")} />}>
            <div role="tabpanel" aria-busy={state.status === "loading"}>
              {state.status === "loading" && <SkeletonStack shapes={["title", "block", "card", "card"]} label={t(`${NS}.text_loading`, "Loading content…")} />}
              {state.status === "error" && (
                <InlineError message={state.message} action={<DialogButton variant="ghost" onClick={() => { setState({ status: "loading" }); void refresh(); }}>{t(`${NS}.text_retry`, "Try again")}</DialogButton>} />
              )}
              {data && tab === "announcements" && (
                <CMSAnnouncementsTab items={data.announcements} canManage={data.canManageAnnouncements} types={data.types} departments={data.departments} onChanged={refresh} onToast={onToast} />
              )}
              {data && tab === "policies" && (
                <CMSPoliciesTab items={data.policies} canManage={data.canManagePolicies} categories={data.categories} departments={data.departments} maxBytes={data.maxBytes} onChanged={refresh} onToast={onToast} />
              )}
            </div>
          </DialogBody>
        </DialogFrame>
      ) : null}
    </KitDialog>
  );
}

/** What is live now and what the signed-in person may change — all from the three loads above. */
function StudioSummary({ data, t, locale }: { data: Loaded; t: Translate; locale: string }) {
  const number = new Intl.NumberFormat(locale);
  const yes = t(`${NS}.text_access_yes`, "Can manage");
  const no = t(`${NS}.text_access_no`, "View only");
  const size = data.maxBytes > 0
    ? new Intl.NumberFormat(locale, { style: "unit", unit: "megabyte", maximumFractionDigits: 1 }).format(data.maxBytes / BYTES_PER_MEGABYTE)
    : t("common.not_available", "Not available");
  return (
    <>
      <Eyebrow>{t(`${NS}.text_summary_live`, "Live now")}</Eyebrow>
      <StatTiles items={[
        { id: "announcements", icon: Megaphone, hue: 3, label: t(`${NS}.text_summary_announcements`, "Announcements"), value: number.format(data.announcements.length) },
        { id: "pinned", icon: Pin, tone: "warn", label: t(`${NS}.text_summary_pinned`, "Pinned"), value: number.format(data.announcements.filter((item) => item.pinned).length) },
        { id: "policies", icon: FileText, tone: "info", label: t(`${NS}.text_summary_policies`, "Policies"), value: number.format(data.policies.length) },
      ]} />
      <Eyebrow>{t(`${NS}.text_summary_access`, "Your access")}</Eyebrow>
      <FactList items={[
        { id: "ann", label: t(`${NS}.text_summary_announcements`, "Announcements"), value: data.canManageAnnouncements ? yes : no, tone: data.canManageAnnouncements ? "ok" : "muted" },
        { id: "pol", label: t(`${NS}.text_summary_policies`, "Policies"), value: data.canManagePolicies ? yes : no, tone: data.canManagePolicies ? "ok" : "muted" },
      ]} />
      <Eyebrow>{t(`${NS}.text_summary_reach`, "Reach and limits")}</Eyebrow>
      <FactList items={[
        { id: "departments", label: t(`${NS}.text_summary_departments`, "Departments you can target"), value: number.format(data.departments.length) },
        { id: "types", label: t(`${NS}.text_summary_types`, "Announcement types"), value: number.format(data.types.length) },
        { id: "categories", label: t(`${NS}.text_summary_categories`, "Policy categories"), value: number.format(data.categories.length) },
        { id: "size", label: t(`${NS}.text_summary_max_size`, "Largest policy file"), value: size },
      ]} />
    </>
  );
}
