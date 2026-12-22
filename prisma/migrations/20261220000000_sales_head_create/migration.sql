-- The Sales Head can also take orders and log visits.
INSERT INTO "role_permissions" ("role_id", "module", "action")
  SELECT r.id, v.m, v.a FROM roles r JOIN (VALUES
    ('Sales Head','orders','create'),('Sales Head','visits','create'),('Sales Head','visits','edit')
  ) AS v(rn,m,a) ON r.name = v.rn
  ON CONFLICT DO NOTHING;
