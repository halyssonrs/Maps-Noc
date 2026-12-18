\set ON_ERROR_STOP on
\set api_password `cat /run/secrets/inventory_db_password`
BEGIN;
SELECT pg_advisory_xact_lock(821001);
SELECT EXISTS (SELECT FROM noc.schema_migration WHERE version = 2) AS upgraded \gset
\if :upgraded
\else
    \ir /opt/soul/migrations/002_inventory.sql
    \if :load_demo
        \ir /opt/soul/fixtures/inventory_demo.sql
    \endif
\endif

SELECT EXISTS (SELECT FROM noc.schema_migration WHERE version = 3) AS catalog_upgraded \gset
\if :catalog_upgraded
\else
    \ir /opt/soul/migrations/003_catalog.sql
    \if :load_demo
        \ir /opt/soul/fixtures/catalog_demo.sql
    \endif
\endif

SELECT EXISTS (SELECT FROM noc.schema_migration WHERE version = 4) AS zabbix_upgraded \gset
\if :zabbix_upgraded
\else
    \ir /opt/soul/migrations/004_zabbix.sql
\endif

SELECT EXISTS (SELECT FROM noc.schema_migration WHERE version = 5) AS correlation_upgraded \gset
\if :correlation_upgraded
\else
    \ir /opt/soul/migrations/005_correlation.sql
\endif

SELECT EXISTS (SELECT FROM noc.schema_migration WHERE version = 6) AS operations_upgraded \gset
\if :operations_upgraded
\else
    \ir /opt/soul/migrations/006_operations.sql
\endif

SELECT EXISTS (SELECT FROM noc.schema_migration WHERE version = 7) AS noc_upgraded \gset
\if :noc_upgraded
\else
    \ir /opt/soul/migrations/007_noc_dashboard.sql
    \if :load_demo
        \ir /opt/soul/fixtures/noc_demo.sql
    \endif
\endif

SELECT EXISTS (SELECT FROM noc.schema_migration WHERE version = 8) AS gis_upgraded \gset
\if :gis_upgraded
\else
    \ir /opt/soul/migrations/008_gis_projects.sql
    \if :load_demo
        \ir /opt/soul/fixtures/gis_demo.sql
    \endif
\endif

SELECT EXISTS (SELECT FROM noc.schema_migration WHERE version = 9) AS optical_port_upgraded \gset
\if :optical_port_upgraded
\else
    \ir /opt/soul/migrations/009_optical_port.sql
\endif

SELECT EXISTS (SELECT FROM noc.schema_migration WHERE version = 10) AS pop_upgraded \gset

\if :pop_upgraded
\else
    \ir /opt/soul/migrations/010_pop_racks.sql
    \if :load_demo
        \ir /opt/soul/fixtures/pop_demo.sql
    \endif
\endif

SELECT EXISTS (SELECT FROM noc.schema_migration WHERE version = 11) AS legacy_capacity_upgraded \gset

\if :legacy_capacity_upgraded
\else
    \ir /opt/soul/migrations/011_drop_legacy_slot_capacity.sql
\endif

SELECT EXISTS (SELECT FROM noc.schema_migration WHERE version = 12) AS aerial_upgraded \gset
\if :aerial_upgraded
\else
    \ir /opt/soul/migrations/012_aerial_support.sql
\endif

SELECT EXISTS (SELECT FROM noc.schema_migration WHERE version = 13) AS location_upgraded \gset
\if :location_upgraded
\else
    \ir /opt/soul/migrations/013_aerial_location_compatibility.sql
\endif

SELECT EXISTS (SELECT FROM noc.schema_migration WHERE version = 14) AS shared_catalog_upgraded \gset
\if :shared_catalog_upgraded
\else
    \ir /opt/soul/migrations/014_shared_catalog.sql
\endif

SELECT EXISTS (SELECT FROM noc.schema_migration WHERE version = 15) AS cable_details_upgraded \gset
\if :cable_details_upgraded
\else
    \ir /opt/soul/migrations/015_cable_details.sql
\endif

