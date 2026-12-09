#!/usr/bin/env python3
"""Step 7: generate the full QA artifact set in docs/artifacts/ from the codebase, docs/ and real test evidence.

Outputs: 01 SRS, 02 HLD/LLD + API catalog + DB schema, 03 RTM, 04 Master Test Plan + RBAC matrix and one test-case
specification per module (TC_01..TC_11). Results already present in the evidence are shown; tests without a result are
"Not executed" and requirements without a test are "Not covered". Step 12 refreshes results and adds 05 and 06.
"""
from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from nucleus_report import artifacts as a
from nucleus_report.evidence import ARTIFACTS, MODULE_ORDER, collect, counts, rel


def main() -> None:
    ARTIFACTS.mkdir(parents=True, exist_ok=True)
    ev = collect()
    m = a.Model(ev)
    outs = [a.build_srs(m), a.build_hld(m), a.build_rtm(m)]
    outs += [a.build_tc(m, k, "Test cases generated from suite definitions and current evidence") for k in MODULE_ORDER]
    outs.append(a.build_test_plan(m))
    for o in outs:
        print(f"wrote {rel(o)}")
    for k in MODULE_ORDER:
        c = counts(m.by_module.get(k, []))
        print(f"{k:22} tests={c['total']:5} executed={c['executed']:5} pass={c['pass']:5} fail={c['fail']:4} not_executed={c['not_executed']:4}")
    for x in ev.missing:
        print(f"MISSING: {x}")
    for n in ev.notes:
        print(f"NOTE: {n}")


if __name__ == "__main__":
    main()
