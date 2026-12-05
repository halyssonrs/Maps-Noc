\set ON_ERROR_STOP on
BEGIN;
\ir /opt/soul/migrations/001_initial.sql
\ir /opt/soul/fixtures/demo.sql
COMMIT;