SELECT EXISTS (SELECT FROM noc.schema_migration WHERE version = 16) AS cable_catalog_upgraded \gset
\if :cable_catalog_upgraded
\else
    \ir /opt/soul/migrations/016_cable_catalog.sql
\endif

SELECT EXISTS (SELECT FROM noc.schema_migration WHERE version = 17) AS deletion_upgraded \gset
\if :deletion_upgraded
\else
    \ir /opt/soul/migrations/017_element_deletion.sql
\endif

SELECT EXISTS (SELECT FROM noc.schema_migration WHERE version = 18) AS geogrid_upgraded \gset
\if :geogrid_upgraded
\else
    \ir /opt/soul/migrations/018_geogrid_import.sql
\endif

SELECT EXISTS (SELECT FROM noc.schema_migration WHERE version = 19) AS splice_editor_upgraded \gset

\if :splice_editor_upgraded
\else
    \ir /opt/soul/migrations/019_splice_editor.sql
\endif

SELECT EXISTS (SELECT FROM noc.schema_migration WHERE version = 20) AS netbox_integration_upgraded \gset

\if :netbox_integration_upgraded

\else
    \ir /opt/soul/migrations/020_netbox_integration.sql

\endif

SELECT EXISTS (SELECT FROM noc.schema_migration WHERE version = 21) AS user_admin_upgraded \gset
\if :user_admin_upgraded
\else
    \ir /opt/soul/migrations/021_web_user_admin.sql
\endif

SELECT EXISTS (SELECT FROM noc.schema_migration WHERE version = 22) AS admin_limit_upgraded \gset
\if :admin_limit_upgraded
\else
    \ir /opt/soul/migrations/022_admin_account_limit.sql
\endif

SELECT EXISTS (SELECT FROM noc.schema_migration WHERE version = 23) AS catalog_type_codes_upgraded \gset
\if :catalog_type_codes_upgraded
\else
    \ir /opt/soul/migrations/023_catalog_type_codes.sql
\endif

SELECT EXISTS (SELECT FROM noc.schema_migration WHERE version = 24) AS pole_auto_code_upgraded \gset
\if :pole_auto_code_upgraded
\else
    \ir /opt/soul/migrations/024_pole_auto_code.sql
\endif

SELECT EXISTS (SELECT FROM noc.schema_migration WHERE version = 25) AS pending_cto_upgraded \gset
\if :pending_cto_upgraded
\else
    \ir /opt/soul/migrations/025_geogrid_pending_cto.sql
\endif

SELECT EXISTS (SELECT FROM noc.schema_migration WHERE version = 26) AS fttx_catalog_upgraded \gset
\if :fttx_catalog_upgraded
\else
    \ir /opt/soul/migrations/026_fttx_catalog_and_quick_ids.sql
\endif

SELECT EXISTS (SELECT FROM noc.schema_migration WHERE version = 27) AS inventory_safe_purge_upgraded \gset
\if :inventory_safe_purge_upgraded
\else
    \ir /opt/soul/migrations/027_inventory_safe_purge.sql
\endif

SELECT EXISTS (SELECT FROM noc.schema_migration WHERE version = 28) AS optical_incidents_upgraded \gset
\if :optical_incidents_upgraded
\else
    \ir /opt/soul/migrations/028_optical_incidents.sql
\endif

SELECT EXISTS (SELECT FROM noc.schema_migration WHERE version = 29) AS fttx_splitters_upgraded \gset
\if :fttx_splitters_upgraded
\else
    \ir /opt/soul/migrations/029_fttx_splitter_catalog.sql
\endif

SELECT EXISTS (SELECT FROM noc.schema_migration WHERE version = 30) AS cable_map_color_upgraded \gset
\if :cable_map_color_upgraded
\else
    \ir /opt/soul/migrations/030_cable_map_color.sql
\endif

SELECT EXISTS (SELECT FROM noc.schema_migration WHERE version = 31) AS equipment_map_markers_upgraded \gset
\if :equipment_map_markers_upgraded
\else
    \ir /opt/soul/migrations/031_equipment_map_markers.sql
\endif

SELECT EXISTS (SELECT FROM noc.schema_migration WHERE version = 32) AS hardware_map_symbols_upgraded \gset
\if :hardware_map_symbols_upgraded
\else
    \ir /opt/soul/migrations/032_hardware_map_symbols.sql
