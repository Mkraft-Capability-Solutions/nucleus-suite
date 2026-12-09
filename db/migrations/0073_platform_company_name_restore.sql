-- 0073: Reverts the data change of 0071 (owner correction 2026-11-29): tenant `nucleus-suite` keeps its original
-- names; "Nucleus HRMS Pvt. Ltd." is to be a new, separate company created through the company-creation path.
-- Restores the exact values read before 0071 ran: tenant name and tenant legal_name "Nucleus HRMS Solution Pvt. Ltd.",
-- legal entity legal_name "Nucleus Suite Pvt. Ltd.". Idempotent: only rows still carrying the 0071 value change.
-- Reversal: none needed (0071 and 0073 together are a no-op on names).

UPDATE public.tenants SET name = 'Nucleus HRMS Solution Pvt. Ltd.'
  WHERE slug = 'nucleus-suite' AND name = 'Nucleus HRMS Pvt. Ltd.';
--> statement-breakpoint
UPDATE public.tenants SET legal_name = 'Nucleus HRMS Solution Pvt. Ltd.'
  WHERE slug = 'nucleus-suite' AND legal_name = 'Nucleus HRMS Pvt. Ltd.';
--> statement-breakpoint
UPDATE public.legal_entities le SET legal_name = 'Nucleus Suite Pvt. Ltd.', updated_at = now()
  FROM public.tenants t
  WHERE t.id = le.tenant_id AND t.slug = 'nucleus-suite' AND le.legal_name = 'Nucleus HRMS Pvt. Ltd.';
