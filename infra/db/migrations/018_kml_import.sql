-- Migração 018: importação assistida de KML/KMZ do GeoGrid Maps.
-- O lote guarda o manifesto, o relatório e apenas os registros que ele criou.
-- O undo remove exclusivamente esses registros, nunca atualiza existentes.

CREATE TABLE noc.import_batch (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    filename text NOT NULL,
    file_hash text NOT NULL,
    mapping jsonb NOT NULL DEFAULT '{}'::jsonb,
    status text NOT NULL DEFAULT 'committed'
        CHECK (status IN ('committed', 'undone', 'partially_undone', 'failed')),
    summary jsonb NOT NULL DEFAULT '{}'::jsonb,
    report jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at timestamptz NOT NULL DEFAULT now(),
    undone_at timestamptz
);

CREATE TABLE noc.import_record (
    batch_id uuid NOT NULL REFERENCES noc.import_batch (id) ON DELETE CASCADE,
    table_name text NOT NULL CHECK (table_name IN ('site', 'asset', 'cable')),
    record_id bigint NOT NULL,
    kind text NOT NULL,
    code text NOT NULL,
    feature_id text NOT NULL,
    deleted_at timestamptz,
    PRIMARY KEY (batch_id, table_name, record_id)
);

CREATE INDEX import_record_batch_idx ON noc.import_record (batch_id, deleted_at);
CREATE INDEX import_batch_created_idx ON noc.import_batch (created_at DESC, id DESC);

INSERT INTO noc.schema_migration (version) VALUES (18)
ON CONFLICT (version) DO NOTHING;