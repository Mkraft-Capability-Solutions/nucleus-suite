"""Parse real execution evidence into normalized rows. Nothing here invents test cases or results.

Sources: Playwright JSON (reports/NUCLEUS_SUITE_results*.json), the Playwright test definitions themselves
(tests/**/*.spec.ts, tests/modules/ui-module.ts) for the designed-but-not-yet-executed inventory, Vitest JSON,
RBAC verification log, schema-parity log, UI failure log and the defect/fix log.
"""
from __future__ import annotations

import hashlib
import json
import os
import platform
import re
import subprocess
from collections import defaultdict
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[2]
REPORTS = ROOT / "reports"
LOGS = ROOT / "logs"
DOCS = ROOT / "docs"
ARTIFACTS = DOCS / "artifacts"
TESTS = ROOT / "tests"
VITEST = REPORTS / "NUCLEUS_SUITE_vitest.json"
RBAC_LOG = LOGS / "05_setup_rbac.log"
SCHEMA_LOG = LOGS / "03_schema_diff.log"
UI_FAIL_LOG = LOGS / "09_ui_failures.log"
FIX_LOG = LOGS / "fix_summary.log"
NEON_SCHEMA = ROOT / "db" / "neon_reference_schema.sql"
LOCAL_SCHEMA = ROOT / "db" / "local_merged_schema.sql"
NAV_CATALOG = ROOT / "src" / "config" / "ui" / "navigation.catalog.json"
UI_MODULE_TS = TESTS / "modules" / "ui-module.ts"
SUPPORT_TS = TESTS / "support" / "nucleus.ts"
COMPANIES_TS = ROOT / "scripts" / "nucleus" / "companies.ts"

# ---------------- Modules ----------------
MODULE_ORDER = [
    "RECRUITMENT", "CORE_HR", "ATTENDANCE_LEAVE", "PAYROLL_LOANS", "PERFORMANCE", "EXIT_OFFBOARDING",
    "BULK_OPS_AND_PRINTS", "DASHBOARDS", "WORKFORCE_OPS", "ANALYTICS_HELPDESK", "PLATFORM_COMPLIANCE",
]
# BULK_OPS_AND_PRINTS has no navigation screens, so it is not in ui-module.ts MODULES; its title is defined here.
_BULK_TITLE = "Bulk Operations & Prints"


def _module_titles() -> dict[str, str]:
    titles: dict[str, str] = {"BULK_OPS_AND_PRINTS": _BULK_TITLE}
    if UI_MODULE_TS.exists():
        block = UI_MODULE_TS.read_text().split("export const MODULES", 1)[-1].split("} as const", 1)[0]
        for key, title in re.findall(r"([A-Z_]+):\s*\"([^\"]+)\"", block):
            titles[key] = title
    return {k: titles.get(k, k.replace("_", " ").title()) for k in MODULE_ORDER}


MODULE_TITLES = _module_titles()


def _roles() -> list[str]:
    if SUPPORT_TS.exists():
        m = re.search(r"export const ROLES = \[([^\]]+)\]", SUPPORT_TS.read_text())
        if m:
            return re.findall(r"\"([A-Z]+)\"", m.group(1))
    return []


ROLES = _roles()


def module_of_screen(domain: str, item_id: str) -> str:
    """Python port of moduleOf() in tests/modules/ui-module.ts (same order, same patterns)."""
    i = item_id
    if re.search(r"clearance|resignation|exit|full_and_final|fnf", i):
        return "EXIT_OFFBOARDING"
    if re.search(r"talent_ats|requisition|referral|candidate|interview|offer", i):
        return "RECRUITMENT"
    if re.search(r"attendance|leave|check_in|gate_pass|overtime|shift|roster|comp_off|compensatory|holiday|timesheet|regulari", i):
        return "ATTENDANCE_LEAVE"
    if domain == "payroll_finance":
        return "PAYROLL_LOANS"
    if re.search(r"performance|learning|skills|succession|mobility|recognition", i):
        return "PERFORMANCE"
    if domain == "dashboard":
        return "DASHBOARDS"
    if domain == "workforce_ops":
        return "WORKFORCE_OPS"
    if domain == "analytics_ai":
        return "ANALYTICS_HELPDESK"
    if domain == "platform" or re.search(r"announcement", i):
        return "PLATFORM_COMPLIANCE"
    return "CORE_HR"


def screen_slug(domain: str, item_id: str) -> str:
    return re.sub(r"[^A-Z0-9]+", "_", f"{domain}-{item_id}".upper())


def nav_pages() -> list[dict[str, str]]:
    """Every navigation destination, in catalog order, with the module and slug the UI tests use."""
    if not NAV_CATALOG.exists():
        return []
    cat = json.loads(NAV_CATALOG.read_text())
    out = []
    for d in cat.get("domains", []):
        for g in d.get("groups", []):
            for it in g.get("items", []):
                out.append({
                    "domain": d["id"], "domain_label": d.get("label", d["id"]), "group": g.get("heading", ""),
                    "id": it["id"], "label": it.get("label", it["id"]), "desc": it.get("desc", ""),
                    "targetTab": it.get("targetTab", ""), "tag": it.get("tag", ""),
                    "module": module_of_screen(d["id"], it["id"]), "slug": screen_slug(d["id"], it["id"]),
                })
    return out


