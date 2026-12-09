"use client";

import type { CSSProperties, ReactNode } from "react";
import { Check, LayoutDashboard, LayoutTemplate, Plus, Search, Settings2, Trash2 } from "lucide-react";
import { FilledField } from "@/components/Common/FilledField";
import {
  CheckList, DialogBody, DialogButton, DialogFrame, DialogSection, EmptyState, FactList, KitDialog, Pill, Segmented, SummaryHeadline,
} from "@/components/ui/dialog-kit";
import { useT } from "@/hooks/useT";
import type { DashboardLayout, WidgetDefinition, WidgetInstance } from "@/lib/dashboard-layout";
import styles from "./PersonalDashboardDialogs.module.css";

const NS = "components.Dashboard.Personalization.PersonalDashboard";
/** Width and visible-item choices the widget grid supports (1–3 columns; 3, 5 or 8 rows). */
const WIDTHS = [1, 2, 3] as const;
const LIMITS = [3, 5, 8] as const;
const WIDTH_KEY: Record<(typeof WIDTHS)[number], [string, string]> = { 1: ["text_4af4c82aca", "One column"], 2: ["text_ff4a0135d7", "Two columns"], 3: ["text_d34008d28f", "Full width"] };
const LIMIT_KEY: Record<(typeof LIMITS)[number], [string, string]> = { 3: ["text_0e5653cfa2", "Up to 3"], 5: ["text_4a065ef157", "Up to 5"], 8: ["text_84895542d8", "Up to 8"] };
const widthKey = (size: number) => WIDTH_KEY[WIDTHS.find((w) => w === size) ?? 1];
const limitKey = (limit: number) => LIMIT_KEY[LIMITS.find((l) => l === limit) ?? 5];
const TITLE_MAX = 64;
const LAYOUT_NAME_MAX = 50;

/** Widget library (kit "viewer"): every permitted widget as a card, searchable, added to the draft layout in place. */
export function WidgetLibraryDialog({ open, onClose, subtitle, definitions, describe, draft, query, setQuery, onAdd, icon }: {
  open: boolean;
  subtitle: string;
  onClose: () => void;
  definitions: readonly WidgetDefinition[];
  describe: (widget: WidgetDefinition) => string;
  draft: DashboardLayout;
  query: string;
  setQuery: (value: string) => void;
  onAdd: (widget: WidgetDefinition) => void;
  icon: (widget: WidgetDefinition) => ReactNode;
}) {
  const { t } = useT();
  const needle = query.toLowerCase();
  const shown = definitions.filter((widget) => `${widget.title} ${describe(widget)}`.toLowerCase().includes(needle));
  const added = (widget: WidgetDefinition) => draft.widgets.some((instance) => instance.id === widget.id);
  const onLayout = definitions.filter(added).length;
  return (
    <KitDialog archetype="viewer" open={open} onClose={onClose} labelledBy="widget-library-title">
      <DialogFrame as="div" titleId="widget-library-title" icon={LayoutDashboard} hue={3}
        title={t(`${NS}.text_b4e58db359`, "Widget library")} subtitle={subtitle}
        headerExtra={<Pill hue={3}>{t(`${NS}.text_library_count`, "{added} of {total} on this layout", { added: onLayout, total: definitions.length })}</Pill>}
        onClose={onClose} closeLabel={t(`${NS}.text_close`, "Close")}
        status={{ tone: "idle", text: t(`${NS}.text_library_foot`, "Widgets are added to the draft “{name}”. Save the layout to keep them.", { name: draft.name }) }}
        actions={<DialogButton variant="primary" onClick={onClose}>{t(`${NS}.text_11a6767d56`, "Done")}</DialogButton>}>
        <DialogBody>
          <div className={styles.searchRow}>
            <FilledField autoFocus compact type="search" id="widget-library-search" className={styles.search} label={t(`${NS}.text_b82d286bbc`, "Find a widget")} value={query}
              onChange={(event) => setQuery(event.target.value)} endAdornment={<Search size={16} aria-hidden="true" />} />
            <p className={styles.count} role="status">{t(`${NS}.text_library_shown`, "{count, plural, one {# widget} other {# widgets}} shown", { count: shown.length })}</p>
          </div>
          {shown.length === 0
            ? <EmptyState icon={Search} title={t(`${NS}.text_c289e9e0d2`, "No permitted widgets match your search.")} />
            : (
              <ul className={styles.library}>
                {shown.map((widget) => {
                  const isAdded = added(widget);
                  return (
                    <li key={widget.id} className={styles.card} data-added={isAdded || undefined}>
                      <span className={styles.cardIcon} aria-hidden="true">{icon(widget)}</span>
                      <span className={styles.cardText}>
                        <span className={styles.cardTitle}>{widget.title}</span>
                        <span className={styles.cardBody}>{describe(widget)}</span>
                      </span>
                      {isAdded
                        ? <Pill tone="ok" icon={Check}>{t(`${NS}.text_6b02e0d363`, "Added")}</Pill>
                        : <DialogButton icon={Plus} onClick={() => onAdd(widget)} aria-label={t(`${NS}.text_4706000596`, "Add {value1}", { value1: widget.title })}>{t(`${NS}.text_add`, "Add")}</DialogButton>}
                    </li>
                  );
                })}
              </ul>
            )}
        </DialogBody>
      </DialogFrame>
    </KitDialog>
  );
}

