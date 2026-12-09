-- Cadastro web limitado à criação de administradores e leitores.
-- A API não recebe INSERT ou UPDATE direto na tabela de contas.
CREATE FUNCTION noc.create_web_account(
    p_session_hash text, p_username text, p_password_hash text, p_role text, p_request_id uuid
) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO pg_catalog
AS $$
DECLARE
    actor_id bigint;
    new_id bigint;
BEGIN
    -- Usa a mesma trava do CLI para coordenar mudanças de contas.
    PERFORM pg_advisory_xact_lock(821006);
    SELECT account.id INTO actor_id
      FROM noc.operator_session AS session
      JOIN noc.operator_account AS account ON account.id = session.account_id
     WHERE session.token_hash = p_session_hash AND session.expires_at > now()
       AND account.active AND account.role = 'admin';
    IF actor_id IS NULL THEN
        RAISE EXCEPTION 'Sessão administrativa inválida' USING ERRCODE = '42501';
    END IF;
    IF p_role IS NULL OR p_role NOT IN ('admin', 'viewer')
       OR p_username IS NULL OR p_username !~ '^[a-z0-9][a-z0-9._-]{2,63}$'
       OR p_password_hash IS NULL OR length(p_password_hash) > 256
       OR p_password_hash NOT LIKE '$argon2id$%' THEN
        RAISE EXCEPTION 'Cadastro inválido' USING ERRCODE = '23514';
    END IF;
    INSERT INTO noc.operator_account (username, password_hash, role)
    VALUES (p_username, p_password_hash, p_role)
    ON CONFLICT (username) DO NOTHING RETURNING id INTO new_id;
    IF new_id IS NOT NULL THEN
        INSERT INTO noc.audit_event (actor_id, action, outcome, request_id, entity_type, entity_id, details)
        VALUES (actor_id, 'account_create_web', '201', p_request_id,
                'operator_account', new_id, jsonb_build_object('role', p_role));
    END IF;
    RETURN new_id;
END;
$$;
REVOKE ALL ON FUNCTION noc.create_web_account(text, text, text, text, uuid) FROM PUBLIC;

INSERT INTO noc.schema_migration (version) VALUES (21);