# Keyword routing for code paths, API paths and table names (order = priority; first match wins).
# The first ten groups are the user-directed mapping; the tokens in brackets are close synonyms found in this codebase.
_PATH_RULES: list[tuple[str, str]] = [
    ("ATTENDANCE_LEAVE", r"leaves?|attendance|punch(es)?|shifts?|rosters?|regularizations?|overtime|holidays?|timesheets?|gate-?pass(es)?|comp-?off"),
    ("PAYROLL_LOANS", r"payroll|loans?|fnf|advances?|compensation|salary|payslips?(?!.*pdf)|reimbursements?|tax|benefits"),
    ("RECRUITMENT", r"recruitment|candidates?|applications?|offers?|requisitions?|referrals?|interviews?|talent|ats"),
    ("PERFORMANCE", r"performance|learning|recognition|engagement|skills|succession|okrs?|reviews?"),
    ("EXIT_OFFBOARDING", r"offboarding|exits?|clearances?|resignations?|separations?"),
    ("BULK_OPS_AND_PRINTS", r"documents?|exports?|bulk-?imports?|imports?|letters?|pdf|prints?"),
    ("ANALYTICS_HELPDESK", r"ai|assistant|helpdesk|analytics|agents?|copilot|nucleus-ai"),
    ("PLATFORM_COMPLIANCE", r"platform(-admin)?|access|entitlements?|identity|compliance|statutory|integrations?|privacy|governance|audit|roles?|auth|tenants?|memberships?|users?|sessions?|outbox|transactional|idempotency(-keys)?|scheduled|webhooks?|api-clients?|notifications?|permissions?"),
    ("DASHBOARDS", r"cockpits?|dashboards?"),
    ("WORKFORCE_OPS", r"ops|workforce|projects?|assets?|travel|contractors?"),
]
_PATH_RES = [(mod, re.compile(rf"(?<![a-z0-9])({pat})(?![a-z0-9])")) for mod, pat in _PATH_RULES]


def _match(text: str) -> str | None:
    for mod, rx in _PATH_RES:
        if rx.search(text):
            return mod
    return None


def module_of_path(path: str) -> str:
    """Outermost path segment that names a domain wins (src/server/cockpits/payroll.test.ts → DASHBOARDS)."""
    segs = [s for s in path.lower().replace("_", "-").split("/") if s and s not in ("src", "server", "lib", "app", "api", "v1", "components", "modules", "services")]
    for seg in segs:
        mod = _match(seg)
        if mod:
            return mod
    return "CORE_HR"


# ---------------- Rows ----------------
@dataclass
class Row:
    source: str
    test_id: str
    module: str
    title: str
    type: str
    level: str
    preconditions: str
    steps: str
    test_data: str
    expected: str
    actual: str
    status: str
    role: str = ""
    screen: str = ""          # navigation item id (UI and seed tests)
    api_paths: list[str] = field(default_factory=list)
    defect: str = ""
    timestamp: str = ""
    duration_ms: float = 0.0
    screenshot: str = ""
    evidence: str = ""
    project: str = ""
    start: datetime | None = None
    end: datetime | None = None


@dataclass
class Evidence:
    rows: list[Row] = field(default_factory=list)
    used: list[str] = field(default_factory=list)
    missing: list[str] = field(default_factory=list)
    notes: list[str] = field(default_factory=list)
    not_executed: dict[str, int] = field(default_factory=dict)
    rbac: list[dict[str, str]] = field(default_factory=list)
    role_perm_counts: list[dict[str, str]] = field(default_factory=list)
    schema: list[tuple[str, int]] = field(default_factory=list)
    schema_details: list[str] = field(default_factory=list)
    defects: list[dict[str, str]] = field(default_factory=list)
    ui_failures: list[dict[str, str]] = field(default_factory=list)
    env: dict[str, str] = field(default_factory=dict)
    run_date: str = ""
    generated_at: str = ""

    def by_source(self) -> dict[str, list[Row]]:
        out: dict[str, list[Row]] = defaultdict(list)
        for r in self.rows:
            out[r.source].append(r)
        return out

    def by_module(self) -> dict[str, list[Row]]:
        out: dict[str, list[Row]] = {m: [] for m in MODULE_ORDER}
        for r in self.rows:
            out.setdefault(r.module, []).append(r)
        return out

    def window(self, rows: list[Row] | None = None) -> tuple[str, str]:
        rs = self.rows if rows is None else rows
        st = [r.start for r in rs if r.start and is_executed(r.status)]
        en = [r.end for r in rs if r.end and is_executed(r.status)] or st
        if not st:
            return ("n/a", "n/a")
        return (_iso(min(st)), _iso(max(en)))


