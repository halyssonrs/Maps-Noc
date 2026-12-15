# Topologia interativa

Em **Monitoramento → Topologia interativa**, o quadro inicial mostra os
POPs e o backbone com as duas pontas identificadas pelo painel NOC. Abra
um POP pelo seletor ou pelo detalhe de um nó para ver os equipamentos
cadastrados e os ramos de campo vinculados. A busca filtra o recorte pelo
código, nome ou modelo. A paginação limita o diagrama; o detalhe de cada nó
lista também vínculos que ficaram fora do quadro atual.

- A coluna de um equipamento indica sua classe, não distância, direção ou
  ordem física. Estar no mesmo POP não cria uma ligação.
- Linhas contínuas representam portas/fibras ligadas no inventário.
  Linhas tracejadas indicam somente pontas de cabo cadastradas, sem confirmar
  continuidade. O painel lateral permite conferir portas e fibras.
- A animação de backbone indica taxa positiva em RX/TX e não representa
  sentido do tráfego. Só usa coleta ao vivo do Zabbix com mapeamento,
  as duas taxas válidas e prazo vigente. Com movimento reduzido,
  o realce permanece estático. Leituras ausentes, antigas ou de simulação
  não são mostradas como tráfego zero nem como estado atual. Os estados
  das portas se limitam à telemetria de PON do painel NOC; outras portas
  podem estar registradas sem monitoramento de estado.
- A tela não altera o inventário, não chama equipamentos e não inclui
  assinantes nem coordenadas de clientes. Use **Explorar vínculos no mapa**
  para investigar um elemento no painel existente.

Use **Escala do diagrama** para ajustar à largura disponível ou ampliar os detalhes. O quadro é rolável quando a topologia excede a área disponível.
