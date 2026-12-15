# Zoom inteligente do mapa

Ative **Zoom inteligente** no mapa. A escolha fica neste navegador. Ao desativar, o mapa volta ao funcionamento manual, com as mesmas camadas selecionadas.

| Faixa | Infraestrutura apresentada |
| --- | --- |
| Antes de 12 | POPs, backbone e resumo de alarmes por município e POP. |
| De 12 até 16,8 | POPs, backbone, cabos ópticos, CTOs e caixas de emenda. |
| A partir de 16,8 | Também mostra postes, os demais equipamentos e etiquetas `FO` com a contagem de fibras cadastradas em cada cabo. As fibras individuais continuam no diagrama e no rastreio do cabo, não como linhas fictícias no mapa. |

A visibilidade automática é um recorte adicional, não altera o inventário ou as camadas selecionadas. Não exibe pontos de assinantes. Durante cadastro, desenho, escolha de ponta ou rastreamento, volta temporariamente à projeção completa das camadas selecionadas para não impedir o trabalho. O índice espacial, a atualização incremental e a margem do zoom detalhado são preservados.

No panorama, abra **Alarmes ativos no recorte** para ver o total e os POPs por município. Os marcadores de alerta contam problemas ativos distintos, inclusive os reconhecidos. Um problema só entra no total do POP quando o equipamento do alarme tem vínculo documentado com aquele POP visível. Alarmes sem POP no mapa ficam contabilizados à parte e não são posicionados por aproximação. Contagens só aparecem com Zabbix ao vivo e quadro recente; demonstração, atraso ou indisponibilidade são identificados em vez de assumir zero.

A camada é somente leitura, reutiliza o WebSocket NOC e não grava preferências no servidor. Não exige migração nem permissões adicionais no Zabbix.
