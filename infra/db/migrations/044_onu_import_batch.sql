CREATE TABLE noc.onu_import_batch (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    olt_id bigint NOT NULL CHECK (olt_id > 0),
    pon_ids bigint[] NOT NULL CHECK (cardinality(pon_ids) BETWEEN 1 AND 256),
    manufacturer text NOT NULL CHECK (manufacturer IN ('huawei','parks','zte','intelbras')),
    report_rows jsonb NOT NULL CHECK (jsonb_typeof(report_rows) = 'array'
                                           AND jsonb_array_length(report_rows) BETWEEN 1 AND 10000),
    review jsonb NOT NULL CHECK (jsonb_typeof(review) = 'array'),
    counts jsonb NOT NULL CHECK (jsonb_typeof(counts) = 'object'),
    stamp text CHECK (stamp IS NULL OR length(stamp) = 64),
    created_at timestamptz NOT NULL DEFAULT now(),
    reviewed_at timestamptz NOT NULL DEFAULT now(),
    applied_at timestamptz
);
CREATE INDEX onu_import_batch_olt_idx ON noc.onu_import_batch (olt_id, id DESC);
INSERT INTO noc.schema_migration (version) VALUES (44);
