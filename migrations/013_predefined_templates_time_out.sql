-- LAB-CF-05: the solver settings of the predefined templates (migration 012) get the time limit of the
-- semantic translator, 180 s, instead of 60 or 120 s: a model that needs more than a minute gets its answer,
-- and one that needs more than the limit gets the reason of the translator.
-- A saved version is never changed (migration 007): each template gets a new version, and the previous one
-- stays. Experiments already created from a template keep their settings. A database without these templates
-- (the copy of the development kit) is left as it is.

UPDATE __SCHEMA__.scenario s
SET solver_configs = (SELECT jsonb_object_agg(solver.key, solver.value || '{"timeOut": 180}')
                      FROM jsonb_each(s.solver_configs) AS solver)
WHERE s.experiment_id IN ('7e3a1000-0000-4000-8000-000000000001', '7e3a1000-0000-4000-8000-000000000002',
                          '7e3a1000-0000-4000-8000-000000000003', '7e3a1000-0000-4000-8000-000000000004',
                          '7e3a1000-0000-4000-8000-000000000005');

UPDATE __SCHEMA__.experiment
SET version = version + 1, updated_at = now()
WHERE id IN ('7e3a1000-0000-4000-8000-000000000001', '7e3a1000-0000-4000-8000-000000000002',
             '7e3a1000-0000-4000-8000-000000000003', '7e3a1000-0000-4000-8000-000000000004',
             '7e3a1000-0000-4000-8000-000000000005');

-- The new version is the previous one with the scenarios as they are now
INSERT INTO __SCHEMA__.experiment_version (experiment_id, version, user_id, config)
SELECT e.id, e.version, NULL, previous.config || jsonb_build_object(
  'scenarios', (SELECT jsonb_agg(
                  jsonb_build_object('id', s.id, 'name', s.name, 'modelIds', '[]'::jsonb, 'solverConfigs', s.solver_configs)
                  || CASE WHEN s.operational_context IS NULL THEN '{}'::jsonb
                          ELSE jsonb_build_object('operationalContext', s.operational_context) END
                  ORDER BY s.position)
                FROM __SCHEMA__.scenario s WHERE s.experiment_id = e.id))
FROM __SCHEMA__.experiment e
JOIN __SCHEMA__.experiment_version previous ON previous.experiment_id = e.id AND previous.version = e.version - 1
WHERE e.id IN ('7e3a1000-0000-4000-8000-000000000001', '7e3a1000-0000-4000-8000-000000000002',
               '7e3a1000-0000-4000-8000-000000000003', '7e3a1000-0000-4000-8000-000000000004',
               '7e3a1000-0000-4000-8000-000000000005');