def rel(p: Path | str) -> str:
    try:
        return str(Path(p).resolve().relative_to(ROOT))
    except ValueError:
        return str(p)


SEC_RE = re.compile(r"\b403\b|forbidden|unauthori[sz]ed|permission|rbac|cross-tenant|tenant isolation|idempotency-key|formula", re.I)
NEG_RE = re.compile(r"reject|refuse|deny|denied|invalid|cannot|\bnot\b|without|wrong|unknown|empty|\b4xx\b|error", re.I)
BND_RE = re.compile(r"boundary|limit|\bmax|\bmin|\bover\b|\bunder\b|just (over|under)|4\.5|row cap", re.I)


def classify(title: str) -> str:
    if SEC_RE.search(title):
        return "Security"
    if BND_RE.search(title):
        return "Boundary"
    if NEG_RE.search(title):
        return "Negative"
    return "Positive"


def is_pass(s: str) -> bool:
    return s.startswith("Pass")


def is_executed(s: str) -> bool:
    return s.startswith("Pass") or s == "Fail"


def _iso(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).isoformat(timespec="seconds")


def _sh(cmd: list[str]) -> str:
    try:
        return subprocess.run(cmd, cwd=ROOT, capture_output=True, text=True, timeout=30).stdout.strip()
    except (OSError, subprocess.SubprocessError):
        return ""


def fmt_ms(ms: float) -> str:
    if not ms:
        return ""
    return f"{ms / 1000:.2f} s" if ms >= 1000 else f"{ms:.0f} ms"


# ---------------- Playwright: designed inventory ----------------
_PAGES_BY_SLUG: dict[str, dict[str, str]] = {}


def pages_by_slug() -> dict[str, dict[str, str]]:
    if not _PAGES_BY_SLUG:
        for p in nav_pages():
            _PAGES_BY_SLUG[p["slug"]] = p
    return _PAGES_BY_SLUG


# Seed steps (tests/08_seed_via_app.spec.ts) → the navigation screen that owns the record each step creates.
SEED_SCREENS = {
    "NS-SEED-001": "requisitions", "NS-SEED-002": "candidate_application", "NS-SEED-003": "candidate_application",
    "NS-SEED-004": "offer_management", "NS-SEED-005": "joining_chain", "NS-SEED-006": "leave_requests",
    "NS-SEED-007": "check_in_out", "NS-SEED-008": "ops_timesheets", "NS-SEED-009": "announcement_management",
    "NS-SEED-010": "gate_passes", "NS-SEED-011": "helpdesk_ticket", "NS-SEED-012": "assignment_admin",
}
UI_TITLE_RE = re.compile(r"^NS-UI-([A-Z]+)-(" + "|".join(sorted(MODULE_ORDER, key=len, reverse=True)) + r")-([A-Z0-9_]+)\s")


def _spec_blocks(path: Path) -> list[tuple[str, str]]:
    """(title, body) for every literal test("NS-...") in a spec file."""
    text = path.read_text()
    starts = [(m.start(), m.group(1)) for m in re.finditer(r"test\(\s*[\"`](NS-[^\"`]+)[\"`]", text)]
    out = []
    for i, (pos, title) in enumerate(starts):
        end = starts[i + 1][0] if i + 1 < len(starts) else len(text)
        out.append((title, text[pos:end]))
    return out


def _api_paths(body: str) -> list[str]:
    paths = re.findall(r"[\"`](/api/v1/[^\"`?]+)", body)
    return sorted({re.sub(r"\$\{[^}]+\}", "{id}", p) for p in paths})


