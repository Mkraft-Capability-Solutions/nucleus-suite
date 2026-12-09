---
paths:
  - "services/api/app/modules/performance/**"
  - "src/server/performance/**"
  - "src/components/Dashboard/Views/PerformanceTalent.js"
  - "src/components/Workspace/PerformanceView.js"
---
# Performance management and 9-box calibration


- OKRs cascade company → department/team → individual; individual KPI weights MUST total 100 %.
- 9-box grid: X = performance, Y = potential, each Low/Medium/High. Box labels come from locale files; box IDs are stable codes.
- Forced-distribution quotas (e.g. top band ~10–15 %, core ~70 %, bottom ~10–15 %) are **tenant configuration**, not constants. The calibration console (S6) flags variance beyond the configured tolerance.
- Ratings and calibration changes are audited; managers see only their scope; calibration results are confidential until released.
- Bias and distribution analytics run on aggregated data and respect the caller's data scope.
