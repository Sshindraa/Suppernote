-- QA Pilotage V2 — nettoyage des lignes d'audit créées par les confirmations de la fixture isolée.
-- Exécuté uniquement sur sokar_lotc_fixture avant de rejouer le seed Lot C (idempotence).
DELETE FROM reservation_audit_log
WHERE reservation_id::text IN (
  'd0000000-0000-4000-8000-000000000001',
  'd0000000-0000-4000-8000-000000000002',
  'd0000000-0000-4000-8000-000000000003',
  'd0000000-0000-4000-8000-000000000004',
  'd0000000-0000-4000-8000-000000000005',
  'a0000000-0000-4000-8000-000000000001',
  'a0000000-0000-4000-8000-000000000002'
);