def defined_playwright() -> list[dict[str, Any]]:
    """Every Playwright test the suite defines, with its project. Titles built from templates are expanded the same way the spec does."""
    out: list[dict[str, Any]] = []
    auth = TESTS / "auth.setup.ts"
    if auth.exists() and "NS-AUTH-${role} sign in" in auth.read_text():
        out += [{"title": f"NS-AUTH-{r} sign in", "project": "setup", "file": "auth.setup.ts", "api": []} for r in ROLES]
    if auth.exists():
        out += [{"title": t, "project": "setup", "file": "auth.setup.ts", "api": []}
                for t in re.findall(r"setup\(\s*\"(NS-[^\"]+)\"", auth.read_text())]
    for page in nav_pages():
        for role in ROLES:
            out.append({"title": f"NS-UI-{role}-{page['module']}-{page['slug']} {page['label']}", "project": role.lower(),
                        "file": "modules/ui-module.ts", "api": []})
    seed = TESTS / "08_seed_via_app.spec.ts"
    if seed.exists():
        out += [{"title": t, "project": "hradmin", "file": seed.name, "api": _api_paths(b)} for t, b in _spec_blocks(seed)]
    blk = TESTS / "11_bulk_ops.spec.ts"
    if blk.exists():
        text = blk.read_text()
        out += [{"title": t, "project": "hradmin", "file": blk.name, "api": _api_paths(b)} for t, b in _spec_blocks(blk) if "${" not in t]
        types = re.findall(r"\{\s*id:\s*\"(\d+)\",\s*type:\s*\"([\w-]+)\"", text)
        for tid, typ in types:
            for suffix, desc in (("a", f"bulk-import {typ}: valid template file (dry run) is accepted per row"),
                                 ("b", f"bulk-import {typ}: invalid rows report row-level errors"),
                                 ("c", f"bulk-import {typ}: wrong headers are refused or rejected with a message")):
                if f"NS-BLK-${{id}}{suffix}" in text:
                    out.append({"title": f"NS-BLK-{tid}{suffix} {desc}", "project": "hradmin", "file": blk.name, "api": ["/api/v1/bulk-import"]})
        m = re.search(r"EXPORT_RESOURCES = \[([^\]]+)\]", text)
        s = re.search(r"let exportSeq = (\d+)", text)
        f = re.search(r"for \(const format of \[([^\]]+)\]", text)
        if m and s and f:
            seq = int(s.group(1))
            for res in re.findall(r"\"([\w-]+)\"", m.group(1)):
                for fmt in re.findall(r"\"(\w+)\"", f.group(1)):
                    out.append({"title": f"NS-BLK-{seq:03d} export job {res} as {fmt}: builds, has rows and neutralises formulas",
                                "project": "hradmin", "file": blk.name, "api": ["/api/v1/exports", "/api/v1/exports/{id}", "/api/v1/exports/{id}/build"]})
                    seq += 1
    return out


def _pw_meta(title: str, project: str) -> dict[str, str]:
    tid = title.split()[0] if title else "NS-UNKNOWN"
    m = UI_TITLE_RE.match(title + " ")
    if m:
        role, module, slug = m.groups()
        page = pages_by_slug().get(slug, {})
        return {"tid": tid, "module": module, "role": role, "screen": page.get("id", ""), "slug": slug, "kind": "ui"}
    if tid.startswith("NS-SEED"):
        scr = SEED_SCREENS.get(tid, "")
        page = next((p for p in nav_pages() if p["id"] == scr), None)
        return {"tid": tid, "module": page["module"] if page else "CORE_HR", "role": "HRADMIN", "screen": scr, "slug": "", "kind": "seed"}
    if tid.startswith("NS-BLK"):
        return {"tid": tid, "module": "BULK_OPS_AND_PRINTS", "role": "HRADMIN", "screen": "", "slug": "", "kind": "bulk"}
    if tid.startswith("NS-AUTH"):
        role = tid.split("-", 2)[-1]
        return {"tid": tid, "module": "PLATFORM_COMPLIANCE", "role": role if role in ROLES else "n/a (setup)", "screen": "",
                "slug": "", "kind": "auth" if role in ROLES else "other"}
    return {"tid": tid, "module": "CORE_HR", "role": project.upper(), "screen": "", "slug": "", "kind": "other"}


def _pw_text(meta: dict[str, str], title: str, file: str, project: str) -> tuple[str, str, str, str]:
    role = meta["role"]
    if meta["kind"] == "ui":
        page = pages_by_slug().get(meta["slug"], {})
        pre = f"auth.setup.ts signed in {role} (storageState reports/.auth/{role.lower()}.json, marker {role.lower()}.ok); app running at base URL"
        steps = (f"1. Open /workspace. 2. Seed sessionStorage nucleus_nav_state = {{activeDomain: {page.get('domain', '?')}, "
                 f"activeSubFeature: {page.get('id', '?')}, activeTab: {page.get('targetTab', '?')}}} and reload. "
                 "3. Wait until the screen's own /api/ calls settle (NUCLEUS_SETTLE_MS, default 15 s). "
                 "4. Assert: stays signed in (no /login redirect); no API 5xx; no pageerror / console error; no unresolved API call; "
                 "403s recorded as access expectation; no forbidden text (not connected to a database store, No record store, "
                 "Something went wrong, undefined, NaN). 5. Full-page screenshot.")
        expected = f"Screen '{page.get('label', meta['slug'])}' renders for {role} with zero recorded issues ({file})"
        data = f"Account NUCLEUS_USER_{role}_EMAIL (env, credentials not recorded) in its home tenant; demo tenants Nexora Technologies / Vardhan Precision Industries / Sahyog Facility Services"
    elif meta["kind"] == "seed":
        pre = "HRADMIN signed in; serial suite; earlier seed steps of the same run id provide employee/requisition/candidate ids"
        steps = f"Run '{title}' ({file}) through the app's real /api/v1 endpoints with Idempotency-Key and same-origin headers"
        expected = "Endpoint returns 200/201 with a record id (never 5xx); record logged in reports/.auth/08_seed_manifest.json"
        data = "HRADMIN tenant (NUCLEUS_USER_HRADMIN_EMAIL); every created row tagged with the run id NSRUN<timestamp>"
    elif meta["kind"] == "bulk":
        pre = "HRADMIN signed in; bulk/exports spec runs only in the hradmin project"
        steps = f"Run '{title}' ({file})"
        expected = title.split(" ", 1)[1] if " " in title else title
        data = "HRADMIN tenant; synthetic run-tagged CSV/JSON rows generated in the spec"
    elif meta["kind"] == "auth":
        pre = f"NUCLEUS_USER_{role}_EMAIL / _PASSWORD env vars provided (values never recorded)"
        steps = f"Sign in through the login screen as {role}; persist storageState"
        expected = "Sign-in succeeds and the workspace loads; marker file written"
        data = f"Account NUCLEUS_USER_{role}_EMAIL"
    else:
        pre, steps, expected, data = f"Project {project}", f"Run '{title}' ({file})", title, f"Project {project}"
    return pre, steps, expected, data


