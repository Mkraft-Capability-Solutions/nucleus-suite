"""Builders for the QA artifact set in docs/artifacts/ (ISO/IEC/IEEE 29119-3 test documentation, defined-process level).

Every document carries document control, version history, traceability and a sign-off table. Content comes from
evidence.py (execution evidence) and requirements.py (codebase and docs discovery); nothing here invents results.
"""
from __future__ import annotations

import json
import re
from collections import defaultdict
from pathlib import Path
from typing import Any, Iterable, Sequence

from docx import Document
from docx.enum.section import WD_ORIENT
from docx.enum.table import WD_TABLE_ALIGNMENT
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Cm, Pt, RGBColor
from docx.table import Table, _Cell
from openpyxl import Workbook
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter
from openpyxl.worksheet.worksheet import Worksheet

from . import requirements as rq
from .evidence import (
    ARTIFACTS, FIX_LOG, MODULE_ORDER, MODULE_TITLES, ROLES, ROOT, Evidence, Row, company_names, counts, fmt_ms, is_executed,
    is_pass, rel,
)
from .requirements import Requirement

SIGNATORY = "Dhanraj Dadhich"
SIGN_ROLES = ["Author", "Owner", "QA Lead", "Architect", "Reviewer", "Approver"]
HISTORY = ARTIFACTS / "artifact_history.json"
FILL = {"pass": "E2F0D9", "fail": "F8CBAD", "warn": "FFF2CC", "skip": "EDEDED", "head": "1F3864"}


def status_kind(s: str) -> str:
    if s.startswith("Pass") or s == "MET":
        return "pass"
    if s.startswith("Fail") or s.startswith("NOT MET") or s.startswith("Open"):
        return "fail"
    if s.startswith("Skipped"):
        return "skip"
    if s in ("Not executed", "Not covered") or s.startswith("Not "):
        return "warn"
    return ""


# ---------------- version history ----------------
def history_entry(doc_file: str, change: str, ev: Evidence) -> list[dict[str, str]]:
    ARTIFACTS.mkdir(parents=True, exist_ok=True)
    try:
        data = json.loads(HISTORY.read_text()) if HISTORY.exists() else {}
    except (OSError, json.JSONDecodeError):
        data = {}
    hist: list[dict[str, str]] = data.get(doc_file, [])
    if hist:
        major, minor = hist[-1]["version"].split(".")
        ver = f"{major}.{int(minor) + 1}"
    else:
        ver = "1.0"
    hist.append({"version": ver, "date": ev.generated_at, "commit": ev.env.get("Git commit", "n/a"), "change": change})
    data[doc_file] = hist[-25:]
    HISTORY.write_text(json.dumps(data, indent=2) + "\n")
    return data[doc_file]


# ---------------- DOCX helpers ----------------
def _shade(cell: _Cell, hex_fill: str) -> None:
    tc_pr = cell._tc.get_or_add_tcPr()
    shd = OxmlElement("w:shd")
    shd.set(qn("w:val"), "clear")
    shd.set(qn("w:color"), "auto")
    shd.set(qn("w:fill"), hex_fill)
    tc_pr.append(shd)


def _repeat_header(row_tr: Any) -> None:
    tr_pr = row_tr.get_or_add_trPr()
    el = OxmlElement("w:tblHeader")
    el.set(qn("w:val"), "true")
    tr_pr.append(el)


def new_doc(landscape: bool = False, a3: bool = False) -> Document:
    doc = Document()
    sec = doc.sections[0]
    if landscape:
        sec.orientation = WD_ORIENT.LANDSCAPE
        w, h = (Cm(42.0), Cm(29.7)) if a3 else (Cm(29.7), Cm(21.0))
        sec.page_width, sec.page_height = w, h
    for side in ("left_margin", "right_margin", "top_margin", "bottom_margin"):
        setattr(sec, side, Cm(1.5))
    st = doc.styles["Normal"]
    st.font.name = "Calibri"
    st.font.size = Pt(9.5)
    return doc


def para(doc: Document, text: str, bold: bool = False, size: float | None = None, italic: bool = False) -> None:
    p = doc.add_paragraph()
    r = p.add_run(text)
    r.bold = bold
    r.italic = italic
    if size:
        r.font.size = Pt(size)


def bullets(doc: Document, items: Iterable[str]) -> None:
    for it in items:
        doc.add_paragraph(it, style="List Bullet")


def table(doc: Document, headers: Sequence[str], rows: Sequence[Sequence[object]], size: float = 8.0,
          status_cols: Sequence[int] = (), widths: Sequence[float] | None = None) -> Table:
    t = doc.add_table(rows=1 + len(rows), cols=len(headers))
    t.style = "Table Grid"
    t.alignment = WD_TABLE_ALIGNMENT.CENTER
    trs = t._tbl.tr_lst
    for ri, tr in enumerate(trs):
        vals = headers if ri == 0 else rows[ri - 1]
        for ci, tc in enumerate(tr.tc_lst):
            cell = _Cell(tc, t)
            txt = "" if vals[ci] is None else str(vals[ci])
            p = cell.paragraphs[0]
            run = p.add_run(txt)
            run.font.size = Pt(size)
            if ri == 0:
                run.bold = True
                run.font.color.rgb = RGBColor(0xFF, 0xFF, 0xFF)
                _shade(cell, FILL["head"])
            elif ci in status_cols:
                k = status_kind(txt)
                if k:
                    _shade(cell, FILL[k])
            if widths:
                cell.width = Cm(widths[ci])
        if ri == 0:
            _repeat_header(tr)
    doc.add_paragraph()
    return t


