-- Rend la base courante (objets compris) à son rôle applicatif.
-- psql -v ON_ERROR_STOP=1 -v role=NOM -d BASE -f ce_fichier (en administrateur)
BEGIN;
SET LOCAL lock_timeout = '5s';
SELECT format('ALTER DATABASE %I OWNER TO %I', current_database(), :'role') \gexec
SELECT format('ALTER SCHEMA public OWNER TO %I', :'role') \gexec
SELECT format('ALTER %s public.%I OWNER TO %I', CASE c.relkind WHEN 'S' THEN 'SEQUENCE' WHEN 'v' THEN 'VIEW' WHEN 'm' THEN 'MATERIALIZED VIEW' ELSE 'TABLE' END, c.relname, :'role')
  FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind IN ('r','p','v','m','S')
  AND NOT EXISTS (SELECT 1 FROM pg_depend x WHERE x.objid=c.oid AND x.deptype IN ('e','a','i')) \gexec
SELECT format('ALTER TYPE public.%I OWNER TO %I', t.typname, :'role') FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace
  WHERE n.nspname='public' AND t.typtype IN ('e','d') AND NOT EXISTS (SELECT 1 FROM pg_depend x WHERE x.objid=t.oid AND x.deptype='e') \gexec
SELECT format('ALTER ROUTINE %s OWNER TO %I', p.oid::regprocedure, :'role') FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
  WHERE n.nspname='public' AND NOT EXISTS (SELECT 1 FROM pg_depend x WHERE x.objid=p.oid AND x.deptype='e') \gexec
SELECT format('REVOKE CONNECT, TEMPORARY ON DATABASE %I FROM PUBLIC', current_database()) \gexec
COMMIT;
