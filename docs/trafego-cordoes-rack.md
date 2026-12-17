# Fluxo de dados nos cordões do rack

Em **POP → rack → Elevação 2D / Rack 3D / Cabeamento**, a camada de cordões
apresenta estados operacionais e pulsos direcionais. O botão **Animar tráfego
real** desliga o movimento, sem desativar a leitura. A preferência de movimento
reduzido do sistema também suprime as animações.

A porta só pisca quando está UP e tem amostra local positiva de RX/TX
em modo real. Verde fixo não necessariamente significa taxa zero;
pode faltar taxa válida. As pontas dos caminhos terminam no rótulo da
porta real do inventário. O rótulo é uma sobreposição esquemática, não
uma coordenada calibrada sobre a fotografia. Para cordão duplex no DIO,
TX e RX têm caminhos separados; o LED fica somente na ponta ativa.

- Verde: UP observado nas pontas ativas. Com taxa RX/TX positiva comprovada,
  aparecem pulsos direcionais; sem taxa válida, fica estático (não presume
  utilização zero). Duas pontas ativas devem ter estado UP recente.
- Vermelho: DOWN observado em pelo menos uma ponta monitorada. Não afirma
  rompimento físico do cordão.
- Cinza: estado desconhecido, coleta vencida, demonstração ou falta de mapeamento.
- Em conexão com DIO/ODF/splitter passivo, observa-se somente a ponta ativa;
  isso não é confirmação de sinal na ponta passiva.

Clique no cordão (ou use Tab e Enter) para consultar as taxas A→B e B→A.
Para A→B preferimos TX de A; RX de B é usado se TX não estiver disponível.
Se as duas medidas forem contraditórias (zero e positiva), omite-se o fluxo
naquela direção. Taxa acima da referência nominal com margem de 5% também
fica inconclusiva. Os pulsos verde-claro e azul representam os dois sentidos.
A duração varia de 0,8 a 3,4 s conforme a fração da velocidade nominal
cadastrada quando esta é conhecida e coerente com as pontas; quando desconhecida,
é constante. Não é simulação de pipelining/pacotes nem teste de negociação.

## Configuração no Zabbix e Maps NOC

1. Vincule o equipamento ao host correto de Zabbix, em modo real.
2. Na ficha da porta, configure a chave de estado operacional IF-MIB (role
   `interface_state`, 1 UP/2 DOWN). PON também pode usar a regra PON existente.
3. Em **Chave de tráfego RX** / **Chave de tráfego TX**, informe as chaves exatas
   dos itens da mesma interface, já processados em taxa por segundo; não informe
   contadores acumulados. Chaves de estado, RX e TX devem ser distintas.
   Os mapeamentos existentes `traffic_in` e `traffic_out` por template são usados
   apenas quando não há chave individual e o rótulo da porta é inequívoco.
   É possível mapear switches de qualquer fabricante com os campos individuais.
4. Verifique unidade no item: bps, Bps, Kbps, Mbps, Gbps, b/s ou B/s. Bps/B/s
   são convertidos em bits/s; unidade incompatível ou contador não é aceito.
5. Confira se há amostras válidas no cache local e se ambas as pontas ativas
   têm estado UP. A leitura do rack é atualizada a cada 15 s, com expiração
   independente da próxima coleta. TTL máximo 180 s e a validade menor
   entre item, estado e coletor. Dados demo nunca animam o fluxo.

A migração 055 adiciona duas chaves opcionais por porta, com histórico de edição
existente e sem modificar portas já cadastradas. A API GET
`/api/v1/monitoring/port-states?site_id=...` retorna taxas atualizadas como
campo aditivo `traffic` junto aos estados. Lê somente o cache autorizado;
não configura Zabbix, não grava telemetria, não altera equipamentos.
A homologação com a rede real permanece pendente.
