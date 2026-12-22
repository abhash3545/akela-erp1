-- Only the Accountant creates customers. Sales and outlet roles can view them (and sales people may order for and visit any customer).
DELETE FROM "role_permissions" rp USING roles r
  WHERE rp.role_id = r.id AND rp.module = 'customers' AND rp.action = 'create'
    AND r.name IN ('Sales Executive', 'Outlet Manager', 'Accounts Manager');
INSERT INTO "role_permissions" ("role_id", "module", "action")
  SELECT r.id, 'customers', a.action FROM roles r CROSS JOIN (VALUES ('view'), ('create'), ('edit')) AS a(action)
  WHERE r.name = 'Accountant'
  ON CONFLICT DO NOTHING;
