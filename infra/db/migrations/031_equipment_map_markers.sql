-- Color of the marker housing, separate from topology and operational state.
ALTER TABLE noc.asset ADD COLUMN marker_color text CHECK (
    marker_color IS NULL OR (
        kind IN ('cto', 'splice', 'ont') AND
        marker_color IN ('graphite', 'white', 'gray', 'yellow', 'orange', 'green', 'blue', 'red', 'purple')
    )
);

INSERT INTO noc.schema_migration (version) VALUES (31);
