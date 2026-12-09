"use client";

import { NavPageTitle } from "@/lib/nav-page-title";
import { useCallback, useEffect, useState } from "react";
import { MessageSquare, Sparkles, Sun } from "lucide-react";
import styles from "./ExperienceView.module.css";
import { useHRMS } from "@/context/HRMSContext";
import { useAuth } from "@/context/AuthContext";
import { failureMessage, readJson, useT, type ApiResult } from "./engagement-client";
import { EXP_NS, type CapabilityView, type FeedPost, type Loadable, type Recognition, type WellbeingView } from "./experience-model";
import ExperienceCapabilityTab from "./ExperienceCapabilityTab";
import ExperienceWellbeingTab from "./ExperienceWellbeingTab";
import ExperienceSocialTab from "./ExperienceSocialTab";
import OverflowTabs from "@/components/Common/OverflowTabs";

/** Employee experience: capability index, wellbeing and the social/recognition wall, all from the API. */

const NS = EXP_NS;
type Tab = "capability" | "wellbeing" | "social";
type Data = { capability: Loadable<CapabilityView>; wellbeing: Loadable<WellbeingView>; feed: Loadable<FeedPost[]>; recognitions: Loadable<Recognition[]> };
const LOADING: Data = { capability: { status: "loading" }, wellbeing: { status: "loading" }, feed: { status: "loading" }, recognitions: { status: "loading" } };

/** Side-menu items served by this view open on their own section. */
const SUB_FEATURE_TAB: Record<string, Tab> = { talent_skills: "capability", talent_recognition: "social" };

export default function ExperienceView({ activeSubFeature }: { activeSubFeature?: string | null } = {}) {
  const { t } = useT();
  const { showToast } = (useHRMS() ?? {}) as { showToast?: (title: string, message: string, tone: string) => void };
  const routedTab = activeSubFeature ? SUB_FEATURE_TAB[activeSubFeature] : undefined;
  const [selected, setSelected] = useState<{ tab: Tab; from: string | null | undefined }>({ tab: routedTab ?? "capability", from: activeSubFeature });
  const tab: Tab = selected.from !== activeSubFeature && routedTab ? routedTab : selected.tab;
  const setTab = (next: Tab) => setSelected({ tab: next, from: activeSubFeature });
  const [data, setData] = useState<Data>(LOADING);
  // The social wall is an optional sub-module; when it is off its feed is not requested at all.
  const { isEntitled } = useAuth() as unknown as { isEntitled: (key: string) => boolean };
  const wallEnabled = isEntitled("engagement.social_feed");

  const fetchAll = useCallback(async (signal?: AbortSignal): Promise<Data> => {
    const fallback = t(`${NS}.text_load_failed`, "This section could not be loaded.");
    const wrap = <T,>(result: ApiResult<{ data: T }>): Loadable<T> =>
      result.ok ? { status: "ready", data: result.body.data } : { status: "error", message: failureMessage(result, t, fallback) };
    const [capability, wellbeing, feed, recognitions] = await Promise.all([
      readJson<{ data: CapabilityView }>("/api/v1/social-feed?view=capability-index", signal),
      readJson<{ data: WellbeingView }>("/api/v1/social-feed?view=wellbeing", signal),
      wallEnabled ? readJson<{ data: FeedPost[] }>("/api/v1/social-feed?pageSize=20", signal) : Promise.resolve(null),
      readJson<{ data: Recognition[] }>("/api/v1/recognition-events?pageSize=20", signal),
    ]);
    const wall: Loadable<FeedPost[]> = feed ? wrap(feed) : { status: "error", message: t(`${NS}.text_wall_disabled`, "The social wall is not switched on for your organisation.") };
    return { capability: wrap(capability), wellbeing: wrap(wellbeing), feed: wall, recognitions: wrap(recognitions) };
  }, [t, wallEnabled]);

  useEffect(() => {
    const controller = new AbortController();
    fetchAll(controller.signal).then(setData).catch(() => undefined);
    return () => controller.abort();
  }, [fetchAll]);

  const refresh = useCallback(async () => setData(await fetchAll()), [fetchAll]);
  const onToast = (title: string, message: string, tone: "success" | "error") => showToast?.(title, message, tone);

  const tabs: Array<{ id: Tab; icon: typeof Sun; label: string }> = [
    { id: "capability", icon: Sparkles, label: t(`${NS}.ExperienceView_text_4`, "Capability index") },
    { id: "wellbeing", icon: Sun, label: t(`${NS}.ExperienceView_text_5`, "Wellbeing") },
    { id: "social", icon: MessageSquare, label: t(`${NS}.ExperienceView_text_6`, "Social wall") },
  ];

  return (
    <div className={styles.container}>
      <div className={styles.headerRow}>
        <div>
          <h2><NavPageTitle fallback={t(`${NS}.ExperienceView_text_1`, "Employee experience")} /></h2>
          <p>{t(`${NS}.ExperienceView_text_2`, "Growth, wellbeing and recognition in one place")}</p>
        </div>
      </div>
      <OverflowTabs className={styles.tabNav}>
        {tabs.map(({ id, icon: Icon, label }) => (
          <button key={id} type="button" role="tab" aria-selected={tab === id} className={`${styles.tabBtn} ${tab === id ? styles.activeTab : ""}`} onClick={() => setTab(id)}>
            <Icon size={16} aria-hidden="true" />{label}
          </button>
        ))}
      </OverflowTabs>
      <div role="tabpanel">
        {tab === "capability" && <ExperienceCapabilityTab state={data.capability} />}
        {tab === "wellbeing" && <ExperienceWellbeingTab state={data.wellbeing} onChanged={refresh} onToast={onToast} />}
        {tab === "social" && <ExperienceSocialTab feed={data.feed} recognitions={data.recognitions} onChanged={refresh} onToast={onToast} />}
      </div>
    </div>
  );
}
