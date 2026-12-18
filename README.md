# SOUL Maps NOC

Plataforma GIS para inventário de rede FTTH/GPON, monitoramento operacional e análise de impacto. Uma instalação nova começa sem inventário ou telemetria fictícios. A demonstração é reservada a ambientes de desenvolvimento explicitamente configurados.

- [Arquitetura e decisões técnicas](docs/arquitetura.md)
- [Roadmap e critérios de conclusão](ROADMAP.md)
- [Regras do projeto](AGENTS.md)

## Ambiente local

Pré-requisitos: Docker Engine em modo de contêineres Linux, Docker Compose com suporte a `up --wait` e PowerShell.

```powershell
./scripts/init-dev.ps1
docker compose up -d --wait
docker compose ps
```

O script gera um segredo aleatório em `.secrets/postgres_password` e reutiliza o arquivo nas próximas execuções. O PostgreSQL usa um volume nomeado. PostgreSQL e Redis são acessíveis na rede interna do Compose. Para consultar o inventário local, execute:

```powershell
docker compose exec postgres psql -U soul_admin -d soul_maps_noc -c "SELECT code, kind, vendor FROM noc.asset ORDER BY code;"
```

O primeiro provisionamento carrega o esquema, sem registros fictícios por padrão. Preserve o segredo enquanto reutilizar o volume. Se precisar de uma instância limpa para testes, use outro nome de projeto com `docker compose -p soul-maps-noc-test`, que provisiona seu próprio volume. Para suspender os serviços locais preservando o volume, execute `docker compose stop`.

### Dados fictícios: apenas em testes

Em um **projeto Docker descartável separado**, defina `SOUL_INVENTORY_DEMO=true` antes do primeiro provisionamento. Zabbix e RADIUS simulados exigem `SOUL_ZABBIX_MODE=demo` com o perfil `zabbix` e `SOUL_RADIUS_SOURCE=demo`, respectivamente. Para usar os exemplos locais do frontend no Vite, defina também `VITE_SOUL_DEMO=true`; esse modo não está disponível no build de produção.