def _walk(suites: list[dict[str, Any]], acc: list[tuple[dict[str, Any], dict[str, Any]]]) -> None:
    for s in suites or []:
        for spec in s.get("specs", []):
            for t in spec.get("tests", []):
                acc.append((spec, t))
        _walk(s.get("suites", []), acc)


def load_playwright(ev: Evidence) -> None:
    files = sorted(REPORTS.glob("NUCLEUS_SUITE_results*.json"))
    best: dict[tuple[str, str], Row] = {}
    if not files:
        ev.missing.append("reports/NUCLEUS_SUITE_results*.json (Playwright) — not found")
    for f in files:
        try:
            data = json.loads(f.read_text())
        except (OSError, json.JSONDecodeError) as exc:
            ev.missing.append(f"{rel(f)} — unparseable ({type(exc).__name__}); Playwright evidence from this file excluded")
            continue
        pairs: list[tuple[dict[str, Any], dict[str, Any]]] = []
        _walk(data.get("suites", []), pairs)
        n_exec = n_noexec = 0
        for spec, t in pairs:
            title = spec.get("title", "")
            proj = t.get("projectName", "")
            meta = _pw_meta(title, proj)
            loc = f"{spec.get('file', '')}:{spec.get('line', '')}"
            pre, steps, expected, tdata = _pw_text(meta, title, loc, proj)
            results = t.get("results") or []
            start = None
            dur = 0.0
            shot = ""
            if not results:
                status, actual = "Not executed", "Not executed: listed in the run with zero results (setup dependency not run or run interrupted)"
                n_noexec += 1
            else:
                res = results[-1]
                st = res.get("status", "")
                if t.get("status") == "flaky":
                    status = "Pass (flaky)"
                elif st == "passed":
                    status = "Pass"
                elif st in ("failed", "timedOut", "interrupted"):
                    status = "Fail"
                else:
                    status = "Skipped"
                errs = [e.get("message", "") for e in res.get("errors") or []] or ([res["error"].get("message", "")] if res.get("error") else [])
                first = next((ln.strip() for e in errs for ln in re.sub(r"\x1b\[[0-9;]*m", "", e).splitlines() if ln.strip()), "")
                if status.startswith("Pass"):
                    acc = next((a.get("description", "") for a in (t.get("annotations") or []) + (res.get("annotations") or []) if a.get("type") == "access"), "")
                    actual = "As expected" + (f" (access: {acc})" if acc else "")
                elif status == "Fail":
                    actual = (f"{st}: " if st != "failed" else "") + (first[:400] or "Failed (no error message recorded)")
                else:
                    reason = "; ".join(a.get("description", "") or a.get("type", "") for a in (t.get("annotations") or []) + (res.get("annotations") or []) if a.get("type") == "skip")
                    actual = f"Skipped: {reason}" if reason else "Skipped (no reason annotated)"
                shot_abs = next((a.get("path", "") for a in res.get("attachments") or [] if a.get("contentType") == "image/png" and a.get("path")), "")
                if shot_abs:
                    shot = rel(shot_abs) + ("" if Path(shot_abs).exists() else " (file no longer on disk)")
                if res.get("startTime"):
                    start = datetime.fromisoformat(res["startTime"].replace("Z", "+00:00"))
                dur = float(res.get("duration") or 0)
                n_exec += 1
            row = Row(
                source="Playwright", test_id=meta["tid"], module=meta["module"], title=title, type=classify(title),
                level="E2E" if meta["kind"] in ("ui", "auth") else "API/E2E", preconditions=pre, steps=steps, test_data=tdata,
                expected=expected, actual=actual, status=status, role=meta["role"], screen=meta["screen"], project=proj,
                timestamp=_iso(start) if start else "", duration_ms=dur, screenshot=shot, evidence=rel(f),
                start=start, end=start + timedelta(milliseconds=dur) if start else None,
            )
            key = (title, proj)
            prev = best.get(key)
            if prev is None or (is_executed(row.status) and (not is_executed(prev.status) or (row.start and prev.start and row.start > prev.start))):
                best[key] = row
        ev.used.append(f"{rel(f)} ({n_exec} tests with results, {n_noexec} listed without results)")
        if n_noexec:
            ev.not_executed[rel(f)] = n_noexec
    # Designed tests that no results file lists are still real test cases: shown as Not executed.
    added = 0
    for d in defined_playwright():
        key = (d["title"], d["project"])
        if key in best:
            if d["api"]:
                best[key].api_paths = d["api"]
            continue
        meta = _pw_meta(d["title"], d["project"])
        pre, steps, expected, tdata = _pw_text(meta, d["title"], f"tests/{d['file']}", d["project"])
        best[key] = Row(
            source="Playwright", test_id=meta["tid"], module=meta["module"], title=d["title"], type=classify(d["title"]),
            level="E2E" if meta["kind"] in ("ui", "auth") else "API/E2E", preconditions=pre, steps=steps, test_data=tdata,
            expected=expected, actual="Not executed: defined in the suite, no execution result recorded yet", status="Not executed",
            role=meta["role"], screen=meta["screen"], project=d["project"], api_paths=d["api"], evidence=f"tests/{d['file']} (definition)",
        )
        added += 1
    for r in best.values():
        if not r.api_paths:
            r.api_paths = []
    ev.rows.extend(sorted(best.values(), key=lambda r: (MODULE_ORDER.index(r.module) if r.module in MODULE_ORDER else 99, r.test_id)))
    if added:
        ev.notes.append(f"{added} Playwright tests are defined in tests/ but have no result in any results file; listed as Not executed.")


