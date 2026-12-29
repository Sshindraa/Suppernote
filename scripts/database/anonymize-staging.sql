-- Anonymisation de la base de STAGING. Par défaut : essai, tout est annulé (ROLLBACK).
-- Application réelle, après accord seulement : psql -v appliquer=1 -f ce_fichier (voir docs/runbooks/staging.md)
\set ON_ERROR_STOP 1
\if :{?appliquer}
\else
  \set appliquer 0
\endif
BEGIN;
DO $g$ BEGIN IF current_database() <> 'sokar_staging' THEN RAISE EXCEPTION 'ce script ne vise que staging'; END IF; END $g$;

-- Comptes de test explicitement autorisés (à convenir avec le responsable des données) : motif d'adresses ou de numéros à conserver.
\if :{?garder}
\else
  \set garder '^$'
\endif
SELECT set_config('anon.garder', :'garder', true);

CREATE FUNCTION pg_temp.autorise(x text) RETURNS boolean LANGUAGE sql STABLE AS $f$
  SELECT x ~* current_setting('anon.garder')
      OR x ~* '@example\.(com|org|net)$'
      OR regexp_replace(x, '[ .]', '', 'g') ~ '^(\+33|0033|0)63998'
$f$;

-- Toute adresse et tout numéro non autorisés, quel qu'en soit le domaine.
CREATE FUNCTION pg_temp.masque(v text) RETURNS text LANGUAGE plpgsql STABLE AS $f$
DECLARE m text; r text := v;
BEGIN
  FOR m IN SELECT x[1] FROM regexp_matches(v, '([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})', 'g') x LOOP
    IF NOT pg_temp.autorise(m) THEN r := replace(r, m, 'anon-' || left(md5(lower(m)), 10) || '@example.com'); END IF;
  END LOOP;
  FOR m IN SELECT x[1] FROM regexp_matches(v, '((?:\+33|0033|\m0)[1-9](?:[ .]?[0-9]{2}){4}\M|\+(?!33)[1-9][0-9]{9,13}\M)', 'g') x LOOP
    IF NOT pg_temp.autorise(m) THEN
      r := replace(r, m, '+3363998' || lpad((('x' || left(md5(regexp_replace(m, '[ .]', '', 'g')), 7))::bit(28)::int % 10000)::text, 4, '0'));
    END IF;
  END LOOP;
  RETURN r;
END $f$;

CREATE TEMP TABLE bilan(colonne text, lignes bigint);
-- Le journal d'audit est protégé en écriture : on n'y touche pas (vérifié : ni nom ni coordonnée).
CREATE TEMP TABLE anciens_noms AS SELECT DISTINCT lower(trim(n)) nom FROM (
  SELECT name n FROM customers UNION ALL SELECT customer_name FROM reservations
  UNION ALL SELECT sender_name FROM gift_cards UNION ALL SELECT recipient_name FROM gift_cards) x
  WHERE trim(n) ~ '^\S+ \S+' AND length(trim(n)) > 6;
CREATE TEMP TABLE restes(controle text, lignes bigint);
DO $d$
DECLARE c record; n bigint;
BEGIN
  -- Noms de personnes : tous remplacés.
  FOR c IN SELECT * FROM (VALUES ('customers','name'),('reservations','customer_name'),('experience_reservations','customer_name'),
      ('messages','customer_name'),('waiting_list_entries','customer_first_name'),('waiting_list_entries','customer_last_name'),
      ('gift_cards','sender_name'),('gift_cards','recipient_name'),('gift_card_contributions','contributor_name')) v(t, col) LOOP
    EXECUTE format('UPDATE %I SET %I = ''Client '' || left(md5(%I), 6) WHERE coalesce(%I, '''') <> ''''', c.t, c.col, c.col, c.col);
    GET DIAGNOSTICS n = ROW_COUNT;
    IF n > 0 THEN INSERT INTO bilan VALUES (c.t || '.' || c.col, n); END IF;
  END LOOP;
  -- Textes libres, transcriptions, empreintes d'adresse IP et contenus JSON : vidés.
  FOR c IN SELECT i.table_name t, i.column_name col, i.is_nullable nul, i.udt_name u FROM information_schema.columns i
    WHERE i.table_schema = 'public' AND (i.table_name, i.column_name) IN (('customers','notes'),('customers','special_occasion'),
      ('reservations','special_requests'),('calls','transcript'),('messages','content'),('gift_cards','message'),('gift_cards','occasion'),
      ('gift_card_contributions','message'),('gift_card_refund_requests','reason'),('reputation_feedback','comment'),
      ('customer_consents','consent_ip_hash'),('campaign_messages','rendered_body'),('outbox_events','payload'),('customer_timeline_events','metadata'),('usage_events','metadata'),('onboarding_events','metadata'),
      ('gift_card_checkouts','payload'),('demo_requests','main_problem')) LOOP
    EXECUTE format('UPDATE %I SET %I = %s WHERE %I IS NOT NULL', c.t, c.col,
      CASE WHEN c.nul = 'YES' THEN 'NULL' WHEN c.u IN ('json','jsonb') THEN '''{}''' ELSE '''Anonymisé''' END, c.col);
    GET DIAGNOSTICS n = ROW_COUNT;
    IF n > 0 THEN INSERT INTO bilan VALUES (c.t || '.' || c.col, n); END IF;
  END LOOP;
  -- Coordonnées, partout sauf les lignes téléphoniques des restaurants et de la plateforme.
  FOR c IN SELECT table_name t, column_name col, udt_name u FROM information_schema.columns
    WHERE table_schema = 'public' AND udt_name IN ('text','varchar','json','jsonb')
      AND table_name <> 'telnyx_numbers' AND table_name !~ '^_'
      AND NOT (table_name = 'restaurants' AND column_name IN ('phone_number','phone_e164','telnyx_phone_number_id')) LOOP
    EXECUTE format('UPDATE %I SET %I = pg_temp.masque(%I::text)::%s WHERE pg_temp.masque(%I::text) IS DISTINCT FROM %I::text', c.t, c.col, c.col, c.u, c.col, c.col);
    GET DIAGNOSTICS n = ROW_COUNT;
    IF n > 0 THEN INSERT INTO bilan VALUES (c.t || '.' || c.col || ' (coordonnées)', n); END IF;
  END LOOP;
END $d$;
DO $c$
DECLARE c record; n bigint;
BEGIN
  FOR c IN SELECT table_name t, column_name col FROM information_schema.columns
    WHERE table_schema = 'public' AND udt_name IN ('text','varchar','json','jsonb') AND table_name !~ '^_' LOOP
    EXECUTE format('SELECT count(*) FROM %I x WHERE EXISTS (SELECT 1 FROM anciens_noms a WHERE position(a.nom IN lower(x.%I::text)) > 0)', c.t, c.col) INTO n;
    IF n > 0 THEN INSERT INTO restes VALUES ('ancien nom : ' || c.t || '.' || c.col, n); END IF;
    EXECUTE format('SELECT count(*) FROM %I x WHERE pg_temp.masque(x.%I::text) IS DISTINCT FROM x.%I::text', c.t, c.col, c.col) INTO n;
    IF n > 0 THEN INSERT INTO restes VALUES ('coordonnée : ' || c.t || '.' || c.col, n); END IF;
  END LOOP;
END $c$;
SELECT * FROM bilan ORDER BY 1;
SELECT 'RESTE ' || controle, lignes FROM restes ORDER BY 1;

\if :appliquer
  COMMIT;
  \echo 'APPLIQUÉ'
\else
  ROLLBACK;
  \echo 'ESSAI : rien n''a été modifié'
\endif
