#!/usr/bin/env python3
"""Step 3: compare the Neon reference schema with the locally merged schema.

Parses pg_dump --schema-only output into comparable objects (tables + columns, constraints,
indexes, functions, triggers, types, policies, views) and writes every discrepancy to
logs/03_schema_diff.log. Exit code 0 = schemas match, 1 = discrepancies found.

    python3 scripts/03_diff_schema.py [reference.sql] [local.sql]
"""
import re
import sys
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
REF = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / "db/neon_reference_schema.sql"
LOC = Path(sys.argv[2]) if len(sys.argv) > 2 else ROOT / "db/local_merged_schema.sql"
LOG = ROOT / "logs/03_schema_diff.log"


def statements(sql: str):
    sql = re.sub(r"^--.*$", "", sql, flags=re.M)
    sql = re.sub(r"^\\(un)?restrict .*$", "", sql, flags=re.M)
    buf, in_dollar = [], None
    for line in sql.splitlines():
        buf.append(line)
        for tag in re.findall(r"\$[A-Za-z_]*\$", line):
            in_dollar = None if in_dollar == tag else (in_dollar or tag)
        if not in_dollar and line.rstrip().endswith(";"):
            stmt = " ".join(" ".join(buf).split())
            if stmt:
                yield stmt
            buf = []


def norm(s: str) -> str:
    s = s.replace("public.", "")
    return re.sub(r"\s+", " ", s).strip().rstrip(";")


def parse(path: Path):
    objs = defaultdict(dict)
    for st in statements(path.read_text()):
        s = norm(st)
        if m := re.match(r"CREATE TABLE (\S+) \((.*)\)$", s):
            cols = {}
            for part in re.split(r",(?![^()]*\))", m.group(2)):
                part = part.strip()
                if part and not part.upper().startswith(("CONSTRAINT", "PRIMARY KEY", "UNIQUE", "CHECK", "FOREIGN KEY")):
                    name, _, rest = part.partition(" ")
                    cols[name.strip('"')] = rest
            objs["table"][m.group(1)] = cols
        elif m := re.match(r"ALTER TABLE (?:ONLY )?(\S+) ADD CONSTRAINT (\S+) (.*)$", s):
            objs["constraint"][f"{m.group(1)}.{m.group(2)}"] = m.group(3)
        elif m := re.match(r"CREATE (UNIQUE )?INDEX (\S+) ON (.*)$", s):
            objs["index"][m.group(2)] = (m.group(1) or "") + m.group(3)
        elif m := re.match(r"CREATE (?:OR REPLACE )?FUNCTION (\S+?)\((.*?)\) RETURNS", s):
            objs["function"][f"{m.group(1)}({m.group(2)})"] = s
        elif m := re.match(r"CREATE (?:CONSTRAINT )?TRIGGER (\S+) .* ON (\S+) ", s):
            objs["trigger"][f"{m.group(2)}.{m.group(1)}"] = s
        elif m := re.match(r"CREATE TYPE (\S+) AS (.*)$", s):
            objs["type"][m.group(1)] = m.group(2)
        elif m := re.match(r"CREATE POLICY (\S+) ON (\S+) (.*)$", s):
            objs["policy"][f"{m.group(2)}.{m.group(1)}"] = m.group(3)
        elif m := re.match(r"CREATE (?:MATERIALIZED )?VIEW (\S+) AS (.*)$", s):
            objs["view"][m.group(1)] = m.group(2)
        elif m := re.match(r"ALTER TABLE (\S+) ENABLE ROW LEVEL SECURITY", s):
            objs["rls"][m.group(1)] = "enabled"
        elif m := re.match(r"ALTER TABLE (\S+) FORCE ROW LEVEL SECURITY", s):
            objs["rls_force"][m.group(1)] = "forced"
        elif m := re.match(r"CREATE EXTENSION IF NOT EXISTS (\S+)", s):
            objs["extension"][m.group(1)] = "present"
    return objs


def main() -> int:
    ref, loc = parse(REF), parse(LOC)
    lines, counts = [], defaultdict(int)
    for kind in sorted(set(ref) | set(loc)):
        r, l = ref.get(kind, {}), loc.get(kind, {})
        for name in sorted(set(r) - set(l)):
            lines.append(f"[{kind}] ONLY IN NEON: {name}"); counts[f"{kind}:only_neon"] += 1
        for name in sorted(set(l) - set(r)):
            lines.append(f"[{kind}] ONLY IN LOCAL: {name}"); counts[f"{kind}:only_local"] += 1
        for name in sorted(set(r) & set(l)):
            if kind == "table":
                rc, lc = r[name], l[name]
                for c in sorted(set(rc) - set(lc)):
                    lines.append(f"[column] ONLY IN NEON: {name}.{c} {rc[c]}"); counts["column:only_neon"] += 1
                for c in sorted(set(lc) - set(rc)):
                    lines.append(f"[column] ONLY IN LOCAL: {name}.{c} {lc[c]}"); counts["column:only_local"] += 1
                for c in sorted(set(rc) & set(lc)):
                    if rc[c] != lc[c]:
                        lines.append(f"[column] DIFFERS: {name}.{c}\n    neon : {rc[c]}\n    local: {lc[c]}"); counts["column:differs"] += 1
            elif r[name] != l[name]:
                lines.append(f"[{kind}] DIFFERS: {name}"); counts[f"{kind}:differs"] += 1
    LOG.parent.mkdir(exist_ok=True)
    summary = "\n".join(f"{k}: {v}" for k, v in sorted(counts.items())) or "schemas match"
    LOG.write_text(f"reference: {REF}\nlocal: {LOC}\n\nSUMMARY\n{summary}\n\nDETAILS\n" + "\n".join(lines) + "\n")
    print(summary)
    return 0 if not lines else 1


if __name__ == "__main__":
    sys.exit(main())