/** Edit one widget's presentation (kit "form"): title, width and visible items, with a live preview of its place on the grid. */
export function WidgetSettingsDialog({ settings, setSettings, columns, onClose, onApply }: {
  settings: WidgetInstance | null;
  setSettings: (next: WidgetInstance) => void;
  columns: number;
  onClose: () => void;
  onApply: (next: WidgetInstance) => void;
}) {
  const { t } = useT();
  const titleMissing = settings ? !settings.title.trim() : true;
  const span = settings ? Math.min(settings.size, columns) : 1;
  return (
    <KitDialog archetype="form" open={Boolean(settings)} onClose={onClose} labelledBy="widget-settings-title">
      {settings && (
        <DialogFrame titleId="widget-settings-title" icon={Settings2} hue={3} title={t(`${NS}.text_359eba19f7`, "Edit component")} subtitle={settings.title || undefined}
          onClose={onClose} closeLabel={t(`${NS}.text_close`, "Close")}
          onSubmit={(event) => { event.preventDefault(); if (!titleMissing) onApply(settings); else document.getElementById("widget-settings-name")?.focus(); }}
          status={titleMissing ? { tone: "block", text: t(`${NS}.text_title_required`, "Enter a widget title to apply the changes.") } : { tone: "ready", text: t(`${NS}.text_settings_foot`, "Applies to the draft layout; the source data is unchanged.") }}
          actions={<><DialogButton onClick={onClose}>{t(`${NS}.text_19766ed6cc`, "Cancel")}</DialogButton><DialogButton type="submit" variant="primary" intent="success" disabled={titleMissing}>{t(`${NS}.text_85045ccc05`, "Apply changes")}</DialogButton></>}>
          <DialogBody asideLabel={t(`${NS}.text_preview`, "Preview")} aside={(
            <>
              <SummaryHeadline eyebrow={t(`${NS}.text_preview`, "Preview")} value={settings.title || t(`${NS}.text_untitled`, "Untitled widget")} />
              <div className={styles.preview} style={{ "--cols": columns } as CSSProperties} aria-hidden="true">
                <span className={styles.previewWidget} style={{ "--span": span, "--rows": settings.limit } as CSSProperties}>
                  {Array.from({ length: settings.limit }, (_, index) => <span key={index} className={styles.previewRow} />)}
                </span>
              </div>
              <FactList items={[
                { id: "width", label: t(`${NS}.text_de5c698b15`, "Widget width"), value: t(`${NS}.${widthKey(settings.size)[0]}`, widthKey(settings.size)[1]) },
                { id: "limit", label: t(`${NS}.text_22b699fdff`, "Visible items"), value: t(`${NS}.${limitKey(settings.limit)[0]}`, limitKey(settings.limit)[1]) },
                { id: "columns", label: t(`${NS}.text_53aade77cd`, "Columns"), value: String(columns) },
              ]} />
              <p className={styles.note}>{t(`${NS}.text_fe8a865203`, "Widgets stack on narrow screens. Editing presentation does not change the source data.")}</p>
            </>
          )}>
            <DialogSection id="widget-settings-title-head" step={1} done={!titleMissing} title={t(`${NS}.text_180fa5dbb1`, "Widget title")}>
              <FilledField autoFocus id="widget-settings-name" required label={t(`${NS}.text_180fa5dbb1`, "Widget title")} value={settings.title} maxLength={TITLE_MAX}
                error={titleMissing ? t(`${NS}.text_title_required`, "Enter a widget title to apply the changes.") : undefined}
                hint={t(`${NS}.text_count`, "{count}/{max}", { count: settings.title.length, max: TITLE_MAX })}
                onChange={(event) => setSettings({ ...settings, title: event.target.value })} />
            </DialogSection>
            <DialogSection id="widget-settings-width-head" step={2} done title={t(`${NS}.text_de5c698b15`, "Widget width")}>
              <Segmented name="widget-width" legend={t(`${NS}.text_de5c698b15`, "Widget width")} hideLegend value={String(settings.size) as "1" | "2" | "3"}
                options={WIDTHS.map((width) => ({ value: String(width) as "1" | "2" | "3", label: t(`${NS}.${WIDTH_KEY[width][0]}`, WIDTH_KEY[width][1]) }))}
                onChange={(value) => setSettings({ ...settings, size: Number(value) })} />
            </DialogSection>
            <DialogSection id="widget-settings-limit-head" step={3} done title={t(`${NS}.text_22b699fdff`, "Visible items")}>
              <Segmented name="widget-limit" legend={t(`${NS}.text_22b699fdff`, "Visible items")} hideLegend value={String(settings.limit) as "3" | "5" | "8"}
                options={LIMITS.map((limit) => ({ value: String(limit) as "3" | "5" | "8", label: t(`${NS}.${LIMIT_KEY[limit][0]}`, LIMIT_KEY[limit][1]) }))}
                onChange={(value) => setSettings({ ...settings, limit: Number(value) })} />
            </DialogSection>
          </DialogBody>
        </DialogFrame>
      )}
    </KitDialog>
  );
}