def control_block(doc: Document, doc_id: str, title: str, standard: str, ev: Evidence, hist: list[dict[str, str]], purpose: str) -> None:
    doc.add_heading(title, level=0)
    para(doc, f"Nucleus Suite HRMS · {doc_id} · version {hist[-1]['version']}", italic=True)
    doc.add_heading("Document control", level=1)
    rows = [
        ("Document ID", doc_id), ("Title", title), ("Version", hist[-1]["version"]),
        ("Status", "Generated from repository sources and execution evidence; pending signature"),
        ("Classification", "Internal"), ("Process standard", standard),
        ("Generated (UTC)", ev.generated_at), ("Generator", "scripts/07_generate_all_artifacts.py / scripts/12_populate_module_results.py"),
        ("Source branch / commit", f"{ev.env.get('Git branch', 'n/a')} / {ev.env.get('Git commit', 'n/a')} (uncommitted changes: {ev.env.get('Uncommitted changes', 'n/a')})"),
        ("Author / Owner", f"{SIGNATORY} / {SIGNATORY}"), ("Purpose", purpose),
    ]
    table(doc, ["Field", "Value"], rows, size=8.5, widths=[4.5, 20])
    doc.add_heading("Version history", level=1)
    table(doc, ["Version", "Date (UTC)", "Commit", "Change", "Author"], [(h["version"], h["date"], h["commit"], h["change"], SIGNATORY) for h in hist], size=8)


def signoff(doc: Document, ev: Evidence) -> None:
    doc.add_heading("Review and sign-off", level=1)
    table(doc, ["Role", "Name", "Date", "Signature"], [(r, SIGNATORY, ev.run_date, "______________________") for r in SIGN_ROLES], size=9, widths=[4, 6, 4, 8])


# ---------------- XLSX helpers ----------------
HEAD_FONT = Font(bold=True, color="FFFFFF")
HEAD_FILL = PatternFill("solid", fgColor=FILL["head"])


def sheet(ws: Worksheet, headers: Sequence[str], rows: Iterable[Sequence[object]], widths: Sequence[int] | None = None,
          status_cols: Sequence[int] = ()) -> None:
    ws.append(list(headers))
    for c in ws[1]:
        c.font, c.fill = HEAD_FONT, HEAD_FILL
        c.alignment = Alignment(wrap_text=True, vertical="top")
    fills = {k: PatternFill("solid", fgColor=v) for k, v in FILL.items()}
    for row in rows:
        ws.append(["" if v is None else v for v in row])
        r = ws.max_row
        for ci in status_cols:
            k = status_kind(str(ws.cell(r, ci + 1).value or ""))
            if k:
                ws.cell(r, ci + 1).fill = fills[k]
    for i, _ in enumerate(headers, 1):
        ws.column_dimensions[get_column_letter(i)].width = (widths[i - 1] if widths and i - 1 < len(widths) else 18)
    for row in ws.iter_rows(min_row=2):
        for c in row:
            c.alignment = Alignment(wrap_text=True, vertical="top")
    ws.freeze_panes = "A2"
    ws.auto_filter.ref = ws.dimensions


def control_sheet(wb: Workbook, doc_id: str, title: str, standard: str, ev: Evidence, hist: list[dict[str, str]], purpose: str) -> None:
    ws = wb.active
    ws.title = "Document Control"
    rows: list[list[object]] = [
        ["Document ID", doc_id], ["Title", title], ["Version", hist[-1]["version"]],
        ["Status", "Generated from repository sources and execution evidence; pending signature"], ["Classification", "Internal"],
        ["Process standard", standard], ["Generated (UTC)", ev.generated_at],
        ["Source branch / commit", f"{ev.env.get('Git branch', 'n/a')} / {ev.env.get('Git commit', 'n/a')}"], ["Purpose", purpose], [],
        ["Version history"], ["Version", "Date (UTC)", "Commit", "Change", "Author"],
        *[[h["version"], h["date"], h["commit"], h["change"], SIGNATORY] for h in hist], [],
        ["Review and sign-off"], ["Role", "Name", "Date", "Signature"],
        *[[r, SIGNATORY, ev.run_date, "______________________"] for r in SIGN_ROLES],
    ]
    for r in rows:
        ws.append(r)
    for i, w in enumerate([24, 60, 14, 50, 20], 1):
        ws.column_dimensions[get_column_letter(i)].width = w
    for row in ws.iter_rows():
        for c in row:
            c.alignment = Alignment(wrap_text=True, vertical="top")
            if c.value in ("Version history", "Review and sign-off", "Version", "Role") or (c.column == 1 and c.row <= 9):
                c.font = Font(bold=True)


