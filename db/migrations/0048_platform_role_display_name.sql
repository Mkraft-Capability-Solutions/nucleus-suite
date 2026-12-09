-- Expand-only: the name shown for a platform role comes from the database, not from the UI.
ALTER TABLE platform.roles ADD COLUMN IF NOT EXISTS display_name text;
--> statement-breakpoint
UPDATE platform.roles SET display_name = 'Super admin' WHERE code = 'super_admin' AND display_name IS NULL;