\endif

SELECT EXISTS (SELECT FROM noc.schema_migration WHERE version = 33) AS netbox_rack_elevation_upgraded \gset
\if :netbox_rack_elevation_upgraded
\else
    \ir /opt/soul/migrations/033_netbox_rack_elevation.sql
\endif

SELECT EXISTS (SELECT FROM noc.schema_migration WHERE version = 34) AS olt_patch_cords_upgraded \gset
\if :olt_patch_cords_upgraded
\else
    \ir /opt/soul/migrations/034_olt_patch_cords.sql
\endif

SELECT EXISTS (SELECT FROM noc.schema_migration WHERE version = 35) AS rack_uplink_ports_upgraded \gset
\if :rack_uplink_ports_upgraded
\else
    \ir /opt/soul/migrations/035_rack_uplink_ports.sql
\endif

SELECT EXISTS (SELECT FROM noc.schema_migration WHERE version = 36) AS pon_alarm_impact_upgraded \gset
\if :pon_alarm_impact_upgraded
\else
    \ir /opt/soul/migrations/036_pon_alarm_impact.sql
\endif

SELECT EXISTS (SELECT FROM noc.schema_migration WHERE version = 37) AS geogrid_splice_support_upgraded \gset
\if :geogrid_splice_support_upgraded
\else
    \ir /opt/soul/migrations/037_geogrid_splice_support.sql
\endif

SELECT EXISTS (SELECT FROM noc.schema_migration WHERE version = 38) AS sangria_upgraded \gset
\if :sangria_upgraded
\else
    \ir /opt/soul/migrations/038_cable_sangria.sql
\endif

SELECT EXISTS (SELECT FROM noc.schema_migration WHERE version = 39) AS olt_catalog_upgraded \gset
\if :olt_catalog_upgraded
\else
    \ir /opt/soul/migrations/039_olt_catalog_rack_height.sql
\endif

SELECT EXISTS (SELECT FROM noc.schema_migration WHERE version = 40) AS transceivers_upgraded \gset
\if :transceivers_upgraded
\else
    \ir /opt/soul/migrations/040_port_transceivers.sql
\endif

SELECT EXISTS (SELECT FROM noc.schema_migration WHERE version = 41) AS preventive_optics_upgraded \gset
\if :preventive_optics_upgraded
\else
    \ir /opt/soul/migrations/041_preventive_optics.sql
\endif

SELECT EXISTS (SELECT FROM noc.schema_migration WHERE version = 42) AS optical_field_measurement_upgraded \gset
\if :optical_field_measurement_upgraded
\else
    \ir /opt/soul/migrations/042_optical_field_measurement.sql
\endif

SELECT EXISTS (SELECT FROM noc.schema_migration WHERE version = 43) AS netbox_review_upgraded \gset
\if :netbox_review_upgraded
\else
    \ir /opt/soul/migrations/043_netbox_review_baseline.sql
\endif

SELECT EXISTS (SELECT FROM noc.schema_migration WHERE version = 44) AS onu_import_upgraded \gset
\if :onu_import_upgraded
\else
    \ir /opt/soul/migrations/044_onu_import_batch.sql
\endif

SELECT EXISTS (SELECT FROM noc.schema_migration WHERE version = 45) AS maintenance_windows_upgraded \gset
\if :maintenance_windows_upgraded
\else
    \ir /opt/soul/migrations/045_maintenance_windows.sql
\endif

SELECT EXISTS (SELECT FROM noc.schema_migration WHERE version = 46) AS pending_locations_upgraded \gset
\if :pending_locations_upgraded
\else
    \ir /opt/soul/migrations/046_netbox_pending_location.sql
\endif

SELECT EXISTS (SELECT FROM noc.schema_migration WHERE version = 47) AS netbox_catalog_upgraded \gset
\if :netbox_catalog_upgraded
\else
    \ir /opt/soul/migrations/047_netbox_equipment_catalog.sql
\endif