/** Delete the active saved layout (kit "confirm", danger). */
export function DeleteLayoutDialog({ open, name, busy, onClose, onConfirm }: { open: boolean; name: string; busy: boolean; onClose: () => void; onConfirm: () => void }) {
  const { t } = useT();
  return (
    <KitDialog archetype="confirm" open={open} onClose={onClose} labelledBy="delete-layout-title" busy={busy}>
      <DialogFrame as="div" titleId="delete-layout-title" icon={Trash2} tone="danger" title={t(`${NS}.text_2b3ac95cbc`, "Delete this saved layout?")}
        onClose={onClose} closeLabel={t(`${NS}.text_close`, "Close")} closeDisabled={busy}
        status={{ tone: busy ? "loading" : "warn", text: t(`${NS}.text_delete_foot`, "This cannot be undone.") }}
        actions={<><DialogButton onClick={onClose} disabled={busy}>{t(`${NS}.text_19766ed6cc`, "Cancel")}</DialogButton><DialogButton variant="primary" intent="danger" icon={Trash2} busy={busy} onClick={onConfirm}>{t(`${NS}.text_c823ef4e9e`, "Delete saved layout")}</DialogButton></>}>
        <DialogBody>
          <CheckList items={[
            { id: "removed", severity: "block", text: t(`${NS}.text_delete_removed`, "“{name}” is removed from this browser.", { name }) },
            { id: "kept", severity: "ok", text: t(`${NS}.text_delete_kept`, "Your other layouts and the source data are unchanged.") },
          ]} />
        </DialogBody>
      </DialogFrame>
    </KitDialog>
  );
}

/** Name a new personal layout started from the current one (kit "confirm" card: one field, no blank space). */
export function NewLayoutDialog({ open, name, setName, onClose, onCreate }: { open: boolean; name: string; setName: (value: string) => void; onClose: () => void; onCreate: () => void }) {
  const { t } = useT();
  const ready = Boolean(name.trim());
  return (
    <KitDialog archetype="confirm" open={open} onClose={onClose} labelledBy="new-layout-title">
      <DialogFrame titleId="new-layout-title" icon={LayoutTemplate} hue={3} title={t(`${NS}.text_9227859394`, "Create a personal layout")}
        onClose={onClose} closeLabel={t(`${NS}.text_close`, "Close")}
        onSubmit={(event) => { event.preventDefault(); if (ready) onCreate(); }}
        status={ready ? { tone: "ready", text: t(`${NS}.text_new_foot`, "Creates the draft “{name}” from the current layout.", { name: name.trim() }) } : { tone: "idle", text: t(`${NS}.text_new_idle`, "Name the layout to create its draft.") }}
        actions={<><DialogButton onClick={onClose}>{t(`${NS}.text_19766ed6cc`, "Cancel")}</DialogButton><DialogButton type="submit" variant="primary" intent="success" disabled={!ready}>{t(`${NS}.text_07d07af207`, "Create draft")}</DialogButton></>}>
        <DialogBody>
          <p className={styles.note}>{t(`${NS}.text_bd5423e688`, "Start from the current layout. Up to six layouts can be saved for this dashboard.")}</p>
          <FilledField autoFocus id="new-layout-name" required label={t(`${NS}.text_fce5b5ca0d`, "New layout name")} value={name} onChange={(event) => setName(event.target.value)} maxLength={LAYOUT_NAME_MAX}
            hint={t(`${NS}.text_count`, "{count}/{max}", { count: name.length, max: LAYOUT_NAME_MAX })} />
        </DialogBody>
      </DialogFrame>
    </KitDialog>
  );
}
