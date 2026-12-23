-- QA Pilotage V2 (t_8e6ef88a) — décalage horaire de la fixture isolée sokar_lotc_fixture
-- But : la recette démarre ~20:55 Paris le 21/12 ; les créneaux du seed Lot C (17:30–19:30 UTC)
-- sont alors passés et déclenchent « Réservation en retard » à la place de la demande manuelle.
-- Les 7 réservations fixture sont replacées entre 20:35 et 20:55 UTC (21:35–21:55 Paris),
-- dans le service 18:15–22:15. Aucune donnée réelle ; seed Lot C non modifié.
UPDATE reservations AS r
SET starts_at = v.starts_at,
    ends_at = v.ends_at,
    reserved_at = v.starts_at
FROM (VALUES
  ('d0000000-0000-4000-8000-000000000001'::uuid, '2026-12-21 20:35:00'::timestamptz, '2026-12-21 22:05:00'::timestamptz),
  ('d0000000-0000-4000-8000-000000000002'::uuid, '2026-12-21 20:40:00'::timestamptz, '2026-12-21 22:10:00'::timestamptz),
  ('d0000000-0000-4000-8000-000000000003'::uuid, '2026-12-21 20:45:00'::timestamptz, '2026-12-21 22:15:00'::timestamptz),
  ('d0000000-0000-4000-8000-000000000004'::uuid, '2026-12-21 20:50:00'::timestamptz, '2026-12-21 22:20:00'::timestamptz),
  ('d0000000-0000-4000-8000-000000000005'::uuid, '2026-12-21 20:55:00'::timestamptz, '2026-12-21 22:25:00'::timestamptz),
  ('a0000000-0000-4000-8000-000000000001'::uuid, '2026-12-21 20:45:00'::timestamptz, '2026-12-21 22:15:00'::timestamptz),
  ('a0000000-0000-4000-8000-000000000002'::uuid, '2026-12-21 20:50:00'::timestamptz, '2026-12-21 22:20:00'::timestamptz)
) AS v(id, starts_at, ends_at)
WHERE r.id::text = v.id::text;
