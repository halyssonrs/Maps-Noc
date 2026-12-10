CREATE SEQUENCE noc.pole_code_seq AS bigint;

-- Include occupied codes from every asset type, even archived ones.
-- Only consider suffixes in the supported initial range.
SELECT setval('noc.pole_code_seq',
    COALESCE(MAX(substring(code FROM '[0-9]+$')::bigint), 0) + 1, false)
FROM noc.asset
WHERE code ~* '^POSTE-[0-9]{1,12}$';

INSERT INTO noc.schema_migration (version) VALUES (24);
