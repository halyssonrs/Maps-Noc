# Painel visual das OLTs

Abra **Monitoramento → Painel visual das OLTs**. Selecione uma OLT, procure
o rótulo e clique na porta para abrir os detalhes. **Ver CTOs no mapa**
aplica o recorte da PON ao inventário georreferenciado. São mostrados os
vínculos documentados, não as caixas fisicamente mais próximas.

- A cor identifica o estado recebido pela sessão NOC, com texto equivalente.
  Somente dados recentes de uma fonte Zabbix real são aceitos. **Afetada pela
  OLT** significa impacto da OLT, não confirmação de falha individual da PON.
- Online/offline são observações diretas nas ONUs do caminho cadastrado com
  origem inequívoca. Estado vencido, indisponível ou apenas inferido de um
  alarme não entra como offline. Traço significa sem observação válida, não zero.
  A coluna **Sem leitura** indica as ONUs documentadas sem estado confirmado.
- **Contadores da OLT**, quando disponíveis, vêm das regras Zabbix de contagem
  com o rótulo exato da PON. São independentes do total de ONUs do inventário.
- **Ocupação CTO** soma portas ocupadas e capacidade documentada nas CTOs
  com uma única origem comprovada. Caixas sem capacidade ou compartilhadas
  não contam no denominador. **ONUs com registro local de posição** consulta
  o relatório existente só na PON selecionada; é registro de inventário, não
  número total suportado pela OLT.
- A potência TX/RX da porta selecionada só aparece com o item explícito
  configurado na ficha da porta, host vinculado, unidade dBm e amostra real
  dentro do prazo. Não equivale à potência medida em cada ONU. Valores de
  engenharia, demonstração ou amostras vencidas são omitidos.

Visualização somente leitura, com inventário, sessão NOC e cache Zabbix
já existentes. Não altera a OLT, não consulta sistemas externos e não
precisa de migração. Não exibe clientes individuais.