SELECT EXISTS (SELECT FROM noc.schema_migration WHERE version = 48) AS netbox_periodic_upgraded \gset
\if :netbox_periodic_upgraded
\else
    \ir /opt/soul/migrations/048_netbox_periodic_sync.sql
\endif

SELECT EXISTS (SELECT FROM noc.schema_migration WHERE version = 49) AS netbox_reset_upgraded \gset
\if :netbox_reset_upgraded
\else
    \ir /opt/soul/migrations/049_netbox_reset.sql
\endif

SELECT EXISTS (SELECT FROM noc.schema_migration WHERE version = 50) AS rack_port_compatibility_upgraded \gset
\if :rack_port_compatibility_upgraded
\else
    \ir /opt/soul/migrations/050_rack_port_compatibility.sql
\endif

SELECT EXISTS (SELECT FROM noc.schema_migration WHERE version = 51) AS operator_mfa_upgraded \gset
\if :operator_mfa_upgraded
\else
    \ir /opt/soul/migrations/051_operator_mfa.sql
\endif

SELECT EXISTS (SELECT FROM noc.schema_migration WHERE version = 52) AS work_orders_upgraded \gset
\if :work_orders_upgraded
\else
    \ir /opt/soul/migrations/052_work_orders.sql
\endif

SELECT EXISTS (SELECT FROM noc.schema_migration WHERE version = 53) AS pon_availability_upgraded \gset
\if :pon_availability_upgraded
\else
    \ir /opt/soul/migrations/053_pon_availability.sql
\endif

SELECT EXISTS (SELECT FROM noc.schema_migration WHERE version = 54) AS cabling_catalog_upgraded \gset
\if :cabling_catalog_upgraded
\else
    \ir /opt/soul/migrations/054_cabling_catalog.sql
\endif

SELECT EXISTS (SELECT FROM noc.schema_migration WHERE version = 55) AS port_traffic_upgraded \gset
\if :port_traffic_upgraded
\else
    \ir /opt/soul/migrations/055_port_traffic.sql
\endif

SELECT EXISTS (SELECT FROM noc.schema_migration WHERE version = 56) AS duplex_dio_upgraded \gset
\if :duplex_dio_upgraded
\else
    \ir /opt/soul/migrations/056_duplex_dio.sql
\endif

SELECT EXISTS (SELECT FROM noc.schema_migration WHERE version = 57) AS transceiver_reach_upgraded \gset
\if :transceiver_reach_upgraded
\else
    \ir /opt/soul/migrations/057_transceiver_reach.sql
\endif

SELECT EXISTS (SELECT FROM noc.schema_migration WHERE version = 58) AS copper_transceivers_upgraded \gset
\if :copper_transceivers_upgraded
\else
    \ir /opt/soul/migrations/058_copper_transceivers.sql
\endif

SELECT EXISTS (SELECT FROM pg_roles WHERE rolname = 'soul_api') AS api_exists \gset
\if :api_exists
    ALTER ROLE soul_api PASSWORD :'api_password';
\else
    CREATE ROLE soul_api LOGIN PASSWORD :'api_password';
\endif
GRANT USAGE ON SCHEMA noc TO soul_api;
GRANT SELECT ON noc.backbone_link TO soul_api;
GRANT SELECT (id, asset_id, port_id) ON noc.operational_event TO soul_api;
GRANT EXECUTE ON FUNCTION noc.purge_inventory_record(text, bigint, text) TO soul_api;
GRANT SELECT, INSERT, UPDATE, DELETE ON noc.backbone_monitor TO soul_api;
GRANT SELECT, INSERT, UPDATE ON noc.site, noc.asset, noc.port, noc.cable,
    noc.customer, noc.access_service TO soul_api;
GRANT SELECT, INSERT ON noc.fiber TO soul_api;
GRANT UPDATE (inventory_state) ON noc.fiber TO soul_api;
GRANT SELECT, INSERT, UPDATE, DELETE ON noc.equipment_template, noc.cable_template TO soul_api;
GRANT UPDATE (fiber_colors, tube_colors, color_standard, fiber_marks, tube_marks, fiber_type, attenuation_db_km)
    ON noc.cable_template TO soul_api;
