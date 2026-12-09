"""Discover requirements, architecture facts, the API catalog and the DB schema from the codebase and docs/.

Everything returned here is read from a file in the repository; nothing is typed in by hand except the routing tables
that say which file feeds which section.
"""
from __future__ import annotations

import json
import re
from collections import defaultdict
from dataclasses import dataclass, field
from pathlib import Path

from .evidence import (
    DOCS, LOCAL_SCHEMA, MODULE_ORDER, NAV_CATALOG, NEON_SCHEMA, ROOT, Evidence, Row, is_executed, is_pass, module_of_path, nav_pages, rel,
)

REGISTRY = ROOT / "src" / "config" / "ui" / "lib.operational-module-registry.json"
AI_CATALOG = ROOT / "src" / "lib" / "ai" / "nucleus-catalog.ts"
API_ROOT = ROOT / "src" / "app" / "api"
RULES = ROOT / ".claude" / "rules"
NFR_SOURCES = [("PERF", "NEW_PERFORMANCE.md"), ("SEC", "NEW_SECURITY-PRIVACY.md"), ("TEN", "NEW_TENANCY-RLS.md"), ("A11Y", "NEW_ACCESSIBILITY.md")]
NFR_AREA_NAMES = {"PERF": "Performance", "SEC": "Security & privacy", "TEN": "Tenancy & row-level security", "A11Y": "Accessibility (WCAG 2.2 AA)"}
# NFR text fragment → regex over test titles that verifies it (only where a real test asserts exactly that property).
NFR_TEST_LINKS = {
    "formula injection": r"formula",
    "MIME and size limits": r"4\.5 MB",
}


@dataclass
class Requirement:
    id: str
    module: str
    kind: str          # Screen | Register form | Assistant action | API capability | NFR
    title: str
    description: str
    source: str
    acceptance: str
    screen: str = ""
    api: list[str] = field(default_factory=list)
    area: str = ""
    tests: list[Row] = field(default_factory=list)          # direct tests
    support: list[Row] = field(default_factory=list)        # module-level supporting tests


def clean_md(text: str) -> str:
    text = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", text)
    text = text.replace("**", "").replace("`", "")
    text = re.sub(r"(?<![\w*])\*([^*\n]+)\*(?![\w*])", r"\1", text)
    return re.sub(r"\s+", " ", text).strip()


# ---------------- API catalog ----------------
HTTP = ("GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS")


def api_path_of(route_file: Path) -> str:
    parts = route_file.relative_to(ROOT / "src" / "app").parent.parts
    segs = [re.sub(r"^\[\.{0,3}([^\]]+)\]$", "{id}", p) for p in parts if not (p.startswith("(") and p.endswith(")"))]
    return "/" + "/".join(segs)


def api_catalog() -> list[dict[str, str]]:
    out = []
    for f in sorted(API_ROOT.rglob("route.*")):
        if f.suffix not in (".ts", ".js", ".tsx", ".mjs"):
            continue
        text = f.read_text(errors="replace")
        methods = set(re.findall(r"export\s+(?:async\s+)?function\s+(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\b", text))
        methods |= set(re.findall(r"export\s+const\s+(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\b", text))
        for grp in re.findall(r"export\s*\{([^}]*)\}", text):
            for name in re.split(r"\s*,\s*", grp):
                alias = name.split(" as ")[-1].strip()
                if alias in HTTP:
                    methods.add(alias)
        path = api_path_of(f)
        out.append({"path": path, "methods": ", ".join(m for m in HTTP if m in methods) or "(none exported)",
                    "file": rel(f), "module": module_of_path(path), "version": "v1" if path.startswith("/api/v1/") else "unversioned"})
    return out


def norm_api(p: str) -> str:
    return re.sub(r"\{[^}]+\}|\[[^\]]+\]", "{id}", p.rstrip("/"))


