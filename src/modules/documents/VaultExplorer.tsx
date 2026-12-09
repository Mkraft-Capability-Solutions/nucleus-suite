"use client";

import { useState, type DragEvent, type ReactNode } from "react";
import { Building2, ChevronDown, ChevronRight, Folder, FolderOpen, Search, UserRound } from "lucide-react";
import { Input, SkeletonRows, cx } from "@/design/redesign/ui";
import { searchExplorer, type Explorer, type Tally, type VaultScope } from "./vault-model";
import { useVaultText } from "./vault-i18n";
import styles from "./Documents.module.css";

/**
 * Company → department → person explorer. Counts and expiry dots come from the documents list.
 * People accept a dropped file (it opens the upload form for them); the Upload button is the
 * keyboard alternative. Below 1024px the explorer folds into a top sheet behind a selector button.
 */
export default function VaultExplorer({ explorer, scope, scopeLabel, onScope, canDrop, onDropFile }: {
  explorer: Explorer | null; scope: VaultScope; scopeLabel: string; onScope: (scope: VaultScope) => void;
  canDrop: boolean; onDropFile: (employeeId: string, file: File) => void;
}) {
  const { tx, number } = useVaultText();
  const [query, setQuery] = useState("");
  const [sheetOpen, setSheetOpen] = useState(false);
  const [folded, setFolded] = useState<Record<string, boolean>>({});
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const companies = explorer ? searchExplorer(explorer, query) : [];
  const searching = query.trim().length > 0;

  const choose = (next: VaultScope) => { onScope(next); setSheetOpen(false); };
  const isOpen = (key: string, active: boolean) => searching || (folded[key] === undefined ? active : !folded[key]);
  const toggle = (key: string, open: boolean) => setFolded((current) => ({ ...current, [key]: open }));

  const dots = (tally: Tally) => (
    <>
      {tally.expired > 0 && <span className={cx(styles.dot, styles.dotDanger)} title={tx("dot_expired", { count: tally.expired })}><span className={styles.srOnly}>{tx("dot_expired", { count: tally.expired })}</span></span>}
      {tally.expiring > 0 && <span className={cx(styles.dot, styles.dotWarning)} title={tx("dot_expiring", { count: tally.expiring })}><span className={styles.srOnly}>{tx("dot_expiring", { count: tally.expiring })}</span></span>}
    </>
  );
  const count = (value: number) => <span className={styles.treeCount} aria-label={tx("count_documents", { count: value })}>{number(value)}</span>;

  const row = (props: { current: boolean; icon: ReactNode; name: string; title?: string; tally: Tally; onClick: () => void; former?: boolean }) => (
    <button type="button" className={cx(styles.treeRow, props.former && styles.treeFormer)} aria-current={props.current ? "true" : undefined} onClick={props.onClick} title={props.title ?? props.name}>
      {props.icon}<span className={styles.treeName}>{props.name}</span>{dots(props.tally)}{count(props.tally.documents)}
    </button>
  );

  const dropHandlers = (employeeId: string) => canDrop ? {
    onDragOver: (event: DragEvent) => { if (event.dataTransfer.types.includes("Files")) { event.preventDefault(); setDropTarget(employeeId); } },
    onDragLeave: () => setDropTarget((current) => (current === employeeId ? null : current)),
    onDrop: (event: DragEvent) => { event.preventDefault(); setDropTarget(null); const file = event.dataTransfer.files?.[0]; if (file) onDropFile(employeeId, file); },
  } : {};

  return (
    <aside className={styles.explorer} aria-label={tx("explorer_label")}>
      <button type="button" className={styles.sheetToggle} aria-expanded={sheetOpen} aria-controls="vault-explorer-body" onClick={() => setSheetOpen((value) => !value)}>
        <FolderOpen size={16} aria-hidden="true" /><span className={styles.treeName}>{scopeLabel}</span>
        <ChevronDown size={16} aria-hidden="true" className={cx(styles.chevron, sheetOpen && styles.chevronFlip)} />
      </button>
      <div id="vault-explorer-body" className={cx(styles.explorerBody, sheetOpen && styles.explorerBodyOpen)}>
        <div className={styles.explorerSearch}>
          <Search aria-hidden="true" size={16} />
          <Input type="search" aria-label={tx("explorer_search")} placeholder={tx("explorer_search")} value={query} onChange={(event) => setQuery(event.target.value)} />
        </div>
        {!explorer ? <SkeletonRows rows={8} columns={1} /> : (
          <nav className={styles.tree} aria-label={tx("explorer_label")}>
            {row({ current: !scope.company && !scope.employee, icon: <FolderOpen size={16} aria-hidden="true" />, name: tx("all_companies"), tally: explorer.total, onClick: () => choose({}) })}
            {companies.length === 0 && <p className={styles.treeEmpty} role="status">{tx("explorer_no_match")}</p>}
            <ul className={styles.treeList}>
              {companies.map((company) => {
                const companyOpen = isOpen(company.id, scope.company === company.id);
                return (
                  <li key={company.id}>
                    <div className={styles.treeLine}>
                      <button type="button" className={styles.treeToggle} aria-expanded={companyOpen} aria-label={tx(companyOpen ? "fold" : "unfold", { name: company.name })} onClick={() => toggle(company.id, companyOpen)}>
                        <ChevronRight size={14} aria-hidden="true" className={cx(styles.chevron, companyOpen && styles.chevronOpen)} />
                      </button>
                      {row({ current: scope.company === company.id && !scope.department && !scope.employee, icon: <Building2 size={15} aria-hidden="true" className={styles.hueText1} />, name: company.name, tally: company, onClick: () => choose({ company: company.id }) })}
                    </div>
                    {companyOpen && (
                      <ul className={styles.treeList}>
                        {company.departments.map((group) => {
                          const groupOpen = isOpen(group.key, scope.company === company.id && scope.department === group.raw);
                          return (
                            <li key={group.key}>
                              <div className={styles.treeLine}>
                                <button type="button" className={styles.treeToggle} aria-expanded={groupOpen} aria-label={tx(groupOpen ? "fold" : "unfold", { name: group.name })} onClick={() => toggle(group.key, groupOpen)}>
                                  <ChevronRight size={14} aria-hidden="true" className={cx(styles.chevron, groupOpen && styles.chevronOpen)} />
                                </button>
                                {row({ current: scope.company === company.id && scope.department === group.raw && !scope.employee, icon: <Folder size={15} aria-hidden="true" className={styles.hueText4} />, name: group.name, title: group.code ? tx("department_title", { name: group.name, code: group.code }) : group.name, tally: group, onClick: () => choose({ company: company.id, department: group.raw }) })}
                              </div>
                              {groupOpen && (
                                <ul className={cx(styles.treeList, styles.treePeople)}>
                                  {group.persons.map((person) => (
                                    <li key={person.id} className={cx(dropTarget === person.id && styles.dropTarget)} {...dropHandlers(person.id)}>
                                      {row({ current: scope.employee === person.id, icon: <UserRound size={14} aria-hidden="true" className={styles.hueText3} />, name: person.name, title: `${person.name} · ${person.code}`, tally: person, former: person.former, onClick: () => choose({ company: company.id, department: group.raw, employee: person.id }) })}
                                    </li>
                                  ))}
                                </ul>
                              )}
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </li>
                );
              })}
            </ul>
          </nav>
        )}
      </div>
    </aside>
  );
}
