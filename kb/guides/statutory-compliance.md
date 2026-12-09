---
paths:
  - "services/api/app/modules/compliance*/**"
  - "src/server/compliance/**"
  - "src/server/exports/**"
  - "src/server/fnf/**"
  - "src/components/Workspace/ComplianceView.js"
---
# Statutory compliance (India first)


- Statutory rules are effective-dated and versioned by country/state; code reads the rule pack for the legal entity and date, never hardcoded rates.
- **Code on Wages:** Basic + DA ≥ 50 % of total remuneration; excess allowances are added back to wages for PF/ESI/gratuity bases (`INV-PAY-01`).
- **Factories Act registers:** Form 28 (muster roll, kept ≥ 3 years), Form 18 (accident notice, > 48 h absence, notify within the statutory window), Form 36 (inspection book), Form F (gratuity nomination, shares sum to 100 %). Field specs are in the LLD.
- **Gratuity:** 15/26 × last drawn basic × completed years; eligibility after 5 years of continuous service, waived on death or disablement. Computed in the payroll/F&F service only.
- Generated forms are reproducible from stored data for a given period (no manual edits to outputs); exports are audited and CSV exports neutralize formula injection.
- Legal interpretation is flagged for counsel; docs state engineering controls.