# ---------------- shared computations ----------------
class Model:
    """Evidence + requirements + traceability, computed once and shared by every builder."""

    def __init__(self, ev: Evidence) -> None:
        self.ev = ev
        self.frs = rq.functional_requirements()
        self.nfrs = rq.nonfunctional_requirements()
        self.reqs = self.frs + self.nfrs
        self.test_reqs = rq.link(self.reqs, ev)
        from .evidence import assign_defects
        self.candidates = assign_defects(ev)
        self.by_module = ev.by_module()

    def req_ids(self, row: Row) -> str:
        ids = self.test_reqs.get(rq.row_key(row), [])
        return ", ".join(ids) if ids else f"Module-level ({row.module})"

    def req_coverage(self, reqs: list[Requirement]) -> dict[str, int]:
        out: dict[str, int] = defaultdict(int)
        for r in reqs:
            s = rq.coverage_status(r)
            out["Pass" if s.startswith("Pass") else s] += 1
        out["total"] = len(reqs)
        return out

    def open_defects(self) -> int:
        logged = sum(d["status"].lower() not in ("closed", "fixed", "verified", "resolved") for d in self.ev.defects)
        return logged + len(self.candidates)

    def criteria(self) -> list[tuple[str, str, str, str, str]]:
        ev = self.ev
        c = counts(ev.rows)
        src = ev.by_source()
        pw = counts(src.get("Playwright", []))
        rb = counts(src.get("RBAC", []))
        cov = self.req_coverage(self.frs)
        covered_exec = cov.get("Pass", 0) + cov.get("Fail", 0)
        pct = (100.0 * covered_exec / cov["total"]) if cov["total"] else 0.0
        rate = (100.0 * c["pass"] / c["executed"]) if c["executed"] else 0.0
        schema_diff = sum(n for _, n in ev.schema)
        def v(ok: bool) -> str:
            return "MET" if ok else "NOT MET"
        return [
            ("Entry", "Test basis baselined (SRS requirements discovered)", "> 0 requirements", f"{len(self.frs)} FR, {len(self.nfrs)} NFR", v(len(self.frs) > 0)),
            ("Entry", "Unit/integration evidence available (Vitest JSON)", "present and parseable", f"{len(src.get('Vitest', []))} test results", v(bool(src.get("Vitest")))),
            ("Entry", "E2E evidence available (Playwright JSON with results)", "≥ 1 executed test", f"{pw['executed']} executed of {pw['total']} defined", v(pw["executed"] > 0)),
            ("Entry", "RBAC setup verified (logs/05_setup_rbac.log)", "present", f"{rb['total']} checks", v(rb["total"] > 0)),
            ("Entry", "Environment recorded", "commit, Node, DB version known", f"commit {ev.env.get('Git commit')}, Node {ev.env.get('Node.js')}, {ev.env.get('Database (Neon reference dump)')}", v(ev.env.get("Git commit", "n/a") != "n/a")),
            ("Exit", "All designed tests executed", "0 not executed", f"{c['not_executed']} not executed, {c['skipped']} skipped of {c['total']}", v(c["not_executed"] == 0)),
            ("Exit", "No failed tests", "0 failed", f"{c['fail']} failed", v(c["fail"] == 0)),
            ("Exit", "Pass rate of executed tests", "100 %", f"{rate:.1f} % ({c['pass']} / {c['executed']})", v(c["executed"] > 0 and c["fail"] == 0)),
            ("Exit", "Functional requirement coverage by executed direct tests", "100 %", f"{pct:.1f} % ({covered_exec} / {cov['total']}); {cov.get('Not covered', 0)} not covered, {cov.get('Not executed', 0)} not executed", v(pct >= 100.0)),
            ("Exit", "RBAC checks pass", "100 %", f"{rb['pass']} / {rb['total']}", v(rb["total"] > 0 and rb["fail"] == 0)),
            ("Exit", "Schema parity Neon vs local", "0 differences", f"{schema_diff} differences" if ev.schema else "no evidence", v(bool(ev.schema) and schema_diff == 0)),
            ("Exit", "No open defects", "0 open", f"{self.open_defects()} open ({len(ev.defects)} logged, {len(self.candidates)} untriaged candidates)", v(self.open_defects() == 0)),
        ]


def module_summary_rows(rows: list[Row]) -> list[list[object]]:
    agg: dict[tuple[str, str], list[Row]] = defaultdict(list)
    for r in rows:
        agg[(r.source, r.level)].append(r)
    out: list[list[object]] = []
    for (s, lvl), rs in sorted(agg.items()):
        c = counts(rs)
        out.append([s, lvl, c["total"], c["executed"], c["pass"], c["fail"], c["skipped"], c["not_executed"]])
    c = counts(rows)
    out.append(["All", "", c["total"], c["executed"], c["pass"], c["fail"], c["skipped"], c["not_executed"]])
    return out


SUMMARY_HEAD = ["Source", "Level", "Defined/recorded", "Executed", "Pass", "Fail", "Skipped", "Not executed"]


# ---------------- 01 SRS ----------------
def build_srs(m: Model) -> Path:
    ev = m.ev
    out = ARTIFACTS / "NUCLEUS_SUITE_01_SRS_Requirement_Specification.docx"
    hist = history_entry(out.name, "Regenerated from navigation catalog, operational registry, assistant catalog, API routes, rules and docs", ev)
    doc = new_doc(landscape=True)
    control_block(doc, "NS-QA-SRS-01", "Software Requirements Specification", "ISO/IEC/IEEE 29148 requirements structure; test basis for ISO/IEC/IEEE 29119-3", ev, hist,
                  "States the functional and non-functional requirements of Nucleus Suite as implemented in the codebase, with stable IDs used by the traceability matrix and test cases.")
    doc.add_heading("1. Introduction", level=1)
    readme = ROOT / "docs" / "NEW_README.md"
    for ptxt in rq.md_paragraphs(rq.md_section(readme, "Purpose"))[:2]:
        para(doc, ptxt)
    para(doc, "Scope: every navigation screen (src/config/ui/navigation.catalog.json), every operational register form "
              "(src/config/ui/lib.operational-module-registry.json), every AI assistant action (src/lib/ai/nucleus-catalog.ts) and the "
              "bulk / import / export / document / print API capabilities (src/app/api/**/route.ts). Non-functional requirements come from the "
              "project rules .claude/rules/NEW_PERFORMANCE.md, NEW_SECURITY-PRIVACY.md, NEW_TENANCY-RLS.md and NEW_ACCESSIBILITY.md.")
    para(doc, "Requirement IDs: FR-<MODULE>-<NNN> (numbered per module in source order: screens, register forms, assistant actions, API capabilities) and NFR-<AREA>-<NN> (numbered per rule file in bullet order).")
    doc.add_heading("1.1 Modules", level=2)
    table(doc, ["Key", "Module", "Screens", "Register forms", "Assistant actions", "API capabilities", "Total FR"],
          [[k, MODULE_TITLES[k], *[sum(r.module == k and r.kind == kind for r in m.frs) for kind in ("Screen", "Register form", "Assistant action", "API capability")],
            sum(r.module == k for r in m.frs)] for k in MODULE_ORDER], size=8.5)
    doc.add_heading("2. Overall description", level=1)
    roadmap = ROOT / "docs" / "plans" / "NEW_00-MASTER-ROADMAP.md"
    para(doc, "Delivery phases (docs/plans/NEW_00-MASTER-ROADMAP.md › Phases at a glance):", bold=True)
    for tb in rq.md_tables(rq.md_section(roadmap, "2. Phases at a glance"))[:1]:
        table(doc, tb[0], [r + [""] * (len(tb[0]) - len(r)) for r in tb[1:]], size=7.5)
    para(doc, "Document structure of the key indexes (headings):", bold=True)
    for p in (readme, roadmap, ROOT / "docs" / "architecture" / "NEW_README.md"):
        para(doc, f"{rel(p)}: " + " · ".join(h.lstrip("# ") for h in rq.headings(p)), size=8.5)
    para(doc, "User roles exercised by the suite: " + ", ".join(ROLES) + ". Demo tenants: " + ", ".join(company_names().values()) + ".")
    doc.add_heading("3. Functional requirements", level=1)
    for k in MODULE_ORDER:
        rs = [r for r in m.frs if r.module == k]
        doc.add_heading(f"3.{MODULE_ORDER.index(k) + 1} {MODULE_TITLES[k]} ({k}) — {len(rs)} requirements", level=2)
        if not rs:
            para(doc, "No requirement discovered for this module in the scanned sources.")
            continue
        table(doc, ["ID", "Category", "Requirement", "Description", "Acceptance criteria", "Source"],
              [[r.id, r.kind, r.title, r.description, r.acceptance, r.source] for r in rs], size=7, widths=[3.2, 2.3, 4, 9, 6, 4.5])
    doc.add_heading("4. Non-functional requirements", level=1)
    table(doc, ["ID", "Area", "Requirement", "Source › section"], [[r.id, r.area, r.description, r.source] for r in m.nfrs], size=7.5, widths=[2.5, 3.5, 15, 6])
    doc.add_heading("5. Known non-conformances (open P0 security findings)", level=1)
    para(doc, "Recorded in .claude/rules/NEW_SECURITY-PRIVACY.md as open; the requirements above apply and these items are tracked as gaps, not as met.")
    bullets(doc, rq.known_nonconformances())
    doc.add_heading("6. Documentation baseline (docs/)", level=1)
    table(doc, ["Path", "Title", "Status", "Owner", "Purpose (first paragraph)"],
          [[d["path"], d["title"], d["status"], d["owner"], d["purpose"]] for d in rq.doc_index()], size=7, widths=[6, 4, 1.8, 3, 12])
    signoff(doc, ev)
    doc.save(out)
    return out