# ---------------- DB schema ----------------
def db_schema(path: Path = NEON_SCHEMA) -> dict[str, object]:
    if not path.exists():
        path = LOCAL_SCHEMA
    if not path.exists():
        return {"source": "missing", "tables": [], "fks": []}
    text = path.read_text(errors="replace")
    tables: dict[str, dict[str, object]] = {}
    for m in re.finditer(r"^CREATE TABLE ([\w\"]+)\.([\w\"]+) \((.*?)^\);", text, re.S | re.M):
        schema, name, body = m.group(1), m.group(2).strip('"'), m.group(3)
        cols = [ln.strip() for ln in body.splitlines() if ln.strip() and not ln.strip().startswith("CONSTRAINT")]
        tables[f"{schema}.{name}"] = {"schema": schema, "name": name, "columns": len(cols), "rls": False, "force": False,
                                     "policies": 0, "pk": "", "module": module_of_path(name.replace("_", "-")) if schema == "public" else "PLATFORM_COMPLIANCE"}
    for m in re.finditer(r"ALTER TABLE (?:ONLY )?([\w\"]+\.[\w\"]+) (ENABLE|FORCE) ROW LEVEL SECURITY", text):
        t = tables.get(m.group(1).replace('"', ""))
        if t:
            t["rls" if m.group(2) == "ENABLE" else "force"] = True
    for m in re.finditer(r"CREATE POLICY \S+ ON ([\w\"]+\.[\w\"]+)", text):
        t = tables.get(m.group(1).replace('"', ""))
        if t:
            t["policies"] = int(str(t["policies"])) + 1
    for m in re.finditer(r"ALTER TABLE ONLY ([\w\"]+\.[\w\"]+)\s+ADD CONSTRAINT \S+ PRIMARY KEY \(([^)]+)\)", text):
        t = tables.get(m.group(1).replace('"', ""))
        if t:
            t["pk"] = m.group(2)
    fks = []
    for m in re.finditer(r"ALTER TABLE (?:ONLY )?([\w\"]+\.[\w\"]+)\s+ADD CONSTRAINT (\S+) FOREIGN KEY \(([^)]+)\) REFERENCES ([\w\"]+\.[\w\"]+)\(([^)]+)\)([^;]*);", text):
        on_del = re.search(r"ON DELETE (CASCADE|RESTRICT|SET NULL|SET DEFAULT|NO ACTION)", m.group(6))
        fks.append({"from": m.group(1), "name": m.group(2), "columns": m.group(3), "to": m.group(4), "to_columns": m.group(5),
                    "on_delete": on_del.group(1) if on_del else "NO ACTION"})
    fk_out: dict[str, int] = defaultdict(int)
    fk_in: dict[str, int] = defaultdict(int)
    for fk in fks:
        fk_out[fk["from"]] += 1
        fk_in[fk["to"]] += 1
    rows = []
    for key, t in sorted(tables.items(), key=lambda kv: (MODULE_ORDER.index(str(kv[1]["module"])), kv[0])):
        rows.append({**t, "table": key, "fk_out": fk_out[key], "fk_in": fk_in[key]})
    head = "".join(text.splitlines(True)[:12])
    ver = re.search(r"Dumped from database version (.+)", head)
    return {"source": rel(path), "version": ver.group(1).strip() if ver else "n/a", "tables": rows, "fks": fks}


# ---------------- Docs ----------------
def front_matter(path: Path) -> tuple[dict[str, str], str]:
    text = path.read_text(errors="replace")
    fm: dict[str, str] = {}
    body = text
    if text.startswith("---"):
        parts = text.split("---", 2)
        if len(parts) >= 3:
            for ln in parts[1].splitlines():
                if ":" in ln:
                    k, v = ln.split(":", 1)
                    fm[k.strip()] = v.strip()
            body = parts[2]
    return fm, body


