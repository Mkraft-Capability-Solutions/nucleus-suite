"use client";

import { missingText } from "@/lib/display/missing";
import { useState } from "react";
import { Archive, ArchiveRestore, ListChecks, Pencil, Plus } from "lucide-react";
import { Badge, Button, EmptyState, ErrorState, IconButton, Panel, SkeletonRows } from "@/design/redesign/ui";
import { PagedRows } from "@/components/Common/usePagedRows";
import { userErrorMessage } from "@/lib/errors/user-message";
import { useLc, useNotify, useOwnerLabel } from "./shared";
import { updateTemplate, useTemplates, type Template } from "./data";
import { TemplateEditor } from "./TemplateEditor";
import styles from "./Lifecycle.module.css";

/** Onboarding checklists: the steps each new joiner goes through. */
export default function Templates({ canManage }: { canManage: boolean }) {
  const { tr } = useLc("templates");
  const ownerLabel = useOwnerLabel();
  const templates = useTemplates();
  const notify = useNotify();
  const [editing, setEditing] = useState<Template | "new" | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const rows = templates.data ?? [];

  async function toggle(template: Template) {
    const archived = template.attributes.status === "archived";
    setBusy(template.id);
    try {
      await updateTemplate(template.id, { status: archived ? "active" : "archived" });
      notify.success(archived ? tr("toast_restored") : tr("toast_archived"), template.attributes.name ?? "");
      void templates.mutate();
    } catch (cause) {
      notify.error(tr("toast_failed"), userErrorMessage(cause));
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className={styles.section}>
      {canManage && <div className={styles.toolbar}><span /><Button variant="primary" icon={Plus} onClick={() => setEditing("new")}>{tr("new")}</Button></div>}
      {templates.error ? <ErrorState message={userErrorMessage(templates.error)} onRetry={() => void templates.mutate()} />
        : !templates.data ? <Panel><SkeletonRows rows={4} columns={3} /></Panel>
          : rows.length === 0 ? <Panel><EmptyState icon={ListChecks} title={tr("empty_title")}>{tr("empty_body")}</EmptyState></Panel>
            : (
              <PagedRows<Template> rows={rows}>
                {(pageRows, pager) => (
                  <>
                    <div className={styles.templateGrid}>
                      {pageRows.map((template) => {
                        const tasks = template.attributes.tasks ?? [];
                        const archived = template.attributes.status === "archived";
                        const name = template.attributes.name ?? template.attributes.code ?? missingText();
                        return (
                          <Panel key={template.id} title={<span className={styles.inlineBadges}>{name}{archived && <Badge tone="neutral">{tr("archived")}</Badge>}</span>}
                            subtitle={tr("subtitle", { code: template.attributes.code ?? "", count: tasks.length })}
                            actions={canManage ? (
                              <>
                                <IconButton label={tr("edit", { name })} icon={Pencil} variant="ghost" onClick={() => setEditing(template)} />
                                <IconButton label={archived ? tr("restore") : tr("archive")} icon={archived ? ArchiveRestore : Archive} variant="ghost" loading={busy === template.id} onClick={() => void toggle(template)} />
                              </>
                            ) : undefined}>
                            <ol className={styles.stepList}>
                              {tasks.map((task, index) => (
                                <li key={`${task.key ?? task.code ?? index}`}>
                                  <span>{task.title}</span>
                                  <span className={styles.sub}>{ownerLabel(task.owner)}{task.required === false ? ` · ${tr("optional")}` : ""}</span>
                                </li>
                              ))}
                            </ol>
                          </Panel>
                        );
                      })}
                    </div>
                    {pager}
                  </>
                )}
              </PagedRows>
            )}
      {editing && <TemplateEditor template={editing === "new" ? null : editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); void templates.mutate(); }} />}
    </div>
  );
}
