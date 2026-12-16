-- Supabase publishes the "public" schema through its Data API (PostgREST) to the
-- "anon" and "authenticated" roles. This app never uses that API: it connects as
-- the table owner through Prisma. Close it, so the project keys can read and
-- write nothing even if one leaks.
--
-- Run after every restore or migration that adds tables:
--   psql "$SUPABASE_SESSION_URL" -v ON_ERROR_STOP=1 -f scripts/supabase/lockdown.sql
-- Also switch off the Data API itself: Project Settings -> Data API.

DO $$
DECLARE t record;
BEGIN
  FOR t IN SELECT schemaname, tablename FROM pg_tables WHERE schemaname = 'public' LOOP
    -- RLS with no policy: nobody but the owner (and superusers) sees a row.
    EXECUTE format('ALTER TABLE %I.%I ENABLE ROW LEVEL SECURITY', t.schemaname, t.tablename);
  END LOOP;
END $$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon, authenticated;
    REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon, authenticated;
    REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM anon, authenticated;
  END IF;
END $$;

SELECT count(*) FILTER (WHERE rowsecurity) AS tables_with_rls, count(*) AS tables
FROM pg_tables WHERE schemaname = 'public';