def first_paragraph(body: str) -> str:
    """First prose paragraph after the H1 (skips headings, tables, quotes, lists and fenced blocks)."""
    after = body.split("\n# ", 1)[1].split("\n", 1)[-1] if "\n# " in "\n" + body else body
    fence = False
    para: list[str] = []
    for ln in after.splitlines():
        if ln.startswith("```"):
            fence = not fence
            continue
        if fence or re.match(r"^(#|\||>|\s*[-*] |\s*\d+\. )", ln):
            if para:
                break
            continue
        if ln.strip():
            para.append(ln.strip())
        elif para:
            break
    return clean_md(" ".join(para))


def doc_index() -> list[dict[str, str]]:
    out = []
    for f in sorted(DOCS.rglob("*.md")):
        if "artifacts" in f.parts:
            continue
        fm, body = front_matter(f)
        h1 = re.search(r"^# (.+)$", body, re.M)
        out.append({"path": rel(f), "folder": str(Path(rel(f)).parent), "title": fm.get("title") or (h1.group(1) if h1 else f.stem),
                    "status": fm.get("status", ""), "owner": fm.get("owner", ""), "last_reviewed": fm.get("last_reviewed", ""),
                    "purpose": first_paragraph(body)[:600]})
    return out


def headings(path: Path) -> list[str]:
    if not path.exists():
        return []
    out, fence = [], False
    for ln in path.read_text().splitlines():
        if ln.startswith("```"):
            fence = not fence
        elif not fence and re.match(r"^#{1,3} ", ln):
            out.append(clean_md(ln))
    return out


def md_section(path: Path, heading_prefix: str) -> str:
    if not path.exists():
        return ""
    text = path.read_text()
    m = re.search(rf"^##+ {re.escape(heading_prefix)}.*?$(.*?)(?=^## |\Z)", text, re.S | re.M)
    return m.group(1) if m else ""


def md_tables(section: str) -> list[list[list[str]]]:
    tables, cur = [], []
    for ln in section.splitlines():
        if ln.startswith("|"):
            cells = [clean_md(c) for c in ln.strip().strip("|").split("|")]
            if all(re.fullmatch(r":?-+:?", c.strip()) for c in cells if c.strip()):
                continue
            cur.append(cells)
        elif cur:
            tables.append(cur)
            cur = []
    if cur:
        tables.append(cur)
    return tables


def md_paragraphs(section: str) -> list[str]:
    out, fence = [], False
    for block in re.split(r"\n\s*\n", section):
        b = block.strip()
        if b.startswith("```") or fence:
            fence = b.startswith("```") and not b.endswith("```") if not fence else not b.endswith("```")
            continue
        if b and not b.startswith("|"):
            out.append(clean_md(b))
    return out


# ---------------- Requirements ----------------
def _parse_ai_actions() -> list[dict[str, object]]:
    if not AI_CATALOG.exists():
        return []
    text = AI_CATALOG.read_text()
    body = text.split("export const NUCLEUS_ACTIONS", 1)[-1].split("\n];", 1)[0]
    chunks = re.split(r"\n  \{\n", body)[1:]
    out = []
    for ch in chunks:
        def g(k: str, chunk: str = ch) -> str:
            m = re.search(rf"^    {k}: '([^']*)'", chunk, re.M)
            return m.group(1) if m else ""
        fields = re.findall(r"\{ name: '(\w+)', label: '([^']+)'[^}]*?(optional: true)?[^}]*\}", ch)
        flds = (["employeeId (Employee, required)"] if "EMPLOYEE_FIELD" in ch else []) + [f"{n} ({lab}{', optional' if 'optional: true' in ch.split(n, 1)[1].split('}', 1)[0] else ', required'})" for n, lab, _ in fields]
        out.append({"name": g("name"), "method": g("method"), "path": g("path"), "summary": g("summary"), "screen": g("screen"), "fields": flds})
    return [a for a in out if a["name"]]


def _registry() -> list[dict[str, object]]:
    if not REGISTRY.exists():
        return []
    return list(json.loads(REGISTRY.read_text()).get("modules", []))


