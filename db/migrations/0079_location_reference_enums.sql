-- 0079 Location reference data (FRM-PLT-02 Location / Work Site Master).
--
-- The location form's "Location type" and "State" lists were hardcoded in the client. They now come from the global
-- reference table system_enums (no tenant data), served by GET /api/v1/workspace/lookups/location-types and
-- /api/v1/workspace/lookups/states (tenantTx, tenant.manage — the permission createLocation enforces).
-- * LOCATION_TYPE: the PL_LOCATION_TYPE vocabulary of src/lib/picklists.ts (codes identical; keep both in step).
-- * IN_STATE: the 28 states and 8 union territories of India, keyed by ISO 3166-2:IN subdivision code (the code stored on
--   locations.attributes.state and accepted by createLocationSchema), same codes as STATE_CODES in
--   src/server/modules/org-scopes/entity-identifiers.ts.
-- Re-runnable: upsert by (category, code). Expand-only. Reverse: DELETE FROM system_enums WHERE category IN
-- ('LOCATION_TYPE', 'IN_STATE').
INSERT INTO system_enums (id, category, code, label, sort_order) VALUES
  ('location_type.head_office', 'LOCATION_TYPE', 'head_office', 'Head office', 1),
  ('location_type.corporate_office', 'LOCATION_TYPE', 'corporate_office', 'Corporate office', 2),
  ('location_type.plant', 'LOCATION_TYPE', 'plant', 'Plant', 3),
  ('location_type.factory', 'LOCATION_TYPE', 'factory', 'Factory', 4),
  ('location_type.warehouse', 'LOCATION_TYPE', 'warehouse', 'Warehouse', 5),
  ('location_type.depot', 'LOCATION_TYPE', 'depot', 'Depot', 6),
  ('location_type.branch', 'LOCATION_TYPE', 'branch', 'Branch', 7),
  ('location_type.site', 'LOCATION_TYPE', 'site', 'Site', 8),
  ('location_type.project_site', 'LOCATION_TYPE', 'project_site', 'Project site', 9),
  ('location_type.retail_outlet', 'LOCATION_TYPE', 'retail_outlet', 'Retail outlet', 10),
  ('location_type.remote', 'LOCATION_TYPE', 'remote', 'Remote', 11),
  ('in_state.AN', 'IN_STATE', 'AN', 'Andaman & Nicobar Islands', 1),
  ('in_state.AP', 'IN_STATE', 'AP', 'Andhra Pradesh', 2),
  ('in_state.AR', 'IN_STATE', 'AR', 'Arunachal Pradesh', 3),
  ('in_state.AS', 'IN_STATE', 'AS', 'Assam', 4),
  ('in_state.BR', 'IN_STATE', 'BR', 'Bihar', 5),
  ('in_state.CH', 'IN_STATE', 'CH', 'Chandigarh', 6),
  ('in_state.CT', 'IN_STATE', 'CT', 'Chhattisgarh', 7),
  ('in_state.DH', 'IN_STATE', 'DH', 'Dadra & Nagar Haveli and Daman & Diu', 8),
  ('in_state.DL', 'IN_STATE', 'DL', 'Delhi', 9),
  ('in_state.GA', 'IN_STATE', 'GA', 'Goa', 10),
  ('in_state.GJ', 'IN_STATE', 'GJ', 'Gujarat', 11),
  ('in_state.HR', 'IN_STATE', 'HR', 'Haryana', 12),
  ('in_state.HP', 'IN_STATE', 'HP', 'Himachal Pradesh', 13),
  ('in_state.JK', 'IN_STATE', 'JK', 'Jammu & Kashmir', 14),
  ('in_state.JH', 'IN_STATE', 'JH', 'Jharkhand', 15),
  ('in_state.KA', 'IN_STATE', 'KA', 'Karnataka', 16),
  ('in_state.KL', 'IN_STATE', 'KL', 'Kerala', 17),
  ('in_state.LA', 'IN_STATE', 'LA', 'Ladakh', 18),
  ('in_state.LD', 'IN_STATE', 'LD', 'Lakshadweep', 19),
  ('in_state.MP', 'IN_STATE', 'MP', 'Madhya Pradesh', 20),
  ('in_state.MH', 'IN_STATE', 'MH', 'Maharashtra', 21),
  ('in_state.MN', 'IN_STATE', 'MN', 'Manipur', 22),
  ('in_state.ML', 'IN_STATE', 'ML', 'Meghalaya', 23),
  ('in_state.MZ', 'IN_STATE', 'MZ', 'Mizoram', 24),
  ('in_state.NL', 'IN_STATE', 'NL', 'Nagaland', 25),
  ('in_state.OR', 'IN_STATE', 'OR', 'Odisha', 26),
  ('in_state.PY', 'IN_STATE', 'PY', 'Puducherry', 27),
  ('in_state.PB', 'IN_STATE', 'PB', 'Punjab', 28),
  ('in_state.RJ', 'IN_STATE', 'RJ', 'Rajasthan', 29),
  ('in_state.SK', 'IN_STATE', 'SK', 'Sikkim', 30),
  ('in_state.TN', 'IN_STATE', 'TN', 'Tamil Nadu', 31),
  ('in_state.TG', 'IN_STATE', 'TG', 'Telangana', 32),
  ('in_state.TR', 'IN_STATE', 'TR', 'Tripura', 33),
  ('in_state.UP', 'IN_STATE', 'UP', 'Uttar Pradesh', 34),
  ('in_state.UT', 'IN_STATE', 'UT', 'Uttarakhand', 35),
  ('in_state.WB', 'IN_STATE', 'WB', 'West Bengal', 36)
ON CONFLICT (category, code) DO UPDATE
  SET label = EXCLUDED.label, sort_order = EXCLUDED.sort_order, is_active = true, updated_at = now();