# ---------------- 02 HLD / LLD ----------------
def build_hld(m: Model) -> Path:
    ev = m.ev
    out = ARTIFACTS / "NUCLEUS_SUITE_02_HLD_LLD_Architecture_And_DB_Schema.docx"
    hist = history_entry(out.name, "Regenerated from docs/architecture, src/app/api route files and the schema dump", ev)
    doc = new_doc(landscape=True)
    control_block(doc, "NS-QA-ARC-02", "High-Level and Low-Level Design, API Catalog and Database Schema", "ISO/IEC/IEEE 42010 architecture description; test item description for ISO/IEC/IEEE 29119-3", ev, hist,
                  "Summarises the architecture documents, catalogues every implemented API route and the database schema (tables, RLS, foreign keys) that the tests exercise.")
    arch = ROOT / "docs" / "architecture" / "NEW_README.md"
    doc.add_heading("1. Architecture overview", level=1)
    for ptxt in rq.md_paragraphs(rq.md_section(arch, "Purpose"))[:2] + rq.md_paragraphs(rq.md_section(arch, "The system in one picture"))[:3]:
        para(doc, ptxt)
    for tb in rq.md_tables(rq.md_section(arch, "Guarantees and how they are checked")):
        para(doc, "Guarantees and automated controls (docs/architecture/NEW_README.md):", bold=True)
        table(doc, tb[0], tb[1:], size=8)
    docs = rq.doc_index()
    sections = [("2. High-level design", ("00-overview", "hld", "system", "security", "deployment")), ("3. Low-level design", ("lld", "database", "api", "guidelines")), ("4. Architecture decision records", ("adr",))]
    for head, folders in sections:
        doc.add_heading(head, level=1)
        rows = [d for d in docs if d["path"].startswith("docs/architecture/") and len(Path(d["path"]).parts) > 3 and Path(d["path"]).parts[2] in folders]
        table(doc, ["Document", "Title", "Status", "Last reviewed", "Summary"], [[d["path"].removeprefix("docs/architecture/"), d["title"], d["status"], d["last_reviewed"], d["purpose"]] for d in rows], size=7, widths=[6, 4.5, 1.8, 2.2, 12])
    doc.add_heading("5. API catalog (src/app/api/**/route.*)", level=1)
    apis = rq.api_catalog()
    para(doc, f"{len(apis)} route files; {sum(a['version'] == 'v1' for a in apis)} under /api/v1. Methods are the HTTP handlers each file exports. Module assignment uses the same path routing as the test evidence.")
    table(doc, ["Module", "Routes", "GET", "POST", "PUT", "PATCH", "DELETE"],
          [[k, sum(a["module"] == k for a in apis), *[sum(a["module"] == k and meth in a["methods"].split(", ") for a in apis) for meth in ("GET", "POST", "PUT", "PATCH", "DELETE")]] for k in MODULE_ORDER], size=8)
    table(doc, ["Module", "Path", "Methods", "File"], [[a["module"], a["path"], a["methods"], a["file"]] for a in apis], size=6.5, widths=[3.5, 10, 3, 10])
    doc.add_heading("6. Database schema", level=1)
    sc = rq.db_schema()
    tables: list[dict[str, object]] = list(sc["tables"]) if isinstance(sc["tables"], list) else []
    fks: list[dict[str, str]] = list(sc["fks"]) if isinstance(sc["fks"], list) else []
    para(doc, f"Source: {sc['source']} (PostgreSQL {sc.get('version', 'n/a')}). {len(tables)} tables, {len(fks)} foreign keys, "
              f"{sum(1 for t in tables if t['rls'])} tables with ROW LEVEL SECURITY enabled, {sum(1 for t in tables if t['force'])} with FORCE, "
              f"{sum(int(t['policies']) for t in tables)} policies.")
    table(doc, ["Module", "Tables", "Columns", "RLS enabled", "RLS forced", "Policies", "FKs out"],
          [[k, sum(t["module"] == k for t in tables), sum(int(t["columns"]) for t in tables if t["module"] == k), sum(1 for t in tables if t["module"] == k and t["rls"]),
            sum(1 for t in tables if t["module"] == k and t["force"]), sum(int(t["policies"]) for t in tables if t["module"] == k), sum(int(t["fk_out"]) for t in tables if t["module"] == k)] for k in MODULE_ORDER], size=8)
    doc.add_heading("6.1 Tables", level=2)
    table(doc, ["Module", "Table", "Columns", "Primary key", "FKs out", "FKs in", "RLS enabled", "RLS forced", "Policies"],
          [[t["module"], t["table"], t["columns"], t["pk"], t["fk_out"], t["fk_in"], "yes" if t["rls"] else "NO", "yes" if t["force"] else "NO", t["policies"]] for t in tables],
          size=6.5, status_cols=())
    doc.add_heading("6.2 Relationships (ERD in tabular form)", level=2)
    table(doc, ["From table", "Columns", "→ To table", "Referenced columns", "On delete", "Constraint"],
          [[f["from"], f["columns"], f["to"], f["to_columns"], f["on_delete"], f["name"]] for f in fks], size=6, widths=[5, 5, 5, 4, 2.2, 6])
    doc.add_heading("6.3 Schema parity (Neon reference vs local merged)", level=2)
    if ev.schema:
        table(doc, ["Category", "Differences"], [[c, n] for c, n in ev.schema], size=8)
        bullets(doc, ev.schema_details[:60])
    else:
        para(doc, "No schema parity evidence (logs/03_schema_diff.log missing).")
    signoff(doc, ev)
    doc.save(out)
    return out