def functional_requirements() -> list[Requirement]:
    reqs: list[Requirement] = []
    seq: dict[str, int] = defaultdict(int)
    pages = nav_pages()
    page_by_id = {p["id"]: p for p in pages}

    def nid(mod: str) -> str:
        seq[mod] += 1
        return f"FR-{mod}-{seq[mod]:03d}"

    def add(mod: str, kind: str, title: str, description: str, source: str, acceptance: str, screen: str = "", api: list[str] | None = None) -> None:
        reqs.append(Requirement(id="", module=mod, kind=kind, title=title, description=description, source=source,
                                acceptance=acceptance, screen=screen, api=api or []))

    for p in pages:
        add(p["module"], kind="Screen", title=f"{p['label']} screen",
            description=f"{p['desc'] or p['label']}. Menu: {p['domain_label']} › {p['group']}" + (f"; console tag {p['tag']}" if p["tag"] else "") + f"; opens tab '{p['targetTab']}'.",
            source=f"{rel(NAV_CATALOG)} › {p['domain']}/{p['id']}",
            acceptance="Opens from the navigation for each permitted role and renders with no API 5xx, no page error, no unresolved API call and no placeholder/error text; a role without access gets a handled 403 (no crash).",
            screen=p["id"])
    for f in _registry():
        page = page_by_id.get(str(f["id"]))
        mod = page["module"] if page else module_of_path(str(f.get("primary", "")))
        fields = "; ".join(f"{x['label']} [{x.get('type', 'text')}{', required' if x.get('required') else ''}]" for x in list(f.get("fields") or []))
        add(mod, kind="Register form", title=f"{f.get('title')} ({f.get('screenId')}, {f.get('formId', 'no form id')})",
            description=f"{f.get('description', '')} Fields: {fields or 'none'}. {f.get('stateLabel', 'State')}: {', '.join(list(f.get('states') or [])) or 'n/a'}. "
                        f"Actions: {', '.join(list(f.get('actions') or [])) or 'n/a'}. List columns: {', '.join(list(f.get('columns') or [])) or 'n/a'}.",
            source=f"{rel(REGISTRY)} › {f['id']} (server action {f.get('serverAction', 'n/a')})",
            acceptance="Required fields are enforced client- and server-side; the register lists records with the stated columns; each listed action changes the record state only through the allowed states.",
            screen=str(f["id"]))
    for a in _parse_ai_actions():
        add("ANALYTICS_HELPDESK", kind="Assistant action", title=f"Assistant action {a['name']}",
            description=f"{a['summary']} Drives {a['method']} {a['path']}; owning screen {a['screen']}. Fields collected: {'; '.join(list(a['fields']))}.",
            source=f"{rel(AI_CATALOG)} › NUCLEUS_ACTIONS.{a['name']}",
            acceptance="The assistant offers the action only to callers holding the backing operation's permission, validates every field format before showing a draft, and submits with an Idempotency-Key.",
            screen=str(a["screen"]), api=[str(a["path"])])
    by_group: dict[str, dict[str, object]] = {}
    for api in api_catalog():
        if api["module"] != "BULK_OPS_AND_PRINTS":
            continue
        by_group.setdefault(api["path"], api)
    for path, api in by_group.items():
        add("BULK_OPS_AND_PRINTS", kind="API capability", title=f"{api['methods']} {path}",
            description=f"Bulk, import/export, document or print capability served by {api['file']} ({api['methods']}).",
            source=str(api["file"]),
            acceptance="Valid input is processed per row/record; invalid input returns a clean 4xx with details (never 5xx); state-changing calls require an Idempotency-Key; exports neutralise CSV formula injection.",
            api=[norm_api(path)])
    for r in sorted(reqs, key=lambda r: MODULE_ORDER.index(r.module)):
        r.id = nid(r.module)
    return sorted(reqs, key=lambda r: (MODULE_ORDER.index(r.module), int(r.id.rsplit("-", 1)[1])))