GRANT SELECT, INSERT, DELETE ON noc.cable_pole TO soul_api;
GRANT SELECT, INSERT, UPDATE, DELETE ON noc.optical_edge TO soul_api;
GRANT SELECT, INSERT, UPDATE, DELETE ON noc.netbox_object, noc.netbox_prefix, noc.netbox_vlan,
    noc.netbox_ip_address, noc.netbox_connection, noc.netbox_preview TO soul_api;
GRANT SELECT ON noc.integration_source, noc.transceiver_profile TO soul_api;
GRANT SELECT, UPDATE ON noc.netbox_periodic_sync TO soul_api;
GRANT SELECT, INSERT, UPDATE, DELETE ON noc.external_reference, noc.zabbix_mapping,
    noc.zabbix_group, noc.zabbix_host, noc.zabbix_item, noc.zabbix_problem TO soul_api;
GRANT SELECT, UPDATE ON noc.zabbix_sync TO soul_api;
GRANT SELECT, INSERT, UPDATE, DELETE ON noc.preventive_sample TO soul_api;
GRANT SELECT, INSERT, UPDATE ON noc.preventive_capture TO soul_api;
GRANT SELECT, INSERT ON noc.optical_field_measurement TO soul_api;
GRANT SELECT, INSERT, UPDATE ON noc.onu_registration, noc.service_correlation TO soul_api;
GRANT SELECT, INSERT, UPDATE ON noc.onu_import_batch TO soul_api;
GRANT SELECT, INSERT ON noc.maintenance_window TO soul_api;
GRANT UPDATE (cancelled_at,cancelled_by,cancellation_reason) ON noc.maintenance_window TO soul_api;
GRANT SELECT, INSERT ON noc.port_history TO soul_api;
GRANT SELECT ON noc.schema_migration, noc.operator_account TO soul_api;
GRANT EXECUTE ON FUNCTION noc.create_web_account(text, text, text, text, uuid) TO soul_api;
GRANT SELECT, INSERT, DELETE ON noc.operator_session TO soul_api;
GRANT UPDATE (reauthenticated_at) ON noc.operator_session TO soul_api;
GRANT SELECT, INSERT ON noc.operator_mfa TO soul_api;
GRANT UPDATE (last_step) ON noc.operator_mfa TO soul_api;
GRANT SELECT, INSERT, UPDATE, DELETE ON noc.operator_mfa_pending TO soul_api;
GRANT SELECT, INSERT, DELETE ON noc.operator_mfa_recovery TO soul_api;
GRANT SELECT, INSERT, UPDATE, DELETE ON noc.login_attempt TO soul_api;
GRANT SELECT, INSERT ON noc.audit_event TO soul_api;
GRANT SELECT, INSERT, UPDATE ON noc.gis_project TO soul_api;
GRANT SELECT ON noc.inventory_revision TO soul_api;
GRANT SELECT, INSERT ON noc.geogrid_import, noc.geogrid_import_record TO soul_api;
GRANT UPDATE (revision_end, report) ON noc.geogrid_import TO soul_api;
GRANT SELECT, INSERT, UPDATE, DELETE ON noc.geogrid_pending_cto TO soul_api;
GRANT EXECUTE ON FUNCTION noc.lock_geogrid_inventory(), noc.undo_geogrid_import(bigint) TO soul_api;
GRANT SELECT, INSERT, UPDATE ON noc.splice_layout TO soul_api;
GRANT SELECT, INSERT, UPDATE, DELETE ON noc.catalog_type_code TO soul_api;
GRANT SELECT, INSERT, UPDATE ON noc.optical_incident, noc.incident_telegram_outbox TO soul_api;
GRANT SELECT, INSERT, UPDATE ON noc.work_order TO soul_api;
GRANT SELECT, INSERT ON noc.work_order_event TO soul_api;
GRANT SELECT, INSERT, UPDATE, DELETE ON noc.pon_availability_daily, noc.pon_availability_last TO soul_api;
GRANT SELECT, INSERT, UPDATE, DELETE ON noc.netbox_rack_layout, noc.netbox_rack_placement TO soul_api;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA noc TO soul_api;
COMMIT;
