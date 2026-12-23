BEGIN;
DELETE FROM reservation_audit_log WHERE id IN ('e0000000-0000-4000-8000-000000000001','e0000000-0000-4000-8000-000000000002');
DELETE FROM reservation_payments WHERE id IN ('f0000000-0000-4000-8000-000000000001','f0000000-0000-4000-8000-000000000002');
DELETE FROM reservations WHERE id IN (
  'd0000000-0000-4000-8000-000000000001','d0000000-0000-4000-8000-000000000002',
  'd0000000-0000-4000-8000-000000000003','d0000000-0000-4000-8000-000000000004',
  'd0000000-0000-4000-8000-000000000005','a0000000-0000-4000-8000-000000000001',
  'a0000000-0000-4000-8000-000000000002'
);
DELETE FROM messages WHERE id = 'c0000000-0000-4000-8000-000000000001';
DELETE FROM reservation_payment_policies WHERE id = 'b0000000-0000-4000-8000-000000000001';

-- Isolation fixture uniquement : neutralise les tâches de réputation concurrentes (2 conservées, priorité NORMAL).
UPDATE reputation_recovery_tasks SET status = 'RESOLVED', updated_at = CURRENT_TIMESTAMP
 WHERE restaurant_id = 'a8e765be-d9b4-4b30-94c5-b557f9046a05' AND status IN ('OPEN','IN_PROGRESS');
UPDATE reputation_recovery_tasks SET status = 'OPEN', priority = 'NORMAL', assigned_to_hash = NULL, updated_at = CURRENT_TIMESTAMP
 WHERE id IN (
   SELECT id FROM reputation_recovery_tasks
    WHERE restaurant_id = 'a8e765be-d9b4-4b30-94c5-b557f9046a05'
    ORDER BY created_at LIMIT 2
 );

INSERT INTO reservation_payment_policies
 (id, restaurant_id, version, type, amount_mode, amount, min_party_size, cancellation_hours, rules, active_from, created_at, updated_at)
VALUES
 ('b0000000-0000-4000-8000-000000000001','a8e765be-d9b4-4b30-94c5-b557f9046a05',1,'CARD_GUARANTEE','PER_PERSON',20.00,6,24,'{"protectedDates":[]}','2026-12-01 00:00:00','2026-12-01 00:00:00','2026-12-01 00:00:00');

INSERT INTO reservations
 (id, restaurant_id, reserved_at, party_size, customer_name, status, state, channel, starts_at, ends_at, created_at, is_test, source, special_requests)
VALUES
 ('d0000000-0000-4000-8000-000000000001','a8e765be-d9b4-4b30-94c5-b557f9046a05','2026-12-21 17:30:00',6,'Fixture Lot C Confirmé 1','CONFIRMED','CONFIRMED','PHONE','2026-12-21 17:30:00','2026-12-21 19:00:00','2026-12-20 10:00:00',false,'lotc-fixture',NULL),
 ('d0000000-0000-4000-8000-000000000002','a8e765be-d9b4-4b30-94c5-b557f9046a05','2026-12-21 18:00:00',8,'Fixture Lot C Confirmé 2','CONFIRMED','CONFIRMED','PHONE','2026-12-21 18:00:00','2026-12-21 19:30:00','2026-12-20 10:00:00',false,'lotc-fixture',NULL),
 ('d0000000-0000-4000-8000-000000000003','a8e765be-d9b4-4b30-94c5-b557f9046a05','2026-12-21 18:30:00',10,'Fixture Lot C Confirmé 3','CONFIRMED','CONFIRMED','PHONE','2026-12-21 18:30:00','2026-12-21 20:00:00','2026-12-20 10:00:00',false,'lotc-fixture',NULL),
 ('d0000000-0000-4000-8000-000000000004','a8e765be-d9b4-4b30-94c5-b557f9046a05','2026-12-21 19:00:00',4,'Fixture Lot C Confirmé 4','CONFIRMED','CONFIRMED','PHONE','2026-12-21 19:00:00','2026-12-21 20:30:00','2026-12-20 10:00:00',false,'lotc-fixture',NULL),
 ('d0000000-0000-4000-8000-000000000005','a8e765be-d9b4-4b30-94c5-b557f9046a05','2026-12-21 19:30:00',6,'Fixture Lot C Confirmé 5','CONFIRMED','CONFIRMED','PHONE','2026-12-21 19:30:00','2026-12-21 21:00:00','2026-12-20 10:00:00',false,'lotc-fixture',NULL),
 ('a0000000-0000-4000-8000-000000000001','a8e765be-d9b4-4b30-94c5-b557f9046a05','2026-12-21 19:00:00',8,'Fixture Lot C Demande','CONFIRMED','PENDING','PHONE','2026-12-21 19:00:00','2026-12-21 20:30:00','2026-12-21 14:00:00',false,'lotc-fixture','Table près de la fenêtre (fixture)'),
 ('a0000000-0000-4000-8000-000000000002','a8e765be-d9b4-4b30-94c5-b557f9046a05','2026-12-21 19:30:00',4,'Fixture Lot C Attente','CONFIRMED','PENDING','PHONE','2026-12-21 19:30:00','2026-12-21 21:00:00','2026-12-21 14:10:00',false,'lotc-fixture',NULL);