# ---------------- 03 RTM ----------------
def build_rtm(m: Model) -> Path:
    ev = m.ev
    out = ARTIFACTS / "NUCLEUS_SUITE_03_Requirements_Traceability_Matrix.xlsx"
    hist = history_entry(out.name, "Traceability recomputed from requirements and current evidence", ev)
    wb = Workbook()
    control_sheet(wb, "NS-QA-RTM-03", "Requirements Traceability Matrix", "ISO/IEC/IEEE 29119-3 traceability", ev, hist,
                  "Bidirectional traceability: requirement → screen/API → direct test cases → execution result; test → requirement in the Test Index sheet.")
    ws = wb.create_sheet("RTM")
    rows = []
    for r in m.reqs:
        ex = [t for t in r.tests if is_executed(t.status)]
        defects = sorted({t.defect for t in r.tests if t.defect})
        rows.append([r.id, "Non-functional" if r.kind == "NFR" else "Functional", r.kind if r.kind != "NFR" else r.area, r.module, MODULE_TITLES.get(r.module, r.module),
                     r.title, (r.screen + (" | " if r.screen and r.api else "") + ", ".join(r.api)) or "—", r.source,
                     ", ".join(sorted({t.test_id for t in r.tests}))[:30000] or "—",
                     len(r.tests), len(ex), sum(is_pass(t.status) for t in ex), sum(t.status == "Fail" for t in ex),
                     sum(t.status == "Not executed" for t in r.tests), rq.coverage_status(r), rq.support_summary(r) if r.kind != "NFR" else "—", ", ".join(defects)])
    sheet(ws, ["Requirement ID", "Type", "Category", "Module", "Module name", "Requirement", "Screen / API", "Source", "Direct test case IDs", "Direct tests",
               "Executed", "Pass", "Fail", "Not executed", "Coverage status", "Module-level supporting evidence", "Defect IDs"], rows,
          widths=[24, 13, 16, 22, 26, 40, 30, 40, 60, 9, 9, 7, 7, 10, 22, 44, 18], status_cols=[14])
    ws2 = wb.create_sheet("Module Coverage")
    cov_rows = []
    for k in MODULE_ORDER:
        rs = [r for r in m.frs if r.module == k]
        cv = m.req_coverage(rs)
        c = counts(m.by_module.get(k, []))
        cov_rows.append([k, MODULE_TITLES[k], cv["total"], cv.get("Pass", 0), cv.get("Fail", 0), cv.get("Not executed", 0), cv.get("Not covered", 0),
                         c["total"], c["executed"], c["pass"], c["fail"], c["not_executed"]])
    cv = m.req_coverage(m.nfrs)
    cov_rows.append(["NFR", "Non-functional (all areas)", cv["total"], cv.get("Pass", 0), cv.get("Fail", 0), cv.get("Not executed", 0), cv.get("Not covered", 0), "", "", "", "", ""])
    sheet(ws2, ["Module", "Name", "Requirements", "Covered: Pass", "Covered: Fail", "Not executed", "Not covered", "Tests", "Executed", "Pass", "Fail", "Not executed (tests)"],
          cov_rows, widths=[24, 32, 13, 13, 13, 13, 13, 9, 9, 9, 9, 16])
    ws3 = wb.create_sheet("Test Index")
    sheet(ws3, ["Test ID", "Source", "Level", "Module", "Role / project", "Title", "Requirement IDs", "Status", "Execution timestamp", "Defect ID"],
          [[t.test_id, t.source, t.level, t.module, t.role or t.project, t.title, m.req_ids(t), t.status, t.timestamp, t.defect] for t in ev.rows],
          widths=[22, 13, 14, 22, 14, 60, 34, 14, 22, 12], status_cols=[7])
    wb.save(out)
    return out