# ---------------- Vitest ----------------
def load_vitest(ev: Evidence) -> None:
    if not VITEST.exists():
        ev.missing.append(f"{rel(VITEST)} (Vitest) — not found")
        return
    try:
        data = json.loads(VITEST.read_text())
    except (OSError, json.JSONDecodeError) as exc:
        ev.missing.append(f"{rel(VITEST)} — unparseable ({type(exc).__name__})")
        return
    n = 0
    for tr in data.get("testResults", []):
        fpath = rel(tr.get("name", ""))
        fstart = tr.get("startTime") or data.get("startTime")
        st_dt = datetime.fromtimestamp(fstart / 1000, tz=timezone.utc) if fstart else None
        en = tr.get("endTime")
        en_dt = datetime.fromtimestamp(en / 1000, tz=timezone.utc) if en else st_dt
        level = "Integration" if re.search(r"integration|\.int\.|/api/|route", fpath) else "Unit"
        module = module_of_path(fpath.removeprefix("src/"))
        for a in tr.get("assertionResults", []):
            full = a.get("fullName") or a.get("title", "")
            tid = "UT-" + hashlib.sha1(f"{fpath}::{full}".encode()).hexdigest()[:6].upper()
            s = a.get("status")
            status = {"passed": "Pass", "failed": "Fail"}.get(s or "", "Skipped")
            fm = a.get("failureMessages") or []
            first = next((ln.strip() for m in fm for ln in m.splitlines() if ln.strip()), "")
            actual = "As expected" if status == "Pass" else (first[:400] if status == "Fail" else f"Skipped (vitest status: {s})")
            ev.rows.append(Row(
                source="Vitest", test_id=tid, module=module, title=full, type=classify(full), level=level,
                preconditions="Node test runtime (vitest); dependencies mocked/isolated; no network, no remote DB",
                steps=f"vitest: {full} — {fpath}", test_data="Synthetic inline fixtures in the test file",
                expected=f"All assertions of '{a.get('title', '')}' hold", actual=actual, status=status, role="n/a (code level)",
                timestamp=_iso(st_dt) if st_dt else "", duration_ms=float(a.get("duration") or 0),
                evidence=fpath, start=st_dt, end=en_dt,
            ))
            n += 1
    ev.used.append(f"{rel(VITEST)} ({n} tests)")


# ---------------- RBAC ----------------
RBAC_RE = re.compile(r"^(\S+)\s+(\S+)\s+RBAC\s+(PASS|FAIL)\s+(\S+)\s+(\S+)\s+(\S+)\s+→\s+(\d+)\s*\(expected\s+(\w+)\)")
PERM_RE = re.compile(r"^(\S+)\s+(\S+)\s+role\s+([\w-]+):\s+(\w+),\s+(\d+)\s+permissions")


def company_names() -> dict[str, str]:
    if not COMPANIES_TS.exists():
        return {}
    return dict(re.findall(r'key:\s*"(\w+)",\s*slug:\s*"[^"]+",\s*name:\s*"([^"]+)"', COMPANIES_TS.read_text()))


