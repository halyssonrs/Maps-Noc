# Monitoramento óptico do backbone

Em **Engenharia → Óptica do backbone**, escolha um enlace cadastrado.
O painel apresenta as pontas A e Z separadas. Os números de canal são
os cadastrados no mapeamento, não rótulos deduzidos pelo modelo do
transceptor. Itens sem canal podem representar, por exemplo, a
temperatura do módulo ou o FEC da interface. O painel lê apenas o
cache Zabbix do Maps NOC a cada 15 segundos enquanto está aberto e
visível. **Atualizar leituras do cache** não aciona a coleta.

## Configuração opcional, somente leitura

1. No inventário, confira o código do enlace, o código de cada unidade
   e o rótulo literal de cada porta usada no enlace. Em **Zabbix**,
   confira o único host vinculado e monitorado por equipamento. Copie
   o identificador exibido no Maps NOC, incluindo o prefixo; ele pode
   ser diferente da ID numérica no Zabbix.
2. Para cada leitura, confira na fonte o item, a direção TX/RX e o
   canal físico ou óptico a que se refere. A chave e a unidade devem
   corresponder ao cache. Não use valores emitidos como mW, escalas
   inteiras sem conversão ou centésimos de dBm: configure itens que já
   entreguem a unidade indicada. Não há inferência de fabricante,
   transceptor, potência típica, conversão ou soma de dBm.
3. O responsável pela VM aprova e salva o JSON em
   `.secrets/diagnostics/backbone-optics.json`, protegido como os
   outros arquivos de diagnóstico. Defina
   `SOUL_BACKBONE_OPTICS_FILE=/run/soul-diagnostics/backbone-optics.json`
   no ambiente Compose da API; a pasta já é montada somente leitura.
   O arquivo não contém token, endereço ou senha. Não publique
   identificadores, chaves e limites reais no repositório.
4. Em uma sessão de administração da VM, valide a sintaxe com o mesmo
   projeto/arquivos Compose da API e a permissão local adequada:

   ```bash
   docker compose exec -T api python -c 'import sys; from app.backbone_optics import BackboneOpticsConfig; BackboneOpticsConfig.model_validate_json(sys.stdin.buffer.read()); print("Estrutura válida")' < .secrets/diagnostics/backbone-optics.json
   ```

   A validação de estrutura não confirma o significado dos itens nem
   que os hosts/portas existam. A variável nova precisa estar presente
   no contêiner após a atualização da API. Não há migração. Sem a
   variável o painel indica que não há mapeamentos.

### Exemplo fictício

Use `mode: live` apenas com cache real. Use `mode: demo` exclusivamente
com hosts de IDs `demo:…` em ambiente sintético; a demonstração normal
não cria estes itens. Estes nomes de item e limites são fictícios:
**não são especificações de nenhum modelo nem devem ser copiados para
o enlace real**.

```json
{
  "mode": "live",
  "endpoints": [
    {
      "link_code": "BB-LAB-100G",
      "side": "a",
      "asset_code": "CORE-LAB-01",
      "port_label": "100G-1",
      "host_id": "live:ficticio:101",
      "readings": [
        {
          "metric": "rx_power", "lane": 1,
          "item_key": "lab.rx[porta1,canal1]", "unit": "dBm",
          "minimum": { "value": -18 },
          "maximum": { "item_key": "lab.rx.max[porta1,canal1]" }
        },
        {
          "metric": "tx_power", "lane": 1,
          "item_key": "lab.tx[porta1,canal1]", "unit": "dBm"
        },
        {
          "metric": "temperature",
          "item_key": "lab.temp[porta1]", "unit": "°C"
        },
        {
          "metric": "fec_corrected_total",
          "item_key": "lab.fec.corrected[porta1]", "unit": "codewords"
        },
        {
          "metric": "fec_uncorrectable_rate",
          "item_key": "lab.fec.uncorrectable.rate[porta1]", "unit": "codewords/s"
        }
      ]
    }
  ]
}
```

Adicione a ponta `"side":"z"` com seu equipamento, porta e host.
Um mesmo item de leitura não pode aparecer em duas pontas, canais
ou métricas no mesmo host. As métricas também incluem
`fec_uncorrectable_total` e `fec_corrected_rate`. Os itens de potência
exigem `dBm`; temperatura aceita `°C` ou `C`, conforme a unidade no
cache. FEC acumulado aceita `codewords`, `errors` ou a unidade vazia
(genérica); taxa aceita `codewords/s` ou `errors/s`. A taxa não é
calculada a partir de uma única amostra acumulada. O contador é
apresentado sem arredondamento; substituição/reinício do equipamento
pode alterar sua base. FEC não informa sozinho perda de pacotes,
ruptura ou saúde do enlace.

Os limites são opcionais por leitura de potência/temperatura,
configurados como `{"value": …}` ou obtidos de um item
`{"item_key": "chave literal"}` no mesmo host, unidade e prazo.
Escolha conscientemente o limite do modelo/leitura: não misture
sensibilidade, limiar de alarme e faixas de outro canal.
Se um limite esperado não estiver fresco ou a faixa estiver
invertida, não há conclusão de faixa. O campo
`max_age_seconds` (30–3600 s, padrão 180 s) limita cada amostra.
O cache inteiro não pode ter falha nem mais de 180 s sem sucesso.
A amostra inválida, vencida, ambígua, sem vínculo ou sem unidade
compatível fica desconhecida; não vira zero ou indicador offline.

A API local `GET /api/v1/monitoring/backbone-optics/{link_id}`
permite leitura a administradores/operadores conforme o controle
existente de monitoramento. Ela não consulta remotamente o Zabbix,
não grava telemetria, não envia alarmes e não altera estado de portas,
módulos ou equipamentos.
