-- 0071: The SaaS platform's own company is "Nucleus HRMS Pvt. Ltd." (owner directive, 2026-11-29). Data-only and
-- idempotent: renames the display name of tenant `nucleus-suite` and the legal name of its legal entities that still
-- carry a former name. Slug and ids are unchanged; a database without that tenant is unaffected.
-- Reversal: set the names back with the same statements (former names: "Nucleus Suite Pvt. Ltd.",
-- "Nucleus HRMS Solution Pvt. Ltd.").

UPDATE public.tenants SET name = 'Nucleus HRMS Pvt. Ltd.'
  WHERE slug = 'nucleus-suite' AND name IN ('Nucleus Suite Pvt. Ltd.', 'Nucleus HRMS Solution Pvt. Ltd.');
--> statement-breakpoint
UPDATE public.tenants SET legal_name = 'Nucleus HRMS Pvt. Ltd.'
  WHERE slug = 'nucleus-suite' AND (legal_name IS NULL OR legal_name IN ('Nucleus Suite Pvt. Ltd.', 'Nucleus HRMS Solution Pvt. Ltd.'));
--> statement-breakpoint
UPDATE public.legal_entities le SET legal_name = 'Nucleus HRMS Pvt. Ltd.', updated_at = now()
  FROM public.tenants t
  WHERE t.id = le.tenant_id AND t.slug = 'nucleus-suite'
    AND le.legal_name IN ('Nucleus Suite Pvt. Ltd.', 'Nucleus HRMS Solution Pvt. Ltd.');