def load_rbac(ev: Evidence) -> None:
    if not RBAC_LOG.exists():
        ev.missing.append(f"{rel(RBAC_LOG)} (RBAC) — not found")
        return
    names = company_names()
    counters: dict[str, int] = defaultdict(int)
    for line in RBAC_LOG.read_text().splitlines():
        pm = PERM_RE.match(line.strip())
        if pm:
            ev.role_perm_counts.append({"ts": pm.group(1), "company": pm.group(2), "role": pm.group(3), "state": pm.group(4), "permissions": pm.group(5)})
            continue
        m = RBAC_RE.match(line.strip())
        if not m:
            continue
        ts, company, verdict, role, method, endpoint, code, expect = m.groups()
        counters[company] += 1
        tid = f"NS-RBAC-{company}-{counters[company]:03d}"
        dt = datetime.fromisoformat(ts.replace("Z", "+00:00"))
        actual_access = "allow" if code.startswith("2") else "deny"
        status = "Pass" if verdict == "PASS" else "Fail"
        ev.rbac.append({"id": tid, "company": company, "role": role, "method": method, "endpoint": endpoint,
                        "expected": expect, "actual": f"{actual_access} ({code})", "status": status})
        title = f"{role} {method} {endpoint} expected {expect}"
        cname = names.get(company, company)
        ev.rows.append(Row(
            source="RBAC", test_id=tid, module="PLATFORM_COMPLIANCE", title=title,
            type="Security" if expect != "allow" else "Positive", level="Integration (API RBAC)",
            preconditions=f"Role {role} provisioned in tenant {cname} by scripts/05_setup_rbac.ts",
            steps=f"Call {method} {endpoint} with a session of a {role} member; compare HTTP status with the expected access",
            test_data=f"Tenant {cname} ({company}); demo member holding role {role}", expected=f"Access {expect} (2xx = allow, 403 = deny)",
            actual=f"HTTP {code} ({actual_access})", status=status, role=role, api_paths=[endpoint],
            timestamp=_iso(dt), evidence=rel(RBAC_LOG), start=dt, end=dt,
        ))
    ev.used.append(f"{rel(RBAC_LOG)} ({len(ev.rbac)} checks, {len(ev.role_perm_counts)} role permission records)")


# ---------------- Schema parity ----------------
def load_schema(ev: Evidence) -> None:
    if not SCHEMA_LOG.exists():
        ev.missing.append(f"{rel(SCHEMA_LOG)} (schema parity) — not found")
        return
    text = SCHEMA_LOG.read_text()
    ts = datetime.fromtimestamp(SCHEMA_LOG.stat().st_mtime, tz=timezone.utc)
    if "schemas match" in text.lower():
        ev.schema.append(("all", 0))
    else:
        sec = text.split("SUMMARY", 1)[1].split("DETAILS", 1)[0] if "SUMMARY" in text else ""
        for ln in sec.splitlines():
            m = re.match(r"\s*([\w:]+):\s*(\d+)", ln)
            if m:
                ev.schema.append((m.group(1), int(m.group(2))))
        if "DETAILS" in text:
            ev.schema_details = [ln.strip() for ln in text.split("DETAILS", 1)[1].splitlines() if ln.startswith("[")]
    for i, (cat, n) in enumerate(ev.schema, 1):
        ok = n == 0
        items = [d for d in ev.schema_details if d.lower().startswith(f"[{cat.split(':')[0]}]")]
        ev.rows.append(Row(
            source="Schema parity", test_id=f"NS-SCHEMA-{i:03d}", module="PLATFORM_COMPLIANCE",
            title=f"Schema parity category {cat}: Neon reference vs local merged schema", type="Positive", level="System",
            preconditions="db/neon_reference_schema.sql and db/local_merged_schema.sql present", steps="scripts/03_diff_schema.py compares both dumps",
            test_data=f"{rel(NEON_SCHEMA)} vs {rel(LOCAL_SCHEMA)}", expected="0 differences", role="n/a (system)",
            actual="0 differences" if ok else f"{n} differences ({cat})" + (f"; e.g. {items[0]}" if items else ""),
            status="Pass" if ok else "Fail", timestamp=_iso(ts), evidence=rel(SCHEMA_LOG), start=ts, end=ts,
        ))
    ev.used.append(f"{rel(SCHEMA_LOG)} ({len(ev.schema)} categories)")


# ---------------- UI failures & defects ----------------
def load_ui_failures(ev: Evidence) -> None:
    if not UI_FAIL_LOG.exists():
        ev.missing.append(f"{rel(UI_FAIL_LOG)} (UI failures) — not found")
        return
    for ln in UI_FAIL_LOG.read_text().splitlines():
        parts = [p.strip() for p in ln.split("|")]
        if len(parts) >= 6:
            ev.ui_failures.append({"ts": parts[0], "role": parts[1], "page": parts[2], "issue": parts[3], "api": parts[4], "expectation": parts[5]})
    ev.used.append(f"{rel(UI_FAIL_LOG)} ({len(ev.ui_failures)} entries)")


def ui_failures_for(ev: Evidence, r: Row) -> list[dict[str, str]]:
    m = UI_TITLE_RE.match(r.title + " ")
    if not m:
        return []
    return [f for f in ev.ui_failures if f["role"] == m.group(1) and f["page"].split(" ")[0] == m.group(3)]