def nonfunctional_requirements() -> list[Requirement]:
    out: list[Requirement] = []
    for area, fname in NFR_SOURCES:
        path = RULES / fname
        if not path.exists():
            continue
        _, body = front_matter(path)
        section = "General"
        n = 0
        for ln in body.splitlines():
            h = re.match(r"^##+ (.+)$", ln)
            if h:
                section = clean_md(h.group(1))
                continue
            b = re.match(r"^\s*(?:- |\d+\. )(.+)$", ln)
            if not b or section.lower().startswith("open p0"):
                continue
            n += 1
            text = clean_md(b.group(1))
            out.append(Requirement(id=f"NFR-{area}-{n:02d}", module="PLATFORM_COMPLIANCE", kind="NFR", area=NFR_AREA_NAMES[area],
                                   title=text[:120] + ("…" if len(text) > 120 else ""), description=text, source=f"{rel(path)} › {section}",
                                   acceptance="Verified by an automated control (test, lint or measurement) recorded in the evidence set."))
    return out


def known_nonconformances() -> list[str]:
    path = RULES / "NEW_SECURITY-PRIVACY.md"
    if not path.exists():
        return []
    return [clean_md(m) for m in re.findall(r"^\d+\. (.+)$", md_section(path, "Open P0 findings"), re.M)]


# ---------------- Traceability ----------------
def link(reqs: list[Requirement], ev: Evidence) -> dict[str, list[str]]:
    """Attach direct and module-level tests to every requirement; return test row key → requirement ids."""
    by_screen: dict[str, list[Requirement]] = defaultdict(list)
    by_api: dict[str, list[Requirement]] = defaultdict(list)
    for r in reqs:
        if r.screen:
            by_screen[r.screen].append(r)
        for a in r.api:
            by_api[norm_api(a)].append(r)
    test_reqs: dict[str, list[str]] = defaultdict(list)
    by_module_support: dict[str, list[Row]] = defaultdict(list)
    for row in ev.rows:
        key = row_key(row)
        hits: list[Requirement] = []
        if row.source == "Playwright":
            if row.screen and row.screen in by_screen:
                hits += [r for r in by_screen[row.screen] if r.kind in ("Screen", "Register form")]
            for a in row.api_paths:
                hits += by_api.get(norm_api(a), [])
        for r in reqs:
            if r.kind == "NFR":
                for frag, rx in NFR_TEST_LINKS.items():
                    if frag.lower() in r.description.lower() and re.search(rx, row.title):
                        hits.append(r)
        seen = set()
        for r in hits:
            if r.id in seen:
                continue
            seen.add(r.id)
            r.tests.append(row)
            test_reqs[key].append(r.id)
        if row.source in ("Vitest", "RBAC", "Schema parity") or not hits:
            by_module_support[row.module].append(row)
    for r in reqs:
        if r.kind != "NFR":
            r.support = by_module_support.get(r.module, [])
    return test_reqs


def row_key(row: Row) -> str:
    return f"{row.source}|{row.test_id}|{row.project}|{row.title}"


def coverage_status(r: Requirement) -> str:
    if not r.tests:
        return "Not covered"
    ex = [t for t in r.tests if is_executed(t.status)]
    if not ex:
        return "Not executed"
    if any(t.status == "Fail" for t in ex):
        return "Fail"
    if len(ex) < len(r.tests):
        return f"Pass (partial: {len(ex)} of {len(r.tests)} executed)"
    return "Pass"


def support_summary(r: Requirement) -> str:
    if not r.support:
        return "none"
    agg: dict[str, list[int]] = defaultdict(lambda: [0, 0, 0])
    for t in r.support:
        a = agg[t.source]
        a[0] += 1
        a[1] += is_pass(t.status)
        a[2] += t.status == "Fail"
    return " · ".join(f"{s} {v[0]} ({v[1]} pass, {v[2]} fail)" for s, v in sorted(agg.items()))
