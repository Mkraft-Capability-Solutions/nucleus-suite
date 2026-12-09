#!/usr/bin/env python3
"""Step 12: re-read all execution evidence and refresh results in every artifact.

Rewrites Actual Result / Status / Timestamp / Screenshot / Defect ID in each NUCLEUS_SUITE_TC_<NN>_<MODULE>.docx and the
RTM, re-evaluates the plan's entry/exit criteria, and (re)generates NUCLEUS_SUITE_05_Defect_And_Fix_Log.xlsx and
NUCLEUS_SUITE_06_Final_Test_Execution_Summary.docx. Uses the same builders as step 7, so the documents never drift apart.
Unparseable or missing evidence is reported as missing; it never stops the run.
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
    outs = [a.build_tc(m, k, "Execution results populated from current evidence") for k in MODULE_ORDER]
    outs += [a.build_rtm(m), a.build_defect_log(m), a.build_summary(m), a.build_test_plan(m)]
    for o in outs:
        print(f"wrote {rel(o)}")
    for k in MODULE_ORDER:
        c = counts(m.by_module.get(k, []))
        print(f"{k:22} tests={c['total']:5} executed={c['executed']:5} pass={c['pass']:5} fail={c['fail']:4} skipped={c['skipped']:3} not_executed={c['not_executed']:4}")
    print(f"open defect candidates: {len(m.candidates)}; logged defects: {len(ev.defects)}")
    for c in m.criteria():
        print(f"{c[0]:5} {c[4]:8} {c[1]} — {c[3]}")
    for x in ev.missing:
        print(f"MISSING: {x}")
    for n in ev.notes:
        print(f"NOTE: {n}")


if __name__ == "__main__":
    main()