DEF_RE = re.compile(r"^\s*(DEF-\d+)\s*\|\s*([^|]+?)\s*\|\s*([^|]*?)\s*\|\s*([^|]*?)\s*\|\s*([^|]*?)\s*$")


def load_defects(ev: Evidence) -> None:
    if not FIX_LOG.exists():
        ev.missing.append(f"{rel(FIX_LOG)} (defect/fix log) — not found")
        return
    for ln in FIX_LOG.read_text().splitlines():
        if ln.lstrip().startswith("#"):
            continue
        m = DEF_RE.match(ln)
        if m:
            ev.defects.append(dict(zip(["id", "test_id", "summary", "fix", "status"], m.groups())))
    ev.used.append(f"{rel(FIX_LOG)} ({len(ev.defects)} logged defects)")


def assign_defects(ev: Evidence) -> list[dict[str, str]]:
    """Link logged defects to rows; every failed row without a logged defect gets a deterministic candidate id."""
    by_test: dict[str, list[str]] = defaultdict(list)
    for d in ev.defects:
        by_test[d["test_id"]].append(d["id"])
    candidates: list[dict[str, str]] = []
    failed = sorted((r for r in ev.rows if r.status == "Fail"), key=lambda r: (r.source, r.test_id, r.project))
    for r in ev.rows:
        if r.test_id in by_test:
            r.defect = ", ".join(by_test[r.test_id])
    for r in failed:
        if r.defect:
            continue
        cid = "DC-" + hashlib.sha1(f"{r.source}|{r.test_id}|{r.project}".encode()).hexdigest()[:6].upper()
        r.defect = cid
        extra = "; ".join(f"{x['issue']} [{x['api']}]" for x in ui_failures_for(ev, r))
        candidates.append({"id": cid, "test_id": r.test_id, "module": r.module, "source": r.source, "role": r.role,
                           "title": r.title, "error": r.actual, "ui_log": extra, "screenshot": r.screenshot,
                           "timestamp": r.timestamp, "status": "Open (candidate, not triaged)"})
    return candidates


# ---------------- Environment ----------------
def _pkg_version(name: str) -> str:
    p = ROOT / "node_modules" / name / "package.json"
    try:
        return json.loads(p.read_text()).get("version", "n/a")
    except (OSError, json.JSONDecodeError):
        return "n/a"


def load_env(ev: Evidence) -> None:
    env: dict[str, str] = {}
    env["Base URL"] = os.environ.get("NUCLEUS_BASE_URL", "") or "http://localhost:9000 (default of NUCLEUS_BASE_URL in tests/support/nucleus.ts)"
    cfg = ROOT / "playwright.nucleus.config.ts"
    browser = "n/a"
    if cfg.exists():
        m = re.search(r'devices\["([^"]+)"\]', cfg.read_text())
        browser = m.group(1) if m else browser
    env["Browser"] = f"{browser} (Chromium via Playwright {_pkg_version('@playwright/test')}, config playwright.nucleus.config.ts, workers=1)"
    for label, path in (("Database (Neon reference dump)", NEON_SCHEMA), ("Database (local merged dump)", LOCAL_SCHEMA)):
        db = f"not recorded ({rel(path)} missing)"
        if path.exists():
            with path.open() as fh:
                head = "".join(next(fh, "") for _ in range(20))
            m = re.search(r"Dumped from database version (.+)", head)
            db = f"PostgreSQL {m.group(1).strip()}" if m else "PostgreSQL (version not in dump header)"
        env[label] = db
    env["Node.js"] = _sh(["node", "--version"]) or "n/a"
    env["Next.js"] = _pkg_version("next")
    env["Vitest"] = _pkg_version("vitest")
    env["Python (report generator)"] = platform.python_version()
    env["Host OS"] = f"{platform.system()} {platform.release()} ({platform.machine()})"
    env["Git branch"] = _sh(["git", "rev-parse", "--abbrev-ref", "HEAD"]) or "n/a"
    env["Git commit"] = _sh(["git", "rev-parse", "--short", "HEAD"]) or "n/a"
    env["Uncommitted changes"] = "yes" if _sh(["git", "status", "--porcelain"]) else "no"
    ev.env = env


def collect() -> Evidence:
    now = datetime.now(timezone.utc)
    ev = Evidence(run_date=now.strftime("%Y-%m-%d"), generated_at=_iso(now))
    load_playwright(ev)
    load_vitest(ev)
    load_rbac(ev)
    load_schema(ev)
    load_ui_failures(ev)
    load_defects(ev)
    load_env(ev)
    return ev


def counts(rows: list[Row]) -> dict[str, int]:
    return {
        "total": len(rows),
        "executed": sum(is_executed(r.status) for r in rows),
        "pass": sum(is_pass(r.status) for r in rows),
        "fail": sum(r.status == "Fail" for r in rows),
        "skipped": sum(r.status == "Skipped" for r in rows),
        "not_executed": sum(r.status == "Not executed" for r in rows),
    }
