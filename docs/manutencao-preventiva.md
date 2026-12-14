# Manutenção preventiva GPON

Após aplicar a migração **041**, atualizar a API, o coletor Zabbix e a interface,
abra os **Detalhes** da porta óptica de entrada de uma ONU ou de uma porta PON
na ficha de equipamento. Clique em **Ver histórico preventivo** (3, 7 ou
14 dias). A ONU mostra os pontos RX medidos em dBm e, quando disponível para
o mesmo caminho, uma linha tracejada da **estimativa de hoje**. A PON mostra
as medianas diárias das medianas individuais de RX, com o número de ONUs
observadas por dia; esse conjunto de ONUs pode variar. Não há consulta
a `history.get` no Zabbix, nem preenchimento de lacunas.

Em **Camadas → Visualizações operacionais → Prevenção óptica**, abra a
análise e habilite os anéis roxos no mapa. A camada respeita as CTOs
visíveis e os recortes de inventário/Painel NOC. A posição usada é a da
CTO cadastrada (não a do cliente). O mapa mostra até 2.000 CTOs por consulta,
com prioridade às que têm mais ONUs com indício. O destaque expira até
60 segundos após a consulta; **Atualizar análise** reavalia as observações.
Coleta ausente, com erro ou vencida não produz destaque.

## Mapeamento e instalação

- **RX direto**: use uma entrada óptica da ONU vinculada ao host único e
  monitorado, papel `rx_power` e chave exata daquele item de recepção da ONU,
  em dBm. Não cadastre TX da ONU ou RX na OLT nessa chave.
- **RX via OLT**: reaproveita a regra explícita `optical` com `via_olt: true`.
  Requer a correlação revisada ONU–serviço–CTO–PON e host da OLT, item exato
  com `{pon}` e `{onu_id}` e caminho rastreável, único e ativo até a PON.
  A regra não é usada se a entrada já tiver chave RX direta.
- **Disponibilidade**: aceita uma regra explícita `availability` do template
  exato no host da ONU com uma entrada óptica. Para ONU sem host próprio,
  use `onu_states` declarando os **valores reais do estado individual da ONU**
  no item numérico sem unidade da OLT (não usar estado da OLT, contagem, alarme total da PON ou
  potência mW/dBm como estado). A leitura via OLT segue os mesmos vínculos e
  verificações de caminho do RX.
- **PON/CTO**: exige a correlação revisada com serviço ativo, uma única CTO
  não arquivada e uma única entrada de ONU. Histórico de RX sem correlação
  válida fica restrito à ficha da ONU. Se o vínculo ou o item mudar, a
  nova identificação inicia a própria série.

Exemplo fictício no arquivo de regras protegido servido à API e ao coletor,
junto de eventuais outras regras existentes:

```json
{
  "optical": [
    {"onu":"ONU-FICTICIA", "key":"onu.rx[{pon},{onu_id}]", "minimum_dbm":-26, "via_olt":true, "max_age":300}
  ],
  "onu_states": [
    {"onu":"ONU-FICTICIA", "key":"onu.state[{pon},{onu_id}]", "online_value":1, "offline_value":2, "max_age":300}
  ]
}
```

No Compose, a pasta `./.secrets/diagnostics` é montada somente para leitura
em `/run/soul-diagnostics`; use `SOUL_DIAGNOSTIC_RULES_FILE=/run/soul-diagnostics/regras.json`.
O acesso fica restrito ao usuário de execução dos serviços. Não publique o
arquivo operacional nem copie dados do provedor para ambiente de teste.
Recrie o coletor já configurado depois da migração e da nova imagem; não
ative nem reconfigure Zabbix/Telegram como parte da atualização da interface.

## Critérios de classificação e capacidade

- Até uma observação de RX por porta e hora UTC e a última observação de
  estado amostrada por intervalo de 15 minutos. O coletor só roda a captura
  local uma vez por bloco de cinco minutos por modo e descarta leituras
  vencidas, fora da faixa, duplicadas ou ambíguas; uma falha desse histórico
  não invalida a coleta principal.
- **Degradação recorrente**: ao menos três dias com quatro ou mais amostras
  válidas por dia dentro do período; as medianas dos dois últimos dias
  elegíveis devem ser consecutivas, pelo menos 2 dB abaixo da primeira
  mediana elegível, e corroboradas por uma leitura recente no mesmo sentido.
  A análise não afirma que o declínio foi linear ou que ocorrerá uma falha.
- **Intermitência observada**: pelo menos duas quedas e dois retornos entre
  amostras de estado adjacentes com até 30 minutos entre elas. Intervalos
  sem amostra não são contados; flaps mais curtos podem não ser capturados.
- O histórico começa quando o novo coletor roda, separa modo real e
  demonstração, e não contém login PPPoE, endereço ou posição de assinante.
  Leituras com coleta interrompida podem ser consultadas como histórico,
  mas não confirmam um problema atual nem abrem chamados ou avisos.
- Retenção operacional de 14 dias UTC, eliminada em lotes indexados de até
  10.000 observações por captura. O limite é de 336 RX + 1.344 estados por
  entrada em 14 dias (mais uma janela parcial de retenção). Faça piloto
  com uma PON e acompanhe espaço de banco, latência e log de captura antes
  de habilitar regras para milhares de ONUs. Esta entrega não homologou
  valores de fabricante ou links reais.
