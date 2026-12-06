-- Migração 011: remove a restrição legada asset_slot_capacity.
-- Ela comparava o número de posição (slot) com a capacidade funcional
-- (por exemplo, servidor com 1 módulo ocupado na posição 4 do rack),
-- gerando rejeições em layouts válidos. A regra de slot <= capacity
-- não faz sentido para equipamentos de capacidade funcional.
ALTER TABLE noc.asset DROP CONSTRAINT IF EXISTS asset_slot_capacity;

INSERT INTO noc.schema_migration (version) VALUES (11)
ON CONFLICT (version) DO NOTHING;