INSERT INTO reservation_audit_log (id, reservation_id, actor, event, from_state, to_state, metadata, created_at)
VALUES
 ('e0000000-0000-4000-8000-000000000001','a0000000-0000-4000-8000-000000000001','fixture:lotc','reservation_created','PENDING','PENDING','{"requiresManualValidation": true, "awaitingCardGuarantee": true}','2026-12-21 14:00:00'),
 ('e0000000-0000-4000-8000-000000000002','a0000000-0000-4000-8000-000000000002','fixture:lotc','reservation_created','PENDING','PENDING','{"requiresManualValidation": false, "awaitingCardGuarantee": true}','2026-12-21 14:10:00');

INSERT INTO reservation_payments
 (id, restaurant_id, reservation_id, policy_id, status, amount, currency, idempotency_key, policy_snapshot, expires_at, created_at, updated_at)
VALUES
 ('f0000000-0000-4000-8000-000000000001','a8e765be-d9b4-4b30-94c5-b557f9046a05','a0000000-0000-4000-8000-000000000001','b0000000-0000-4000-8000-000000000001','AUTHORIZED',160.00,'EUR','lotc-fixture-guarantee-1','{"id":"b0000000-0000-4000-8000-000000000001","type":"CARD_GUARANTEE","amount":"20.00","amountMode":"PER_PERSON","minPartySize":6,"version":1}','2026-12-22 12:00:00','2026-12-21 14:05:00','2026-12-21 14:05:00'),
 ('f0000000-0000-4000-8000-000000000002','a8e765be-d9b4-4b30-94c5-b557f9046a05','a0000000-0000-4000-8000-000000000002','b0000000-0000-4000-8000-000000000001','REQUIRES_PAYMENT_METHOD',80.00,'EUR','lotc-fixture-guarantee-2','{"id":"b0000000-0000-4000-8000-000000000001","type":"CARD_GUARANTEE","amount":"20.00","amountMode":"PER_PERSON","minPartySize":6,"version":1}','2026-12-22 12:00:00','2026-12-21 14:10:00','2026-12-21 14:10:00');

INSERT INTO messages (id, restaurant_id, customer_name, content, status, created_at, updated_at)
VALUES ('c0000000-0000-4000-8000-000000000001','a8e765be-d9b4-4b30-94c5-b557f9046a05','Fixture Lot C Message','Demande de test Lot C : rappeler pour une table près de la fenêtre.','PENDING','2026-12-21 14:20:00','2026-12-21 14:20:00');
COMMIT;