# ---------------- 04 Master Test Plan ----------------
def build_test_plan(m: Model) -> Path:
    ev = m.ev
    out = ARTIFACTS / "NUCLEUS_SUITE_04_Master_Test_Plan_And_RBAC_Matrix.docx"
    hist = history_entry(out.name, "Plan regenerated; entry/exit criteria re-evaluated against current evidence", ev)
    doc = new_doc(landscape=True)
    control_block(doc, "NS-QA-MTP-04", "Master Test Plan and RBAC Matrix", "ISO/IEC/IEEE 29119-3 Test Plan", ev, hist,
                  "Defines scope, approach, environment, entry/exit criteria (evaluated against actual numbers), schedule, role-based access matrix and risks for the Nucleus Suite verification.")
    doc.add_heading("1. Context and scope", level=1)
    para(doc, f"Test items: Nucleus Suite web application (Next.js {ev.env.get('Next.js')}) and its /api routes on branch {ev.env.get('Git branch')} at commit {ev.env.get('Git commit')}. "
              f"Test basis: NS-QA-SRS-01 ({len(m.frs)} functional, {len(m.nfrs)} non-functional requirements) and NS-QA-ARC-02.")
    table(doc, ["Module", "Name", "Requirements", "Designed/recorded tests", "Playwright", "Vitest", "RBAC", "Other"],
          [[k, MODULE_TITLES[k], sum(r.module == k for r in m.frs), len(m.by_module.get(k, [])),
            *[sum(t.source == s for t in m.by_module.get(k, [])) for s in ("Playwright", "Vitest", "RBAC")],
            sum(t.source not in ("Playwright", "Vitest", "RBAC") for t in m.by_module.get(k, []))] for k in MODULE_ORDER], size=8)
    para(doc, "Out of scope for this cycle: load/performance measurement (no measurement evidence), accessibility audits with axe (not in the suite), services/api (Python service not present yet).")
    doc.add_heading("2. Test approach", level=1)
    table(doc, ["Level", "Tool / source", "What it verifies", "Test ID pattern"], [
        ["Unit / integration", "Vitest (npm test → reports/NUCLEUS_SUITE_vitest.json)", "Domain rules, services, libraries with mocked dependencies; no network", "UT-<hash of file::name>"],
        ["API RBAC (integration)", "scripts/05_setup_rbac.ts → logs/05_setup_rbac.log", "Each custom role gets allow/deny on representative endpoints in each demo tenant", "NS-RBAC-<company>-<NNN>"],
        ["E2E per module and role", "Playwright tests/modules/*.spec.ts (ui-module.ts)", "Every navigation screen opened as each of 8 roles: no 5xx, no page error, no stuck call, no error text; screenshot", "NS-UI-<ROLE>-<MODULE>-<SCREEN>"],
        ["E2E data feed", "Playwright tests/08_seed_via_app.spec.ts", "Records created through real endpoints with Idempotency-Key", "NS-SEED-<NNN>"],
        ["Bulk and prints", "Playwright tests/11_bulk_ops.spec.ts", "Bulk import (valid/invalid/headers/size limits), import preview/apply, export jobs, audit and GL exports", "NS-BLK-<NNN>"],
        ["System", "scripts/03_diff_schema.py → logs/03_schema_diff.log", "Local schema equals the Neon reference", "NS-SCHEMA-<NNN>"],
    ], size=8)
    para(doc, "Test types are derived from each test's title and expectation: Security (RBAC deny checks, 403, idempotency, formula injection), Boundary (limits, size caps), Negative (invalid input, rejection), otherwise Positive. Defects: every failed test becomes an open defect candidate (DC-<hash>) until triaged into logs/fix_summary.log as DEF-<NNN>.")
    doc.add_heading("3. Test environment", level=1)
    table(doc, ["Item", "Value"], list(ev.env.items()), size=8.5, widths=[6, 20])
    doc.add_heading("4. Entry and exit criteria (evaluated)", level=1)
    table(doc, ["Type", "Criterion", "Threshold", "Actual", "Verdict"], m.criteria(), size=8, status_cols=[4])
    doc.add_heading("5. Schedule (actual execution windows)", level=1)
    sched = []
    for s, rs in ev.by_source().items():
        a, b = ev.window(rs)
        c = counts(rs)
        sched.append([s, a, b, c["executed"], c["total"]])
    table(doc, ["Source", "First execution (UTC)", "Last execution (UTC)", "Executed", "Recorded/defined"], sched, size=8.5)
    doc.add_heading("6. RBAC matrix", level=1)
    para(doc, "6.1 Custom role definitions (scripts/nucleus/companies.ts CUSTOM_ROLES; permission patterns, % = wildcard)", bold=True)
    table(doc, ["Role code", "Name", "Includes", "Excludes"], custom_roles(), size=8)
    para(doc, "6.2 Provisioned roles and resolved permission counts (logs/05_setup_rbac.log)", bold=True)
    table(doc, ["Company", "Role", "State", "Permissions", "Logged at"], [[company_names().get(p["company"], p["company"]), p["role"], p["state"], p["permissions"], p["ts"]] for p in ev.role_perm_counts], size=8)
    para(doc, "6.3 Observed access matrix — role × endpoint (expected / actual per tenant)", bold=True)
    endpoints = sorted({f"{c['method']} {c['endpoint']}" for c in ev.rbac})
    roles = sorted({c["role"] for c in ev.rbac})
    cell: dict[tuple[str, str], list[str]] = defaultdict(list)
    for c in ev.rbac:
        cell[(c["role"], f"{c['method']} {c['endpoint']}")].append(f"{c['company']}: {c['expected']}/{c['actual'].split(' ')[0]}{'' if c['status'] == 'Pass' else ' FAIL'}")
    if endpoints:
        table(doc, ["Role", *endpoints], [[r, *["; ".join(cell.get((r, e), [])) or "not checked" for e in endpoints]] for r in roles], size=7)
    else:
        para(doc, "No RBAC checks in evidence.")
    para(doc, "6.4 UI role coverage — Playwright screen checks per role and module (executed / defined)", bold=True)
    ui = [t for t in ev.rows if t.source == "Playwright" and t.test_id.startswith("NS-UI-")]
    table(doc, ["Module", *ROLES], [[k, *[f"{sum(is_executed(t.status) for t in ui if t.module == k and t.role == r)}/{sum(1 for t in ui if t.module == k and t.role == r)}" for r in ROLES]] for k in MODULE_ORDER], size=7.5)
    doc.add_heading("7. Risks", level=1)
    risks = [["Evidence", "Playwright E2E not (fully) executed", "H", "H", "Re-run the module sweep; scripts/12_populate_module_results.py refreshes all documents"] if counts([t for t in ev.rows if t.source == "Playwright"])["not_executed"] else None,
             ["Evidence", f"Schema parity differences ({sum(n for _, n in ev.schema)})", "M", "H", "Apply db/migrations/0042_schema_parity.sql and re-run scripts/03_diff_schema.py"] if sum(n for _, n in ev.schema) else None,
             ["Evidence", f"Open P0 security findings ({len(rq.known_nonconformances())})", "Certain", "H", "Phase 0 plan (docs/plans/NEW_PHASE-0-BASELINE-AND-SECURITY.md)"] if rq.known_nonconformances() else None]
    rows = [r for r in risks if r]
    for tb in rq.md_tables(rq.md_section(ROOT / "docs" / "plans" / "NEW_00-MASTER-ROADMAP.md", "6. Risks"))[:1]:
        rows += [["Roadmap", *r[:4]] for r in tb[1:]]
    table(doc, ["Source", "Risk", "Likelihood", "Impact", "Mitigation"], rows, size=7.5)
    doc.add_heading("8. Deliverables", level=1)
    bullets(doc, [p.name for p in sorted(ARTIFACTS.glob("NUCLEUS_SUITE_*")) if not p.name.startswith("~")] or ["(generated in this run)"])
    signoff(doc, ev)
    doc.save(out)
    return out


