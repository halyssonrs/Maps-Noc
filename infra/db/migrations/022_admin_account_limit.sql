-- Três vagas persistentes: a restrição UNIQUE protege inclusive cadastros concorrentes.
-- Contas desativadas que ainda têm o perfil admin continuam ocupando uma vaga.
LOCK TABLE noc.operator_account IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
    IF (SELECT count(*) FROM noc.operator_account WHERE role = 'admin') > 3 THEN
        RAISE EXCEPTION 'Há mais de 3 administradores. Revise os perfis pelo CLI antes de aplicar a migração 022. Nenhuma conta foi alterada.';
    END IF;
END;
$$;

ALTER TABLE noc.operator_account
    ADD COLUMN admin_slot smallint,
    ADD CONSTRAINT operator_account_admin_slot_key UNIQUE (admin_slot);

WITH slots AS (
    SELECT id, row_number() OVER (ORDER BY id) AS slot
      FROM noc.operator_account WHERE role = 'admin'
)
UPDATE noc.operator_account AS account SET admin_slot = slots.slot::smallint
  FROM slots WHERE account.id = slots.id;

ALTER TABLE noc.operator_account ADD CONSTRAINT operator_account_admin_slot_role
CHECK (
    (role = 'admin' AND admin_slot IS NOT NULL AND admin_slot BETWEEN 1 AND 3)
    OR (role <> 'admin' AND admin_slot IS NULL)
);

CREATE FUNCTION noc.assign_admin_slot()
RETURNS trigger LANGUAGE plpgsql SET search_path TO pg_catalog AS $$
BEGIN
    IF NEW.role <> 'admin' THEN
        NEW.admin_slot := NULL;
        RETURN NEW;
    END IF;
    IF TG_OP = 'UPDATE' AND OLD.role = 'admin' THEN
        NEW.admin_slot := OLD.admin_slot;
        RETURN NEW;
    END IF;
    SELECT slot INTO NEW.admin_slot
      FROM generate_series(1, 3) AS candidates(slot)
     WHERE NOT EXISTS (SELECT 1 FROM noc.operator_account WHERE admin_slot = candidates.slot)
     ORDER BY slot LIMIT 1;
    IF NEW.admin_slot IS NULL THEN
        RAISE EXCEPTION 'Limite de três contas de administrador atingido.'
            USING ERRCODE = '23514', CONSTRAINT = 'operator_account_admin_capacity';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER operator_account_admin_slots
BEFORE INSERT OR UPDATE OF role, admin_slot ON noc.operator_account
FOR EACH ROW EXECUTE FUNCTION noc.assign_admin_slot();

INSERT INTO noc.schema_migration (version) VALUES (22);
