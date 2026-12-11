# Piloto: alerta automático de PON

A migração 036 completa o fluxo de impacto, sem depender de uma importação
NetBox para testes. Não habilite fontes reais ou Telegram enquanto o piloto
não estiver validado. Use o mesmo projeto Compose da instalação, preservando
os volumes e validando o backup antes de migrar.

## 1. Pré-requisitos do piloto

- [Zabbix e NetBox](piloto-zabbix-netbox.md): acesso HTTPS válido da VM,
  leitura restrita, grupo piloto. NetBox fornece o inventário, não o estado
  das sessões ou as fusões de fibra na rua.
- Uma OLT e sua porta PON, CTOs com coordenadas, caminhos OLT → PON →
  splitter → CTO → ONU, clientes e serviços PPPoE correlacionados. Não
  deduza a CTO de um cliente apenas por proximidade.
- Uma fonte RADIUS de leitura: configure a opção e os segredos de
  [Accounting](../README.md#radius-accounting). O Accounting deve fornecer
  registros de início/encerramento e Interim-Update recentes. Uma sessão
  perdida sem encerramento confirmado fica sem evidência.
- Confirme com o responsável pelos alarmes o item e os valores da PON
  indisponível e parcialmente afetada, e os valores de recuperação.
  Um exemplo de formato sem credenciais ou dados de clientes é suficiente.

## 2. Configurar alarme de PON

O formato abaixo é **fictício**, não é uma lista de chaves de fabricante.
Acrescente `pon_alarms` ao JSON existente em
`.secrets/radius/diagnostics.json`, preservando as outras regras:

```json
{
  "pon_alarms": [
    {"olt":"OLT-PILOTO","pon":"0/1/0","kind":"pon_down","key":"piloto.pon.down[0/1/0]","active_value":1,"clear_value":0,"max_age":180},
    {"olt":"OLT-PILOTO","pon":"0/1/0","kind":"pon_partial","key":"piloto.pon.partial[0/1/0]","active_value":1,"clear_value":0,"max_age":180}
  ]
}
```

Informe o código cadastrado da OLT, o rótulo exato da porta, a chave real
do item do host **vinculado** à OLT e os valores comprovados. O mapeamento
de item `pon_state` já existente também sinaliza PON indisponível e online;
uma regra explícita de `pon_down` prevalece. Para alarmes Zabbix que só
existem como eventos de trigger e não têm item com estados representáveis,
será necessário revisar a expressão/contrato antes de mapeá-los. Não
interprete nomes de eventos nem valores de tráfego como estado PON.

Defina `SOUL_DIAGNOSTIC_RULES_FILE=/run/soul-radius/diagnostics.json`.
A configuração é montada somente para leitura e precisa estar disponível
para API e worker.

## 3. Coordenadas: fonte autorizada

O padrão `SOUL_RADIUS_LOCATIONS_SOURCE=inventory` usa coordenadas já
importadas/revisadas no inventário, sem consulta externa de instalações.

Se as instalações estiverem em uma origem RADIUS (ou uma visão de ERP/CRM
 disponibilizada pelo responsável por essa origem), configure
`SOUL_RADIUS_LOCATIONS_SOURCE=radius`. O adaptador usa o mesmo
`SOUL_RADIUS_SOURCE` e os segredos de leitura:

- PostgreSQL/MySQL: visão previamente disponibilizada **pelo administrador
  da fonte**, com nome `pppoe_locations` e colunas
  `username, longitude, latitude`, uma linha por login exato. Não execute
  alteração na fonte a partir do Maps NOC.
- REST: no segredo `rest.json`, acrescente `locations_url` (mesma origem
  HTTPS já autorizada), opcionalmente `locations_collection` (padrão
  `locations`) e `location_fields` para mapear os nomes canônicos.
  O endpoint de leitura aceita até 100 parâmetros `username`, repetidos
  na query, e retorna no máximo uma linha por login solicitado.
  Exemplo de corpo fictício:
  `{"locations":[{"username":"assinante@example.test","longitude":-38.1,"latitude":-4.5}]}`.

As posições são WGS84, não podem ser 0,0 e não são exibidas nos incidentes.
Conflitos, valores inválidos e falta de posição não contam como localização
confirmada. A consulta ocorre apenas nas PONs alarmadas, e falhas dessa
consulta não interrompem o alerta de impacto.

## 4. Rodar o worker sem Telegram

Atualize API e migrações com backup validado. Mantenha
`SOUL_INCIDENTS_TELEGRAM=false`. Num ambiente descartável com fontes demo,
use `SOUL_INCIDENTS_MODE=demo`. Para fontes reais, somente depois de
homologar os mapeamentos, use `live`. Aplique as variáveis no mesmo
Compose usado na instalação e recrie API/worker autorizadamente.

```bash
# Exemplo para instalação base; use o nome do seu projeto existente.
docker compose -p soul-maps-noc-limpo --profile inventory --profile incidents up -d --build incident-worker
docker compose -p soul-maps-noc-limpo --profile inventory --profile incidents logs --tail=50 incident-worker
```

Para produção, use o mesmo perfil no wrapper `scripts/production.sh`.
O serviço consulta periodicamente as fontes (30 s por padrão), sem precisar
de uma aba aberta. Não induza uma queda real para testar.

No painel, verifique **Localização de falhas**, **Impacto por CTO** e
**Histórico de incidentes**. Uma CTO com todos os clientes conhecidos offline
fica destacada; CTO mista ou potencial tem legenda própria. O mapa não
recebe pontos de assinantes pela camada de incidentes.

## 5. Telegram e aceitação

Só depois da validação, configure o token do bot, grupo privado autorizado
e URL HTTPS protegida do Maps NOC conforme
[Incidentes e avisos no Telegram](../README.md#incidentes-e-avisos-no-telegram).
Habilite o envio explicitamente. O aviso contém a região de referência
(cidade/POP), as CTOs identificadas, o total de clientes **vinculados**
à PON e quantos estão offline, online ou sem evidência, e o link do
incidente para conferir a localização das CTOs. Não publica dados de
clientes ou garante a localização exata de uma ruptura.

Teste de regressão (sem rede real):

```bash
cd apps/api
python -m pytest -q tests/test_pon_impact.py tests/test_incident_store.py tests/test_noc_locator.py
```

Para a máquina de estados e o transporte simulado, rode com
`SOUL_INVENTORY_TEST_DB=1` e `SOUL_DATABASE_URL` apontando para PostgreSQL/
PostGIS **descartável** atualizado. Resultados esperados:

| Cenário | Resultado |
|---|---|
| 7 offline, 4 online, 1 desconhecido, 12 clientes (serviço duplicado) | 7 de 12; duas CTOs afetadas ou mistas; saudável não marcada |
| Alarme integral, RADIUS sem dados | CTOs potencialmente afetadas, causa não confirmada; contagem offline indisponível |
| Estado óptico vencido ou fonte indisponível | Não fecha incidente por silêncio |
| Normalização explícita e clientes online após alarme | Um aviso de recuperação |
| Mesma coleta repetida | Nenhum aviso duplicado |

O conjunto sintético é executável antes da integração. A lista de clientes é
limitada aos serviços ativos **vinculados** no Maps NOC; associações ausentes
devem ser completadas para que o total corresponda à PON inteira.