def custom_roles() -> list[list[str]]:
    path = ROOT / "scripts" / "nucleus" / "companies.ts"
    if not path.exists():
        return []
    text = path.read_text().split("CUSTOM_ROLES", 1)[-1]
    out = []
    for code, name, inc, exc in re.findall(r'\{ code: "([\w-]+)", name: "([^"]+)", include: \[([^\]]*)\], exclude: \[([^\]]*)\] \}', text):
        out.append([code, name, ", ".join(re.findall(r'"([^"]+)"', inc)), ", ".join(re.findall(r'"([^"]+)"', exc)) or "—"])
    return out


# ---------------- 05..: test case documents ----------------
TC_HEAD = ["Test ID", "Requirement ID", "Type", "Role", "Preconditions", "Steps", "Test Data", "Expected Result", "Actual Result", "Status",
           "Execution Timestamp", "Duration", "Screenshot", "Defect ID"]


def tc_path(module: str) -> Path:
    return ARTIFACTS / f"NUCLEUS_SUITE_TC_{MODULE_ORDER.index(module) + 1:02d}_{module}.docx"


def build_tc(m: Model, module: str, change: str) -> Path:
    ev = m.ev
    out = tc_path(module)
    hist = history_entry(out.name, change, ev)
    rows = m.by_module.get(module, [])
    nn = MODULE_ORDER.index(module) + 1
    doc = new_doc(landscape=True, a3=True)
    control_block(doc, f"NS-QA-TC-{nn:02d}", f"Test Case Specification — {MODULE_TITLES[module]} ({module})", "ISO/IEC/IEEE 29119-3 Test Case Specification with execution record", ev, hist,
                  f"Lists every real test case of module {module} from the suite definitions and execution evidence, with its requirement, expectation and actual result.")
    doc.add_heading("1. Module summary", level=1)
    table(doc, SUMMARY_HEAD, module_summary_rows(rows), size=9)
    a, b = ev.window(rows)
    para(doc, f"Execution window: {a} → {b}. Evidence: " + "; ".join(ev.used) + (". Missing: " + "; ".join(ev.missing) if ev.missing else "."))
    doc.add_heading("2. Requirement coverage", level=1)
    reqs = [r for r in m.frs if r.module == module]
    if module == "PLATFORM_COMPLIANCE":
        reqs += m.nfrs
    table(doc, ["Requirement ID", "Category", "Requirement", "Direct tests", "Executed", "Pass", "Fail", "Coverage status"],
          [[r.id, r.kind if r.kind != "NFR" else r.area, r.title, len(r.tests), sum(is_executed(t.status) for t in r.tests), sum(is_pass(t.status) for t in r.tests),
            sum(t.status == "Fail" for t in r.tests), rq.coverage_status(r)] for r in reqs], size=8, status_cols=[7])
    sup = reqs[0].support if reqs else []
    if sup:
        para(doc, f"Module-level supporting evidence (not tied to a single requirement): {rq.support_summary(reqs[0])}.", italic=True)
    doc.add_heading("3. Test cases", level=1)
    para(doc, "Status values: Pass, Pass (flaky), Fail, Skipped (run but skipped by a guard), Not executed (defined or listed, no result). Screenshot paths are relative to the repository root. Credentials are never recorded; accounts are referenced by env var name.", size=8.5)
    table(doc, TC_HEAD, [tc_row(m, t) for t in rows], size=6.5, status_cols=[9], widths=[3.2, 3.2, 1.6, 1.8, 3.6, 7.5, 3.6, 4, 4.2, 1.6, 2.6, 1.4, 3.2, 1.6])
    signoff(doc, ev)
    doc.save(out)
    return out


def tc_row(m: Model, t: Row) -> list[object]:
    actual = t.actual
    extra = [f"{x['issue']} [{x['api']}]" for x in _ui_fail(m.ev, t)]
    if extra and t.status == "Fail":
        actual += " | logs/09_ui_failures.log: " + "; ".join(extra)[:300]
    return [t.test_id + (f" ({t.project})" if t.source == "Playwright" and not t.test_id.startswith("NS-UI") and t.project and t.project != "hradmin" else ""),
            m.req_ids(t), t.type, t.role, t.preconditions, t.steps, t.test_data, t.expected, actual, t.status, t.timestamp or "—",
            fmt_ms(t.duration_ms) or "—", t.screenshot or "—", t.defect or "—"]


def _ui_fail(ev: Evidence, t: Row) -> list[dict[str, str]]:
    from .evidence import ui_failures_for
    return ui_failures_for(ev, t) if t.source == "Playwright" else []


