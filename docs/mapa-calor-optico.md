# Mapa de calor óptico das CTOs

Em **Mapa → Visualizações operacionais → Mapa de calor óptico**, os anéis coloridos
usam o RX em dBm das ONUs correlacionadas a cada CTO (todas as PONs da caixa).
Não é uma leitura direta na CTO, uma interpolação geográfica nem um diagnóstico de rompimento.
O recorte do mapa e a camada CTO controlam quais caixas aparecem.

- Verde: todas as ONUs correlacionadas avaliadas acima do mínimo configurado, com margem ≥ 3 dB.
- Amarelo: pelo menos uma margem entre 0 e 3 dB, ou cobertura parcial entre ONUs correlacionadas.
- Vermelho: pelo menos uma leitura abaixo do mínimo configurado.
- Cinza: sem avaliação atual válida, inclusive falta de limite, coleta ou mapeamento.

O mínimo vem da porta óptica da ONU ou, na coleta via OLT, da regra de diagnóstico explicitamente
configurada (a porta tem prioridade). Os 3 dB são uma margem preventiva de triagem, não um
limite universal de fabricante. A classificação verde refere-se somente à população correlacionada,
não garante disponibilidade nem significa que todos os assinantes da CTO estão cadastrados.

A API de leitura `GET /api/v1/monitoring/preventive/optical-quality` reutiliza os vínculos
revisados e as regras exatas do histórico preventivo. Não aceita indicadores de demonstração,
itens compartilhados, unidades diferentes de dBm, coleta com falha ou amostras vencidas.
A coleta e as amostras têm limite de 180 segundos (ou a validade menor do item);
a resposta expira em até 30 segundos, com consulta a cada 15 segundos. Ao expirar,
os anéis voltam a cinza; não reutilizam cálculo de potência ou amostras históricas.
São retornados apenas agregados por CTO, sem identidade/posição de assinantes.
O retorno é limitado a 10.000 CTOs correlacionadas, com aviso de truncamento.
Administradores e operadores podem consultar; visualizadores não.
A camada é desligável, não cria alarmes e é independente do mapa de concentração de incidentes.
Nenhuma migração nova, mas requer atualizar API e frontend.
