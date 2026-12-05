\set ON_ERROR_STOP on
BEGIN;
\ir /opt/soul/migrations/001_initial.sql
\getenv load_demo SOUL_INVENTORY_DEMO
\if :{?load_demo}
    \if :load_demo
        \ir /opt/soul/fixtures/demo.sql
    \endif
\else
    \ir /opt/soul/fixtures/demo.sql
\endif
COMMIT;