# ---------------- 05 Defect log ----------------
def build_defect_log(m: Model) -> Path:
    ev = m.ev
    out = ARTIFACTS / "NUCLEUS_SUITE_05_Defect_And_Fix_Log.xlsx"
    hist = history_entry(out.name, "Defect log rebuilt from logs/fix_summary.log and current failed tests", ev)
    wb = Workbook()
    control_sheet(wb, "NS-QA-DEF-05", "Defect and Fix Log", "ISO/IEC/IEEE 29119-3 Incident Report", ev, hist,
                  f"Logged defects ({rel(FIX_LOG)}) and every currently failed test as an open, untriaged defect candidate.")
    ws = wb.create_sheet("Logged Defects")
    by_id = {t.test_id: t for t in ev.rows}
    sheet(ws, ["Defect ID", "Test ID", "Module", "Summary", "Fix", "Status", "Current test status"],
          [[d["id"], d["test_id"], by_id[d["test_id"]].module if d["test_id"] in by_id else "—", d["summary"], d["fix"], d["status"],
            by_id[d["test_id"]].status if d["test_id"] in by_id else "test not in evidence"] for d in ev.defects],
          widths=[12, 30, 22, 50, 50, 14, 18], status_cols=[6])
    if not ev.defects:
        ws.append(["(none)", f"{rel(FIX_LOG)} contains no DEF entries"])
    ws2 = wb.create_sheet("Open Defect Candidates")
    sheet(ws2, ["Candidate ID", "Test ID", "Source", "Module", "Role", "Title", "Error (first line)", "UI failure log", "Screenshot", "Failed at (UTC)", "Status"],
          [[c["id"], c["test_id"], c["source"], c["module"], c["role"], c["title"], c["error"], c["ui_log"], c["screenshot"], c["timestamp"], c["status"]] for c in m.candidates],
          widths=[12, 28, 13, 22, 12, 50, 60, 40, 40, 22, 22], status_cols=[10])
    ws3 = wb.create_sheet("Summary")
    sheet(ws3, ["Module", "Logged defects", "Open logged", "Open candidates"],
          [[k, sum(1 for d in ev.defects if by_id.get(d["test_id"]) and by_id[d["test_id"]].module == k),
            sum(1 for d in ev.defects if by_id.get(d["test_id"]) and by_id[d["test_id"]].module == k and d["status"].lower() not in ("closed", "fixed", "verified", "resolved")),
            sum(1 for c in m.candidates if c["module"] == k)] for k in MODULE_ORDER], widths=[24, 16, 14, 16])
    wb.save(out)
    return out


# ---------------- 06 Final summary ----------------
def build_summary(m: Model) -> Path:
    ev = m.ev
    out = ARTIFACTS / "NUCLEUS_SUITE_06_Final_Test_Execution_Summary.docx"
    hist = history_entry(out.name, "Completion report regenerated from current evidence", ev)
    doc = new_doc(landscape=True)
    control_block(doc, "NS-QA-TSR-06", "Final Test Execution Summary", "ISO/IEC/IEEE 29119-3 Test Completion Report", ev, hist,
                  "Reports module-wise execution results, totals per test level, requirement coverage, exit-criteria verdict and open defects.")
    crit = m.criteria()
    exit_ok = all(c[4] == "MET" for c in crit if c[0] == "Exit")
    doc.add_heading("1. Verdict", level=1)
    para(doc, f"Exit criteria: {'MET — release recommendation: GO' if exit_ok else 'NOT MET — release recommendation: NO-GO'} "
              f"({sum(c[4] == 'MET' for c in crit if c[0] == 'Exit')} of {sum(c[0] == 'Exit' for c in crit)} exit criteria met).", bold=True)
    table(doc, ["Type", "Criterion", "Threshold", "Actual", "Verdict"], crit, size=8, status_cols=[4])
    doc.add_heading("2. Module-wise results", level=1)
    rows = []
    for k in MODULE_ORDER:
        c = counts(m.by_module.get(k, []))
        cv = m.req_coverage([r for r in m.frs if r.module == k])
        rows.append([f"{MODULE_ORDER.index(k) + 1:02d}", k, c["total"], c["executed"], c["pass"], c["fail"], c["skipped"], c["not_executed"],
                     f"{100.0 * c['pass'] / c['executed']:.1f} %" if c["executed"] else "n/a", f"{cv.get('Pass', 0) + cv.get('Fail', 0)}/{cv['total']}",
                     sum(1 for x in m.candidates if x["module"] == k)])
    c = counts(ev.rows)
    rows.append(["", "TOTAL", c["total"], c["executed"], c["pass"], c["fail"], c["skipped"], c["not_executed"],
                 f"{100.0 * c['pass'] / c['executed']:.1f} %" if c["executed"] else "n/a", "", len(m.candidates)])
    table(doc, ["#", "Module", "Tests", "Executed", "Pass", "Fail", "Skipped", "Not executed", "Pass rate", "FR covered (executed)", "Open defect candidates"], rows, size=8)
    doc.add_heading("3. Totals per test level", level=1)
    table(doc, SUMMARY_HEAD, module_summary_rows(ev.rows), size=8.5)
    doc.add_heading("4. Requirement coverage", level=1)
    for label, reqs in (("Functional", m.frs), ("Non-functional", m.nfrs)):
        cv = m.req_coverage(reqs)
        para(doc, f"{label}: {cv['total']} requirements — Pass {cv.get('Pass', 0)}, Fail {cv.get('Fail', 0)}, Not executed {cv.get('Not executed', 0)}, Not covered {cv.get('Not covered', 0)}.")
    doc.add_heading("5. Open defects", level=1)
    if m.candidates or ev.defects:
        table(doc, ["ID", "Test ID", "Module", "Error / summary", "Status"],
              [[d["id"], d["test_id"], "", d["summary"], d["status"]] for d in ev.defects] +
              [[x["id"], x["test_id"], x["module"], x["error"][:200], x["status"]] for x in m.candidates], size=7.5, status_cols=[4])
    else:
        para(doc, "No logged defects and no failed tests in the evidence.")
    doc.add_heading("6. Evidence used and missing", level=1)
    bullets(doc, [f"Used: {u}" for u in ev.used] + [f"Missing: {x}" for x in ev.missing] + [f"Note: {n}" for n in ev.notes])
    doc.add_heading("7. Execution environment", level=1)
    table(doc, ["Item", "Value"], list(ev.env.items()), size=8.5, widths=[6, 20])
    signoff(doc, ev)
    doc.save(out)
    return out