Se você reaproveitar um volume que já recebeu exemplos, [audite os registros existentes antes de remover](docs/implantacao-linux.md#auditar-dados-de-demonstração-existentes). Não apague o volume para fazer essa triagem.

## Testes automatizados

```powershell
./scripts/test-stage1.ps1
```

O script valida o Compose, aguarda os serviços saudáveis e verifica geometria, cadastro de OLTs, capacidade do backbone, rastreamento por PON, impacto por cabo, correlação PPPoE, deduplicação e leitura/escrita no Redis. As alterações de teste no banco são revertidas e a chave de Redis usada pelo teste expira automaticamente.

## Módulo de mapas

O módulo em `apps/web` usa o inventário da API. Sem API, o mapa não mostra registros de exemplo. Use Node.js 20.19+ ou 22.12+ e abra a URL local indicada pelo Vite.

```powershell
cd apps/web
npm ci
npm run dev
```

Busque pelo código de um ativo cadastrado. A pesquisa padrão é local. Para habilitar a consulta explícita de endereços reais, copie `.env.example` para `.env.local` e configure `VITE_PHOTON_URL` com um endpoint Photon autorizado, HTTPS ou de mesma origem. O endpoint deve aceitar acesso do navegador por CORS quando estiver em outra origem.

Use os controles à direita para ampliar, afastar, voltar à área de demonstração, desenhar uma rota ou medir distâncias. Selecione dois ou mais pontos e conclua o traçado. As camadas importadas, rotas e medições existem durante a sessão atual. A rota segue os vértices escolhidos e a distância é a soma geodésica dos segmentos.

O botão de importação aceita GeoJSON WGS 84 e KML de até 5 MB por arquivo e 10.000 feições ativas no conjunto de camadas importadas. A leitura é feita no navegador. Links de rede do KML ficam inativos.

A cartografia usa MapLibre GL JS com os estilos gratuitos e sem chave do OpenFreeMap: Liberty, Bright, Positron, Dark e Fiord. O seletor ao lado dos controles do mapa troca a base sem recarregar a página, preservando equipamentos, cabos, clientes, traçados, filtros e a visão; as camadas NOC são reinstaladas sobre o novo estilo e a atribuição © OpenStreetMap contributors · OpenFreeMap fica no mapa. O padrão é Dark; `VITE_BASEMAP_STYLE` aceita as cinco URLs, uma URL customizada (exibida como Personalizada) ou `offline` para iniciar na base esquemática. Se o estilo ou os primeiros tiles estiverem indisponíveis, a aplicação mantém um fundo local sem ruas inventadas, identificado na barra inferior. [OpenFreeMap](https://openfreemap.org/quick_start/) · [Licença dos dados do OpenStreetMap](https://www.openstreetmap.org/copyright)

### Testes do mapa

```powershell
npx playwright install chromium
npm run build
npm test
```

A suíte usa a base esquemática para testar os fluxos de forma independente da rede. Defina `SOUL_TEST_ONLINE=1` para incluir o teste com cartografia pública e atribuição, ou `SOUL_BROWSER_EXECUTABLE` para usar um Chromium instalado localmente.

## Cadastro georreferenciado

O perfil `inventory` provisiona a API FastAPI e aplica as migrações no volume PostgreSQL existente. Execute a partir da raiz do projeto.

```powershell
./scripts/init-dev.ps1
docker compose --profile inventory up -d --build
docker compose --profile inventory ps
```

Execute o frontend conforme [Módulo de mapas](#módulo-de-mapas). O Vite encaminha `/api/v1` para a API local na porta 8000. O contrato OpenAPI está disponível em `http://127.0.0.1:8000/docs`. O perfil inicia com um banco novo sem dados fictícios. Uma atualização não remove nem sobrescreve registros de um volume existente.

1. Abra **Inventário → Cadastro**. Crie POPs, OLTs, postes, caixas de emenda, CTOs, splitters, ONUs, cabos ou clientes. Digite as coordenadas ou selecione a posição no mapa. Para cabos, adicione os vértices em sequência e indique as fibras e os postes do traçado.
2. Cadastre as **portas PON** em OLTs e as **portas ópticas** de entrada e saída dos demais elementos aplicáveis.
3. Em **Conexões**, relacione as portas de montante e jusante. Selecione uma fibra para um trecho de cabo, divisão para a passagem interna de um splitter ou emenda/jumper para continuidade óptica.
4. No cadastro do cliente, vincule um código de serviço e um login PPPoE à entrada da ONU. Em **Caminho óptico**, escolha o cliente e o serviço e veja o percurso no mapa e em ordem de portas.
5. Consulte a ocupação na categoria **CTO**. O indicador considera saídas com uma ligação externa. A capacidade é editável e fica limitada pelo número de saídas já cadastradas.

A ação **Exportar documentação** gera um JSON com coordenadas, notas, relações e ocupação. Para experimentar o cenário completo, selecione **Cliente Aurora · CLI-DEMO-01**. O caminho passa pela porta PON `0/1/0`, dois splitters, a caixa de emenda `CEO-DEMO-01` e a `CTO-DEMO-01`.

### Modelos de equipamento e lançamento de cabos

- Em **Inventário → Catálogo**, crie modelos reutilizáveis com fabricante, referência e configuração de portas. Ao cadastrar um equipamento pelo modelo, as portas são geradas junto com o registro. Um splitter de entrada única já recebe suas ligações internas de divisão. A ficha mostra as portas livres, conectadas, em passagem interna ou vinculadas a um serviço ativo.
- Para cabos, defina construção, fabricante, modelo, quantidade de fibras e fibras por tubo. No cadastro, escolha o modelo ou informe a contagem manualmente. Use **Traçar cabo no mapa** para marcar vértices, desfazer o último e aplicar a rota ao formulário.
- A ficha do cabo mostra metragem do traçado, reserva técnica, total e ocupação por fibra. Quando o modelo define tubos, a ficha agrupa as fibras pela ordem de lançamento. Cadastros antigos continuam com sua numeração original.

O perfil `inventory` aplica a migração 003 no banco existente. As fichas, seus modelos e o número de série fazem parte da exportação do inventário.

### Portas ópticas e histórico

- A ficha de uma porta óptica mostra posição, equipamento, serviço ativo (quando a porta de entrada da ONU é vinculada), métrica do Zabbix, histórico e o botão **Editar óptica**.
- O formulário permite registrar tipo e mídia, conector, classe de saída, potência de transmissão e recepção, limiares mínimos de recepção, perda máxima estimada e um comentário técnico. A alteração é versionada: a rota `/api/v1/ports/{id}/optical` exige a `revision` atual, recusa edição concorrente com `409` e grava cada campo em `noc.port_history`.
- A leitura por porta (`/api/v1/ports/{id}/detail`) conecta a porta ao equipamento, ao POP e, quando houver, ao serviço ativo da ONU. O modo Zabbix é opcional: informe uma chave de item e um papel (`tx_power`, `rx_power`, `pon_state` ou `availability`). O painel mostra valor, unidade, host, momento da amostra e uma qualidade `fresh`, `stale` ou `unavailable`; a tolerância máxima de idade é de 300 segundos por padrão e pode ser ajustada no formulário.
- Para criar equipamentos dentro do mapa, use as ferramentas **OLT**, **ONU**, **DIO** e **Switch** no editor de registro. A ficha do equipamento abre as portas já cadastradas e o editor de óptica. Portas não possuem coordenada própria; elas pertencem ao equipamento e são localizadas pela ficha do equipamento.
- A migração 009 adiciona os campos ópticos à `noc.port`, cria `noc.port_history`, incrementa `revision` e atualiza `updated_at` em cada alteração. O grant do bootstrap libera leitura e inserção no histórico para a API.

O fluxo com banco descartável pode ser validado com `SOUL_INVENTORY_TEST_DB=1`; os testes de validação do modelo rodam sem banco e o teste de atualização/histórico é pulado na ausência do banco. Neste ambiente, a suíte completa passou **38/38** com PostgreSQL 18.6 e PostGIS 3.6.4, incluindo a aplicação das migrações 010 e 011, o rack com capacidade derivada, o slot de uma unidade funcional acima da capacidade da unidade e o teste de atualização/histórico.

### Testes do inventário

Com um banco descartável que contenha as migrações e a demonstração, configure `SOUL_DATABASE_URL` localmente e execute:

```powershell
cd apps/api
python -m pip install -r requirements-test.txt
$env:SOUL_INVENTORY_TEST_DB = '1'
python -m pytest -q
```

Com a API disponível, execute a suíte de interface no diretório `apps/web`:

```powershell
$env:SOUL_TEST_INVENTORY = '1'
npm test -- inventory.spec.ts
```

## Integração Zabbix

Para habilitar **Zabbix e NetBox em uma VM Linux nova**, siga o [guia integrado de preparação e testes](docs/piloto-zabbix-netbox.md). Para uma instalação existente com frontend Windows e acesso VPN, use o [roteiro de ativação isolada do Zabbix](docs/zabbix-vpn.md).

O perfil `inventory` aplica a migração 004. Na instalação local, o coletor só sobe com o perfil `zabbix`; sem configuração, não há coleta simulada. Na interface, abra **Zabbix** para consultar grupos, hosts, itens, problemas ativos e telemetria. Vincule um host a um equipamento do inventário para exibir a disponibilidade no mapa. **Sincronizar** solicita uma nova coleta ao processo em segundo plano.

No simulador, Huawei aparece online, Parks offline, ZTE com amostras desatualizadas e Intelbras com informação indisponível. Os templates `SOUL Demo <fabricante>` são exemplos sintéticos.

### Conexão de leitura

1. No Zabbix, use um usuário dedicado com acesso de **leitura** aos grupos desejados e um API token associado a ele. Limite a função de API aos métodos `hostgroup.get`, `host.get`, `item.get`, `problem.get` e `trigger.get`. O conector consulta `apiinfo.version` antes de autenticar. [Permissões e tokens do Zabbix](https://www.zabbix.com/documentation/current/en/manual/web_interface/frontend_sections/users/api_tokens)
2. Após executar `./scripts/init-dev.ps1`, guarde somente o token em `.secrets/zabbix/token`. Configure `SOUL_ZABBIX_MODE=live`, `ZABBIX_URL` com o frontend HTTPS do Zabbix e, opcionalmente, `ZABBIX_GROUP_IDS` com IDs numéricos separados por vírgula. O intervalo padrão é de 60 s, ajustável em `ZABBIX_INTERVAL_SECONDS`. Para uma CA interna, coloque o certificado PEM na pasta de segredos do Zabbix e configure `ZABBIX_CA_FILE=/run/soul-zabbix/<arquivo>.pem`.
3. Execute `docker compose --profile inventory --profile zabbix up -d --build`. Após a coleta, localize o host pelo grupo, vincule o equipamento e configure as regras em **Zabbix → Mapeamentos**.

### Mapeamento por fabricante

Escolha **Huawei, Parks, ZTE ou Intelbras** e informe o nome do template vinculado ao host. A regra aceita `*` e `?` no nome do template. Use a chave de item observada em **Itens monitorados**. Substitua a parte da chave referente à interface ou à porta por `{target}`. Para contagens de ONU no nível da OLT, use a chave exata para exibir o total. Uma contagem ausente fica indisponível.

| Métrica | Exemplo do simulador | Configuração |
| --- | --- | --- |
| Disponibilidade | `icmpping` | Chave exata, valores online/offline e validade da amostra. Sem regra, usa a interface principal, com prioridade para SNMP. |
| Tráfego RX ou TX | `net.if.in[{target}]`, `net.if.out[{target}]` | Use um item que já represente taxa e informe sua unidade original. O painel converte a taxa para bit/s. |
| Estado PON | `pon.state[{target}]` | Informe os valores numéricos que o template usa para online e offline. |
| ONUs online ou offline | `pon.onu.online[{target}]`, `pon.onu.offline[{target}]` | Aplique as chaves disponíveis no seu template. As duas contagens são independentes. |

O mapa consulta a API local a cada 15 s. O estado **Offline** indica que a última evidência válida do Zabbix registrou falha. **Desatualizado** indica que a evidência ultrapassou sua validade. **Indisponível** indica ausência de vínculo, item ou amostra válida. Sem regra de disponibilidade, o estado indicado pela interface expira após 180 s sem nova coleta.

O coletor guarda dados numéricos de itens e seus horários de coleta. Itens textuais continuam listados por nome e chave. Problemas de trigger vêm de `problem.get` e são associados aos hosts pelo trigger. [API de itens](https://www.zabbix.com/documentation/7.4/en/manual/api/reference/item/get) · [API de problemas](https://www.zabbix.com/documentation/7.4/en/manual/api/reference/problem/get)

## Integração NetBox (somente leitura)

### Elevação de rack importada

Marque **Racks** na prévia de importação. A aplicação confirmada cria ou vincula o rack ao POP e traz a montagem dos equipamentos: unidade inicial, altura em U, face e ocupação em profundidade. A prévia lista **Montagem no rack** separadamente do cadastro do equipamento e mostra conflitos, como posição fora do rack, sobreposição ou montagem manual diferente. A migração 033 também permite corrigir vínculos antigos que apareciam como importados sem um rack local.

No mapa, abra a casinha do POP, selecione o rack e alterne **Frente** e **Traseira**. O **Rack 3D** abre por padrão nos racks locais e importados. A vista mostra o gabinete inteiro: moldura, trilhos, unidades livres, lateral em perspectiva, porta e organizador. Use **Fechar porta do rack** para ver o gabinete fechado ou deixe aberto para inspecionar os equipamentos. **Mostrar ligações** desenha os cabos sobre o painel da face exibida, entre as portas esquemáticas quando visíveis. No painel frontal calibrado, as pontas seguem os encaixes conhecidos. Nos demais, usam portas rotuladas do esquema quando visíveis. A canaleta lateral é apenas visual. Use **Girar rack** para mudar o ângulo ou **Elevação 2D** para ler as posições sem perspectiva. A profundidade do gabinete é ilustrativa; o modelo não representa dimensões físicas reais. Um equipamento multi-U ocupa toda a altura informada pelo NetBox, inclusive meio U; se for de profundidade total, a outra face mostra a área bloqueada. Unidades 0U ou sem posição ficam em uma lista separada, sem inventar um slot. A frente pode exibir fotos do catálogo; sem foto, o desenho usa os ícones e as cores do inventário. Racks manuais continuam disponíveis.

Para exibir a **foto frontal**, abra **Inventário → Catálogo → Equipamentos**, crie ou edite o modelo e adicione a imagem do painel frontal (PNG, JPEG ou WebP, até 512 KiB). Equipamentos com o modelo diretamente vinculado usam essa foto. Sem vínculo explícito, o POP usa a foto se houver um único modelo no catálogo que corresponda ao tipo, ao fabricante e ao modelo do equipamento, inclusive nos registros trazidos do NetBox. Use a identificação completa do fabricante e modelo; diferenças em maiúsculas e espaços são ignoradas, mas variantes distintas não são misturadas. A mesma foto aparece nos POPs sem recadastrar as unidades. Na traseira do rack, em correspondências ambíguas ou se a foto estiver indisponível, aparece o ícone. Use fotos próprias ou autorizadas.

No POP, abra **Visão do rack → Cabeamento**. Para manter uma ligação OLT → DIO/ODF, escolha um cordão óptico do catálogo e selecione a saída PON/óptica da OLT e a entrada do DIO/ODF. O switch também pode ser ligado a outro switch, à OLT pelo uplink (não pela PON), a um MikroTik/roteador ou ao DIO/ODF por portas ópticas. Para switch–switch, switch–OLT ou switch–roteador com portas Ethernet, escolha **Cabo Ethernet**, sem modelo óptico. Clique em duas portas livres da face exibida. A linha tracejada é uma prévia e só **Confirmar ligação** grava o vínculo no Maps NOC. A migração 035 permite cadastrar portas ópticas em switches e roteadores; portas ausentes podem ser cadastradas em **POP → Portas → Nova porta**. A migração não inventa interfaces nem ligações, e nenhum equipamento ou NetBox é configurado. Conexões que chegam a outra face aparecem apenas nos detalhes. O desenho das portas e o trajeto são esquemáticos.

A aplicação altera só a representação local, nunca escreve no NetBox. Trocas de posição entram em uma nova prévia, e uma remoção informada pelo NetBox é sinalizada para revisão, preservando a montagem importada e o equipamento do Maps NOC. Racks com mais de 60U ou conflitos fora do escopo precisam de análise; nenhuma altura é truncada. Para testar, comece por um único POP com um certificado HTTPS válido e token de leitura.

Referência: [montagem de dispositivos no NetBox](https://netbox.readthedocs.io/en/stable/models/dcim/device/).


Em Docker, guarde o token em `.secrets/netbox/token` e defina `NETBOX_URL` na configuração local. A API monta somente essa pasta em modo leitura. Veja o [guia do piloto em VM](docs/piloto-zabbix-netbox.md).

O painel **NetBox** lê POPs (sites), racks, fabricantes, modelos, equipamentos, interfaces, endereços IP, prefixos, VLANs e conexões do NetBox e propõe uma atualização do inventário local. A integração é somente leitura no NetBox: todas as chamadas são GET. Nada é criado ou alterado no NetBox. A escrita ocorre apenas no inventário local e apenas depois de uma prévia persistida, com contadores visíveis e confirmação explícita do operador.

No painel, a aba **Importar** verifica a fonte, lista os POPs e permite escolher o escopo (todos ou POPs específicos) e os conteúdos. **Analisar e criar prévia** consulta o NetBox e monta o plano com as ações Criar, Atualizar, Ignorar e Conflito. A prévia mostra contadores, filtros e paginação; itens em conflito não são aplicados. A aplicação exige a caixa de confirmação e o token gerado para aquela prévia; uma segunda aplicação é rejeitada. A aba **Importados** mostra os registros locais vinculados ao NetBox, com o último ação e o último vínculo.

### Configuração

1. Aplique a migração 020 (`infra/db/migrations/020_netbox_integration.sql`) e garanta as permissões da API nas tabelas `noc.netbox_*` (o `infra/db/inventory-upgrade.sql` aplica a migração e as permissões).
2. Configure a URL da API (incluindo `/api`), um token de leitura e, em uma CA interna, o caminho do PEM:

| Variável | Uso |
| --- | --- |
| `NETBOX_URL` | Base da API, por exemplo `https://10.167.59.30/api`. Fora de localhost, exige HTTPS. |
| `NETBOX_TOKEN` | Token de leitura. Evite variável de ambiente compartilhada; prefira `NETBOX_TOKEN_FILE`. |
| `NETBOX_TOKEN_FILE` | Caminho do arquivo com o token, lido a cada cliente criado. |
| `NETBOX_CA_BUNDLE` | Caminho do PEM da CA corporativa. A verificação TLS é obrigatória; não há opção para desligá-la. |
| `NETBOX_TIMEOUT` | Timeout em segundos (1–120; padrão 20). |

O token nunca é gravado no banco, em respostas ou em logs. O serviço aceita apenas URLs HTTPS fora de localhost.

### Endpoints

- `GET /api/v1/netbox/status` — configuração, versão, host e último erro.
- `GET /api/v1/netbox/sites` — POPs com contagens de equipamentos, racks, prefixos e VLANs.
- `GET /api/v1/netbox/objects?object_type=&action=&limit=&offset=` — registros locais vinculados.
- `POST /api/v1/netbox/preview` — gera a prévia (201) com `preview_id`, `token`, `counts` e `total`.
- `GET /api/v1/netbox/previews/{id}?object_type=&action=&q=&limit=&offset=` — itens da prévia com filtros e paginação.
- `GET /api/v1/netbox/previews?limit=` — histórico de prévias.
- `POST /api/v1/netbox/previews/{id}/apply` — aplica com `{"token": "..."}`.

O `token` é a confirmação da prévia: ele não autoriza outra aplicação e não expõe acesso de escrita ao NetBox.

### Validação e limites

A integração foi validada com um servidor NetBox simulado, sem dados reais: paginação, autenticação, TLS, plano misto, token errado e prévia já aplicada. Passaram o build do frontend, os testes de montagem do app completo e a suíte de API (33 passando; 37 ignorados por dependência de banco).

A validação no servidor real ainda não conclui o handshake TLS. Em 2026-12-08, o certificado de `10.167.59.30` é autoassinado (CN=netbox, sem SAN para o IP) e expirou em 2026-07-19; o backend retorna `reachable: false` com "Certificado HTTPS inválido..." e não consegue ler a versão. O `apps/api/scripts/check_netbox.py` mostra o certificado e falha sem escrever no NetBox. Para concluir, renovar o certificado com SAN para `10.167.59.30` (ou usar o nome `netbox`) e fornecer o token de leitura em `NETBOX_TOKEN_FILE` com permissão 600. A validação com servidor falso foi mantida para não desligar a verificação.

## RADIUS Accounting

No mapa, abra **RADIUS**. A aba **Sessões ativas** mostra sessões abertas com registro recente. **Histórico de disponibilidade** lista os intervalos de conexão, o último registro, a duração observada e o NAS. Use o username completo para consultar um assinante. No cenário fictício, `demo01@example.test` tem uma sessão ativa e uma encerrada, e `demo02@example.test` tem uma sessão com atualização atrasada.

A API consulta uma fonte por instalação, sob demanda, pelo perfil Compose `inventory`. O padrão é `SOUL_RADIUS_SOURCE=disabled`. Para configurar outro adaptador, execute `scripts/init-dev.ps1` e coloque o arquivo indicado em `.secrets/radius/`. A API recebe esse diretório com montagem somente leitura. Restrinja os arquivos ao administrador e ao usuário de execução da API.

| SOUL_RADIUS_SOURCE | Arquivo | Contrato da fonte |
| --- | --- | --- |
| `postgres` | `postgres_dsn` | DSN libpq de uma conta com SELECT na relação `radacct`. Use TLS com verificação do servidor (`sslmode=verify-full`) e configure a CA no contêiner. |
| `mysql` | `mysql.json` | Objeto com parâmetros do PyMySQL como `host`, `port`, `user`, `password`, `database`, `ssl_ca`, `ssl_verify_cert` e `ssl_verify_identity`. Use uma conta com SELECT e TLS verificado. O mesmo contrato se aplica ao MariaDB. |
| `rest` | `rest.json` | Objeto com `url` HTTPS e, quando necessário, `token` Bearer somente leitura. Os campos opcionais `collection` e `fields` adaptam o formato do provedor. |

Os adaptadores SQL leem as colunas `acctuniqueid`, `username`, `nasipaddress`, `acctstarttime`, `acctstoptime`, `acctupdatetime` e `acctsessiontime`. Use uma origem dedicada a PPPoE ou uma visão `radacct` previamente disponibilizada pelo responsável pela fonte, restrita aos assinantes PPPoE. Datas sem fuso devem representar UTC. Ajuste `SOUL_RADIUS_MAX_AGE_SECONDS` ao intervalo de Interim-Update do NAS e à tolerância de atraso. O padrão é 900 segundos. Recrie o serviço `api` após alterar as variáveis.

### Contrato para APIs de Accounting

O adaptador envia GET com `limit` e `offset`, além de `username` quando informado (correspondência exata). Para sessões ativas, envia `active=true` e `updated_since` em ISO 8601. A fonte deve aplicar os filtros antes da paginação e ordenar por início e identificador decrescentes. O limite solicitado inclui um registro extra para detectar a próxima página. Uma resposta pode ser uma lista JSON ou um objeto com a lista em `sessions`.

Cada registro tem `id` único, `username`, `nas`, `started`, `stopped`, `updated` e `seconds`. Horários usam ISO 8601. Os campos NAS, encerramento, atualização e duração aceitam null. Por exemplo, uma API com a lista em `results` e o identificador em `sessionId` usa a configuração abaixo. O arquivo com token fica apenas no diretório de segredos.

```json
{
  "url": "https://accounting.example.test/sessions",
  "collection": "results",
  "fields": { "id": "sessionId" }
}
```

Para consultar pelo SOUL, use `POST /api/v1/radius/sessions` com JSON, por exemplo `{"username":"demo01@example.test","active":false,"limit":25,"offset":0}`. Essa operação apenas consulta. A resposta inclui a origem, a hora da consulta, as sessões e o indicador `has_more`. Uma origem indisponível resulta em HTTP 503. O histórico cobre os registros retidos na fonte.

## Correlação FTTH

Abra **Correlação** no mapa. Em **Vínculos**, filtre pelo código do cliente, login PPPoE ou serial da ONU. Selecione **Associar** para vincular um serviço cadastrado ou **Revisar** para atualizar uma associação. **Conferir RADIUS** consulta o registro de sessão mais recente para o login exato. **Localizar** centraliza o mapa nas coordenadas atuais do cliente.

A associação exige um serviço ativo no inventário, ONU com caminho rastreável até a PON e a CTO, host Zabbix vinculado previamente à OLT no painel Zabbix e referência da evidência conferida pelo operador, como ficha técnica ou ordem de instalação. O ID do host é o identificador apresentado no detalhe do host no SOUL Maps NOC. A prévia mostra por linha campos inválidos, duplicidades, divergências e registros sem correspondência. Corrija as ocorrências e valide novamente antes de confirmar. Um lote com ocorrências é rejeitado por inteiro.

Em **Importar**, selecione um arquivo JSON de até 2,5 MB, cole o conteúdo ou carregue o exemplo fictício do painel. Cada lote aceita de 1 a 250 objetos. As coordenadas seguem a ordem longitude, latitude.

```json
[
  {
    "customer_code": "CLI-DEMO-01",
    "username": "demo01@example.test",
    "onu_serial": "ONU-DEMO0001",
    "olt_code": "OLT-HW-01",
    "slot": 1,
    "pon": "0/1/0",
    "onu_id": 0,
    "cto_code": "CTO-DEMO-01",
    "point": [-46.598, -23.548],
    "zabbix_host_id": "demo:1",
    "evidence": "Ficha técnica de demonstração"
  }
]
```

A API oferece `GET /api/v1/correlation` para listagem paginada, `POST /api/v1/correlation/preview` para validar `{"rows":[...]}` e `POST /api/v1/correlation/apply` para gravar com `confirmed: true`. A atualização do perfil `inventory` aplica a migração 005 aos volumes existentes.

## Implantação em Linux

Use o perfil de produção com Caddy, autenticação, perfis de acesso, auditoria, Prometheus e backup cifrado. O manual inclui preparação da VM, contas, TLS, atualização de esquema, backup e recuperação. [Manual de implantação e recuperação](docs/implantacao-linux.md)

### Usuários e permissões

Com autenticação habilitada, **Usuários** aparece na barra superior apenas para administradores. A tela cadastra **Administrador** ou **Somente leitura** e lista as contas existentes. Somente leitura mostra o resumo agregado, sem edição ou dados de assinantes. A migração 022 impõe o limite de **três administradores**, incluindo contas desativadas que conservam o perfil. A aba mostra as vagas e as contas de leitura não contam. A primeira conta administrativa e a manutenção das contas existentes continuam disponíveis pelo [CLI do manual](docs/implantacao-linux.md#4-contas-perfis-e-dados-dos-assinantes).

## Painel NOC em tempo real

Abra **Painel NOC** no mapa. Use os filtros de cidade, POP, OLT e porta PON para recortar os indicadores e o mapa. Cadastre a cidade ao criar ou editar um POP. Um POP sem cidade continua disponível na visão geral. A seleção de OLT ou PON mostra enlaces de backbone associados ao POP correspondente.

O painel informa clientes online, offline, desatualizados ou sem evidência recente, além da distribuição das observações PPPoE por serviço. O total é de clientes com serviço ativo no recorte selecionado. Uma sessão aberta recente evidencia presença online. O cliente aparece como offline quando seus serviços no recorte têm somente encerramentos recentes. Um registro aberto desatualizado ou sem correspondência deixa a situação indeterminada. O limite de idade do encerramento pode ser alterado por `SOUL_NOC_OFFLINE_MAX_AGE_SECONDS`, com padrão de 86400 segundos. Nenhum estado PPPoE, por si só, gera indisponibilidade óptica.

OLTs offline e leituras PON explícitas alimentam a estimativa de ONUs afetadas pela topologia. Uma CTO aparece em indisponibilidade coletiva quando todas as ONUs associadas pelo caminho óptico estão afetadas e pelo menos duas estão cadastradas. Os alarmes ativos vêm da última coleta Zabbix. No recorte por PON, alarmes de host são apresentados no contexto da respectiva OLT, sem atribuição automática à porta.

Para medir backbone em produção, vincule no Zabbix o host a um equipamento de uma das pontas do enlace. No painel, como administrador, informe as chaves exatas dos itens RX/TX, unidade e validade. Use itens que retornem taxa de tráfego. A carga usa a maior direção em relação à capacidade do enlace, com destaque a partir de 80%. O enlace fictício de 100 Gbps tem leituras simuladas.

As fontes PostgreSQL e MySQL/MariaDB do RADIUS calculam uma linha por username, priorizando sessões abertas. Para o adaptador REST, configure também `summary_url` em `.secrets/radius/rest.json`. Esse endpoint HTTPS deve fornecer uma linha por username, com os mesmos campos do adaptador REST existente, em paginação estável com `limit` e `offset`. Priorize a sessão aberta com atualização mais recente, inclusive quando antiga. Quando não houver sessão aberta, retorne o encerramento mais recente. A API identifica uma fonte resumida indisponível e mantém os clientes como sem evidência. A consulta individual do módulo RADIUS segue disponível pelo endpoint original.

O fluxo `/api/v1/noc/stream` usa WebSocket da própria origem. O navegador reconecta automaticamente. A leitura recebe estados agregáveis sem expor usernames PPPoE nem o histórico bruto de sessões. Em produção, operador e administrador têm acesso ao fluxo, com revalidação da sessão e da origem.

## Sandbox óptico FTTH

Abra **Sandbox** para começar com os campos vazios ou copiar um serviço ativo do inventário. O cenário permite adicionar, remover e ajustar trechos, fusões, conectores e splitters. Informe a potência de transmissão da OLT, a sensibilidade da ONU e a reserva de engenharia. Os ajustes ficam no painel durante a sessão de trabalho.

Ao copiar um caminho, o comprimento vem do traçado geográfico mais a reserva de cada cabo. O cenário inicial adota 0,25 dB/km, 0,10 dB por fusão, 0,30 dB por conexão e 0,50 dB de perda excedente por splitter. A contagem de saídas vem do cadastro do splitter, com mínimo inicial de duas. Fusões e conectores iniciais são hipóteses baseadas nos tipos de passagem. Revise quantidades, comprimentos, valores de datasheet e coeficientes para o comprimento de onda utilizado.

Para um splitter balanceado, informe o número de saídas. Para um desbalanceado, informe a porcentagem de potência da saída percorrida. A perda por divisão é −10 × log10 da fração de potência. Some a perda excedente ou informe a perda total de inserção do datasheet para substituir ambas. A potência estimada é a transmissão menos as perdas. A margem disponível é a potência recebida estimada menos a sensibilidade e a reserva. Este orçamento cobre o sentido OLT → ONU. [Referência sobre orçamento óptico](https://www.foa.org/tech/lossbudg.htm) · [Perdas em splitters](https://foa.org/tech/ref/install/Optical_splitter.html)

Na comparação, informe uma chave exata de potência RX da ONU em dBm num host vinculado à ONU. Para medição coletada pelo host da OLT, use uma correlação revisada e uma chave parametrizada com `{pon}` e `{onu_id}`, por exemplo `onu.rx[{pon},{onu_id}]`. Use um item que represente a recepção na ONU na mesma direção. O painel mostra fonte, horário, potência e a diferença em dB quando a amostra tem até 300 segundos. Leituras antigas e fictícias têm rótulos próprios. No cenário fictício, use a associação de `CLI-DEMO-01` e a chave parametrizada acima no host da OLT.

## Diagnóstico por correlação de eventos

Em **Painel NOC → Hipóteses de diagnóstico**, consulte a hipótese, o nível de confiança e o horário de cada evidência. O painel atualiza as hipóteses pelo WebSocket e aplica o recorte do mapa. Os horários representam amostras ou encerramentos observados.

| Hipótese | Evidência mínima |
| --- | --- |
| OLT indisponível | Estado explícito e recente no Zabbix. Confiança alta. |
| PON indisponível | Estado explícito recente da porta, com confiança alta. Uma OLT offline permite estimar impacto na porta com confiança média. Encerramentos PPPoE da mesma PON em uma janela próxima podem corroborar a hipótese. |
| Impacto coletivo em CTO | Todas as ONUs cadastradas no caminho estão afetadas e há pelo menos duas. A confiança é média quando há dois sinais diretos recentes na janela e baixa quando o impacto vem principalmente de uma falha a montante. |
| Encerramentos PPPoE simultâneos | Três clientes distintos com encerramentos observados em até 120 segundos na mesma PON ou no mesmo NAS, dentro dos últimos 15 minutos. Confiança média. |
| Falha de uplink | Item explícito de estado do enlace indica falha em uma das pontas cadastradas. Confiança alta. |
| Nível óptico abaixo do limite | Item RX da ONU em dBm abaixo do limite configurado. Confiança média. |

Use o ambiente fictício para conferir o fluxo. Para analisar uplinks e níveis ópticos com fontes reais, crie `.secrets/radius/diagnostics.json` e defina `SOUL_DIAGNOSTIC_RULES_FILE=/run/soul-radius/diagnostics.json` no Compose. Essa pasta já é montada somente para leitura na API e o arquivo é relido na próxima coleta. Use as permissões de segredo descritas no manual Linux. O exemplo tem apenas códigos fictícios.

```json
{
  "uplinks": [
    { "link": "BB-DEMO-100G", "key": "if.status[100G-1]", "down_value": 2, "max_age": 180 }
  ],
  "optical": [
    { "onu": "ONT-DEMO-01", "key": "onu.rx[{pon},{onu_id}]", "minimum_dbm": -26, "via_olt": true, "max_age": 300 }
  ]
}
```

O uplink reutiliza o host Zabbix associado ao enlace no mapeamento de backbone. Use a chave exata do estado da interface. A regra óptica pode usar uma chave exata com `via_olt: false` para um host vinculado à ONU. Para `via_olt: true`, a chave exige `{pon}` e `{onu_id}`, uma correlação revisada e concordância com o caminho atual. Coletas antigas, itens ambíguos e tráfego zerado não confirmam falhas de uplink. A ausência de sessão PPPoE não confirma falha óptica.

### Localizador de trecho provável (piloto de backend)

O módulo `apps/api/app/incident_locator.py` compara caminhos ópticos completos de ONUs na mesma PON com quedas PPPoE confirmadas e ONUs observadas online depois das quedas. Retorna IDs de cabos ou fibras candidatos, CTOs afetadas, evidências, horário e confiança. Alarmes normalizados e recentes do Zabbix corroboram a hipótese, ou impedem atribuí-la ao cabo quando a evidência aponta para indisponibilidade de OLT/PON ou energia. Não lê coordenadas de assinantes nem inventa um ponto de rompimento.

Para executar os cenários sintéticos a partir da raiz do repositório, com as dependências de teste da API instaladas:

```bash
cd apps/api
python -m pytest -q tests/test_incident_locator.py
```

O cenário adicional do caminho real em PostgreSQL/PostGIS exige um banco **descartável** com as migrações e os dados fictícios, `SOUL_INVENTORY_TEST_DB=1` e `SOUL_DATABASE_URL` apontando para esse banco. O motor usa a coleta existente e mostra o resultado em **Painel NOC → Localização de falhas**. **Ver trechos no mapa** destaca só os cabos candidatos. Laranja tracejado significa suspeita, não rompimento confirmado. Fontes de demonstração e reais não são combinadas.

Por padrão, o localizador usa as leituras configuradas de disponibilidade da OLT e da PON. Se houver um item confiável de LOS ou falta de energia, acrescente `locator_alarms` ao mesmo arquivo JSON de diagnóstico. Exemplo de formato com códigos fictícios:

```json
{"locator_alarms":[{"onu":"ONT-EXEMPLO","kind":"los","key":"onu.los[{pon},{onu_id}]","active_value":1,"via_olt":true,"max_age":180}]}
```

Use apenas uma chave e um valor que de fato representem aquele estado no fabricante/template. Com `via_olt:true`, a associação ONU/PON deve estar revisada. Para um item lido diretamente na ONU, use `via_olt:false` e a chave literal. O painel não interpreta nomes de eventos como prova de LOS.

### Incidentes e avisos no Telegram

A migração 028 cria o histórico e a fila de avisos; a 036 permite registrar alarmes explícitos de PON inclusive antes de haver evidência PPPoE. Aplique as migrações com `inventory-migrate` após backup verificado. No **Painel NOC → Histórico de incidentes**, os avisos indicam o trecho registrado e permitem reenquadrar o mapa. O coletor de incidentes roda mesmo com o painel fechado; é opcional e não sobe com o perfil `inventory` sozinho.

1. Configure os adaptadores RADIUS e Zabbix somente leitura. Para **impacto por PON**, mapeie os estados explícitos de alarme/normalização conforme o [guia do fluxo](docs/piloto-incidentes-pon.md). Para hipóteses de trecho sem alarme de PON, a regra antiga ainda exige LOS corroborado e comparação saudável para avisar. A indisponibilidade do Accounting ou do Zabbix não vira uma recuperação.
2. Para gravar histórico sem enviar mensagens, mantenha `SOUL_INCIDENTS_TELEGRAM=false` (padrão) e suba o serviço: `docker compose --profile inventory --profile incidents up -d --build incident-worker`. Use os mesmos arquivos Compose, projeto, variáveis e segredos da instalação existente. `SOUL_INCIDENTS_MODE=demo` só registra dados fictícios quando as duas fontes são demo; nunca envia mensagens.
3. Para habilitar a saída, use **um grupo privado autorizado** com o bot e grave o token e o ID numérico do grupo, respectivamente, em `.secrets/telegram/token` e `.secrets/telegram/chat-id`. Os arquivos devem ser legíveis pelo GID 10001 do contêiner e não pelo público (por exemplo, `root:10001` e modo `0640`). Não cole tokens no chat, na linha de comando ou no repositório. Configure `SOUL_INCIDENTS_TELEGRAM=true` e `SOUL_INCIDENTS_PUBLIC_URL=https://seu-maps-noc` como a origem HTTPS da instalação (o overlay de produção usa `SOUL_DOMAIN`). Só então recrie o `incident-worker` no mesmo projeto.

A abertura e a recuperação têm uma entrada cada na fila. A recuperação exige evidência de sessões online posteriores à queda para todas as ONUs do incidente, coleta óptica recente e ausência de alarme impeditivo. Se não houver confirmação de entrega, o sistema registra a incerteza sem reenviar automaticamente; repete apenas quando a API recusa por limite de taxa e informa o tempo de espera. O aviso de impacto por PON inclui OLT, PON, CTOs, referência de região/POP, clientes distintos vinculados, offline observados, online e sem evidência, além do link protegido do incidente. Se o RADIUS falhar, informa indisponibilidade e não confirma quantidade offline. Nenhum aviso inclui logins, nomes ou coordenadas de clientes. [Telegram Bot API](https://core.telegram.org/bots/api#sendmessage)

## Editor GIS FTTH

Abra **Inventário → Projetos** para criar, editar e arquivar projetos com cidade, região e POP. Use **Exibir no mapa** para mostrar o POP e os elementos explicitamente vinculados. Esse recorte também vale para a busca local do mapa. Você pode associar um elemento já cadastrado pela ficha de inventário. Projetos arquivados continuam consultáveis e aceitam desvinculação de elementos.

Na barra lateral **Editor GIS**, escolha o elemento e clique no mapa. Para cabos, marque os vértices e confirme o traçado. O formulário abre com a geometria preenchida e sugere o projeto em exibição. A gravação ocorre ao salvar a ficha.

Em **Inventário → Histórico**, filtre as alterações por tipo de elemento. A lista mostra ação, horário, operador quando autenticado, ID do registro e campos alterados. A migração 008 passa a registrar alterações novas e mantém os elementos existentes disponíveis.

## Editor de infraestrutura FTTH — Módulo 1 (POP e equipamentos)

O editor abre ao selecionar um POP no mapa. Use **POP** na barra de cadastro para criar um POP clicando no mapa; depois, clique no POP para abrir o ambiente interno. A interface foi desenvolvida com identidade e layout próprios do Maps-Noc, inspirados apenas nos padrões de usabilidade de editor de mapa (ferramenta de registro, instância com abas, visual de equipamento), sem reproduzir a interface ou o código do GeoGrid.

Arraste a janela **Novo equipamento** pelo cabeçalho para reposicioná-la. Em telas baixas, role os campos dentro da janela. Os botões **Cancelar** e **Cadastrar equipamento** ficam visíveis. Use `Esc` para fechar e voltar ao botão que abriu o formulário.

As abas do ambiente são **Visão**, **Equipamentos**, **Portas**, **Conexões** e **Caminho**. A aba **Visão** mostra racks com posições ocupadas e livres, selecionando um rack para abrir a lista de equipamentos nele. A aba **Equipamentos** permite cadastrar racks, OLTs, switches, roteadores Huawei NE8000, DIOs, servidores, patch cords, módulos ópticos, splitters, CTOs e ONUs, com fabricante, modelo, série, capacidade, posições em rack, suporte (rack, poste ou CTO) e modelo de catálogo. A aba **Portas** registra portas PON, ópticas e Ethernet com direção e anotações compatíveis. A aba **Conexões** liga portas com fibra, emenda/divisão ou patch cord, validando portas e filtros de tipo. A aba **Caminho** rastreia a ligação até a ONU e mostra os equipamentos e portas do percurso.

O schema reutiliza `noc.asset`, `noc.port`, `noc.link`, `noc.cable` e `noc.fiber`. As migrações 010 e 011 adicionam os tipos `rack`, `dio`, `server`, `patch_cord` e `optical_module`, o layout de racks e a remoção da restrição legada `asset_slot_capacity`. Essa restrição era incorreta porque `slot` é a posição física no rack e `capacity` é a capacidade funcional do equipamento; um servidor de 1U pode ocupar a posição 4 de um rack de 24U. A migração é idempotente e o `inventory-upgrade.sql` aplica as duas etapas em ambientes já migrados.

A suíte de API passou **40/40** no PostgreSQL 18.6 + PostGIS 3.6.4, com os testes de POP, racks, layouts, portas, ligações, rastreamento, atualização de equipamento, suporte aéreo e remoção de poste. O build de TypeScript e Vite passou. A validação visual navegador ainda fica limitada por dependências system ausentes do Chromium neste ambiente; o contrato e o build foram verificados, mas não houve captura de tela em produção.

Ver também [Decisões do editor de infraestrutura FTTH](docs/arquitetura.md) e a [atualização do roadmap](ROADMAP.md).

## Editor de infraestrutura FTTH — Módulo 2 (infraestrutura externa)

A barra **Cadastro no mapa**, no topo do mapa, permite cadastrar postes, CTOs, caixas de emenda, splitters, cabos ópticos, reservas técnicas e clientes. Ao escolher **CTO** ou **Caixa de emenda** e clicar em um poste a até 25 m, o mapa pré-preenche o suporte e abre o formulário; se não houver poste próximo, o campo de suporte permanece obrigatório e o salvamento é bloqueado. Splitter aceita poste ou CTO; CTO e caixa de emenda exigem poste.

A migração 012 cria o gatilho `asset_aerial_support_bi` no PostgreSQL, que recusa CTO e splice sem `mount_id` de poste também em inserções diretas no banco. A API repete a regra com `422`, e a exclusão de poste com equipamentos ou cabos vinculados retorna `409` com os códigos das dependências. O front exibe o bloqueio e o botão de exclusão só aparece para postes.

A validação: **40/40** testes de API em PostgreSQL 18.6 + PostGIS 3.6.4 (incluindo `test_aerial_support_and_pole_deletion_rules` e o teste de gatilho) e build TypeScript/Vite OK. O smoke test visual navegador ficou pendente por dependências system ausentes do Chromium no ambiente.

## Módulos 4 e 5 · Fusões e interface GIS

Em **Inventário → Conexões**, selecione origem, cabo e fibra, e destino. Confira o diagrama antes de salvar. A lista por cabo mostra tubos quando há modelo associado e diferencia fibras livres das ocupadas por número, cor e texto. As cores são ilustrativas. Use o formulário clássico quando precisar do fluxo anterior. Em **Caminho óptico**, selecione o cliente e o serviço para rastrear da PON da OLT à ONU no mapa.

Na barra lateral, **Editor GIS** inicia cadastros por clique, oferece encaixe de CTOs e caixas aéreas em postes próximos e permite **Editar localização**. Selecione o elemento no mapa e, na ficha, digite as coordenadas ou selecione a posição no mapa. Salve para persistir a mudança. A ficha de cabo também permite editar o traçado. As fichas técnicas estão no inventário e nas portas do POP.

**Filtros do mapa** recortam pelo POP, pela OLT e pela PON a partir dos vínculos e caminhos cadastrados no inventário. Com um recorte ativo, a busca local consulta apenas os elementos visíveis no recorte. Use **Bases** para alternar os estilos do OpenFreeMap quando habilitados e a base local. A troca preserva as camadas da rede e suas atribuições. A configuração de produção com cartografia local preserva o modo sem chamadas a serviços públicos.

As ferramentas de navegação, o seletor de base e a barra de cadastro ficam acima da área cartográfica. No celular, abra **Camadas** acima do mapa e deslize a barra de cadastro para acessar as demais ferramentas.

## Biblioteca central de modelos

Abra **Inventário → Catálogo** para consultar ou cadastrar modelos de equipamentos e cabos. Pesquise por código, fabricante ou modelo. O código escolhido é único entre modelos e códigos padrão por tipo. Quando o campo fica vazio, o sistema gera um código. Os modelos recebem dimensões em milímetros e podem incluir foto PNG, JPEG ou WebP de até 512 KiB.

O catálogo inclui DIOs, CTOs, splitters, caixas de emenda, transceptores, OLTs, racks e outros equipamentos do inventário. Configure slots, capacidade e portas de acordo com o tipo. Para rótulos próprios, informe uma linha por porta no formato `rótulo | tipo | direção`, com tipo `pon`, `optical` ou `ethernet` e direção `in` ou `out`. Nos cabos, informe a capacidade em fibras e, quando aplicável, fibras por tubo.

Ao cadastrar um equipamento no mapa ou montar um POP, pesquise e selecione o mesmo modelo global. O sistema cria portas próprias para a unidade. Cada instalação tem código, serial, IP de gerenciamento quando aplicável e conexões próprias. A ficha técnica apresenta o IP cadastrado. O cadastro por modelo também continua disponível no lançamento de cabos, com criação das fibras físicas.

A migração 014 atribui códigos aos modelos anteriores e preserva suas referências. A biblioteca impede novos códigos repetidos e duplicidades por fabricante e modelo dentro da família de catálogo. Eventuais registros históricos equivalentes permanecem com seus próprios IDs.

### Códigos de catálogo por tipo ou modelo

- **Por tipo:** abra **Inventário → Catálogo**, selecione **Códigos por tipo**, escolha a categoria e salve o código como texto, por exemplo `01` para Poste e `02` para CTO. A regra vale para itens novos e já cadastrados, em todos os POPs. Para remover o padrão de um tipo, salve o campo em branco.
- **Por modelo:** em **Equipamentos** ou **Cabos ópticos**, cadastre ou edite o modelo e informe o **Código do modelo**. Exemplo: `10` para uma OLT Huawei. Depois, selecione esse modelo no cadastro da unidade. Também é possível distinguir cada modelo de switch.
- Um código explícito do modelo prevalece sobre o padrão do tipo. Sem código explícito, vale o padrão do tipo, quando existir; caso contrário o código automático de um modelo vinculado continua disponível. Sem modelo e sem padrão, o item fica sem código de catálogo.
- No cadastro e na listagem, **Código de catálogo** é separado do **Código** da unidade. O identificador físico, o número de série, as portas e as conexões não são renumerados. Itens antigos sem vínculo com um modelo usam o padrão do tipo; nenhum vínculo é inferido pelo nome ou fabricante.

A migração 023 não preenche códigos de exemplo e não altera os registros físicos. Os códigos de tipo não podem conflitar com outros tipos ou com códigos de modelos.

### Identificador automático de poste

No cadastro de **Poste**, inclusive pelo mapa, deixe **Código** em branco para gerar um identificador único no formato `POSTE-000001`. O código aparece na confirmação e na listagem. Se o poste já tem etiqueta, digite o identificador para preservá-lo. O código de catálogo (por exemplo `01`) continua separado.

A migração 024 não renumera registros existentes. O cadastro automático vale para o formulário de inventário e para `POST /api/v1/inventory/assets` de tipo `pole` sem `code`. Importações continuam usando as referências de origem para não quebrar vínculos com CTOs.

### Catálogo inicial FTTx e cadastro rápido

A migração 026 preenche os códigos dos tipos de inventário que ainda não têm cadastro: por exemplo, `01` para Poste, `02` para CTO, `CAT-POP` para POP e `CAT-SW` para switch. Se um tipo já tem código ou o valor sugerido já pertence a outro tipo/modelo, ele não é substituído. É possível ajustar os códigos em **Inventário → Catálogo → Códigos por tipo**.

Em **Inventário → Catálogo → Cabos ópticos**, pesquise pelo código `FTTX-` ou pelo nome. São 62 perfis genéricos de 10 famílias: drop plano e circular, ASU, AS/ADSS, figura 8, duto, microduto, armado para enterramento direto, distribuição interna e riser. A biblioteca cobre combinações de 1 a 144 fibras. Fabricante, padrão de fibra, tubos e atenuação dependem da ficha do cabo instalado; os perfis não preenchem esses dados nem representam produtos homologados. Escolha o perfil no lançamento do cabo e informe o traçado.

### Cores dos cabos no mapa

O mapa usa a quantidade cadastrada de fibras do cabo: **6** amarelo, **12** verde, **24** azul, **36** branco e **48** vermelho. As demais capacidades e os cabos sem contagem cadastrada usam ciano. As cores são só do traçado no mapa, não dos tubos nem das fibras individuais.

Para trocar a cor de um cabo, clique no traçado, abra **Editar cabo → Cor do cabo no mapa → Personalizada**, escolha a cor e salve. Volte para **Automática pela quantidade de fibras** se quiser restaurar a cor padrão. O mesmo seletor fica disponível ao cadastrar um cabo. A migração 030 não muda as fibras, o traçado ou os vínculos existentes; rastreamento, incidentes e status do backbone continuam em camadas próprias.

### Ícones de CTO, caixa de emenda e ONU/ONT

O mapa usa três desenhos distintos: CTO com tampa e entradas para drops, caixa de emenda tipo domo e ONU/ONT de mesa com frente e LEDs. São símbolos genéricos, não uma indicação de fabricante, quantidade de portas ou estado real dos LEDs.

Em **Inventário → Cadastro**, selecione a categoria, clique no lápis do equipamento e escolha **Cor do ícone no mapa**. No computador também é possível clicar com o botão direito no marcador e escolher **Editar**. Há nove cores e a opção **Padrão da categoria**. A escolha vale para aquela unidade e não altera os desenhos de outros itens, o ponto no mapa ou os indicadores do Zabbix. A migração 031 mantém a cor padrão para equipamentos já cadastrados.

Referências de formato: [CTO Multi 8, Fibracem](https://www.fibracem.com/produtos/caixa-terminal-%C3%B3ptica-cto-multi-8), [caixas FOSC, CommScope](https://www.commscope.com/solutions/broadband/fast-track/fosc/) e [ONU R1, Intelbras](https://guiasmanuais.intelbras.com.br/R1/pt-BR/guiadeusuario_pt-BR.html).


### Ícones dos demais equipamentos

Os POPs aparecem como casinhas no mapa. As OLTs continuam com seus ícones de painel ou chassi.

Em **Inventário → Cadastro**, escolha a categoria e abra o lápis do equipamento. O campo **Cor do ícone no mapa** também aparece em OLTs, racks, switches, roteadores (incluindo MikroTik), postes, splitters, servidores, DIO/ODF, módulos ópticos e patch cords.

Em OLTs, switches e roteadores, **Formato do ícone no mapa** permite escolher o desenho do painel ou chassi. O modo automático distingue alguns modelos reconhecidos (por exemplo, Huawei MA5800-X2 e MA5800-X17, ZTE C620 e C600 e MikroTik CCR2116) e usa o formato genérico da categoria para os demais. Essa escolha é visual: funciona para qualquer marca e modelo e não altera o fabricante, as portas cadastradas, o rack, a topologia ou as bolinhas de status.

Referências: [Huawei MA5800](https://carrier.huawei.com/en/products/fixed-network/access/OLT/smart-ng-olt-ma5800), [ZTE C620](https://www.zte.com.cn/global/home_and_enterprise/campus_network/zxa10_c620.html), [ZTE C600](https://www.zte.com.cn/global/home_and_enterprise/campus_network/zxa10_c600.html) e [MikroTik CCR2116](https://mikrotik.com/product/ccr2116_12g_4splus).

### Catálogo de splitters ópticos

A migração 029 inclui 52 perfis iniciais em **Inventário → Catálogo → Equipamentos**, pesquisáveis por `SPL-`, tipo ou razão. Inclui PLC balanceados (1×2 a 1×128, inclusive 1×12; 2×2 a 2×128), FBT balanceados e desbalanceados (por exemplo 1×2 1/99 a 40/60) e PLC desbalanceados, incluindo derivações 1×5, 1×9 e 1×17.

No inventário ou em **CTO/Caixa → Editar fusões → Splitter**, selecione um modelo de uma entrada e informe o nome e o código da unidade. As portas e a divisão são preenchidas a partir do perfil. Confirme a posição das saídas e os percentuais com a etiqueta do equipamento antes de ligar as fibras. Para duas entradas, cadastre a unidade pelo Inventário: o modelo cria as portas, mas não configura caminhos internos automaticamente. O editor representa a divisão completa apenas para uma entrada.

Os perfis são genéricos, sem promessa de cobrir todos os SKUs do mercado. Fabricante, conector, faixa óptica e perda de inserção dependem da unidade; o catálogo não os supõe. A perda excedente é opcional no editor. Quando não informada, a estimativa de caminho usa o valor de referência e é marcada como estimativa com padrões. O cadastro manual continua disponível para outras proporções. A atualização não troca códigos, modelos ou portas de ativos existentes.

Referências: [PLC C-LIGHT](https://www.c-light.com/products/details/ABS_PLC.html), [PLC FS](https://resource.fs.com/mall/resource/bare-fiber-plc-splitter-datasheet.pdf), [FBT Folan](https://folan.net/FTP-FOLAN/SF06%20-%20COMPOSANTS%20OPTIQUES%20GUIDES/FTP-FBT-Fusion-Splitters-EN.pdf), [FBT Fibratech](https://www.lojafibratech.net.br/produto/498), [PLC assimétrico SQS](https://www.sqs-fiberoptics.com/data/files/Splittery/PLC-Asymmetrical-Splitters-r0.pdf) e [PLC assimétrico BWNFiber](https://www.bwnfiber.com/product/1x5-1x9-1x17-uneven-plc-fiber-optic-splitter-customized/).


Ao cadastrar **POP, CTO, ONU, OLT ou switch**, deixe **Código** em branco. O sistema gera um código da unidade, por exemplo `CTO-000001` ou `SW-000002`. No mapa, a posição vem do ponto selecionado; a CTO aérea exige indicar seu poste físico. Sem modelo, a capacidade da CTO pode ser informada mais tarde e é exigida antes de cadastrar portas de saída. Um equipamento sem modelo não recebe portas automaticamente. Códigos manuais, ativos existentes e identificadores de importação ficam inalterados.

### Arquivar e excluir itens do inventário

O botão de lixeira na lista de **Cadastro**, no POP e no catálogo consulta os vínculos antes de arquivar. No mapa, o menu de contexto abre a mesma confirmação. POPs, equipamentos, clientes, cabos e modelos arquivados podem ser restaurados pela **Lixeira**.

Se houver bloqueio, a janela mostra os vínculos que precisam ser resolvidos primeiro e distingue um impedimento de arquivamento de um impedimento apenas à exclusão definitiva. Por exemplo, transfira os equipamentos para outro POP ou remova a ligação na aba **Conexões** antes de arquivar o cabo. Históricos e referências de integração podem permitir arquivamento, mas impedir exclusão definitiva. Não há remoção automática de vínculos com outros registros.

Na **Lixeira**, apenas um administrador pode **Excluir definitivo**, digitando o código do registro. A migração 027 corrige a execução desse fluxo com o usuário do banco usado pelo contêiner da API.

## Módulo 3 · Cabos ópticos

Na barra lateral **Editor GIS**, escolha **Cabo**, marque os vértices diretamente no mapa e aplique o traçado. Na ficha, selecione um modelo do catálogo ou informe fabricante, modelo, tipo, quantidade de fibras e quantidade de tubos. No cadastro manual, os tubos são uniformes e têm até 24 fibras cada.

Em **Inventário → Catálogo → Cabos ópticos**, cadastre modelos de 1 a 144 fibras para reutilizar em qualquer projeto ou POP. Escolha DROP, ASU, AS, subterrâneo ou personalizado. Informe o número de tubos e de fibras por tubo, o tipo G.652D, G.657A1 ou G.657A2 e os coeficientes em dB/km, com uma linha por comprimento de onda, como `1310 = 0,35`. O último tubo pode ficar parcialmente preenchido. Em modelos sem tubo, deixe os dois campos de tubos vazios.

Escolha **Brasileiro (ABNT/Anatel)**, **TIA-598** ou **Personalizado pelo fabricante**. Use **Editar especificação e cores** para registrar as cores em hexadecimal e as marcações por posição. Uma lista do tamanho do cabo usa a numeração total. Listas menores de fibras reiniciam por tubo. Escreva marcas como `2 anéis` ou use `#RRGGBB` para desenhar uma faixa. Consulte a ficha do cabo para confirmar variantes físicas de anéis, listras e agrupamentos. [ABNT NBR 14160 em ficha de cabo AS](https://cabletech.com.br/explorer/fichatecnica/ficha_1753193670.pdf) · [Anatel, Ato 948](https://informacoes.anatel.gov.br/legislacao/resolucoes/1164-ato-948) · [TIA-598 no guia da Prysmian](https://na.prysmian.com/sites/na.prysmian.com/files/media/documents/TLS-0007-0121_Color%20Code%20Guide%20For%20Fiber%20Optic%20Specifications_LR.pdf)

Informe a metragem medida sem reserva quando disponível. A ficha separa a distância do traçado, a metragem medida e a reserva técnica. O total e o simulador óptico usam a metragem medida, quando informada, somada à reserva. Na ausência de medição, usam a distância do traçado.

Escolha **Origem do cabo** e **Destino do cabo** para terminar o cabo em DIO, caixa de emenda, splitter, CTO, ODF, OLT ou ONU. Em **Inventário → Conexões**, selecione a fibra e as portas correspondentes. Para unir dois cabos, termine suas fibras em uma entrada e uma saída do mesmo equipamento e use **Fundir fibras de dois cabos**. O seletor exibe o cabo, a fibra, o tubo, a posição e o padrão de cada lado. A fusão faz parte do caminho óptico e é removida automaticamente se uma de suas terminações for removida.

### Vincular e editar um cabo pelo mapa

1. Clique no cabo e escolha **Vincular pontas**. Indique a origem A e o destino Z pela lista ou use **Escolher no mapa** para clicar na CTO ou caixa de emenda. Clique em **Salvar vínculos**. Para vincular várias caixas em sequência, cadastre um trecho de cabo entre cada par de caixas; cruzar uma CTO no desenho não é o mesmo que terminar nela.
2. No diagrama, escolha **Editar cabo** para mudar o nome, a metragem medida, a reserva técnica ou as observações. Em **Editar traçado no mapa**, arraste um vértice ou selecione-o e use **Mover vértice**. Use **Inserir vértice** e clique perto do trecho desejado, ou selecione um vértice para removê-lo.
3. Clique em **Aplicar traçado** para voltar à ficha e depois em **Salvar cadastro**. Cancelar no mapa conserva o traçado anterior. Editar o traçado não recria fibras, não desfaz fusões e não muda os vínculos A/Z. A API recusa mudanças de ponta incompatíveis com fibras já ligadas.

Abra **Ficha de cabo** para examinar o interior e administrar os estados das fibras. Uma ligação marca a fibra como **Ocupada**. Em fibras livres, use **Reservar**. **Manutenção** pode ser anotada com ou sem ligação existente. Para criar uma nova ligação, a fibra deve estar **Livre**.

## Migrar inventário do GeoGrid Maps

1. Abra **Inventário → Migração** e selecione um KML ou KMZ de até 2,5 MB. Gere a prévia para descobrir os campos do arquivo.
2. Em **Mapear campos do arquivo**, selecione as colunas que representam código, tipo, origem, destino, poste da CTO, POP ou quantidade de fibras. Gere uma nova prévia após mudar o mapeamento.
3. Confira a lista e **Ver prévia no mapa**. Feições aptas aparecem em verde, possíveis duplicidades em amarelo e rejeitadas em vermelho. A lista explica os registros sem geometria exibível.
4. Importe os registros aptos e baixe o relatório JSON. Os últimos 30 lotes podem ser reabertos em **Relatórios recentes**. Administradores podem usar **Desfazer lote** para remover apenas os registros criados por um lote, desde que ainda estejam intactos e sem dependências posteriores.

O assistente reconhece postes, CTOs, POPs e cabos com evidência nos campos de tipo, pasta, nome ou estilo; no perfil automático reconhece também caixas de emenda (CEO). A CTO e a caixa de emenda operacionais exigem um poste real ou um suporte inferido explicitamente autorizado na prévia. Em **Poste da CTO**, use o identificador individual do poste existente ou indicado no lote. Por exemplo, um poste cadastrado com **Código** `01` pode também ter **Código de catálogo** `01`; informe `01` no campo de suporte porque é o código daquele poste físico. Outros postes podem compartilhar o código de catálogo, mas têm identificadores individuais diferentes. O importador não escolhe um poste pelo catálogo nem por proximidade; o perfil automático pode usar uma coordenada coincidente conforme a regra de suporte abaixo. Origem e destino podem apontar para códigos do inventário ou IDs de feições locais. Cabos sem quantidade de fibras declarada entram com o traçado e sem fibras geradas. A importação mantém registros existentes e não cria portas, fusões nem ligações ópticas. [Formato de dados personalizados do KML](https://developers.google.com/kml/documentation/extendeddata)

### Perfil Padrão Maps NOC (automático)

O assistente abre no perfil **Padrão Maps NOC (automático)**. Selecione o KML/KMZ,
clique em **Gerar prévia**, revise as pendências e confirme a importação.
Não é necessário mapear todos os campos manualmente a cada arquivo.

- Detecta os tipos suportados (postes, CTOs, caixas de emenda, POPs e cabos) pelos campos,
  nomes, pastas e estilo local. Reconhece também variantes usuais dos campos
  como `idPoste`, `Ponta A`, `Ponta Z` e `qtdFibras`.
- Preserva o nome, geometria e identificador físico explícito. Postes sem
  código físico declarado recebem identificadores únicos como
  `POSTE-KMZ-000001`. Nomes repetidos sem código explícito podem receber
  identificadores próprios, preservando o nome de origem.
- Exibe os códigos do catálogo da instalação (por padrão 01 para poste e
  02 para CTO) e reutiliza os ícones nativos. Não sobrescreve códigos
  personalizados de catálogo nem os usa como referência a um poste físico.
- Obtém o número de fibras de um campo declarado ou de uma indicação
  inequívoca como `12 FO` ou `24 fibras` no nome/pasta. Não interpreta
  `CABO-48` como 48 fibras sem uma indicação explícita de capacidade.
  A cor cartográfica automática segue o padrão de fibras do Maps NOC.
  Caso o número não exista, importa somente o traçado e registra o aviso.
- A opção **Criar ou vincular postes para CTOs e caixas de emenda automaticamente**
  vem ativada por padrão. Origem, destino, capacidade e outras informações
  faltantes aparecem na prévia; não são inventadas fibras, fusões ou conexões
  ópticas. O suporte inferido é identificado para conferência em campo.
- Feições equivalentes, IDs repetidos e conflitos de código são identificados
  na mesma prévia. Uma referência explícita a uma feição equivalente já
  ativa e inequívoca pode ser reaproveitada no mesmo lote. O importador não
  religa por proximidade, não sobrescreve registros existentes e não baixa
  ícones externos.

O perfil **Mapeamento manual** permanece disponível para arquivos com
estruturas diferentes. Em ambos, a confirmação revalida a prévia sob o
bloqueio do inventário. A migração 037 amplia a reversão de lotes para caixas de emenda; aplique-a com backup antes de importar CEOs. O catálogo de tipos existente é preservado.

### Postes automáticos em CTOs e caixas de emenda

Ao importar um KMZ/KML de rede aérea no perfil automático, a aplicação:

1. Preserva o poste explicitamente indicado, se válido. Não substitui uma
   referência incorreta ou ambígua.
2. Se não houver referência, reutiliza um único poste ativo no mesmo ponto,
   inclusive um poste válido do próprio arquivo. Não usa distância de
   proximidade. Caso não exista, cria um poste `POSTE-KMZ-000001` (número
   ilustrativo), com código de catálogo 01 quando cadastrado.
3. Uma CTO e uma CEO na mesma coordenada compartilham esse poste, sem
   alterar suas posições. Postes inferidos levam uma anotação e registro
   de origem, pois a posição da caixa ainda precisa de conferência em campo.
4. Conflitos (vários postes, poste arquivado, POP incompatível ou coordenada
   inválida) ficam para revisão. CTOs podem permanecer pendentes; CEOs
   ambíguas são rejeitadas até que se informe o suporte.
5. A prévia lista os postes gerados, e a importação grava suportes e caixas
   na mesma transação; o desfazimento retira apenas os registros daquele
   lote ainda intactos. A migração 037 inclui CEOs na reversão.
   Os ícones co-localizados são afastados apenas na tela, sem mudar
   coordenadas geográficas nem traçados.

Desmarque a opção para manter o fluxo anterior de pendências. Não utilize
a inferência para caixas subterrâneas, internas ou que não estejam em postes.
O cadastro manual fora da importação continua exigindo seleção de suporte.

### CTOs pendentes de poste

Para deixar CTOs sem referência como pendentes, desmarque a criação automática e mantenha **Importar CTOs sem poste como pendentes** antes de **Gerar prévia**. A fila também recebe ambiguidades de suporte não resolvidas automaticamente. Após conferir as quantidades, importe os registros aptos e/ou pendentes. Em uma reimportação, os cabos e demais itens já cadastrados aparecem como duplicados e não são recriados. Uma referência explícita incorreta continua sendo rejeitada.

Os pontos pendentes aparecem em laranja no mapa, sem portas, conexões ou participação no rastreamento. Em **Inventário → Migração → CTOs pendentes de poste**, localize a CTO, escolha **Vincular poste**, informe o código de um poste real e confirme. Só então ela entra no inventário operacional. Lotes não resolvidos podem ser desfeitos por administradores; vincular uma CTO bloqueia a reversão do lote inteiro. O relatório original mantém o retrato da importação.

Para CTOs já pendentes de importações anteriores, clique em **Preparar postes automáticos das CTOs pendentes**, revise os novos postes/reutilizações e confirme. A API revalida a prévia e promove apenas registros aptos. A operação usa as mesmas regras de coincidência e marca os suportes inferidos; os lotes originais resolvidos deixam de poder ser desfeitos. A migração 025 mantém a fila de pendências; a 037 complementa a importação de caixas de emenda. Cabos e conexões anteriores não são alterados.

## Editor visual de fusões ópticas

Clique em uma CTO ou caixa de emenda no mapa para abrir o **Esquema técnico**. No POP, abra a casinha e escolha **Esquema óptico** (separado da visão do rack). A folha usa duas colunas, conectores voltados para o centro, fibras e portas numeradas, estados e linhas de cores diferentes para fusões, terminações e jumpers cadastrados. No POP aparecem as portas dos equipamentos internos, inclusive DIO, OLT e roteador, com as pontas A/Z que chegam à estação. Use **Realçar ligação** ou clique em uma linha para ver suas duas pontas e a anotação cadastrada, quando houver.

Vincular apenas as pontas geográficas faz o cabo aparecer, mas não cria uma linha entre fibras ou portas. O esquema não deduz passagens internas no DIO, nem cria fusões. Em cabos grandes, **Mostrar todas as fibras** expande a lista; fibras ligadas sempre aparecem. No inventário, **Abrir esquema** abre a mesma folha para CTOs e caixas de emenda.

No **Esquema óptico** do POP, selecione uma OLT e clique numa porta do painel. A foto frontal vem do catálogo, quando disponível; os botões mostram os rótulos já cadastrados, não posições físicas estimadas. Uma porta vinculada mostra a outra ponta, o modelo do cordão ou a fibra, e **Realçar no esquema**. Se a sua OLT ainda não tem portas, use **Gerenciar portas da OLT** para documentar os rótulos reais ou importe as interfaces disponíveis. Não são geradas portas ou conexões automaticamente.

Uma saída PON ou uma porta de uplink cadastrada como **Óptica / Saída** pode usar **Conectar ao DIO/ODF**. Selecione a entrada óptica livre do mesmo POP e o modelo de cordão; confirme com **Registrar conexão**. A ligação fica associada ao modelo, sem criar uma fibra de cabo externo nem passagem interna no DIO. Interfaces cadastradas como Ethernet são visíveis, mas não são tratadas como ópticas sem revisão do cadastro. Confirme conectores, polimento, comprimento e polaridade em campo; use Documentação para registrar as características da peça instalada.

Em **Inventário → Catálogo → Equipamentos**, pesquise por `COR-`. A migração 034 inclui 105 perfis genéricos sem fabricante, cobrindo OS2 e OM1 a OM5, simplex, duplex, híbridos e multifibras MPO (incluindo tipos de polaridade e alguns breakouts). Inclui famílias LC, SC, FC, ST, E2000, CS, SN e MDC. Não é um cadastro exaustivo de SKUs nem uma lista de compatibilidade ou disponibilidade. Para variantes, cadastre um **Cordão óptico** com duas portas ópticas. [Referência de famílias Corning](https://www.corning.com/optical-communications/emea/en/home/products/fiber-optic-cable-assemblies.html) e [ficha técnica de cordões FS](https://img-en.fs.com/file/datasheet/standard-fiber-patch-cable-datasheet.pdf).

Clique em **Editar fusões** para mudar a topologia. Use **Splitter** para instalar componentes do catálogo, balanceados, desbalanceados ou personalizados. Na divisão personalizada, informe de 2 a 128 saídas e a porcentagem de cada uma. Use **Editar splitter** para alterar a identificação e as perdas. O perfil de um splitter instalado conserva o número de portas.

Em **Visão da caixa**, veja os cabos de entrada e saída, os splitters, as portas e as fusões salvas. Expanda um cabo e seu tubo para escolher uma fibra como **Origem**; no outro cabo, escolha a fibra como **Destino**. A prévia identifica as duas pontas antes de **Conectar terminais**. Terminais ocupados, fibras reservadas ou em manutenção não podem ser reaproveitados no mesmo lado. Para uma fibra sem ligação, selecione também uma porta remota livre. Um cabo sem fibras aparece para consulta, mas não gera terminais automaticamente.

Arrastar entre os conectores no desenho também continua disponível. **Desfazer** e **Refazer** atuam no rascunho. A lista distingue a fusão do rascunho da fusão já salva. Só **Salvar diagrama** grava os componentes, conexões e posições.

Em **Orçamento óptico da saída**, selecione uma porta já salva para consultar a potência estimada, as perdas e o caminho até a OLT. Use **Mostrar caminho no mapa** para localizar o traçado. O painel NOC abre o mesmo editor a partir da lista de CTOs com impacto coletivo. Os cálculos usam 1490 nm e indicam quando dependem de parâmetros de referência.

### Diagrama interativo do cabo

Clique no cabo no mapa, ou abra **Inventário → Cadastro → Cabo óptico → Abrir diagrama**. As pontas A/Z indicam origem e destino do traçado cadastrado, não substituem as terminações ópticas. Expanda um tubo e selecione uma fibra para ver número, cor, situação, portas e a continuidade registrada, incluindo o cabo e a fibra da outra ponta da fusão.

Em uma terminação de CTO ou caixa de emenda, **Abrir editor** destaca a mesma fibra no editor existente. No editor, selecione um cabo para voltar à ficha do diagrama. As edições continuam no editor: selecione os terminais, confira a disponibilidade e salve o diagrama.

### Rastrear fibra

1. Abra o cabo no mapa e selecione a fibra, ou abra a CTO/caixa de emenda e escolha **Visão da caixa → Cabos da caixa → Tubo → Rastrear fibra**. No editor, salve ou desfaça as mudanças pendentes antes de rastrear.
2. Escolha **Ambos os sentidos**, **Até a OLT** ou **Até as saídas e ONUs**. O painel lista as fibras e portas percorridas, as fusões, as divisões no splitter e a última porta cadastrada de cada caminho. Os ramais aparecem apenas se as conexões estiverem registradas.
3. Use **Mostrar caminho no mapa**. O cabo inicial aparece em azul-turquesa, o restante do percurso em amarelo e as lacunas localizáveis em laranja. Abra a lista de lacunas do mapa e clique numa porta para centralizar no seu equipamento.

Uma lacuna indica falta de conexão cadastrada, não rompimento nem falha óptica. O KMZ pode trazer o traçado, mas não cria portas nem fusões. Não há migração de banco para este recurso.

### Abertura de cabos e fusão com pontas pendentes

No diagrama de um cabo, **Abrir cabo** expande todos os tubos; **Recolher tubos** volta à lista compacta. As ações **Fusões na ponta A/Z** abrem diretamente a CTO ou caixa de emenda vinculada, mesmo sem escolher fibra antes. No editor, abra individualmente os tubos do cabo e selecione **A** (origem do vínculo) ou **Z** (destino); também é possível arrastar os conectores ou usar a lista da caixa. Fibras com vínculos visíveis mantêm seu tubo aberto. **Organizar cabos** limpa as posições manuais de cabos no rascunho para evitar sobreposição, preservando os componentes e os vínculos. A conexão é gravada somente em **Salvar diagrama**.

Para uma fibra livre cuja outra extremidade já está cadastrada em uma CTO, CEO ou DIO/ODF distinto, escolha **Fibra ainda sem terminação**; a fusão local é salva sem criar uma porta física fictícia na ponta distante. O rastreio continua parcial se faltarem demais conexões. Para OLT/ONU, use a porta real. Cabos sem ponta cadastrada precisam ser vinculados antes da fusão; o caminho que passa por uma caixa não identifica uma sangria automaticamente. Use o fluxo explícito de sangria abaixo para documentar uma abertura intermediária.

### Sangria seletiva de um cabo principal

No mapa ou no inventário, abra **Diagrama do cabo → Fazer sangria**.
Escolha a CTO/CEO existente que está no meio do traçado, informe o código
do trecho seguinte e selecione as fibras efetivamente abertas para
derivação. A caixa deve estar a até 5 m do traçado simples e a pelo menos
1 m das extremidades. Essa tolerância é apenas para projetar a posição
na linha existente; o sistema não move a caixa nem inventa uma rota.

- A prévia mostra os trechos A e Z, fibras abertas, fibras contínuas e
  ligações preservadas. Se houver medição ou reserva técnica registrada,
  distribua os valores reais entre os trechos; a soma é mantida.
- Ao confirmar, o código, ID e fibras do trecho A são preservados. O
  trecho Z recebe o código indicado, com o mesmo catálogo, cores,
  capacidade e estados das fibras. Ambos possuem a referência do cabo físico.
- As fibras não selecionadas têm **Passagem sem corte**: registra-se
  continuidade, não uma fusão nem perda óptica adicional. Caminhos e fusões
  existentes são mantidos, inclusive quando o sentido óptico é Z→A.
- Fibras ligadas, reservadas ou em manutenção não podem ser selecionadas
  para corte. As escolhidas ficam livres nas duas pontas da caixa.
  Selecione a fibra aberta e o cabo de ramal (já vinculado à caixa) ou
  splitter no editor de fusões e confirme a ligação real.
- Não são criadas conexões em um equipamento remoto desconhecido. Sem
  terminações registradas, o rastreamento continua parcial. O recurso
  representa documentação, não executa intervenção física.

A migração 038 adiciona a referência do cabo físico e o indicador de
passagem contínua. Atualize o banco após backup validado e a API/frontend.
A confirmação revalida a prévia sob bloqueio e grava o lote em uma
transação; não use o desfazimento de importação KMZ para reverter uma
sangria, pois ela modifica registros existentes.

**Cabos já cadastrados sem fibras:** inclusive os traçados importados sem quantidade de FO, o botão **Abrir cabo** no editor da caixa abre a configuração de capacidade quando não há nenhuma fibra registrada. Informe a quantidade real e, se conhecida, a quantidade de tubos; se houver modelo vinculado, a capacidade vem dele. **Cadastrar e abrir fibras** cria os registros individuais no mesmo cabo, sem alterar código, traçado, pontas ou criar fusões. Um cabo que já possui qualquer fibra não pode ser reinicializado. Feche o diagrama individual para voltar à caixa com as fibras disponíveis e registrar as ligações.

### DIO: frente, traseira e cabo externo

Em **POP → Esquema óptico → Painel do DIO**, confirme a quantidade de posições físicas e clique **Preparar posições frente/traseira**. Um DIO de 12 FO terá 12 pares (24 terminais lógicos, não 24 fibras), com passagem interna um-para-um. Portas existentes numeradas, por exemplo `1`, `IN-01`, `OUT-01`, mantêm seus IDs e cordões; rótulos ambíguos ou ligações conflitantes são rejeitados. O jumper interno não ocupa a conexão externa da frente nem da traseira.

Para terminar o cabo até a rua, desenhe ou selecione no inventário um cabo com a capacidade real e as duas pontas já documentadas (DIO/POP e CTO/CEO). No painel, escolha esse cabo, a primeira posição (por exemplo 1) e confirme a correspondência das fibras. O Maps NOC registra FO 1 na primeira posição, FO 2 na seguinte, e assim por diante. Se o traçado estava no sentido inverso, o painel avisa e a confirmação pode invertê-lo sem modificar o percurso nem perder a ordem dos postes; cabos com fibras conectadas não podem ser invertidos. Nenhum cabo, coordenada, continuidade ativa ou fusão no campo é presumido. O registro distante é uma extremidade virtual da fibra na caixa, pronta para o editor de fusões.

Referências de construção: [DIO FIT F2X – Fibracem](https://www.fibracem.com/produtos/dio-fit-f2x) e [DIO A270 – ficha técnica Lightera](https://www.furukawalatam.com/pt_BR/versao-et-pdf/dio-a270). Um DIO pode atender diferentes cabos ou ter posições vagas; capacidade não implica que um cabo específico exista.

### Localizações dos clientes e contexto geográfico das falhas

Em **Correlação → Coordenadas**, selecione a origem (exportação RADIUS, ERP/CRM,
levantamento de campo ou outra fonte autorizada) e importe um arquivo CSV ou JSON,
ou cole o conteúdo. Cada lote aceita até 250 linhas e 2,5 MB. CSV usa vírgula
ou ponto e vírgula como delimitador, com ponto decimal. Exemplo fictício:

```csv
username,customer_code,longitude,latitude
assinante@example.test,CLI-EXEMPLO,-38.10,-4.50
```

JSON: `[{"username":"assinante@example.test","longitude":-38.10,"latitude":-4.50}]`.
O campo `customer_code` é opcional e, quando informado, também precisa coincidir.
O login PPPoE deve corresponder exatamente a um serviço ativo de cliente cadastrado.
As coordenadas usam WGS84/EPSG:4326, em graus decimais. Coordenadas inválidas
(inclusive 0,0 como marcador de ausência), clientes inexistentes/inativos e
duplicidades bloqueiam o lote. A prévia exibe as posições anterior e nova;
confirme antes de aplicar. Se o lote ou a posição registrada mudar, a prévia
deve ser refeita. A atualização grava apenas as coordenadas do cliente,
preservando os IDs, vínculos, serviços e o histórico. Não cria ONUs ou CTOs
automaticamente, nem altera o RADIUS/ERP. A revisão de uma correlação existente
continua necessária se a posição revisada divergir mais de 25 m.

O Accounting RADIUS padrão descreve sessões, não define um esquema universal de
coordenadas. Exporte os campos da fonte autorizada ou adapte o formato antes da
importação; a conexão direta ao banco/API de localização requer homologação do
contrato real. Não inclua nomes, endereços, credenciais ou outros campos no CSV.

Em **Painel NOC → Localização de falhas**, a comparação por CTO usa os grupos
de ONUs com encerramentos confirmados e ONUs com observações online recentes
usadas na comparação topológica. A análise geográfica cruza os IDs desses grupos
com a posição dos clientes já cadastrados no inventário. A distância cliente–CTO
é medida em linha reta (não é comprimento de drop, nem estimativa de OTDR).
Clientes com serviços ativos associados a ONUs distintas são excluídos dessa
comparação visual. A extensão cartográfica soma os traçados dos cabos candidatos.

A visualização operacional destaca automaticamente somente CTOs afetadas
por uma hipótese coletiva e cabos suspeitos. Clique em **Ver trechos no mapa**
(ou **Ver CTOs afetadas** quando não houver um candidato) para enquadrar a
infraestrutura. Traços laranja indicam cabos candidatos; círculos laranja
indicam CTOs com ONUs afetadas e amarelo uma CTO com ONUs dos dois grupos.
O PPPoE e as coordenadas dos clientes são evidências internas, não são
marcadores individuais do incidente. CTOs apenas de comparação mantêm sua
aparência normal. A camada **Clientes** começa desligada; habilitá-la
manualmente mostra os registros de inventário sem colorir pelo estado PPPoE.
A análise e a consulta autorizada continuam disponíveis no painel.

As posições de atendimento não indicam necessariamente a localização do
corte. Só a topologia validada e as evidências ópticas/RADIUS determinam as
hipóteses de cabo/fibra. Queda isolada e hipótese de OLT/PON/energia não criam
um destaque de suspeita de rompimento na CTO. A camada não aumenta confiança
nem envia avisos por proximidade geográfica. O Telegram continua sem
coordenadas ou logins de assinantes.

A etapa não exige nova migração. Atualize API e frontend. O piloto real depende
da disponibilidade e autorização das fontes, da revisão das coordenadas e dos
vínculos ópticos e da configuração dos alarmes reais.

### Fluxo automático de impacto por PON

O [guia do piloto de incidentes](docs/piloto-incidentes-pon.md) reúne a configuração
e a validação da migração 036: Zabbix (PON integral/parcial) → consulta de sessões
e coordenadas → impacto por CTO no servidor e no mapa → histórico e fila Telegram.
O coletor trabalha independentemente do navegador. A causa e o impacto são
independentes: um alarme integral não prova rompimento de fibra. A fonte
opcional de coordenadas RADIUS é consultada somente para os logins dos serviços
vinculados às PONs alarmadas; o padrão usa coordenadas revisadas no inventário.
A homologação dos estados do Zabbix, do contrato de coordenadas, da cobertura da
topologia e da entrega em um grupo privado real permanece necessária.

### OLT por fabricante, modelo e altura em rack

Em **POP → Visão do rack → Equipamento no rack**, selecione **OLT**, a marca e o modelo do catálogo. A altura nominal em U é preenchida automaticamente e a posição inicial é informada pelo operador. A elevação 2D/3D representa toda a altura, e o banco rejeita faixas sobrepostas (inclusive com equipamentos importados do NetBox) ou que ultrapassem o rack. A migração 039 inclui 38 perfis de Huawei, ZTE, Parks, Intelbras, FiberHome, TP-Link e Ubiquiti. O mesmo filtro está em **Inventário → Cadastro → OLT**. Para outras marcas/modelos, escolha cadastro manual ou crie um modelo em **Catálogo → Equipamentos**, com a altura nominal em U. A série Huawei MA5800 documentada é X2, X7, X15 e X17; não há um X5 confirmado na ficha oficial.

O catálogo contém dados de chassi, não unidades instaladas. Os perfis iniciais não inventam portas PON nem placas instaladas; cadastre as interfaces reais ou importe-as do NetBox. Altura, largura, profundidade e fixação devem ser conferidas para a revisão física da unidade (modelos 21″ não necessariamente cabem em racks 19″). A altura das montagens locais antigas não é alterada automaticamente: revise-a na edição da OLT. As posições importadas continuam respeitando o NetBox. A migração preserva os códigos e modelos existentes e completa somente a altura ausente de uma correspondência exata de fabricante e modelo.

Referências e critérios de dimensionamento: [arquitetura — catálogo de OLT](docs/arquitetura.md#catálogo-de-olt-e-altura-de-rack).

### Painéis frontais de referência por modelo de OLT

Na seleção da OLT, no catálogo, na visão 2D/3D do rack e no painel de conexões, o Maps NOC apresenta automaticamente 38 elevações frontais originais baseadas nas imagens e fichas técnicas dos fabricantes (Huawei, ZTE, Parks, Intelbras, FiberHome, TP-Link e Ubiquiti). As referências são vinculadas por fabricante e modelo, incluindo aliases conhecidos de inventário; não há associação por marca isolada. Abra **Imagens e ficha do fabricante** para consultar a fotografia e, quando disponível, **Abrir foto oficial**. Os painéis locais funcionam sem internet: não incorporam fotografias de terceiros sem confirmação de direitos de reutilização.

Os desenhos são ilustrativos (não uma foto da unidade instalada), e chassis modulares podem conter placas e interfaces diferentes. Somente portas de inventário são interativas. Para exibir uma foto real própria ou autorizada, abra **Inventário → Catálogo → Equipamentos → Editar** e envie a foto frontal PNG/JPEG/WebP (até 512 KiB). Ela tem prioridade sobre a ilustração, inclusive em equipamentos vinculados pelo NetBox. Não se altera a altura, o código, as portas ou a topologia. Modelos desconhecidos continuam com o ícone esquemático. A traseira não é inferida pela imagem frontal.

### Gabinete proporcional e montagem visual
A vista física 2D/3D agora utiliza largura nominal de montagem de 19″ (482,6 mm) e altura de 44,45 mm por U, com escala conjunta para a tela do computador ou celular. A face do equipamento aproveita toda a largura e o espaço em U ocupado, sem uma caixa separada para o nome. O identificador aparece ao passar o mouse ou focar o equipamento; clique para consultar sua ficha. Trilhos numerados dos dois lados, furos, moldura, painel lateral, porta e base representam um gabinete metálico. As posições vazias ficam escuras, sem inventar equipamentos.

Fotos autorizadas com margens transparentes ou brancas uniformes podem ter a margem aparada **somente na exibição do rack**, quando o navegador oferece suporte ao recorte visual. A foto original do catálogo permanece intacta. Uma imagem com proporção incorreta é contida em vez de esticada. Esta é uma referência de gabinete 19″ e a compatibilidade física de largura/profundidade de outros formatos, como 21″, depende do modelo e da montagem real. Cabeamento, portas e posições continuam vindo apenas do inventário ou NetBox.

Referências: [manual Schneider Electric, 19″ e unidade U](https://iportal2.schneider-electric.com/Contents/docs/UPS-JKUR-7SGPQX_R0_EN.PDF#page=5) e [gabinete Vertiv VR](https://www.vertiv.com/en-us/products-catalog/facilities-enclosures-and-racks/racks-and-containment/vr3300/).

### Imagens de MikroTik e switches Huawei

A mesma representação visual do rack cobre **45 modelos de rede** (14 Huawei S6730/S6720 e 31 MikroTik CCR, CRS, CSS, RB e hEX). Há 24 elevações frontais da biblioteca [NetBox Community Device Type Library](https://github.com/netbox-community/devicetype-library) distribuída sob CC0, empacotadas localmente; os demais modelos têm desenhos originais de referência a partir das fichas dos fabricantes. A lista de arquivos e a atribuição de origem estão em [docs/third-party/network-front-images.json](docs/third-party/network-front-images.json). Marcas e eventuais direitos de terceiros não são concedidos pela licença da biblioteca.

Em **POP → Equipamento → Switch/Roteador**, ou no cadastro de inventário, escolha **Modelos de referência** para preencher fabricante, referência exata e a altura nominal quando confirmada. Modelos menores/desktop não presumem kit de montagem nem altura. Essa seleção é distinta de um modelo próprio do catálogo e não cria portas. Equipamentos existentes e importados pelo NetBox recebem o painel correspondente automaticamente pelo fabricante/modelo, incluindo aliases explícitos. Uma foto autorizada enviada ao catálogo tem prioridade. Mesmo se o NetBox cadastrar um modelo com outra grafia reconhecida (por exemplo, Huawei CloudEngine S6730-H48X6C ou Switch Huawei CloudEngine S6730-H24X6C 100GB) ou classificar a unidade como equipamento genérico, a frente usa a referência exata já disponível. Se houver uma única foto cadastrada para a identidade visual reconhecida, ela também é reutilizada sem duplicar a foto. Fotos concorrentes sem vínculo explícito não são escolhidas automaticamente. Não é necessário importar novamente os equipamentos existentes para atualizar sua apresentação. Modelos incompletos ou variantes desconhecidas não recebem fotos por aproximação. A imagem não é telemetria nem determina a posição dos conectores interativos; apenas portas documentadas são conectáveis. Modelos não cobertos mantêm o painel genérico.

### LEDs operacionais nas portas do rack

Em **POP → Visão do rack**, as pontas dos cordões terminam em portas rotuladas pelo inventário, tanto na elevação 2D e 3D quanto no editor. No painel frontal de referência do Huawei S6730-H24X6C, as interfaces 40GE/100GE reconhecidas encaixam nas seis gaiolas à direita. O rack ilustra um QSFP apenas quando o módulo está cadastrado naquela porta. Fotos próprias, modelos sem calibração e rótulos ambíguos mantêm a faixa esquemática. Um duplex no DIO tem duas ramificações, TX e RX. LEDs verdes ficam fixos quando a interface está UP sem tráfego positivo confirmado e piscam no rack quando o Zabbix mede tráfego fresco. Vermelho indica DOWN; cinza indica falta de leitura válida. Portas passivas não recebem LED. O botão de animação e a preferência por movimento reduzido desabilitam o movimento.

Para ativar com Zabbix:

1. Ative o coletor e vincule o host ao equipamento no Maps NOC. Uma ligação registrada no inventário/NetBox por si só não significa que a interface esteja online.
2. Para uma PON, os mapeamentos por template em **Zabbix → Mapeamentos** continuam usando os valores online/offline configurados e o rótulo exato da porta.
3. Para uma interface Ethernet/óptica (Huawei, MikroTik ou outras marcas), em **POP → Portas → Detalhes → Zabbix**, indique a chave exata do item de estado operacional da interface e escolha **Estado da interface (1 online / 2 offline)**. Confira o índice e o significado na fonte; esta opção usa a convenção numérica IF-MIB (1 = up, 2 = down, demais valores sem indicação conclusiva). Não use ping, taxa de tráfego ou potência óptica. Essa configuração reutiliza o campo opcional de métrica por porta; ela substitui o item opcional anterior somente se o operador salvar a alteração. Não altera o cadastro de potência nem as regras PON globais.
4. O painel consulta a API local aproximadamente a cada 15 s enquanto o POP estiver aberto e houver portas conectadas. Leituras vencidas, itens desabilitados, ambíguos, falhas de coleta e ausência de vínculo ficam cinza. No modo de demonstração, a legenda identifica a simulação. Nenhuma configuração é enviada ao Zabbix ou aos equipamentos.

A API acrescenta `GET /api/v1/monitoring/port-states?site_id=<id>` (estados recentes por identificador local da porta, com prazo de validade). Não exige migração de banco; atualize a API e o frontend juntos. Sem essa rota ou sem Zabbix configurado, os LEDs permanecem neutros.

### Módulos ópticos por porta

Em **POP → Visão do rack → Cabeamento**, clique na PON da OLT ou em uma interface óptica do switch, MikroTik/roteador ou uplink da OLT e escolha **Selecionar módulo óptico**. A mesma ficha fica disponível em **Portas → Detalhes** e no painel OLT do **Esquema óptico**. Depois de salvar, o modelo aparece na identificação da porta. A opção funciona também em portas sem cabo cadastrado, pois o módulo e a ligação são registros diferentes.

- PON: GPON SFP B+, C+, C++, C+++, D e XGS-PON SFP+ N1/N2/E1/E2. **C++ e C+++ são designações comerciais**: não equivalem automaticamente a classes padronizadas ou a valores fixos de TX/RX.
- Interfaces ópticas Ethernet: SFP 1G, SFP+ 10G, SFP28 25G, QSFP+ 40G, QSFP28 100G, QSFP56, QSFP-DD, OSFP e XFP, com variantes usuais SR/LR/ER, BiDi, CWDM/DWDM, LR4/ER4/ZR4, entre outras. QSFP+ e QSFP28 são perfis distintos.
- Selecione o formato de módulo aprovado para a interface (opcional, após conferir o equipamento) para filtrar o catálogo. Informe fabricante/modelo/P/N da etiqueta, se conhecido. A seleção é apenas documentação: não altera o equipamento, o NetBox, interfaces, cabos, LEDs, potência nem o orçamento óptico automaticamente. Conferir datasheet, compatibilidade da placa, velocidade, conector, comprimento de onda, polaridade, alcance e limites de recepção antes de instalar.

A migração **040** cria 54 perfis genéricos reutilizáveis e associa opcionalmente um perfil a cada porta física. Não cria transceptores fictícios, não modifica módulos ou medições anteriores, e permite retirar ou substituir a associação com histórico. Porta Ethernet de cobre, DIO/ODF, splitter e interfaces virtuais não recebem este catálogo. Atualize o banco, API e frontend Windows juntos.

Referências: [ITU-T G.984.2 (classes GPON)](https://www.itu.int/rec/T-REC-G.984.2), [100G QSFP28 MikroTik](https://mikrotik.com/product/xq_31lc10d), [Cisco transceptores SFP e QSFP](https://www.cisco.com/c/en/us/td/docs/optical/spares/gbic/guides/b_ncs_pluggables.html). Perfis não substituem especificações de um fabricante/modelo exato.

### Propagação GPON em cascata (engenharia óptica)

Informe o TX em dBm na porta PON (POP → Portas → Detalhes). Selecionar C+, C++ ou C+++ não preenche o TX: consulte o datasheet ou a medição do módulo. Em GPON downstream (1490 nm), o Maps NOC percorre automaticamente as ligações salvas, incluindo OLT → cordão → DIO → fibra específica → caixas → splitters → CTO. A fibra livre ou sem origem documentada não recebe um nível inventado.

- **Porta PON → CTOs alimentadas pela PON:** entradas estimadas por CTO, incluindo várias entradas quando existentes.
- **Diagrama do cabo → selecione a fibra:** potência nas duas extremidades, perda do trecho, perda e distância acumuladas.
- **CTO/CEO → Esquema técnico:** potência na entrada e em cada saída dos splitters e portas locais; o editor de fusões também mostra a estimativa da saída rastreada.
- **Editar splitter:** indique as porcentagens de OUT-1, OUT-2 etc. (por exemplo, 10; 90). Opcionalmente, informe a perda de inserção total em dB por saída, na mesma ordem (ex.: 10,8; 0,8), usando `-` para valores desconhecidos. Ela substitui, e não soma, a perda teórica e a excedente daquela saída.

O modelo usa a distância medida ou do traçado mais a reserva técnica, a atenuação do catálogo em 1490 nm (referência de 0,25 dB/km quando ausente), 0,10 dB por fusão e 0,30 dB por ligação de conector/jumper como referências; a passagem íntegra de uma sangria não acrescenta perda de fusão. A fonte é o TX registrado, não acrescido de conectores não cadastrados. A divisão estimada é `-10 log10(%/100) + perda excedente` (0,50 dB na ausência de valor). Caminhos inválidos, fibras reservadas/em manutenção, XGS-PON/outros comprimentos de onda ou divisão desconhecida não recebem estimativa GPON. Sem TX, apresenta apenas as perdas calculáveis. Os valores marcados com asterisco incluem hipóteses/traçado, não representam medições ou confirmação de disponibilidade. O cálculo não configura equipamentos, não exige RADIUS/Zabbix e não altera os LEDs ou alarmes. Calibre os parâmetros com os valores reais de campo. A comparação de RX com Zabbix continua disponível no Sandbox.

### Corrigir o modelo de um equipamento existente no POP

Em **POP → Equipamentos**, use **Editar** ao lado da unidade, ou selecione o equipamento no rack e clique em **Editar equipamento**. O editor permite corrigir nome, fabricante e modelo e selecionar uma referência visual quando a unidade não está vinculada ao catálogo. O código físico permanece único; a edição não recria portas, altera a montagem ou sobrescreve cabos. Se o cadastro já estiver vinculado a um modelo de catálogo, a identidade desse vínculo não é alterada por este editor.

Quando o código digitado já pertence a uma unidade ativa da mesma categoria no POP, a janela de cadastro oferece **Editar cadastro existente**. Para cadastrar outra unidade da mesma marca/modelo, use outro código físico ou deixe-o em branco para as categorias com código automático. O banco continua impedindo duplicidades, inclusive de códigos mantidos na lixeira. As mensagens distinguem código ocupado e posição de rack ocupada, sem revelar detalhes internos do banco.

### Portas físicas automáticas por modelo

Ao cadastrar equipamento no POP ou em **Inventário → Cadastro**, escolha fabricante e modelo e mantenha **Gerar portas físicas ao salvar** marcado. A API inclui as portas de referência na mesma transação da criação. São 83 perfis de fabricantes/modelos (45 switches/roteadores e 38 OLTs), além das portas expressamente definidas nos modelos do catálogo próprio. Os perfis descrevem conectores físicos de rede, não módulos instalados, interfaces virtuais, console, energia, tráfego ou telemetria.

- Switches e MikroTik recebem as interfaces fixas, inclusive gerenciamento físico quando documentado. A biblioteca NetBox Community é uma fonte de nomes de referência; mídias/nomes de firmware devem ser confirmados em campo. Portas combo têm um registro por posição e permitem selecionar RJ45 ou óptica antes de salvar.
- OLTs fixas recebem PON e uplinks conforme a revisão de referência. Variantes como C610 exigem a quantidade PON real. OLTs modulares exigem informar os slots, quantidade de PONs (4/8/16) e tecnologia das placas realmente instaladas, além dos conectores de uplink presentes. Slots vazios ficam vazios. Huawei MA5800 usa a faixa de slots de serviço verificada por chassi; para outros modelos informe a posição física da placa, sem presumir a numeração CLI.
- DIO/ODF: capacidade física informada ou herdada do catálogo gera automaticamente um par IN/OUT por posição e a continuidade interna existente (12 posições = 24 pontas de 12 fibras). Não cria cabo externo.
- CTO com capacidade confirmada pode receber entrada e saídas documentais, sem criar fusões ou splitter. Splitters, cordões e outros modelos com portas expressas no catálogo mantêm o preenchimento original. ONU/ONT manual recebe apenas entrada óptica; interfaces adicionais dependem de um modelo documentado. Postes, racks e caixas sem portas físicas próprias não recebem portas por suposição.

Para uma unidade existente, **POP → Editar equipamento** oferece o mesmo perfil. Se estiver sem portas, a geração fica marcada; se já houver portas, fica desmarcada por padrão. Ao marcar, apenas posições faltantes com rótulos compatíveis são criadas. Não é feita renomeação automática, sobrescrita de interfaces, fusões, vínculo de cabo, atribuição de transceptor ou alteração no dispositivo. Divergências em portas já registradas bloqueiam a transação para revisão. Não altere o inventário importado do NetBox sem comparar com a fonte.

Os dados de referência de hardware ficam em `apps/api/app/hardware_port_profiles.json` com fontes por modelo. Parte das interfaces de Huawei/MikroTik foi derivada da [NetBox Community Device Type Library (CC0)](https://github.com/netbox-community/devicetype-library/tree/b94591e4d788b348ad3dfe972a8cbc88b223e74a/device-types). A documentação dos fabricantes inclui [Huawei MA5800](https://e.huawei.com/en/products/optical-access/ma5800), [Huawei MA5801](https://e.huawei.com/br/products/optical-access/ma5801), [Parks Fiberlink 30028](https://www.parks.com.br/_files/ugd/77cdd2_398b1a9728f546aaa026800080818594.pdf), [MikroTik CCR2116](https://mikrotik.com/product/ccr2116_12g_4splus) e outras fontes registradas. Sem nova migração; atualize API e frontend juntos.

### Central de incidentes e auditoria de topologia

Em **Painel NOC → Central de incidentes**, consulte registros persistidos por
situação, período de abertura, cidade, POP, OLT, PON e códigos exatos de CTO
ou cabo (inclusive candidatos anteriores de um incidente). O mapa mostra
as geometrias atualmente cadastradas, não o ponto medido de rompimento.
Dados reais e de demonstração permanecem segregados. Quando o RADIUS não
confirma o estado, o total vinculado não se transforma em contagem offline.

Em **Painel NOC → Auditoria da rede**, o inventário é analisado em leitura:
origens PON ausentes/conflitantes em CTOs, cabos sem pontas ou fibras,
terminações sem continuidade documentada e serviços sem ligação. Recursos
sem vínculo, em reserva e manutenção aparecem em categorias separadas, não
como falhas físicas. A consulta é paginada e pode ser reexecutada.

Em **Inventário → ONU → Ficha de equipamento → Detalhes da entrada óptica**,
a estimativa GPON da mesma porta pode ser comparada com RX em dBm do cache
Zabbix. Configure TX da PON e a chave explícita RX ou regra diagnóstica
revisada via OLT. Uma leitura real fresca pelo menos 3 dB abaixo da estimativa
ou abaixo do limite RX cadastrado recebe um aviso visual. Leituras vencidas,
simuladas ou de outro caminho não produzem alerta de discrepância real.
O resultado não é uma medição de campo nem prova de ruptura.

### Engenharia de rede

Abra **Engenharia → Simulador e diagrama**. Escolha um cabo ou uma fibra
para simular a perda de continuidade. O sistema percorre somente o grafo
óptico registrado, conta clientes distintos dos serviços ativos vinculados,
separa caminhos incompletos/ambíguos e permite mostrar cabos e CTOs no mapa
com uma camada roxa explicitamente simulada. O diagrama da PON permite
examinar cada ramal e passo do caminho, inclusive splitters e cabos. Nada
é enviado ao Zabbix, RADIUS ou Telegram.

Em **Planejamento de ampliação**, selecione POP, OLT/PON, CTO e cabo para
consultar portas e fibras documentadas, reservas, manutenção e ocupação.
Informe quantos clientes e fibras deseja planejar; a capacidade licenciada
da PON e as hipóteses de tráfego do backbone são parâmetros manuais, não
inferências. Nenhum recurso fica reservado por essa simulação.

Em **Importar OTDR**, selecione um arquivo Telcordia SOR 2.x compatível
(com diretório Map, blocos FxdParams, KeyEvents e Cksum v200, largura de
pulso única e CRC válido; até 5 MiB e 2048 eventos). A leitura da tabela de
eventos ocorre no navegador, sem upload. Escolha o cabo, a direção A/Z,
a leitura de distância no início do cabo (compensando bobina/offset conforme
a medição) e comprimento físico. Confirme a projeção antes de localizar
um evento por interpolação sobre a geometria. Reservas e diferenças de
metragem limitam a precisão; o marcador é estimado, não confirma ruptura.
Traços sem eventos, outros formatos/revisões ou a curva DataPts não são
interpretados. Compatibilidade com arquivos reais de cada OTDR precisa
ser homologada. [Referência do formato](https://otdrmaster.github.io/sor-format/docs/sor-format.html).

### Visualizações operacionais e rotas de campo

Na barra de **Camadas → Visualizações operacionais**, ative **Animar tráfego
do backbone**. A animação é opcional e representa a maior utilização
RX/TX medida na leitura válida do Zabbix. Não é tráfego gerado pelo software,
nem indica sentido A/Z. As três intensidades (abaixo de 35%, 35–79%, a
partir de 80%) exigem duas leituras válidas, mapeamento e timestamp recente.
A prévia para com perda de conexão, expiração de leitura, aba oculta ou
preferência por movimento reduzido; a demonstração tem legenda própria.
Até 72 enlaces mais utilizados animam, limitados a dez atualizações visuais/s.

**Visualização de falhas** consulta 7, 30 ou 90 dias de incidentes abertos,
contando cada incidente uma vez por CTO com clientes offline observados
no RADIUS e impacto confirmado/parcial no registro. A camada usa a
posição atual cadastrada da CTO, separa demonstração de operação real e
respeita os filtros do mapa; a cor combina frequência e proximidade.
Incidentes sem evidência, coordenadas ausentes, CTOs arquivadas e hipóteses
apenas potenciais não são calor confirmado.

**Engenharia → Rotas de campo** seleciona POP, CTO, caixa ou uma ponta de
cabo, mostra a coordenada do destino e pode abrir as direções no Google
Maps. O link transmite somente a latitude/longitude explicitamente
selecionadas, quando clicado; não inclui dados de assinantes. O Google
Maps calcula o percurso viário, não o traçado da fibra.

#### Base Satélite (opcional)

A base é desabilitada por padrão, sem contratar serviço ou usar tiles de
terceiros sem autorização. Com um fornecedor XYZ raster autorizado, defina
no `apps/web/.env.local` (desenvolvimento) e reinicie o Vite; em produção
configure as mesmas variáveis no `.env.production` e reconstrua o serviço
web. Exemplo de caminho **a provisionar pelo administrador**, não incluído:

```dotenv
VITE_SATELLITE_TILE_URL=/satellite/{z}/{x}/{y}.png
VITE_SATELLITE_ATTRIBUTION=Crédito obrigatório do provedor autorizado
VITE_SATELLITE_TILE_SIZE=256
VITE_SATELLITE_MAX_ZOOM=19
```

A rota precisa servir imagens XYZ válidas antes do fallback da SPA.
Para usar servidor externo, é obrigatório HTTPS, CORS e allowlist CSP
restrita ao domínio autorizado em `connect-src` e `img-src`. A CSP padrão
não é ampliada pelo Maps NOC. As variáveis Vite são públicas; não inclua
tokens nem senhas, nem encaminhe cookies/Authorization do Maps NOC ao
provedor. Confira licença, créditos e permissão de uso para GIS antes
de ativar. A base nunca é solicitada automaticamente; escolha Satélite
no seletor. Na falha, usa a base esquemática preservando as camadas.
O botão Google Maps é apenas [link oficial de direções](https://developers.google.com/maps/documentation/urls/get-started),
não fonte de imagens.

## Central de integrações e conciliação NetBox

Abra **Integrações → Testar fontes** para verificar separadamente as fontes
Zabbix, NetBox e RADIUS com credenciais já configuradas na VM. Os resultados
classificam conectividade, TLS, autenticação/permissões e escopo, sem exibir
credenciais. Em **Vínculos pendentes**, confira equipamentos por POP. O teste
Zabbix na API exige habilitar a sobreposição opcional e uma credencial de
leitura dedicada. A importação NetBox revisa identidade física e portas;
vínculos existentes e conexões são preservados. Gere uma nova prévia após
atualizar a API. [Guia completo](docs/central-integracoes.md).

## Manutenção preventiva óptica

Depois da migração 041 e atualização do coletor, consulte o **histórico
preventivo** nos detalhes de entrada óptica da ONU ou porta PON. A leitura
mostra séries RX, medianas por PON, transições online/offline observadas e
comparação com a estimativa atual quando disponível. Em **Camadas →
Visualizações operacionais → Prevenção óptica**, destaque CTOs com
indícios recorrentes; nenhuma localização individual de cliente é projetada.
O histórico começa a partir das coletas válidas, não importa leituras
antigas. [Configuração e critérios](docs/manutencao-preventiva.md).

## Operação em escala e recuperação

No Painel NOC, abra **Saúde do sistema** para conferir API, versão exigida
do banco e validade da coleta Zabbix. O mapa evita montar coordenadas de
assinantes quando a camada está oculta ou durante a operação NOC. O teste
com 12.000 clientes é sintético, não uma homologação de capacidade da VM.

Para a instalação VM + Windows, os scripts `scripts/update-vm.sh` e
`scripts/update-windows.ps1` permitem conferir e aplicar o mesmo commit
revisado, protegendo alterações locais e o banco. O backup cifrado exige
destinatário age configurado; o timer diário é opt-in e a restauração de
ensaio ocorre em banco descartável. Não são atualizações automáticas nem
reinícios de produção. [Guia de operação](docs/operacao-em-escala.md).

### Configuração assistida do monitoramento

Em **Zabbix → Assistente**, um administrador pode revisar, por POP, sugestões
de vínculos de equipamentos e itens do cache recente do Zabbix. A revisão
inclui os vínculos locais NetBox e, opcionalmente, uma amostra de RADIUS
Accounting sem expor assinantes. Selecione e confirme somente correspondências
verificadas. Vínculos existentes são preservados e a aplicação é local.
[Guia do assistente](docs/assistente-monitoramento.md).

### Engenharia de backbone e contingência

Abra **Engenharia → Backbone e contingência** para analisar o alcance
físico entre equipamentos, declarar grupos LACP e simular a perda de um
enlace, circuito ou membro. Escolha uma rota de contingência documentada
e informe a carga base e a demanda redirecionada por sentido; dados
ausentes ficam desconhecidos. Cenários JSON podem ser salvos e reabertos
localmente. [Guia de backbone](docs/engenharia-backbone.md).

### Orçamento óptico bidirecional

Em **Engenharia → Orçamento bidirecional**, escolha a entrada óptica
da ONU, GPON ou XGS-PON e o sentido OLT → ONU ou ONU → OLT. Calcule a
perda por componente no comprimento de onda nominal, potência estimada
e margens; informe as referências ausentes, sem inferir TX da classe
do módulo. Registre medições de campo no mesmo caminho e compare com
a estimativa. A migração 042 cria o log de medições. Atualize VM/banco,
API e interface juntos. [Guia óptico](docs/orcamento-bidirecional.md).

### Laboratório de incidentes PON

Em **Painel NOC → Laboratório de incidentes**, execute as reproduções
fictícias de queda parcial, integral e falha de Accounting. Confira
a hipótese e o impacto por CTO, compare o resultado esperado, percorra
a recuperação e examine as prévias de Telegram. Nenhum incidente real,
cadastro, fila ou envio é alterado. [Guia do laboratório](docs/laboratorio-incidentes.md).

### Monitoramento óptico do backbone

Em **Engenharia → Óptica do backbone**, selecione um enlace para
consultar TX/RX por canal, temperatura, limites configurados ou vindos
de itens Zabbix e FEC acumulado ou por taxa. Cada ponta tem vínculo
explícito e dados vencidos/ausentes ficam desconhecidos. Configure
opcionalmente o arquivo JSON de mapeamentos no ambiente da API.
[Guia de configuração](docs/monitoramento-optico-backbone.md).

### Importação de inventário NetBox com localização obrigatória

Antes de importar, informe latitude e longitude válidas do POP no próprio
NetBox. Um lote com POP sem localização fica bloqueado até corrigir a
origem ou selecionar somente POPs válidos e gerar nova prévia. As migrações
046–047 preservam registros legados, os modelos inequívocos entram no catálogo
e os equipamentos sem categoria específica têm uma categoria genérica.
Nenhuma conexão ou coordenada conhecida é sobrescrita automaticamente.
[Guia](docs/revisao-netbox.md).

### Revisão incremental do NetBox

Em **NetBox → Importar → Analisar e criar prévia**, confira a comparação
dos POPs, racks, equipamentos, interfaces e conexões com a última
referência confirmada. A revisão diferencia alterações na fonte e no
inventário local, ausência de referência anterior, registro não
retornado e objeto fora do recorte. A aplicação exige confirmação,
reconfirma a fonte e preserva os cadastros e vínculos existentes.
A migração 043 adiciona as referências locais e exige atualização
da API e da interface. [Guia de revisão](docs/revisao-netbox.md).

### Importar relatórios de ONUs

Em **Correlação → Importar ONUs**, selecione a OLT e portas PON do
recorte. Importe CSV/TSV normalizado com perfil Huawei, Parks, ZTE
ou Intelbras; variações de cabeçalhos podem ser mapeadas manualmente.
Revise a prévia de até 10.000 registros por lote. Apenas ONUs
existentes, de identidade inequívoca e caminho óptico documentado,
podem receber o registro local de posição PON após confirmação.
As pendências permitem nova revisão, sem inventar clientes,
coordenadas ou conexões. A migração 044 cria a fila de revisão.
[Guia do importador](docs/importacao-onus.md).

### Manutenção programada

Em **Painel NOC → Manutenção programada**, escolha POP, OLT, PON ou
enlace, confirme início/fim e motivo. O mapa sinaliza janelas ativas,
sem ocultar alarmes ou modificar a telemetria. Administradores
autenticados podem optar por reter novas aberturas Telegram no
escopo PON; no modo local sem autenticação e no backbone, somente
sinalização. A migração 045 cria as janelas e seu histórico. Atualize
banco, API, interface e worker de incidentes quando habilitado.
[Guia de manutenção](docs/manutencao-programada.md).

### Sincronização periódica NetBox

O perfil opt-in `netbox-sync` verifica POPs já confirmados a cada cinco
minutos. Sincroniza automaticamente nomes seguros e lotes aditivos de
racks/equipamentos isolados cujo modelo seja conhecido. Vínculos existentes,
coordenadas, portas, montagens e conexões não são sobrescritos; pendências
e falhas aparecem no painel NetBox. A migração 048 mantém o último resultado,
e o navegador recarrega o inventário após uma alteração automática.
[Ativação, limites e recuperação](docs/netbox-sincronizacao.md).

### Limpar e reimportar NetBox (049)

Administradores podem abrir **NetBox → Limpar importação**, selecionar
POPs vinculados e revisar quais equipamentos importados serão enviados à
lixeira, quais referências órfãs serão liberadas e quais cadastros locais
serão preservados. Nenhuma exclusão física definitiva, cabo/ligação local
ou alteração no NetBox é feita. O coletor aguarda nova importação confirmada
do POP limpo. [Procedimento e limites](docs/netbox-limpeza.md).


### Esvaziar lixeira

Na **Lixeira**, o administrador pode gerar a prévia de exclusão em lote, revisar todos os itens elegíveis e protegidos, fazer backup e digitar `ESVAZIAR`. A operação é definitiva, limitada a 2000 registros já arquivados e remove primeiro os filhos que também estão na lixeira. Referências manuais, históricas e NetBox protegidas impedem a exclusão; a operação nunca remove registros ativos ou escreve em sistemas externos. Se qualquer dependência mudar, a prévia precisa ser renovada. Sem nova migração.

### Referências visuais de acessórios de POP

O rack reconhece descrições completas e aliases explícitos de conversores ALGcom FC-48-12-10-ST e FC-48-24-05-ST, bateria Moura 12MN105, Intelbras iM5 SC, DIO e gaveta Fibracem, equalizador e patch panel PoE JFA, Huawei ETP4890-A2 90A, organizador Rosenberger e TP-Link TL-WR820N. A RB750Gr3 reutiliza a imagem comunitária hEX. Para os demais, o catálogo oferece arte original ilustrativa e links para referências técnicas; os itens sem versão precisa são marcados como referência de família. Fotos cadastradas têm prioridade. Não são alterados portas, conexões ou posições do inventário; não há migração.

### Equipamento importado sem interfaces registradas
A foto frontal não é a lista de portas do inventário. Se o NetBox não fornecer interfaces físicas, a aba Portas informa quantas portas o perfil de referência contém, quando reconhecido. Revise primeiro as interfaces no NetBox; se não estiverem lá, em **Cadastrar portas do modelo** confirme o perfil e salve. As portas são documentadas no Maps NOC, não configuradas no dispositivo. A descrição completa do Huawei S6730-H24X6C e da RB750Gr3 agora é reconhecida também pelo catálogo físico. Modelos vinculados com portas explícitas podem ser completados pelo mesmo editor. Rótulos existentes divergentes bloqueiam a geração; não há alterações automáticas em conexões. Atualize a API e o Windows juntos; sem migração.

### Cabeamento de equipamentos em todos os POPs (migração 050)

Em **Visão do rack → Cabeamento**, selecione **Cordão óptico** ou **Cabo Ethernet**, clique nas duas portas livres da mesma face, revise e confirme. A compatibilidade usa as portas realmente cadastradas, não a foto nem a marca:

- Portas de dados Ethernet de switches, roteadores, OLTs, servidores, ONUs/ONTs (LAN), equipamentos genéricos e patch panels documentados podem ser interligadas, inclusive dois dispositivos do mesmo tipo.
- Portas ópticas de dados de switches, roteadores, uplinks de OLTs, servidores e equipamentos genéricos podem ser interligadas e encaminhadas ao DIO/ODF.
- Porta PON de OLT liga somente à entrada óptica documentada de uma terminação FTTH (DIO/ODF, splitter, CTO/CEO ou ONU/ONT). Nos painéis e dispositivos passivos, o caminho óptico conserva IN/OUT; dois painéis sem direções confirmadas não são ligados por suposição. Continuidade interna não ocupa a tomada externa.
- Não se conectam portas no mesmo equipamento, POPs diferentes, portas ocupadas, portas de mídia diferente nem módulos/cordões avulsos como se fossem equipamentos ativos. Baterias, fontes e acessórios sem portas de dados não ganham interfaces fictícias. A velocidade, o conector, a fibra, a polaridade e os módulos reais devem ser conferidos antes do registro; não é configuração de rede.

A migração 050 habilita o cadastro explícito de portas ópticas de servidores, LAN Ethernet de ONUs e RJ45 em painéis DIO/ODF que realmente tenham essa interface. NetBox e cadastro manual usam as mesmas categorias; revise a prévia das interfaces que antes eram rejeitadas. Não altera portas nem ligações existentes, e não cria automaticamente cabos. Atualize API e Windows e aplique a migração com backup verificado.

### Central de segurança e autenticação administrativa (051)

Com a interface autenticada em HTTPS, abra **Segurança** como administrador.
Cadastre um autenticador TOTP (por exemplo, Google Authenticator ou
Microsoft Authenticator) e salve os dez códigos de recuperação de uso
único. O limite de três administradores permanece. Após cadastrar e testar
todas as contas administrativas ativas, exija o 2FA seguindo o
[guia de ativação e recuperação](docs/mfa-admin.md). A central lista sessões
ativas, permite revogar outras sessões e mostra atividades de segurança.
Confirme a identidade novamente antes de excluir registros definitivamente,
esvaziar a lixeira ou desfazer uma importação GeoGrid.

O perfil opcional [HTTPS no Windows](docs/seguranca-integracoes.md) mantém a
interface no Windows, usando o túnel SSH para a VM. A API preserva as
integrações externas somente leitura, aplica limites de requisições e
impede que a paginação do NetBox saia da coleção autorizada. O atualizador
revisa a sobreposição Compose e recusa desativar proteções existentes.
Migração 051 necessária. A ativação do login/2FA e a confiança HTTPS na
estação operacional são etapas explícitas; o modo local continua sem login
e não deve ser utilizado de forma compartilhada.

### Gestão operacional e relatórios

No **Painel NOC → Central de incidentes**, um incidente persistente real
pode abrir sua ordem de serviço. Em **Ordens de serviço**, acompanhe o
reconhecimento, equipe responsável, atendimento e encerramento. A conclusão
do serviço não força a recuperação do alarme: a telemetria continua
independente. Anotações, medidas dBm/comprimento de onda e fotos de campo
fazem parte do histórico. Não se criam ordens a partir de demonstrações.
Migração 052: [guia de ordens de serviço](docs/ordens-de-servico.md).

Em mapas densos, o zoom de panorama mantém agrupamentos; no zoom de
detalhe, a fonte de marcadores apresenta a região visível com margem.
Identificadores estáveis permitem atualizar apenas feições alteradas.
O inventário, os cabos, as buscas e o rastreamento permanecem completos;
não se deve interpretar o recorte visual como perda de registros.
[Desempenho do mapa](docs/mapa-em-escala.md).

Abra **Painel NOC → Relatórios gerenciais** para consultar POPs e PONs em
7, 30 ou 90 dias, incidentes reais, reincidência, MTTR, capacidade do
inventário e horas online/offline observadas. Exporta PDF e planilha XLSX
sem dados individuais dos assinantes. Migração 053: a cobertura da
disponibilidade começa com observações verificadas do coletor Zabbix em
modo live; dias sem dados não recebem disponibilidade fictícia. A média
por POP é ponderada pelas PON-horas observadas, não é SLA contratual.
[Guia dos relatórios](docs/relatorios-gerenciais.md).

### Interface operacional e videowall

O menu principal recolhível organiza Mapa, Monitoramento, Inventário,
Engenharia, Integrações e, para administradores autenticados, Administração.
Expanda para favoritar funções, use os atalhos e recolha as camadas para
ampliar a região cartográfica. Alterne entre tema claro e escuro sem mudar
a cartografia, os LEDs, as imagens de equipamento ou o padrão de fibras.

A pesquisa encontra POPs, equipamentos, cabos e portas existentes, inclusive
equipamentos sem coordenadas. No painel de detalhes, percorra os vínculos
documentados POP → rack → equipamento → porta → cabo → caixa/CTO; volte e
avance sem perder o contexto. Abra os editores e diagramas já disponíveis
quando precisar alterar registros.

Em **Monitoramento → Videowall**, acompanhe o mapa, alarmes, incidentes,
disponibilidade observada e tráfego validado em uma apresentação somente
leitura, personalizável e com tela cheia. Não exibe clientes nem interpreta
falta de evidência como falha ou ausência de incidentes. Acesse o
[guia da interface operacional](docs/interface-operacional.md),
[aparência](docs/aparencia-interface.md),
[navegação contextual](docs/navegacao-contextual.md)
e [videowall](docs/videowall-noc.md). Sem migração nova: schema 053.

### Mapa inteligente, topologia e modo de rompimento

Ative **Zoom inteligente** para alternar automaticamente entre panorama
(POPs, backbone e alarmes ativos por município/POP), infraestrutura
(cabos, CTOs e caixas de emenda) e detalhe (postes, equipamentos e
contagem de fibras registradas). Os filtros manuais continuam válidos;
edição e rastreamento suspendem o recorte automático. Consulte o
[guia do mapa inteligente](docs/mapa-inteligente.md).

Em **Monitoramento → Topologia interativa**, explore o backbone e os
equipamentos por POP, suas portas, conexões registradas e extremidades
físicas. O tráfego é animado somente em enlaces com medição Zabbix real,
válida e atual; um cadastro não comprova continuidade ou estado.
[Guia da topologia](docs/topologia-interativa.md).

Em **Monitoramento → Modo rompimento**, selecione um incidente real em
aberto ou abra-o pela central de incidentes. As CTOs e hipóteses de
trecho são destacadas com evidência cadastrada, sem simular o ponto do
corte. O painel separa clientes offline observados, vinculados e dados
desconhecidos; nenhum cliente individual é exibido. Evidência vencida
é identificada e a animação é interrompida.
[Guia do modo visual de rompimento](docs/modo-visual-rompimento.md).
Sem alteração na API nem nova migração: schema 053.

### Espaços de trabalho e visualização avançada

- **Monitoramento → Painel visual das OLTs**: matriz de portas PON
  cadastradas, com estados e medidas observadas, contagens de ONUs e
  ocupação documental das CTOs. Abra a rede da PON diretamente no mapa.
  [Painel das OLTs](docs/painel-visual-olts.md).
- **Editor de fusões e diagrama de cabos**: minimapa, destaque da
  continuidade documentada e organização automática em prévia, aplicada
  ao rascunho apenas por ação explícita.
  [Diagramas interativos](docs/diagrama-optico-interativo.md).
- **Perfil do mapa**: Manual, NOC, FTTH, Backbone e Engenharia, com
  camadas e recortes independentes durante a sessão.
  [Perfis](docs/perfis-mapa.md).
- **Mapa → Tela dividida**: o mesmo mapa ao lado de uma prévia de rack,
  topologia ou diagrama óptico; seleção vinculada e acesso ao editor pleno.
  [Tela dividida](docs/tela-dividida.md).
- **Elevação do rack → Lupa de portas**: inspeção de portas, módulos
  registrados, cordões e seus pares, inclusive entre faces.
  [Lupa do rack](docs/lupa-rack.md).
- **Central de incidentes → Linha do tempo**: marcos de abertura, última
  avaliação, recuperação e ordem de serviço. Sem interpolar ocorrências.
  [Linha do tempo](docs/linha-do-tempo-incidentes.md).
- **Mapa → Painel inicial**: cartões de saúde, PONs, backbone,
  incidentes e capacidade, com filtros, organização e início opcional
  por navegador. [Painel inicial](docs/painel-inicial.md).

Não há migração nova (schema 053). A telemetria exige fonte live e
amostras válidas; dados desconhecidos não são considerados zero.

### Mapa de calor óptico

[Qualidade RX nas CTOs](docs/mapa-calor-optico.md): anéis com margem medida, cobertura e validade explícitas. Requer atualizar API e interface; não exige migração nova.

### Utilização das fibras e cores por PON

No mapa, **Visualizações operacionais → Mapa de utilização das fibras** exibe a ocupação documentada e permite destacar fibras livres, ocupadas, reservadas, em manutenção ou sem informação. **Cores por PON** usa os caminhos ópticos registrados entre portas e CTOs, com cor por PON e categoria neutra para cabos compartilhados ou sem associação confirmada. São vistas de engenharia somente leitura, não alteram a cor cadastrada nem dependem do Zabbix. [Utilização](docs/mapa-utilizacao-fibras.md) · [Cores por PON](docs/mapa-cores-pon.md).

### Cabeamento guiado pelo módulo

O editor de cabeamento do rack e o formulário OLT → DIO/ODF filtram os cordões pelas duas pontas: tipo de fibra, número de vias, conector, polimento e velocidade cadastrada. Modelos incompatíveis não podem ser registrados pela API. A migração 054 acrescenta categorias RJ45 Cat5e, Cat6 e Cat6A sem modificar ligações existentes. [Regras e limites](docs/compatibilidade-cabeamento.md).

### Fluxo de tráfego nos cordões

[Tráfego real no rack](docs/trafego-cordoes-rack.md): estados e pulsos direcionais a partir do cache Zabbix, taxas RX/TX explícitas, expiração e movimento reduzido. Migração 055, update VM antes do Windows.

### Compatibilidade dos módulos no Windows

Os componentes React e seus módulos de lógica têm nomes distintos também
em sistemas de arquivos que não diferenciam maiúsculas de minúsculas.
`npm run build` verifica essa regra antes da compilação (também disponível
como `npm run check:modules`). Para recuperar uma instalação Windows com
erros TS1149/TS1261 por nomes de módulos, atualize o Git e execute o build
na pasta `apps/web`. Não é necessário alterar o banco ou reiniciar a API
para esta correção de frontend.

### Cordão duplex e alcance óptico

[Duplex DIO](docs/duplex-dio.md): duas fibras TX/RX. [Alcance nominal](docs/alcance-modulos-opticos.md) por módulo. Migrações 056–057; atualize VM e Windows.

No cabeamento óptico switch → DIO/ODF, o editor pré-seleciona o cordão e
a posição RX quando as opções compatíveis são únicas. Revise antes de salvar.

### Fusões diretas no DIO/ODF

Em **POP → Esquema óptico → Painel do DIO → Fusões entre cabos**, abra os tubos
dos dois cabos. Selecione uma fibra do cabo que chega ao DIO e outra do cabo
que sai dele, confira as pontas remotas e salve o diagrama. Os dois cabos
precisam indicar o DIO/ODF como extremidade, não só o POP. No próprio
diagrama do cabo, use **Vincular pontas** se necessário e depois **Fusões na
ponta A/Z** como atalho. A fusão direta na
bandeja não usa posição numerada nem altera cordões da frente. Uma fibra
já ligada a pigtail não pode ser reutilizada sem revisar a terminação.

Se o servidor aceitar o salvamento mas a fusão ainda não aparecer,
use **Atualizar diagrama sem salvar de novo**. Esse botão só consulta
o inventário. Assim que confirmada, a fusão aparece na bandeja e no
**Esquema óptico** do POP, sem ocupar uma posição de pigtail.

### POPs com vários racks no NetBox

A prévia inclui os racks do site selecionado mesmo sem equipamentos montados.
Racks de salas diferentes podem ter o mesmo nome: o vínculo é pelo ID do
NetBox, e o código local distingue os registros. Em **Visão do rack**, use
**Selecionar rack** ou a lista lateral. Para um POP já importado, gere e
aplique uma nova prévia com **Racks** habilitado; não é necessário excluir
o rack existente. Alturas incompatíveis ou vínculos locais ambíguos
continuam na prévia para revisão.

Os modelos importados com fabricante e identificação reconhecidos ganham
painel automaticamente, sem reimportar. As referências incluem Dell
PowerEdge, Huawei NetEngine e OptiXtrans, Grandstream GWN7802P e equipamentos
de energia, DIO e DWDM. Diferencie **foto de referência**, **ilustração de
modelo** e **ilustração de família**: nenhuma delas indica as placas ou
portas instaladas. Quando disponíveis, fotos próprias do catálogo mantêm
prioridade. Sem atualização na API ou migração de banco.

### Visão geral, foco e lupa dos racks do POP

Em **Ambiente do POP → Visão do rack**, os cartões mostram todos os racks,
inclusive vazios, com ocupação em U e equipamentos. Abra um cartão para ir
à elevação. Clique num equipamento da face montada para ampliar seu painel
e inspecionar as portas realmente cadastradas. Selecione uma porta para
destacar suas extremidades e o cordão registrado. A lupa identifica TX/RX
do duplex e abre o rack de destino quando a montagem está registrada no
mesmo POP; não desenha um trajeto entre gabinetes. A foto é referência
visual; na ausência de imagem, a vista usa um esquema. Sem migração.

### Módulo SFP RJ45 para RBs, roteadores e dispositivos de energia (migração 058)

Em **POP → Visão do rack → Cabeamento**, inspecione a porta SFP/SFP+ do
switch e abra **Selecionar módulo óptico**. Escolha o perfil **SFP RJ45
cobre 10/100/1000** ou **SFP+ RJ45 cobre multigig**, de acordo com a etiqueta
do módulo e a compatibilidade da gaiola. Salve. Ao clicar na porta
com módulo RJ45, o editor usa **Cabo Ethernet**: escolha a interface RJ45
real da RB, do roteador ou do dispositivo de energia, revise o cabo e
confirme. O módulo não converte fibra, não fornece PoE e não ativa
telemetria. Configure o vínculo e os itens do Zabbix separadamente.
Atualize primeiro a VM (migração 058), depois o frontend Windows.

### Imagens e posições dos DIOs em racks importados

Na **Visão do rack**, abra a lupa do equipamento ou **Cabeamento → Abrir posições do DIO**. Confira a capacidade física e use **Preparar posições frente/traseira**. O modelo com capacidade inequívoca (por exemplo, “DIO 12 FO”) sugere a quantidade, mas não cria portas sem confirmação. Um DIO de 12 FO tem 12 pares, com a continuidade interna documentada. Rótulos numerados com face explícita são reaproveitados, mantendo os IDs. O sistema não converte painéis PoE/RJ45 em ópticos nem cria cordões ou conexões externas.

Um equipamento com modelo importado sem foto pode reutilizar a única foto cadastrada para a mesmo fabricante e modelo. A categoria também precisa corresponder, exceto quando um dos cadastros estiver como equipamento genérico e a foto for inequívoca. Fotos já vinculadas têm prioridade. Se o modelo for desconhecido ou a foto não puder ser identificada sem ambiguidade, mantém-se a referência local conhecida ou o desenho esquemático. Vale para racks atuais e novos, sem reimportação. Atualize a API e a tela do Windows; não há migração nova.

### Rastrear a rede a partir do rack ou da caixa

Em **POP → Visão do rack**, a ligação selecionada mostra as duas pontas e suas posições; o duplex separa TX e RX quando documentados. Use **Rastrear porta no mapa** ou abra a posição do DIO e siga a fibra cadastrada. Nos esquemas de CTO/CEO, selecione a fibra para destacar as ligações do caminho e identificar onde o cadastro termina. Em **Rastrear fibra**, a investigação de OTDR exige origem, sentido e metragem física; a potência GPON estimada e o RX do Zabbix aparecem em campos separados. [Validação e limites](docs/validacao/rastreio-optico.md).
