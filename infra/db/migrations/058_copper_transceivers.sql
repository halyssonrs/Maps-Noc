-- RJ45 transceivers are explicit associations, never inferred from a cage or linked automatically.
INSERT INTO noc.transceiver_profile(code,label,family,form_factor,variant,commercial)
VALUES ('ETH-SFP-RJ45','SFP RJ45 cobre · 10/100/1000 Mb/s','ETHERNET','SFP','RJ45',false),
       ('ETH-SFPPLUS-RJ45','SFP+ RJ45 cobre · multigig até 10 Gb/s','ETHERNET','SFP+','RJ45',false);
INSERT INTO noc.schema_migration(version) VALUES (58);
