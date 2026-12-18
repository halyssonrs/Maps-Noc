# Arquitetura inicial do SOUL Maps NOC

## Componentes e fluxo de dados

| Componente | Responsabilidade |
| --- | --- |
| React, TypeScript, Tailwind CSS e MapLibre GL JS | Interface NOC, seleção de área, camadas de rede e detalhe de ativos, incidentes e serviços. |
| FastAPI | API REST em `/api/v1` para inventário, mapa e instantâneos operacionais. WebSocket para notificações de atualização. |
| Inventário e topologia | Cadastro geográfico, conectividade óptica e, em etapa posterior, dependências de transporte. |
| Adaptador Zabbix | Ler ativos e eventos de infraestrutura aprovados. Normalizar identificadores externos, timestamps e estados operacionais. |
| Adaptador RADIUS | Ler registros de accounting de uma origem autorizada. Correlacionar sessões PPPoE com serviços do inventário. |
| PostgreSQL e PostGIS | Fonte persistente de inventário, geometria, mapeamentos, eventos e futuras projeções operacionais. |
| Redis | Cache descartável com TTL e distribuição de notificações entre instâncias da API. |
| Docker Compose | Ambiente local reproduzível. Na etapa 1 provisiona PostgreSQL/PostGIS e Redis em rede interna. |

Os adaptadores rodarão em processo separado da API e compartilharão os contratos de normalização. A ingestão gravará o evento deduplicado e suas projeções em PostgreSQL. Depois do commit, uma notificação sinalizará quais dados atualizar. Ao reconectar, a interface fará uma leitura do estado pela API. A entrega de notificações pode sofrer interrupções e o estado persistido permite a recuperação.

## Estrutura de diretórios

`apps/` indica a estrutura planejada para etapas posteriores. O restante corresponde aos arquivos da etapa 1.

```text
.
├── AGENTS.md
├── README.md
├── ROADMAP.md
├── compose.yaml
├── docs/
│   └── arquitetura.md
├── infra/
│   └── db/
│       ├── bootstrap.sql
│       ├── fixtures/demo.sql
│       └── migrations/001_initial.sql
├── scripts/
│   ├── init-dev.ps1
│   └── test-stage1.ps1
├── tests/
│   └── stage1/database.sql
└── apps/
    ├── web/                     # React, TypeScript, Tailwind CSS, MapLibre
    └── api/
        └── app/
            ├── api/              # Rotas REST e WebSocket
            ├── inventory/        # Cadastro e consultas GIS
            ├── topology/         # Conectividade e impacto
            ├── monitoring/       # Normalização e correlação
            └── integrations/
                ├── zabbix/
                └── radius/
```

## Modelo de dados inicial

| Entidade | Dados e relações |
| --- | --- |
| `site`, `asset`, `port` | POP, equipamento e portas. Um ativo pode pertencer a um POP. Cada porta pertence a um ativo e possui rótulo único dentro dele. |
| `cable`, `fiber` | Traçado e fibras numeradas por cabo. Uma mesma rota pode conter várias fibras com destinos diferentes. |
| `optical_edge` | Ligação orientada entre portas por fibra, passagem interna ou divisão em splitter. Cada fibra representa um segmento físico entre terminações. |
| `backbone_link` | Par de portas, capacidade em bit/s e geometria opcional. O cenário inclui um enlace de 100 Gbps. |
| `access_service` | Identificador técnico, login PPPoE e vínculo com a porta óptica da ONT. |
| `integration_source`, `external_reference` | Instância de origem e referência externa para um alvo local. |
| `operational_event` | Evento normalizado com origem, chave de deduplicação, horário de ocorrência, recebimento e referência local opcional. |
| `schema_migration` | Registro de versão da migração e horário de aplicação. |

## Decisões técnicas

1. **Monólito modular com processo de ingestão separado.** Inventário, topologia e operação compartilham armazenamento. A separação entre API e ingestão permite que lentidão e retentativas numa fonte externa sejam tratadas fora do atendimento às consultas do mapa.
2. **Conectividade por portas.** Uma entrada de splitter pode alimentar múltiplas saídas. Emendas, passagens e fibras compõem o caminho seguindo as ligações cadastradas. Uma CTE recursiva percorre as portas alcançáveis. Cortes de cabo iniciam o rastreamento nas terminações a jusante das fibras desse cabo. O SQL garante unicidade de segmento e de entrada a jusante. Regras de tipos de porta, conexões internas e prevenção de ciclos exigirão validação transacional na API de inventário.
3. **Topologia de transporte separada.** A interpretação de impacto de backbone precisa de rotas e dependências de serviço, incluindo redundância. A etapa 1 cadastra os enlaces e a capacidade. O impacto óptico estimado será apresentado separadamente do estado observado por Zabbix e RADIUS, com tratamento explícito de telemetria ausente ou atrasada.
4. **Geometria WGS 84.** Ativos e POPs usam pontos, cabos e rotas de backbone usam linhas, com índices GiST e SRID 4326. A interface consultará feições por área visível. Começar com GeoJSON limitado por área e quantidade. Avaliar simplificação, agregação ou tiles vetoriais com medições sobre mais de 10.000 serviços. Calcular distâncias em metros com geografia ou projeção adequada.
5. **Contrato de integração por fonte.** Credenciais e formatos externos ficam nos adaptadores. Zabbix informa o estado observado da infraestrutura. RADIUS informa registros de sessão PPPoE. Uma sessão encerrada é evidência operacional e precisa ser correlacionada antes de atribuir a causa. A chave de deduplicação sai do adaptador e inclui a instância da origem.
6. **Segredos e acesso.** A etapa local usa segredo gerado, usuário de bootstrap e rede interna. Antes de conectar a API, criar um papel de execução de menor privilégio. Antes de utilizar dados reais, definir autorização, retenção e exposição de identificadores de assinantes. Os adaptadores usarão credenciais externas com acesso somente leitura.
7. **Implantação e migrações.** O Compose usa PostgreSQL 17 com PostGIS 3.5 e Redis 7.4. O volume persiste o banco, enquanto o Redis opera como cache sem persistência. No primeiro provisionamento, o bootstrap aplica migração e fixture fictícia em uma transação. Volumes existentes serão atualizados por novas migrações versionadas. [Imagem PostGIS](https://hub.docker.com/r/postgis/postgis) · [Verificação de saúde do Docker Compose](https://docs.docker.com/compose/gettingstarted/)

## Cenário fictício

Quatro OLTs representam Huawei, ZTE, Parks e Intelbras. Uma PON atende três serviços PPPoE. Dois passam por splitters em cascata e o terceiro sai do primeiro splitter por outro ramal. Uma falha simulada na PON alcança os três. Um corte no cabo entre os splitters alcança dois. A carga inclui um evento Zabbix fictício e um encerramento de sessão PPPoE fictício.

## Decisões do módulo de mapas

1. **Base cartográfica.** MapLibre GL JS usa os estilos OpenFreeMap Liberty, Bright, Positron, Dark e Fiord, todos servidos sem chave de API. O seletor troca o estilo com `setStyle(style, { diff: false })`; o evento `style.load` reinstala as camadas NOC (fontes, ícones, agrupamento, cabos, clientes, traçados, busca e rastreamento) e reaplica os dados em memória, mantendo a câmera e o estado da sessão. A atribuição `© OpenStreetMap contributors · OpenFreeMap` é injetada em cada estilo. Uma base esquemática gerada localmente mantém a demonstração disponível se o estilo ou os primeiros tiles falharem; a seleção volta ao estado esquemático e a falha é registrada sem perder as camadas de rede. [OpenFreeMap](https://openfreemap.org/quick_start/) · [OpenStreetMap](https://www.openstreetmap.org/copyright)
2. **Inventário demonstrativo.** O frontend mantém um catálogo sintético em `apps/web/src/data.ts`, com IDs do cenário SQL e ramais adicionais para demonstrar a interface. Os marcadores são ícones do próprio módulo, com agrupamento GeoJSON pelo MapLibre. O catálogo local permite testar a interface antes da ligação com a API de inventário. [Agrupamento no MapLibre](https://maplibre.org/maplibre-gl-js/docs/examples/create-and-style-clusters/)
3. **Pesquisa de endereços.** A busca padrão compara endereços fictícios e nomes de ativos localmente, com normalização de acentos. Um adaptador Photon opcional envia apenas a busca solicitada para o endpoint configurado. A leitura dos tiles segue o provedor cartográfico indicado na interface. [Photon](https://github.com/komoot/photon)
4. **Geometrias da sessão.** O browser lê e valida GeoJSON WGS 84 e converte KML com `@tmcw/togeojson`. Cada arquivo vira uma camada removível. Os pontos de traçado e medição ficam na sessão. A distância usa a fórmula de haversine com raio médio terrestre e soma os segmentos. Uma rota desenhada é uma geometria de edição manual.

## Decisões do inventário georreferenciado

1. **Evolução do esquema.** A migração 002 preserva os identificadores usados pelas tabelas anteriores e acrescenta clientes, documentação, direção de portas, postes e suportes físicos. O cliente se vincula à ONU pelo serviço PPPoE. Uma OLT se vincula ao POP e o cadastro do cabo guarda a sequência de postes e suas fibras numeradas.
2. **Topologia de portas.** A ligação por fibra conecta a saída de um equipamento à entrada do seguinte. As ligações internas representam a divisão de um splitter ou a passagem por uma caixa, DIO ou CTO. A API valida a direção das portas e usa uma trava transacional durante alterações da topologia para detectar ciclos antes de gravá-los. As restrições de unicidade do banco preservam a ocupação de terminações e de fibras.
3. **Rastreamento.** A consulta recursiva percorre a ligação de entrada a partir da ONU e devolve o resultado ordenado desde a PON. A resposta inclui os casos parcial e sem serviço. O mapa destaca as geometrias cadastradas de cada cabo. O vínculo PPPoE aparece como etapa lógica após a ONU.
4. **Ocupação e coordenadas.** Uma CTO pode ter mais capacidade declarada do que saídas cadastradas. Uma saída fica ocupada ao receber um trecho externo. A edição de um ponto altera a localização do elemento. O traçado de um cabo é uma geometria independente, com edição própria para preservar vértices levantados em campo.
5. **Acesso e consistência.** A API lê um retrato consistente do inventário em PostgreSQL. O papel `soul_api` tem permissões para as tabelas do cadastro. As credenciais do papel ficam em um segredo separado e o perfil de demonstração publica a API somente em loopback. A interface pagina a exibição dos registros. O GET do inventário ainda consulta um retrato completo, sujeito a validação de carga antes de uso operacional.

## Cores dos cabos no mapa

A migração 030 persiste somente a cor manual opcional (`noc.cable.map_color`, hexadecimal RGB). Sem escolha manual, as feições do mapa usam a paleta por quantidade de fibras, calculada do mesmo inventário que exibe o cabo. A linha de contorno preserva a leitura da cor branca em mapas claros. A apresentação não muda a topologia, as cores de tubos e de fibras, nem o estilo das camadas de rastreamento, backbone ou incidentes.

## Símbolos de equipamentos ópticos

A migração 031 persiste apenas uma chave de cor opcional em `noc.asset.marker_color` para CTO, caixa de emenda e ONU/ONT. O MapLibre registra um conjunto fixo de imagens geradas no código por categoria e cor, separado da agregação e da camada de estado operacional. A feição conserva a categoria original e os campos usados para seleção e navegação; o ODF não herda o desenho de caixa de emenda apenas por compartilhar uma camada.


A migração 032 amplia o mesmo campo de cor para todas as categorias de `noc.asset` e acrescenta `marker_style` opcional para OLT, switch e roteador. O identificador da imagem combina família, formato e chave de cor. O mapa registra só as combinações de hardware demandadas pelos itens das camadas visíveis; troca de estilo reinstala as imagens usadas. A classificação visual usa apenas alguns nomes de modelos documentados, com padrão neutro e opção de escolha manual. Nenhuma dimensão ou contagem de portas é deduzida do ícone.

POPs usam o sprite de casa da categoria `pop`. OLTs e roteadores continuam usando os sprites de equipamento, mesmo quando compartilham a mesma camada de visibilidade. Essa distinção não altera a categoria nem o destino do clique.

## Decisões de catálogo e lançamento

A migração 029 usa `equipment_template.splitter_catalog` para a tecnologia, quantidade de entradas/saídas e proporções nominais dos perfis iniciais. A migração acrescenta modelos, sem reusar códigos ocupados nem copiar dados para ativos existentes. Novos ativos de uma entrada recebem sua própria cópia da divisão em `asset.splitter_profile`, com portas e ligações internas consistentes. O rastreamento e o cenário óptico convertem os percentuais nominais na perda teórica da saída escolhida; a perda excedente não é preenchida no catálogo. Para duas entradas, a topologia mantém uma entrada a montante por saída e, portanto, nenhum caminho é inferido pelo modelo.

1. **Referência funcional.** O cadastro por modelo de equipamento, o lançamento de cabos e as fichas de fibra e porta usam como referência as funcionalidades descritas no manual público e no histórico de versões do GeoGrid. A interface integra esses fluxos aos formulários, ao mapa e ao esquema do SOUL Maps NOC. [Manual do GeoGrid](https://testeblog.geogridmaps.com.br/5267e0c2daec49d9a9b1149abe9615bf) · [Histórico do GeoGrid](https://apps.apple.com/br/app/geogrid/id1565407613)
2. **Modelos reutilizáveis.** A migração 003 acrescenta catálogos de equipamento e cabo. O ativo referencia seu modelo de origem e recebe suas próprias portas na mesma transação. Um splitter com uma entrada e saídas definidas recebe as ligações internas. Cadastros manuais e históricos podem seguir sem modelo.
3. **Fibras e metragem.** O cabo recebe fibras numeradas conforme a contagem do modelo ou do cadastro manual. A ficha deriva o tubo da ordem da fibra e da quantidade de fibras por tubo. A reserva técnica é gravada em metros e somada ao comprimento geodésico calculado sobre o traçado. A metragem em campo pode ser documentada nas observações.

## Decisões da integração Zabbix

1. **Coletor dedicado.** O adaptador JSON-RPC consulta exclusivamente versão, grupos, hosts, itens, problemas e triggers. O processo agendado recebe o token por arquivo. O navegador acessa apenas a API do SOUL. Conexões reais usam TLS com validação de certificado. [Autenticação e métodos da API do Zabbix](https://www.zabbix.com/documentation/7.4/en/manual/api)
2. **Retrato de coleta.** A migração 004 cria tabelas para o estado da sincronização, hosts, grupos, itens, problemas e regras. Uma coleta completa entra em uma transação. A falha preserva o último resultado, registra um erro sanitizado e deixa os dados anteriores envelhecerem. Identificadores da fonte recebem um prefixo próprio para separar a demonstração e instâncias distintas.
3. **Normalização por fabricante e template.** As chaves configuradas usam correspondência exata ou um único marcador de porta/interface. A regra de disponibilidade, quando configurada, tem prioridade sobre a interface de monitoramento. Tráfego é convertido para bit/s. Contagens de ONU são independentes e somente números inteiros válidos são exibidos.
4. **Atualização do mapa.** O frontend consulta o retrato de disponibilidade a cada 15 s. Marcadores mostram o estado do equipamento vinculado. O contorno de um grupo indica o estado de maior prioridade dentro dele. O painel mostra horário de coleta, qualidade das métricas e problemas ativos por host.

## RADIUS Accounting e disponibilidade PPPoE

O roteador FastAPI de Accounting consulta uma fonte por instalação. Os adaptadores PostgreSQL e MySQL/MariaDB enviam SELECT paginado sobre o formato radacct do FreeRADIUS, com parâmetros vinculados e conexão ou transação somente leitura. O adaptador REST envia GET por HTTPS, recusa redirecionamentos e limita os bytes por página. A configuração de campos acomoda APIs com nomes diferentes que implementem o contrato de filtragem e paginação. O cenário de demonstração usa os logins sintéticos do inventário. [Modelo de sessão do FreeRADIUS](https://www.freeradius.org/documentation/freeradius-server/4.0.0/howto/modules/sql/data-usage-reporting.html)

A consulta sob demanda preserva a retenção definida pela origem e dispensa migração do inventário. O histórico apresenta uma linha por sessão, inclusive quando um assinante abre sessões simultâneas. A duração vem de Acct-Session-Time quando disponível. Na ausência desse valor, o cálculo usa o tempo entre o início e o encerramento ou a última observação. O horário de encerramento permanece vazio até a origem informá-lo. A janela de frescor limita a classificação de sessão ativa após interrupções na entrega de Interim-Update.

A consulta do navegador envia o username no corpo e recebe respostas com cache desativado. Nenhum estado de sessão altera os ativos, alarmes ou o caminho óptico. A ausência de sessão indica somente ausência de evidência de conectividade PPPoE na consulta. A decisão sobre falha óptica depende de evidência própria da rede de acesso.

## Correlação de serviços FTTH

A migração 005 registra a identidade lógica uma vez por ONU. O serial é comparado em maiúsculas e é único entre registros de ONU. O ONU ID é único dentro da porta PON. Serviços podem compartilhar uma ONU quando serial, OLT, PON, slot e ONU ID concordam. A associação revisada referencia o serviço, a ONU e a última CTO do caminho óptico até a ONU. Também guarda o ID do host Zabbix, a referência da evidência, a coordenada de referência e a data da revisão.

A validação usa o login PPPoE exato, a ONU do serviço, o caminho óptico do inventário e o vínculo Zabbix já cadastrado. Coordenadas num raio de 25 m do cliente servem como conferência complementar. Rótulos PON no formato quadro/slot/porta ou slot/porta permitem conferir o slot. Em rótulos com numeração simples, o slot depende da evidência informada pelo operador e deve ser consistente com os demais registros da PON. A prévia é somente leitura. A gravação exige confirmação, revalida o lote inteiro sob bloqueios compartilhados com a topologia e os vínculos Zabbix e usa uma única transação. O painel sinaliza divergências posteriores no caminho óptico, na posição do cliente ou no vínculo Zabbix.

O RADIUS é consultado sob demanda pelo login do serviço. A presença de Accounting confirma somente uma observação de PPPoE. A ausência de sessão ou indisponibilidade da fonte é exibida separadamente e não gera diagnóstico óptico. Os adaptadores externos continuam operando somente para leitura.

## Implantação Linux e proteção de dados

O Compose de produção é uma sobreposição do perfil de desenvolvimento. Caddy é a única entrada remota da aplicação e termina HTTPS. PostgreSQL e API usam a rede privada do Compose e Prometheus publica somente em loopback. O processo FastAPI usa UID e GID próprios, montagem dos segredos somente leitura e raiz do contêiner somente leitura. Instalações novas de produção desabilitam as fixtures e o RADIUS. Zabbix recebe um perfil próprio. A cartografia esquemática evita encaminhar contexto de localização a provedores de mapas.

A migração 006 cria contas, sessões, limites de login e eventos de auditoria. As senhas usam Argon2id, as sessões usam tokens aleatórios com somente o hash no banco e o navegador recebe cookie Secure, HttpOnly e SameSite Strict. A API valida Origin em operações POST, PUT, PATCH e DELETE e verifica o perfil no servidor. O perfil de consulta recebe apenas agregados. A aplicação registra início e resultado das operações protegidas com um UUID e sem copiar os dados dos assinantes. A função de banco da API pode consultar e acrescentar eventos de auditoria. O CLI de administração controla a revogação das sessões e protege a última conta administrativa ativa.

Os scripts usam dump lógico cifrado em fluxo com age e restauram em novo banco para verificação e eventual promoção. A criptografia de volume, a cópia externa e a custódia da chave privada são responsabilidades operacionais da VM. O Prometheus coleta métricas com rótulos de baixo cardinalidade, sem dados de assinantes. As regras locais permitem acionar o monitoramento do provedor. [Manual Linux](implantacao-linux.md)

## Distribuição de estados do painel NOC

A migração 007 adiciona cidade ao POP e configuração local de itens RX/TX por enlace. A API calcula um retrato consistente da topologia e do Zabbix dentro de uma transação somente leitura e obtém o resumo do RADIUS depois de liberar a transação. A coleta começa quando existe pelo menos um consumidor e é compartilhada em memória no processo da API, com uma janela de 10 segundos após cada coleta. O ritmo das fontes continua limitado pelas suas coletas e pela frequência de Interim-Update. O WebSocket envia retratos completos, permitindo reconexão sem replay. O navegador avisa sobre desconexão, preserva a última leitura e marca suas cores como desatualizadas durante a interrupção.

Cidade e POP vêm do cadastro. O recorte por OLT e PON usa as arestas da rede de acesso, com alarmes de host mantidos no nível em que foram observados. O mapa usa as mesmas regras do painel. Tráfego dos enlaces é avaliado por direção e requer chaves Zabbix explícitas. A estimativa óptica não usa ausência de sessão PPPoE. Em múltiplos caminhos cadastrados, a ONU só é inferida como afetada quando todos os caminhos identificados estão indisponíveis, salvo leitura direta de ONU offline.

No ambiente de produção, o Caddy encaminha o upgrade do WebSocket e o backend confere cookie, Origin e perfil. O stream registra a abertura e revalida a sessão antes de cada mensagem. Referências a serviços no stream usam IDs internos de clientes. Os adaptadores externos operam somente em leitura. Para implantação com vários processos, cada processo mantém seu retrato independente. O dimensionamento com grandes volumes permanece uma validação operacional. [WebSockets no FastAPI](https://fastapi.tiangolo.com/advanced/websockets/)

## Simulação do orçamento óptico

O painel mantém os cenários em memória no navegador. O cálculo usa uma função sem persistência. A importação e a leitura Zabbix usam transações somente leitura. O cenário inicial copia o caminho óptico do serviço, a distância geodésica dos cabos e suas reservas técnicas, com parâmetros editáveis por componente. A reserva de engenharia reduz a margem disponível, enquanto a reserva técnica do cabo contribui para a distância.

A leitura em dBm aceita uma chave explícita num host vinculado à ONU ou uma chave parametrizada num host vinculado à OLT, com ONU ID e PON obtidos de uma correlação revisada. Medições ausentes, ambíguas, inválidas ou desatualizadas têm indicação própria. O cálculo não depende da leitura Zabbix. A diferença significa leitura menos estimativa.

## Correlação de eventos para diagnóstico

As regras são avaliadas sobre o retrato já produzido pelo NOC. O motor usa amostras recentes, vínculos explícitos de equipamento e topologia, além de encerramentos observados no Accounting. Mantém o contrato original dos estados PPPoE e acrescenta hipóteses ao WebSocket. Agrupamentos por NAS são calculados no servidor e os usernames PPPoE não são enviados no diagnóstico.

Os níveis de confiança representam a força das evidências, sem equivaler a probabilidades. Sinais diretos confirmam o estado reportado. Evidências indiretas descrevem impacto possível, principalmente a jusante de OLTs e PONs. As hipóteses são reavaliadas a cada retrato e desaparecem quando deixam de ter evidência vigente. A avaliação não grava incidentes e não executa ações corretivas.

## Projetos GIS e histórico do inventário

A migração 008 acrescenta projetos com cidade, região, POP e estado de arquivamento. Equipamentos, cabos e clientes podem pertencer a um projeto por chave estrangeira opcional. As geometrias continuam nas tabelas atuais do PostGIS. Um equipamento novo sem POP explícito recebe o POP do projeto. O recorte GIS usa os vínculos de projeto, enquanto as consultas de telemetria e rastreamento continuam sobre o inventário completo.

A migração 009 acrescenta aos portos a classificação óptica (tipo, mídia, conector, classe, potências, limites e perda), a ligação opcional a um item do Zabbix, a `revision` de concorrência e o `updated_at`. Cria a tabela `noc.port_history` com auditoria de campos e o gatilho de revisão; a API expõe leitura/detalhe e atualização parcial de porta óptica sem renumerar a tabela nem duplicar histórico.

O histórico usa triggers do PostgreSQL na mesma transação que a alteração. Registra operação, identidade interna, horário, operador autenticado, requisição e nomes dos campos alterados. Valores de login, coordenadas, anotações e outros conteúdos ficam fora do histórico. Atualizações sem diferenças não criam registros. O perfil da API pode consultar o histórico, e a função do banco tem a responsabilidade de acrescentar os registros.

## Decisões do editor de infraestrutura FTTH

O Módulo 1 do editor de infraestrutura FTTH reutiliza as tabelas de inventário em vez de criar uma segunda fonte de verdade. Equipamentos, portas e ligações continuam em `noc.asset`, `noc.port` e `noc.link`, com as fibras e cabos em `noc.fiber` e `noc.cable`. A nova interface é um workspace de instância de POP com abas de visão, equipamentos, portas, conexões e caminho; ela reaproveita os tipos e os endpoints de inventário, o tema do Maps-Noc e o fluxo de seleção do mapa. A decisão de não duplicar o schema evita divergência de validação e mantém o rastreamento, a ocupação e o histórico já existentes.

Os tipos novos são `rack`, `dio`, `server`, `patch_cord` e `optical_module`. O rack é um equipamento com `capacity` igual ao número de posições (`slot_count`), nunca montado e com posições de 1 a `slot_count`. Outros equipamentos podem ser apoiados em rack, poste ou CTO: racks exigem slot e aceitam OLT, switch, roteador, servidor, DIO e módulo óptico; postes não aceitam slot; CTOs aceitam splitter e DIO sem slot. O slot é posição física, enquanto `capacity` é capacidade funcional. Por isso a restrição legada `asset_slot_capacity` foi removida na migração 011; um servidor de 1U pode ocupar a posição 4 de um rack de 24U. A validação continua protegendo o uso de slot fora do rack, o slot acima de `slot_count`, o desmonte de equipamento montado sem remover o slot e a incompatibilidade de tipo no CTO.

A migração 010 adiciona os tipos, as colunas de capacidade/posição/apoio e os gatilhos de validação de layout e ocupação. A 011 remove a restrição legada de forma idempotente. O `inventory-upgrade.sql` aplica 010 e 011 em ambientes já migrados, com carga opcional de demonstração. A API responde `422` para validação de modelo e regra de negócio e `409` para conflito de unicidade; detalhes internos de constraint não são expostos.

O `PopWorkspace` valida no frontend o pareamento de tipo de suporte/slot, a obrigatoriedade de capacidade para equipamentos sem template e a existência de slot para montagem em rack. O backend repete essas regras, então o formulário não é a única linha de defesa. A aba Portas cria portas PON, ópticas e Ethernet com direção e anotações; a aba Conexões valida upstream/jusante e tipos, com `kind` de fibra, emenda/divisão ou patch cord. A aba Caminho executa o rastreamento do cliente existente e mostra a sequência de equipamentos e portas; não cria um segundo caminho paralelo à topologia persistida.

O design visual é do Maps-Noc e foi inspirado apenas nos padrões de usabilidade de um editor de mapa: ferramenta de registro no mapa, instância com abas, lista/grid de equipamentos, visual de rack e painéis de detalhe. Não foi copiada a interface, a identidade visual ou o código do GeoGrid. A validação desta entrega inclui 40 testes de API com PostgreSQL/PostGIS, build TypeScript/Vite e a aplicação das migrações 010, 011 e 012; a validação visual em navegador ficou limitada por dependências system ausentes do Chromium no ambiente de execução.

O Módulo 2 estende o editor para a infraestrutura externa. A barra **Cadastro no mapa** oferece poste, CTO, caixa de emenda, splitter, cabo óptico, reserva técnica e cliente; ao selecionar CTO ou caixa de emenda e clicar em um poste a até 25 m, o mapa envia o `mount_id` ao formulário. A migração 012 adiciona o gatilho `asset_aerial_support_bi`, que exige que CTO e splice tenham um poste como suporte tanto na API quanto em inserções diretas no banco. A exclusão de poste via `DELETE /assets/{id}` é permitida apenas sem equipamentos montados nem cabos associados; caso contrário, a API retorna `409` com os códigos das dependências. O frontend filtra o suporte por poste nos dois casos e mantém o campo obrigatório; a validação do formulário não substitui o backend.

## Editor de fusões e interface GIS

O editor visual reutiliza a API de ligações e as restrições de topologia, concorrência e ocupação do PostgreSQL. A interface mostra os estados das fibras e a direção da ligação antes de gravar. A ficha de cabo usa a mesma paleta do editor. O filtro GIS percorre as arestas dirigidas do inventário até as ONUs e os serviços ativos, preserva os suportes cadastrados e funciona sem telemetria.

O modo de edição no mapa abre o formulário existente para o registro selecionado. A migração 013 converge o gatilho de suporte aéreo para validar novos cadastros e mudanças de suporte ou tipo. Assim, a edição cartográfica de um cadastro legado continua disponível. A migração 012 foi ligada ao upgrade e a carga fictícia de POP passou a participar da transação da migração.

## Biblioteca central de modelos

A migração 014 amplia `equipment_template` e `cable_template` com código, dimensões e imagem opcional. A validação de identidade serializa gravações de catálogo e compara código global e fabricante/modelo por família, sem distinção de maiúsculas e minúsculas. O backfill preserva os IDs e as referências históricas. Imagens são servidas em uma rota autenticada e o inventário recebe apenas o indicador de presença da imagem.

O modelo define as portas, slots e capacidades. Ao instalar a unidade, a API continua materializando as portas ou fibras com identificadores próprios na mesma transação. Fabricante e modelo podem ser copiados para o ativo. Serial, endereço IPv4 ou IPv6 e vínculos ópticos permanecem no cadastro físico. Unidades passivas podem deixar o IP vazio.

## Detalhes físicos e terminações de cabos

A migração 015 acrescenta metadados à tabela de cabos e paletas ao catálogo existente. As terminações são chaves estrangeiras opcionais. A edição de terminações e a criação de ligações por fibra usam o mesmo bloqueio de topologia para validar a concordância com as portas. Cabos históricos podem continuar com terminações em aberto. As fibras conservam seus IDs e suas conexões.

A metragem medida fica separada da geometria e da reserva. O cálculo de distância do PostGIS usa a mesma base esférica na ficha e no simulador. Cabos de catálogo herdam fabricação e tubos do modelo. Cabos manuais guardam esses campos no registro. A ficha e o editor de fusões compartilham a atribuição de cores validada pelo catálogo.

### Execução das migrações de inventário

Os blocos condicionais de `inventory-upgrade.sql` usam `\if` e `\endif` do `psql`. A correção dos fechamentos das versões 010 e 011 permite repetir a atualização no volume existente. O script continua com `ON_ERROR_STOP` e uma transação única para reverter a execução em caso de erro. [Referência do psql](https://www.postgresql.org/docs/17/app-psql.html)

### Janela de equipamento e área cartográfica

O cadastro do POP usa um diálogo modal nativo para conter o foco e permitir fechamento com `Esc`. O corpo do formulário rola dentro da janela, com ações visíveis no rodapé. O arraste por ponteiro respeita os limites da tela e a janela volta ao centro ao redimensionar.

O cabeçalho do mapa reserva espaço para as ferramentas, o seletor de base e o cadastro. Em telas largas, o inventário ocupa uma coluna ao lado do mapa. No celular, o painel de camadas ocupa uma faixa rolável acima da área cartográfica. O MapLibre acompanha o tamanho do contêiner e ajusta o enquadramento à área disponível.

### Catálogo óptico, estado de fibra e fusões

A migração 016 evolui `noc.cable_template`, `noc.fiber` e `noc.optical_edge`. O catálogo continua global. Os novos modelos aceitam de 1 a 144 fibras e os modelos históricos conservam seus limites já cadastrados. A API gera as fibras físicas no lançamento. O número do tubo e a posição no tubo derivam da numeração estável do cabo e da formação do modelo. Essa representação aceita um último tubo parcial e dispensa cópias dos tubos por projeto. O tipo óptico e a tabela de atenuação do fabricante ficam acessíveis na ficha de cabo.

O Brasil usa a sequência óptica do Ato Anatel 948 e a identificação de tubos piloto/direcional, conforme a prática publicada para cabos AS segundo a ABNT NBR 14160. O perfil TIA-598 usa a sequência internacional e as faixas documentadas até o tubo 36. A interface identifica os grupos seguintes por número. As marcações físicas acima do primeiro grupo de fibras variam por produto e podem ser registradas junto às cores do fabricante. A migração mantém as paletas legadas. [Anatel, Ato 948](https://informacoes.anatel.gov.br/legislacao/resolucoes/1164-ato-948) · [Ficha de cabo AS](https://cabletech.com.br/explorer/fichatecnica/ficha_1753193670.pdf) · [Guia de identificação TIA-598](https://na.prysmian.com/sites/na.prysmian.com/files/media/documents/TLS-0007-0121_Color%20Code%20Guide%20For%20Fiber%20Optic%20Specifications_LR.pdf)

A ocupação deriva das ligações. Reserva e manutenção têm registro próprio por fibra e passam pelo mesmo bloqueio transacional das mudanças na topologia. A manutenção tem prioridade na exibição e preserva a ligação. Uma fusão é uma aresta interna do mesmo grafo, ligada às duas terminações existentes por chave estrangeira. As cores são exibidas para identificação e a escolha usa IDs de fibras. Remover uma terminação remove a fusão dependente na mesma transação, com o histórico de inventário.

### Importação do GeoGrid Maps

A API lê `Data`, `SchemaData` e dados XML personalizados de `ExtendedData`. Para KMZ, lê `doc.kml` na raiz, quando presente, ou o único KML do arquivo. Ícones, links externos e `NetworkLink` ficam fora da importação. O lote aceita até 2,5 MB de upload, 10 MB de KML descompactado, 3.000 feições, 120.000 vértices, 512 nomes de campo e 30.000 fibras declaradas. O PostGIS grava as geometrias em WGS 84 com duas dimensões e a origem conserva a coordenada textual, incluindo altitude quando fornecida. [Estrutura KMZ](https://developers.google.com/kml/documentation/kmzarchives) · [ExtendedData](https://developers.google.com/kml/documentation/extendeddata)

A detecção de duplicidade compara o código sem distinção de caixa ou a combinação de tipo, nome e geometria, com coordenadas arredondadas a sete casas na comparação. IDs XML repetidos no arquivo são recusados. A prévia não grava inventário. A confirmação revalida o arquivo e o mapeamento sob bloqueio transacional e rejeita uma prévia que mudou. A ordem de inserção atende POPs, postes, CTOs e cabos. A terminação em poste ou POP é geográfica. As validações de ligação continuam usando somente os equipamentos com portas.

A migração 018 registra os relatórios e a origem das feições importadas, incluindo os atributos personalizados. O histórico de inventário vincula inserções e exclusões à requisição. A reversão apaga somente IDs listados para aquele lote e usa o histórico e as chaves estrangeiras para bloquear a operação quando algum registro foi alterado ou ganhou dependências posteriores. Em caso de bloqueio, a transação mantém todos os registros. O relatório permanece disponível após a reversão.

### Diagrama de fusões por caixa

A migração 019 guarda posições em `noc.splice_layout` e a divisão óptica em `noc.asset.splitter_profile`. A topologia usa `noc.asset`, `noc.port`, `noc.fiber` e `noc.optical_edge`. Os splitters são ativos montados na caixa. Uma fibra livre aceita ligação após a escolha de uma porta remota. Nas fusões, portas de passagem registram a terminação local e ficam fora da contagem de saídas de atendimento da CTO.

O editor usa React Flow para desenho, navegação e minimapa. As operações do rascunho podem ser desfeitas ou refeitas antes de salvar. A API verifica a revisão do inventário, usa o bloqueio de topologia existente e aplica a edição em uma transação. Os índices existentes de exclusividade protegem a ocupação e a consulta do grafo recusa ciclos. A remoção de um splitter exige que seus vínculos de serviço estejam soltos e o envia à lixeira. [API do React Flow](https://reactflow.dev/api-reference/react-flow)

O editor usa o caminho óptico do inventário e o mesmo cálculo do sandbox. A estimativa por saída parte da potência cadastrada na PON quando disponível, usa a atenuação nominal a 1490 nm e aplica a porcentagem e a perda excedente da saída efetivamente percorrida. Na ausência desses parâmetros, usa 3 dBm, 0,25 dB/km e divisão balanceada com 0,5 dB excedente, respectivamente. O cálculo considera a metragem medida ou a geometria do cabo, mais a reserva. Os caminhos podem ser exibidos no mapa GIS e abertos pelo painel NOC.

## Códigos de catálogo reutilizáveis

A migração 023 usa uma tabela pequena (`noc.catalog_type_code`) com uma chave por tipo e mantém os códigos de modelo em `noc.equipment_template` e `noc.cable_template`. Os três catálogos compartilham a regra de unicidade, com o bloqueio transacional de catálogo da migração 014. Os códigos são texto e preservam zeros à esquerda. Não há códigos padrão pré-carregados.

O inventário resolve `catalog_code` na leitura, priorizando código de modelo explícito, código do tipo e, por último, código de modelo automático. Assim, uma edição aparece nos registros vinculados sem atualizar as unidades, mudar a topologia ou copiar valores. Os campos legados `code`, `label`, os IDs e os vínculos são mantidos. `PUT /api/v1/inventory/catalog/type-codes/{kind}` atualiza o padrão em uma transação, com as permissões e auditoria de escrita já usadas no inventário; `{"code":null}` limpa somente o padrão.

Na migração GeoGrid, a referência `Poste da CTO` é resolvida pelo código individual do poste ativo ou pelo código/ID de uma feição de poste do lote. Não usa `catalog_code`. Os dois campos podem ter o mesmo texto sem que um substitua o outro.

## Identificador automático de poste

A migração 024 cria a sequência `noc.pole_code_seq`. O primeiro valor segue os códigos existentes com prefixo `POSTE-` e sufixo numérico reconhecido. A API só usa a sequência se o novo ativo for um poste sem código informado. A restrição de unicidade do inventário protege as gravações: a API tenta o próximo valor se o código de um candidato já estiver ocupado. A sequência pode ter lacunas e não depende do POP. Não há regravação de registros existentes, nem alteração dos fluxos de importação ou da resolução de códigos de catálogo.

## CTOs pendentes de poste

A migração 025 acrescenta `noc.geogrid_pending_cto`, separada de `noc.asset`, com geometria, dados de origem e referência ao lote. O plano só aceita CTO válida sem referência quando `allow_pending_ctos=true`. Os pontos pendentes participam da deduplicação, mas não são referências de topologia nem podem terminar cabos. As restrições de montagem dos ativos operacionais não mudam.

A API insere a pendência e o relatório na mesma transação do lote. Confirmar o poste usa o bloqueio de importação, exige poste ativo, preserva o registro de origem e insere somente a CTO operacional, sem gerar conexões. Desfazer um lote remove suas pendências ainda não resolvidas e é bloqueado se alguma já foi promovida. O mapa recebe as pendências como camada separada do inventário óptico.

## Catálogo inicial FTTx e cadastro rápido

A migração 026 inclui perfis genéricos em `noc.cable_template` e códigos em `noc.catalog_type_code`, sob o bloqueio de catálogo já existente. Conflitos com tipos, nomes ou códigos existentes são ignorados sem substituir registros. Os perfis especificam família e contagem de fibras, não especificações de fabricante, medições ou infraestrutura física.

`noc.quick_inventory_code_seq` gera sufixos para POP, CTO, ONU, OLT e switch quando o código não é informado; postes conservam a sequência própria. O código da unidade continua separado do catálogo e preserva identificadores fornecidos manualmente ou em importações. CTOs sem modelo podem nascer sem capacidade conhecida, mas a API não permite portas de saída até que a capacidade seja informada. O suporte aéreo segue obrigatório.

## Exclusão definitiva e diagnóstico de dependências

A migração 027 adiciona `noc.purge_inventory_record`, função privilegiada restrita a tabelas conhecidas, registros arquivados e confirmação exata. A API exige perfil administrativo, consulta dependências e registra auditoria. A operação usa bloqueio de topologia em transação. Chaves estrangeiras e gatilhos continuam bloqueando dependências; a remoção de portas e fibras próprias só ocorre na mesma transação da exclusão definitiva, que é revertida se qualquer vínculo impedir a operação. O papel `soul_api` não recebe DELETE direto nas tabelas operacionais para essa finalidade.

A prévia distingue bloqueios ao arquivamento de bloqueios por histórico ou integração que só impedem a exclusão definitiva. Inclui enlaces de backbone, registros/correlações de ONU, referências NetBox e eventos. A interface exibe o motivo fornecido pela API e oferece a mesma confirmação na lista do inventário e no POP.

### Diagrama A/Z e rastreamento por fibra

O painel do cabo reutiliza `cableFiberLayout` e faz uma projeção de leitura sobre o mesmo retrato autenticado de inventário usado pelo editor. O índice de continuidade usa IDs de porta/fibra e as referências explícitas das fusões, separando os vínculos ópticos dos extremos geográficos. O percurso começa no segmento selecionado e visita as adjacências de montante/jusante uma vez por direção, incluindo as divisões cadastradas. Terminações abertas são exibidas sem extrapolação. O mapa recebe as geometrias dos cabos efetivamente percorridos e dos equipamentos das portas; não desenha novas ligações entre coordenadas. Editar e salvar continuam no editor da caixa, sob as regras e revisões existentes. Não há endpoint novo nem migração.

### Visão da caixa e seleção guiada de terminais

A visão lateral é uma projeção dos mesmos nós e arestas do editor. Os cabos usam terminações ópticas quando registradas e, para fibras não ligadas, as extremidades explicitamente cadastradas. A seleção usa a identidade do terminal e o lado (origem ou destino); uma conexão daquele lado ou um estado de reserva/manutenção impede o reaproveitamento. A lista mostra as referências de cabo e fibra da emenda quando persistidas. A escolha de portas remotas considera o retrato recebido e o rascunho. A API continua sendo a autoridade para concorrência, ocupação e ciclos no salvamento; não há migração nem gravação externa.

### Recortes e lacunas do rastreio no mapa

O botão por fibra no editor abre a mesma projeção A/Z, sem duplicar o percurso. O recorte usa a caminhada selecionada e conserva a fibra inicial e seus dois extremos. A geometria GeoJSON recebe marcadores de lacuna por porta quando a posição do seu equipamento está disponível; a interface usa os identificadores para localizar a porta pelo mapa. PON de origem e ONU de destino são finais válidos. Portas sem continuidade não são convertidas em eventos de alarme. O recurso usa apenas o inventário salvo.

### Vínculos A/Z e edição cartográfica de cabos

A escolha cartográfica usa IDs de CTOs e caixas ativas, sem inferência por proximidade e sem gerar portas ou conexões. O traçado é editado em uma camada temporária: a inserção escolhe o trecho mais próximo em pixels e as coordenadas WGS84 são persistidas apenas no PATCH confirmado. Editar geometrias ou atributos não recria fibras. Na troca de ponta, o backend inclui portas de equipamentos diretamente montados na CTO/caixa ao validar vínculos ópticos existentes e mantém o bloqueio transacional. A operação não introduz migração.

### Esquema técnico da caixa

A abertura cartográfica e a ação na lista usam a projeção SVG do mesmo grafo que alimenta o editor. As placas dos cabos orientam-se pela ponta na caixa; portas dos splitters e fusões são desenhadas com rótulos e cores do inventário. Em cabos grandes, a visão inicial recolhe parte das fibras livres, sem ocultar as ligações visíveis no grafo. O desenho é de consulta e mantém as edições pendentes isoladas no modo editor. Não grava coordenadas de layout nem introduz migração.

### Localizador de trecho provável

A função pura `locate_incidents` trabalha com IDs internos e horários UTC de eventos, não com coordenadas, credenciais ou nomes de assinantes. O adaptador usa a projeção interna de `trace_steps` e normaliza o resumo de Accounting sem tratar falta de sessão, dado vencido ou estado indeterminado como encerramento. A resposta pública de rastreio continua com as mesmas chaves. O localizador não roda no polling nem abre um endpoint nesta etapa.

O piloto busca por PON a janela com mais ONUs distintas afetadas (120 s, horizonte 900 s, mínimo de duas ONUs), usando a janela mais recente no empate. A ausência de caminho completo impede localizar o grupo; caminhos conflitantes também ficam fora da comparação. Só evidência online posterior ou contemporânea ao último encerramento, com caminho completo, pode excluir um candidato. Uma ONU ativa na mesma fibra exclui a hipótese de interrupção compartilhada nela; uma ONU ativa em outra fibra do mesmo cabo limita a hipótese à fibra comum ainda suspeita, sem declarar o cabo inteiro rompido. A resposta nunca escolhe um ponto de rompimento quando há ambiguidade. A confiança máxima do piloto é média e exige candidato único, comparação saudável e LOS recente com escopo de PON/ONU. Os números são critérios do piloto, não limites homologados em produção.

### Projeção da localização no painel e no mapa

A coleta NOC obtém o caminho de serviços ativos por consulta em lote, no mesmo retrato do inventário. O Accounting é consultado fora dessa transação. A saída contém apenas os identificadores necessários e evidências normalizadas, filtradas no painel por POP, OLT e PON. O mapa usa as geometrias de cabos já cadastradas, não coordenadas de assinantes. O cruzamento não mistura fontes fictícias e reais; sinais vencidos ou indisponíveis não são tratados como LOS.

### Ciclo de incidente e entrega Telegram

O worker opcional usa o mesmo avaliador do painel e persiste a máquina de estados sob advisory lock. A abertura pode registrar hipótese de baixa confiança, mas a fila só recebe abertura live com candidato único, LOS explicitamente mapeado, comparação saudável e fonte óptica recente. Leituras anteriores à última avaliação e reenvios de encerramentos já recuperados não criam outro incidente. A recuperação compara as ONUs originalmente afetadas, com sessões frescas posteriores ao último stop e sem alarme óptico impeditivo.

A fila tem unicidade por incidente/evento, vínculo ao destino configurado e claim transacional com SKIP LOCKED. A chamada HTTPS ao Telegram fica fora da transação, sem proxy de ambiente, sem redirecionamentos e sem credenciais no corpo do aviso. 429 reconhecido pode ser reagendado; timeout, resposta indeterminada ou claim abandonado viram estado incerto, sem reenvio automático. O link usa a origem HTTPS configurada e abre os trechos salvos após autenticação. A leitura pública do painel não processa a fila.


## Elevação de racks NetBox

A migração 033 armazena a numeração do rack em `netbox_rack_layout` e montagens importadas em `netbox_rack_placement`, separadas de `asset.mount_id`/slot manual. O plano resolve rack e equipamentos pelos identificadores externos já vinculados, promove vínculos antigos de rack que não tinham um ativo materializado e expõe um item de prévia por montagem. A faixa numérica é fechada no início e aberta no fim; profundidade total ocupa as duas faces. A aplicação do plano é transacional, revalida o estado local e respeita montagens manuais. A API de inventário retorna ambas as listas, e o desenho do POP usa os mesmos ícones do mapa.

As vistas 3D e 2D usam a mesma geometria de unidades e os mesmos controles de seleção. A perspectiva CSS não adiciona dependências nem infere profundidade física. Para racks locais, a vista usa o slot manual de cadastro com representação de 1U. A confirmação de arquivamento continua usando o veredito da API e separa os bloqueios de arquivamento dos que só afetam a exclusão definitiva.

O renderizador de folha óptica é compartilhado com o POP. O adaptador do POP projeta a ligação salva em trechos porta–fibra ou porta–porta; pontas A/Z da mesma fibra usam chaves distintas. Conexões só são desenhadas se os dois terminais existirem na folha. O roteamento em SVG é estritamente visual e não cria arestas, inclusive entre portas do mesmo DIO.

### Fotos frontais de equipamentos nos POPs

O frontend resolve a foto a partir da coleção de modelos do inventário. Prioriza o vínculo explícito e, na ausência dele, aceita apenas correspondência única de categoria, fabricante e modelo; não altera vínculos persistidos nem busca imagens externas. A foto é servida pela rota interna já usada pelo catálogo. O rack só usa foto na face frontal de uma montagem frontal e não altera dimensões ou ocupação em U.

### Painel da OLT e referência de cordão

O painel usa os registros do inventário e a imagem frontal já mantida no catálogo. A seleção pode realçar uma aresta persistida da folha, sem inferir a posição de uma porta na foto. A migração 034 estende `noc.optical_edge` com uma referência opcional ao modelo de cordão. Esse vínculo só é aceito em jumpers de saída óptica de OLT para entrada óptica de DIO/ODF no mesmo POP, usa o bloqueio de edição da topologia e mantém as regras de exclusão e ocupação. Os perfis genéricos do catálogo não representam peças instaladas nem criam passagem óptica interna.

### Editor de cabeamento do rack

O cliente usa as posições e a face da elevação, mas exibe botões esquemáticos para as portas reais do inventário. A linha tracejada é estado local e não é gravada. A confirmação chama a rota de ligações existente, com o identificador do modelo de cordão; as validações do backend e a migração 034 são reutilizadas. O SVG desenha apenas as duas pontas da mesma vista, a partir das posições dos botões; isso não expressa rota, comprimento ou cruzamento físico.

### Gabinete físico dos racks

A vista física é composta no frontend; não há mudança na importação nem no banco. Altura, posição inicial, ordem de numeração e ocupação por face permanecem vindas da elevação importada. Vãos vazios, canaleta, porta e profundidade visual são elementos esquemáticos. Pontos em chassis sem foto representam somente portas documentadas, sem inferir coordenadas de conectores. Só se traça uma curva quando ambos os equipamentos de uma ligação registrada estão visíveis e montados na mesma face.

### Cabeamento na face do gabinete

A vista física desenha os vínculos registrados em uma camada sobre os painéis dos dois equipamentos na face selecionada. Âncoras vêm das portas esquemáticas visíveis, com uma referência genérica no chassi para fotos ou portas recortadas. A canaleta é apenas visual; a curva não representa o trajeto físico, não atravessa faces e não muda inventário, topologia ou edição.

### Uplinks documentados no rack

A migração 035 amplia a validação do tipo de porta para interfaces ópticas de switches e roteadores; não reclassifica interfaces existentes. `POST /api/v1/inventory/rack-links` reutiliza o registro de jumpers, o lock de topologia e o catálogo óptico. Valida equipamento, meio, mesmo POP e ocupação antes de gravar. O rack só oferece pontas na face aberta. O switch liga a interfaces ópticas/Ethernet de outro switch distinto, a uplinks ópticos/Ethernet da OLT ou roteador, ou a portas ópticas de DIO/ODF; PON não é uplink de switch. Para links bidirecionais a ordem da ficha não indica o sentido do tráfego. A API anterior e as conexões OLT–DIO/ODF continuam disponíveis, sem escrita no NetBox.

### Fusão local com extremidade remota passiva sem terminação

`FiberEnd.remote_pending` é uma opção explícita, incompatível com `remote_port_id`. Para uma fibra sem ligação, deriva a extremidade remota apenas do identificador do cabo e aceita somente CTO, caixa de emenda, DIO ou ODF ativo e distinto da caixa de edição. Reutiliza a representação `port.editor_fiber_id` e a restrição de unicidade, criando uma extremidade virtual da fibra, não interfaces de equipamento. Validação de direção, ocupação, ciclo e revisão continua transacional. O rastreio permanece incompleto quando não há caminho registrado até a PON. Nenhuma migração nova.

### Inicialização da capacidade em traçados existentes

`POST /api/v1/inventory/cables/{id}/initialize-fibers` reutiliza o lock de topologia, bloqueia o registro ativo do cabo e exige ausência total de fibras. Valida a capacidade do modelo vinculado ou a quantidade informada e os tubos uniformes, registra somente fibras livres e atualiza a revisão do inventário. Segunda tentativa é rejeitada (409), preservando IDs e ligações. Não altera geometria, identificação, modelo ou pontas. A interface remonta o editor da caixa após a inicialização para obter a revisão atualizada; não permite abrir a recuperação enquanto houver rascunho pendente.

### Pares passivos do DIO

A API `/api/v1/inventory/dio/{id}/prepare` usa portas ópticas existentes numeradas e cria somente terminais ausentes, com continuidade interna `optical_edge.kind=patch`. Não usa divisão óptica nem aloca potência. O lock de topologia e as restrições existentes rejeitam conflitos e permitem repetir a preparação. A ocupação externa do painel e do editor de rack exclui as passagens internas. A API `/dio/{id}/terminate` cria ligações por fibra de um cabo registrado até uma caixa passiva, verificando capacidade, orientação, ocupação, estado das fibras e pontas reais. A inversão de um cabo sem vínculos usa ST_Reverse e inverte a ordenação dos postes mantendo a geometria; conflitos causam rollback integral. A extensão distante usa a representação de terminal virtual de fibra já existente e mantém as conexões de campo pendentes. Não há migração nova ou alteração no NetBox.

### Importação de coordenadas e comparação geográfica de incidentes

As rotas `/api/v1/inventory/customer-locations/preview` e `/apply` validam
CSV/JSON com um conjunto limitado de campos e associam o login exato ao serviço
ativo e cliente não arquivado. O plano resolve registros em uma consulta em
lote; o token de prévia é um resumo de origem, IDs, login e posições anterior
e proposta (não é uma credencial/autorização). Aplicar exige confirmação,
lock de topologia, lock das linhas e revalidação integral, com atualização
somente de `noc.customer.geom` em WGS84. A auditoria guarda origem e contagens;
o histórico de inventário registra o campo alterado, sem copiar coordenadas
ou logins para eventos de incidente. Não há migração nem escrita externa.
O ponto revisado de uma correlação anterior permanece intacto, indicando
necessidade de revisão em caso de mudança relevante.

A saída do localizador acrescenta IDs das ONUs da comparação recente, CTOs
correspondentes e pares ONU/CTO obtidos dos caminhos completos e consistentes.
Não muda os critérios de candidatos, confiança, fila ou recuperação. O mapa
cruza esses IDs com o inventário protegido do navegador, sem publicar
coordenadas de clientes em WebSocket/Telegram. A projeção exclui assinantes com
múltiplas ONUs ativas divergentes, separa os grupos, indica CTO com observações
mistas e calcula distância geodésica cliente–CTO em linha reta e extensão dos
traçados existentes. A camada operacional produz apenas geometrias de cabos
e de CTOs com evidência coletiva; não produz geometrias ou estados PPPoE de
clientes. A camada manual de inventário começa desligada e nunca recebe
estados PPPoE. Os círculos de CTO são contexto de atendimento, não um polígono
de rompimento ou trilateração. CTOs somente de comparação não são realçadas.
Caso existam vários cabos possíveis, todos permanecem candidatos. A
visualização por PON é temporária; o histórico de incidentes continua
independente dos dados privados de clientes.

### Impacto por PON separado da causa óptica

A migração 036 preserva incidentes de hipótese e permite incidentes de impacto
sem duas ONUs observadas. A captura continua compartilhada entre painel e
worker; o estado persistente mantém uma única abertura por PON. A regra
explícita associa OLT, porta, item numérico e valores de alarme/normalização;
o mapeamento existente de disponibilidade da PON também é aceito. Sem estado
explícito não se deduz indisponibilidade por nome de trigger ou tráfego.

O módulo `pon_impact.py` agrega serviços ativos de clientes distintos por PON,
com evidência até 900 s (ausência, conflito ou vencimento são desconhecidos).
Se houver mais de um serviço, qualquer sessão online implica cliente online;
offline exige todas as sessões conhecidas offline. A topologia completa
e não ambígua é necessária para atribuir uma CTO a um cliente. Um alarme
integral também permite destacar CTOs cadastradas no caminho como potenciais.
Não é atribuída causa a um cabo apenas por proximidade geográfica.

A consulta geográfica padrão calcula distâncias em PostgreSQL/PostGIS somente
nos escopos alarmados. Opcionalmente, `radius_locations.py` usa uma visão SQL de
leitura ou um endpoint HTTPS da mesma origem autorizada; limita a consulta aos
logins dos serviços dos escopos alarmados e calcula distância até a CTO
validada no servidor, fora da transação de inventário. As posições não são
persistidas no incidente e somente resultados agregados saem desse módulo.
Não se substitui a fonte configurada silenciosamente quando ela falha.

A recuperação de impacto exige amostras explícitas de normalização posteriores
ao último alarme para cada tipo registrado, fonte Zabbix recente, RADIUS
disponível e todas as sessões dos clientes mapeados confirmadas online
posteriormente ao alarme; ausência de amostra ou redução da cobertura
bloqueia o fechamento automático. A mesma fila Telegram e seu controle de
entrega continuam sendo a única saída. Abertura e recuperação são deduplicadas;
a recuperação inclui os totais atuais, preservando o contexto inicial no
histórico. A consulta de localização não produz um ponto comprovado de corte.

### Perfil de padronização KML/KMZ

O parâmetro opcional `profile=maps_noc` ativa reconhecimento ampliado de
campos e categorias, validação de quantidades explicitamente rotuladas
e relatório de padronização. O navegador o seleciona por padrão; chamadas
antigas da API continuam no perfil manual. A prévia usa o catálogo de tipos
vigente e não altera seus códigos. Como a quantidade de fibras é materializada
na criação do cabo, o mapa deriva a mesma cor usada nos cabos cadastrados
manualmente, sem armazenar uma cor manual nem inventar o modelo/fabricante.

Identificadores gerados usam um namespace por tipo terminado em
`-KMZ-000001`, independente das sequências usadas no cadastro manual e
com reserva dos códigos existentes (inclusive arquivados) e propostos no
lote. O token é recalculado sob bloqueio no momento da confirmação,
inclusive com o catálogo de tipos. Código físico explícito é preservado;
nomes de origem e IDs locais de feições válidas podem resolver referências
no mesmo arquivo. Reaproveitar referência de duplicidade exige uma única
feição existente ativa equivalente em tipo, nome e geometria; conflitos
não conferem permissão para ligar a um elemento diferente.

O perfil automático inicialmente guardava CTOs sem poste como pendências (o comportamento continua disponível ao desativar a geração de suportes). O relatório alerta sobre capacidade sem evidência,
terminações ausentes e códigos de catálogo não cadastrados. A etapa inicial não criava suportes, portas ou fusões; a evolução abaixo permite suportes inferidos sob confirmação.

### Importação de suportes aéreos e caixas de emenda

O plano `geogrid_support.PolePlanner` aplica a opção `auto_supports`
(predefinida no perfil `maps_noc`), somente quando falta uma referência
explícita. Compara coordenadas na precisão de nove casas decimais do mapa
e nunca usa um raio de proximidade. Reaproveita uma única feição de poste
ativa, do inventário ou do lote; pontos conflitantes, suportes arquivados
sem alternativa ativa e POPs incompatíveis bloqueiam a inferência.
Se necessário, reserva código exclusivo no namespace de importação e
insere um poste antes da caixa, dentro da mesma transação de confirmação.
CTOs e CEOs coincidentes compartilham a mesma referência. O registro
gerado e a caixa recebem anotação de origem e metadados no relatório
e em `geogrid_import_record.source`; a inferência não equivale a vistoria
física. Não se geram fusões, portas ou terminações por coincidência.

A migração 037 inclui CEOs nas exclusões controladas pelo desfazimento
de lote, mantendo a verificação de revisão e dependências. O endpoint
de planejamento de pendências usa o mesmo planejador, uma prévia sem
escrita e um token recalculado sob bloqueio antes de confirmar a promoção
de CTOs. Lotes originais com pendências promovidas não são reversíveis
por esse mecanismo, como no fluxo manual. A tela desloca somente os
ícones co-localizados (pole/CEO), mantendo a geometria original.

### Sangria seletiva

A migração 038 adiciona `noc.optical_edge.continuous` (ligação interna
sem perda de fusão) e `noc.cable.physical_cable_code`. Não modifica
registros anteriores nem introduz um segundo grafo. O endpoint de sangria
planeja e valida a subdivisão com PostGIS, preserva a geometria no ponto
projetado, distribui os postes na ordem A/Z e exige alocação explícita
de metragem medida e reserva existentes. O trecho A conserva IDs e
o trecho Z recebe fibras com mesmos números e estados, mantendo catálogo
e cor. A revisão do inventário e os dados da prévia entram em um token
recalculado sob o bloqueio topológico antes de aplicar.

Para cada fibra ligada, o sentido óptico é validado pelas terminações
cadastradas. A aresta antiga permanece no trecho A; a nova aresta Z
mantém a porta distal e referências de fusões que antes apontavam à
aresta indivisa são redirecionadas sem apagar ligações. Terminações
virtuais vinculadas ao trecho Z mantêm IDs e passam a referenciar a
nova fibra. Para fibras intactas livres, os terminais lógicos locais
documentam a passagem sem criar portas reais distantes ou sessões.
Fibras escolhidas para derivação precisam estar livres e não recebem
passagem interna. No grafo, a passagem continua do tipo patch para
compatibilidade; `continuous=true` a distingue de fusão/jumper, sem
perda adicional nos simuladores e com rótulo próprio no editor. O
histórico de revisão registra as alterações, e nenhuma operação externa
é executada.

## Catálogo de OLT e altura de rack

A migração 039 usa `equipment_template.rack_height_u` (unidades nominais de rack, distintas de slots de placa, capacidade de portas e milímetros), copiadas para `asset.rack_height_u` no cadastro. Alterar o catálogo não altera as montagens já registradas. Para registros antigos sem altura, a visualização mantém o legado de 1U até revisão na ficha da OLT. A posição real do NetBox tem precedência. A validação de faixas locais usa bloqueio de topologia 821002, tanto no cadastro e edição quanto na aplicação de montagens NetBox; intervalos adjacentes são permitidos. A verificação de largura/profundidade física continua manual, e o rack é uma representação esquemática. Os perfis iniciais não geram placas ou interfaces da unidade.

Fontes primárias para os perfis iniciais:
- Huawei [MA5800](https://e.huawei.com/cn/products/optical-access/ma5800), [EA5800](https://e.huawei.com/en/products/optical-access/ea5800), [MA5801](https://e.huawei.com/jp/products/optical-access/ma5801), [MA5603T](https://enterprise.huawei.com/nla/products/network/access-network/olt/hw-144215.htm), [MA5608T](https://enterprise.huawei.com/ucmf/groups/entpublic/documents/enterprise_country_webasset/hw_199434.pdf#page=34).
- ZTE [C320](https://www.zte.com.cn/china/about/magazine/zte-technologies/2020/4-cn/7/2.html), [C610](https://www.zte.com.cn/global/about/news/20190624e2.html), [C620](https://www.zte.com.cn/global/home_and_enterprise/campus_network/zxa10_c620.html), [C650](https://www.zte.com.cn/global/home_and_enterprise/campus_network/zxa10_c650.html), [C600](https://www.zte.com.cn/global/home_and_enterprise/campus_network/zxa10_c600.html).
- Parks [30024](https://www.parks.com.br/en/_files/ugd/77cdd2_41f6207436b0483283af4f92fa30c722.pdf), [30028](https://www.parks.com.br/_files/ugd/77cdd2_398b1a9728f546aaa026800080818594.pdf), [40016](https://www.parks.com.br/en/_files/ugd/77cdd2_228b439d01754452b653c36922b46505.pdf).
- Intelbras [8820 I](https://backend.intelbras.com/sites/default/files/2020-11/Datasheet_A4_OLT_8820_I.pdf), [8820 G](https://backend.intelbras.com/sites/default/files/2020-05/Manual-do-usuario-OLT-8820-G-01.20.pdf), [G08](https://olts-guias-e-manuais.intelbras.com.br/G08/GuiaDeInstalacao.html), [catálogo AN6000](https://backend.intelbras.com/sites/default/files/2025-05/Catalogo_de_Provedores%202025.pdf).
- FiberHome [AN6000/AN6001](https://en.fiberhome.com/AN6000Series.html), [AN6000-7](https://en.fiberhome.com/u/cms/fhgj/202602/27165359zrsu.pdf), [AN6001-GF16](https://en.fiberhome.com/u/cms/fhgj/202602/27165400rcdf.pdf); a família AN6000 também consta no catálogo Intelbras em parceria FiberHome.
- TP-Link [DS-P7001-08](https://www.tp-link.com/br/service-provider/pon-olt/ds-p7001-08/), [DS-P7001-16](https://www.tp-link.com/br/service-provider/pon-olt/ds-p7001-16/).
- Ubiquiti [UF-OLT](https://dl.ubnt.com/qsg/UF-OLT/UF-OLT_EN.html), [UF-OLT-4](https://store.ui.com/us/pt/products/uf-olt-4).

## Painéis frontais de OLT por modelo

`oltPanelCatalog.ts` registra a identidade exata e fontes primárias de fabricante dos 38 chassis da migração 039; aliases são uma lista fechada. `oltPanelImage.ts` produz SVGs originais de elevação com gradientes, baias de placas, gaiolas para módulos e detalhes de fixação. As imagens de fabricante foram consultadas para aparência (incluindo placas horizontais/verticais, cor de chassis e distribuição ilustrativa das interfaces); são referenciadas por links, não copiadas para distribuição pública. O SVG não contém recursos externos, scripts ou identificadores/estado de uma interface instalada e usa o mesmo perfil de altura nominal já registrado. A imagem é estática, sem pontos de conexão clicáveis; as portas reais continuam no inventário/NetBox. A foto própria/autorizada do catálogo mantém precedência, com fallback local caso falhe. O CSP de produção e o modo offline ficam inalterados. Não há alteração de schema ou coleta no NetBox.

Os links da biblioteca visual apontam para os documentos já relacionados em [Catálogo de OLT e altura de rack](#catálogo-de-olt-e-altura-de-rack), incluindo imagens frontais oficiais específicas de ZTE C620/C650/C600 e TP-Link DS-P7001. Para Huawei X2/X7 e equivalentes EA5800, a [ficha pública ilustrada Huawei](https://e.huawei.com/marketingcloud/pep/asset/20000001/Material/96bfb6c2a6834bb089738b0586eaf8cf/M3T1A669N1114938042397733030/Huawei%20FTTM%20Solution%20for%20Power%20Distribution%20Network%20V100R024C00-Brochure_24H2_.pdf) também mostra a orientação das placas e os perfis. Chassis e variantes não cobertos continuam com representação genérica.

## Elevação física proporcional de gabinete

`RackCabinet.tsx` utiliza a razão nominal 482,6/44,45 entre largura do painel de montagem 19″ e uma unidade U; o `ResizeObserver` mede a largura sem transformação 3D e ajusta a mesma escala nos eixos horizontal e vertical. As posições das imagens, trilhos, espaços livres, módulos de meio U e pontos esquemáticos de ligação permanecem coordenados por essa escala. Não há reserva de espaço horizontal dentro da face para a etiqueta do equipamento. O painel e as etiquetas em hover/foco mantêm a identidade acessível. A perspectiva e a profundidade lateral permanecem ilustrativas. A representação padrão não valida largura de instalação de chassis 21″ ou outros formatos.

`rackPhotoBounds.ts` limita a leitura local de pixels (até 1024 px no maior eixo) e usa a caixa do conteúdo não vazio; margens transparentes ou brancas uniformes podem ser aparadas com `object-view-box` somente na imagem exibida no rack. Não altera os bytes salvos, não carrega imagens externas, não deforma o painel e não utiliza as portas da foto como âncoras. Em navegadores sem suporte, mantém a imagem contida. Referências dimensionais: [Schneider Electric](https://iportal2.schneider-electric.com/Contents/docs/UPS-JKUR-7SGPQX_R0_EN.PDF#page=5), [Vertiv VR e trilhos de montagem](https://www.vertiv.com/en-us/products-catalog/facilities-enclosures-and-racks/racks-and-containment/vr3300/). Sem mudanças de banco ou API.

## Imagens de rede Huawei S6730/S6720 e MikroTik

`networkPanelCatalog.ts` mantém perfis exatos de switches/roteadores, aliases explícitos, altura nominal quando conhecida e fonte. `EquipmentPhoto.tsx` dá prioridade à fotografia autorizada do catálogo, depois à elevação frontal local por modelo (arquivo WebP ou SVG original). Os 24 arquivos WebP de referência vêm da [Device Type Library](https://github.com/netbox-community/devicetype-library/tree/b94591e4d788b348ad3dfe972a8cbc88b223e74a/elevation-images), com licença [CC0 1.0](third-party/netbox-device-type-library-CC0.txt) e [manifesto de proveniência](third-party/network-front-images.json). A adaptação local apenas apara margens transparentes e redimensiona/converte; a licença da biblioteca não transfere direitos de marcas. Para os demais perfis, desenhos originais distinguem grupos físicos RJ45/SFP/QSFP conforme documentação, sem atribuir LEDs ou interfaces a equipamento instalado. O CSP permanece inalterado; não há carregamento de terceiros.

A referência de modelo pode preencher fabricante, modelo e altura nominal no cadastro manual, sem criar modelo global, portas ou vínculos. A categoria de inventário modela o papel lógico; a identidade física também é reconhecida na categoria roteador/switch correspondente. Na ausência do modelo exato não há inferência por substring. A montagem importada do NetBox continua sendo a fonte da posição e altura real em U. Conferir dimensões de equipamento desktop e eventuais kits antes de instalar. Referências primárias: [Huawei S6730-H](https://e.huawei.com/br/products/switches/campus-switches/s6730-h), [S6730-H 25GE](https://e.huawei.com/br/products/switches/campus-switches/s6730-h-25ge), [S6730-S](https://e.huawei.com/br/products/switches/campus-switches/s6730-s), [S6720-EI](https://e.huawei.com/en/material/MaterialDownload?language=en&materialid=8e64c6157a9648ad9b0eaafda1190a1d), [MikroTik roteadores](https://manual.mikrotik.com/hardware/ethernet-routers/) e [switches](https://mikrotik.com/products/group/switches). Sem migração de banco.

## Estado operacional dos LEDs de porta

`GET /api/v1/monitoring/port-states?site_id=...` lê o cache local do Zabbix em transação consistente somente leitura, em lotes por POP e host. `port_states.py` exige vínculo único a host monitorado e amostra numérica ativa, suportada e recente. PONs reutilizam regra por template e correspondência exata do rótulo; interfaces de outras famílias podem usar `noc.port.zabbix_item_key` com o novo papel `interface_state` (sem migração; o papel anterior permanece até edição explícita). Essa opção exige item operacional IF-MIB com 1 (up) e 2 (down); outros valores são inconclusivos. Regras sobrepostas, chaves de estado duplicadas no mesmo equipamento, falha de sincronização, amostra antiga e ausência de dados não geram LEDs vermelhos. O estado do host, a potência, tráfego zerado e topologia cadastrada não substituem telemetria específica da interface.

`PortLed.tsx` mantém um único ciclo de atualização por POP aberto com conexões: nova consulta após 15 s, cancelamento na saída e expiração local baseada no prazo calculado pela API (limite de 180 s desde a última coleta e validade por item). Só exibe LEDs em portas físicas de OLT, switch, roteador ou ONU/ONT com ligação externa registrada; ignora terminações passivas e portas virtuais do editor. A faixa sobre a foto ancora os cordões pelo ID da porta; somente painéis com calibração explícita usam a posição física do conector. Na vista compacta, se alguma ponta não couber, o cabo não é desenhado; o editor detalhado mantém as terminações acessíveis. Em duplex, ambas as posições do DIO são desenhadas e TX/RX seguem os sentidos separados; o passivo não tem LED. Só piscam LEDs de portas UP com taxa local positiva e válida em modo real; o controle do rack e `prefers-reduced-motion` desligam o movimento. O endpoint não executa chamadas externas ou gravações de inventário.

## Perfis de transceptores por porta

A migração 040 adiciona `noc.transceiver_profile` como catálogo estável de perfis genéricos (família, formato, variante e sinalização de nomenclatura comercial), com permissão de somente leitura para a conta da API. A associação opcional `noc.port.module_profile_code` usa chave estrangeira; `module_form_factor` é um formato de operação aprovado pelo operador, não a capacidade máxima automaticamente deduzida do chassis; `module_part_number` documenta a etiqueta real. O trigger e o PATCH de óptica rejeitam perfis Ethernet em PON, perfis PON em uplinks, portas de cobre, caixas, terminações passivas, portas virtuais e incompatibilidade com o formato selecionado. A ausência de uma seleção esclarecida fica nula. Os dados preexistentes permanecem intocados.

O GET da ficha retorna somente perfis das famílias elegíveis e o snapshot do inventário retorna o rótulo escolhido; o formulário compartilhado `PortDetail.tsx` é acessível pelo rack e pelo painel OLT. A revisão otimista e o histórico de porta seguem a API existente. A associação não cria outra porta, link ou módulo físico; não substitui cadastro de estoque, potência medida, classe TX já documentada nem parâmetros de Zabbix. Perfis C++/C+++ e ZR4 são marcados como nomes comerciais sem inferência de orçamento ou distância. O catálogo não certifica compatibilidade elétrica, firmware ou interoperabilidade, que exigem a ficha do dispositivo e do transceptor.

### Projeção óptica da topologia GPON

O frontend calcula a projeção downstream sobre o snapshot consistente de inventário, reutilizando a fórmula do Sandbox. Indexa portas, cabos, fibras, ativos e arestas e percorre cada caminho alcançável a partir de uma PON GPON com orientação válida em O(V+E). Não cria caminhos por proximidade, não atravessa ativos de regeneração, não propaga por ambiguidades e não usa TX fictício quando o valor está ausente. O estado calculado fica em memória e é refeito quando o snapshot muda, separado da telemetria. O perfil existente de splitter admite opcionalmente `insertion_db` (uma entrada numérica ou nula por saída); o backend valida a cardinalidade, limites e conservação aproximada da potência, e o Sandbox utiliza a mesma perda de inserção quando informada. O esquema do banco permanece compatível. A projeção identifica a fonte e a perda acumulada sem ler clientes, sessões, tokens ou executar operações nos equipamentos.

## Identificação visual e conflitos no cadastro pelo POP

A edição rápida da unidade física no POP utiliza o identificador imutável do ativo para PATCH de nome, fabricante e modelo, ou somente nome se houver vínculo com o catálogo. Não grava código, portas, posição, altura, geometria ou vínculos. O seletor visual apresenta somente referências registradas, sem instanciar equipamentos/portas. A pré-validação de código no cliente usa registros ativos já carregados; a unicidade no PostgreSQL continua sendo a autoridade para concorrência e registros arquivados. O tratamento de violações diferencia a restrição de código de ativo e o índice de posição, mantém HTTP 409 e não expõe mensagens internas do PostgreSQL. Não há upsert implícito ou liberação de códigos na lixeira.

## Geração transacional de portas físicas

O catálogo estático de referências por identidade exata é exposto em GET /api/v1/inventory/port-catalog. O parâmetro opcional port_plan em POST /assets e PATCH /assets/{id} mantém a compatibilidade com clientes anteriores. A API resolve o modelo e a variante, impõe limites de slots, quantidade e rótulos, adquire o mesmo bloqueio topológico e gera portas na transação de criação/edição. Dados explicitamente registrados no catálogo próprio têm prioridade; a preparação de DIO reutiliza a rotina que valida par físico e continuidade. Ao completar uma unidade já cadastrada, interfaces incompatíveis impedem a transação, e as correspondentes mantêm IDs, estado, módulos e conexões. Não há atualização em massa, migração de hardware ou coleta de rede. Portas bidirecionais ativas usam a orientação documental 'out', já aceita pelo editor de cabeamento; não são dois registros por conector. Portas combo usam um único registro e escolha da mídia. Em placas modulares e variantes, a seleção real é obrigação do operador, não uma dedução pela imagem. Os rótulos da biblioteca comunitária são referência, não garantia de correspondência com CLI ou NetBox de cada revisão.

## Evolução operacional — fase 1

- `GET /api/v1/noc/incidents/history` usa o modo configurado, consultas
  parametrizadas e paginação por cursor; o histórico conserva códigos de
  CTO/cabo associados durante avaliações e metadados do POP sem novas
  tabelas. Registros antigos sem POP persistido usam o vínculo atual da
  OLT no filtro. A visualização não transforma candidatos em fatos.
- `GET /api/v1/inventory/topology-audit` lê um snapshot consistente;
  propaga origens PON através de ligações documentadas, separa conflitos,
  pendências e recursos não vinculados. Não modifica estados, não expõe
  dados de clientes e não interpreta itens livres como problemas de rede.
- A comparação óptica consulta a leitura explícita em dBm do Zabbix local
  e a potência estimada na entrada da mesma ONU. Requer mapeamento válido,
  revisão da PON para consultas via OLT, validade temporal e modo real para
  aviso. Não infere potência de catálogo, ruptura ou tendência histórica.

## Evolução de engenharia — fase 2

- O simulador percorre o snapshot de portas e ligações orientadas. A
  interrupção hipotética remove a passagem do segmento/fibra selecionado;
  ramais unívocos e clientes distintos vinculados são contabilizados
  separadamente das lacunas. O diagrama usa os mesmos caminhos e exibe
  portas/ramais paginados; não modifica a topologia.
- A prévia usa uma camada de simulação temporária com cor roxa, independente
  de alarmes e traçados reais. Encerrar o painel ou reconfigurar cenário
  remove a prévia. O planejador distingue ocupação, ausência de vínculo,
  reserva, manutenção, e capacidades declaradas vs limites informados.
  O snapshot inclui IDs das portas de backbone mesmo sem geometria para
  eliminar falsos saldos de portas; nenhuma migração.
- SOR: parser independente no browser para subset 2.x documentado, com
  limites, CRC, validação de regiões binárias, versão e parâmetros físicos.
  O tempo de propagação dos eventos e o IOR fornecem distâncias; a projeção
  ao longo da geometria é calibrada explicitamente pelo início da medição,
  comprimento físico e sentido. Arquivo e eventos não são transmitidos.

## Evolução de visualização — fase 3

- O snapshot NOC acrescenta `zabbix.mode` e `traffic_expires_at` por
  enlace sem alterar os contratos existentes. O controlador MapLibre
  pulsa os enlaces com métricas válidas por faixas de utilização, sem
  inferir sentido e sem atualizar React a cada quadro. Pausa por expiração,
  reconexão, movimento reduzido, documento oculto ou camada desligada;
  atualização limitada e fonte recriada ao trocar estilo.
- `GET /api/v1/noc/incidents/heatmap` agrega pares únicos incidente–CTO
  com offline observado e impacto documentado. Persiste no JSON do
  incidente os IDs de CTOs verificadas durante sua evolução. A consulta
  usa janela de abertura UTC de 7/30/90 dias, modo atual e geometrias
  ativas/atuais; exclui coordenadas placeholder e clientes. A camada de
  calor fica abaixo dos ícones, independente de suspeitas e simulações.
- Satélite utiliza configuração explícita e crédito textual sanitizado,
  somente XYZ HTTPS ou mesma origem. Nenhum token em código, nenhuma
  alteração automática à CSP. A troca de estilo reinstala as fontes do
  inventário e das visualizações. Rotas de campo geram uma URL de destino
  em serviço viário externo somente por ação explícita do operador; nenhuma
  coordenada do cliente nem posição do usuário são enviadas pela API.

A contagem histórica não reconstrói evidências antigas que já tenham sido
sobrescritas antes da retenção de IDs observados; a janela se refere ao
horário de abertura, não ao número de dias em que o incidente ficou aberto.

## Central de integrações e conciliação

A central expõe sondas somente leitura com escopo fixo e classificação
sanitizada de erros, sem receber URLs ou segredos da interface. A sonda
Zabbix na API é opcional e isolada; o coletor mantém sua própria credencial.
A auditoria de vínculos pagina unidades locais. A conciliação NetBox preserva
IDs e portas, bloqueia múltiplas correspondências e revalida a identidade
local sob bloqueio transacional antes de aplicar uma prévia confirmada.
[Decisões e limites](central-integracoes.md).

## Histórico óptico preventivo

Migração 041: observações por porta, modo e identidade do mapeamento,
com uma amostra RX horária e estado amostrado a cada 15 minutos; coleta
local limitada a uma execução por cinco minutos/modo, timeout e retenção
em lotes. O histórico não impede a atualização principal do coletor,
nem reinterpreta ausência de dados como offline. Séries por ONU/PON
exigem identificação inequívoca. A camada preventiva projeta somente
CTOs e expire quando a fonte perde validade. [Critérios](manutencao-preventiva.md).

## Escala e recuperação operacional

A projeção cartográfica omite GeoJSON de clientes quando a camada está
oculta e durante o NOC, preservando os contadores de escopo. A saúde local
usa prontidão da API, migração 041 e cache Zabbix sem chamar a fonte.
O atualizador base confere o projeto e volume local, criptografa o backup
antes de atualizar por fast-forward e aplica migrações e verificações de
prontidão. O ensaio de restauração usa contêiner isolado sem rede, portas
ou volumes nomeados. Agendamento é opção explícita do administrador.
[Guia operacional](operacao-em-escala.md).

## Configuração assistida de vínculos

O assistente usa recorte por POP e paginação de equipamentos locais,
cache Zabbix recente e correspondência inequívoca de identidade e itens.
A revisão identifica conflitos no NetBox local e na correlação de OLT;
a consulta RADIUS é explícita, limitada e retorna somente contagens.
A aplicação administrativa recompõe a prévia sob bloqueios existentes,
verifica revisões das portas e insere apenas vínculos novos. A proposta
de regra óptica é um fragmento JSON para revisão humana, sem alteração
de arquivos de configuração ou consultas de escrita externas.
[Critérios e limites](assistente-monitoramento.md).

## Engenharia de contingência de backbone

A consulta de inventário obtém pontas reais, portas, unidades, POPs e
capacidade, inclusive enlaces sem geometria. O cenário local agrupa
somente membros LACP declarados e compatíveis, compara alcance físico
antes/depois de uma falha e projeta o carregamento por sentido na rota
escolhida explicitamente. A assinatura estrutural impede reabrir um
cenário incompatível com os enlaces atuais. A simulação não deduz
encaminhamento, convergência ou disponibilidade real.
[Premissas e limites](engenharia-backbone.md).

## Engenharia óptica bidirecional e evidência de campo

O cálculo novo lê o caminho orientado de uma única ONU até a PON sob
snapshot consistente. Inverte a ordem no upstream e exige tecnologia
coerente nas duas pontas, coeficiente no comprimento de onda específico
e perdas explícitas ou hipóteses passivas declaradas. Não altera a
propagação GPON downstream existente, nem deduz potência de uma classe
comercial. A migração 042 cria um registro append-only, com identidade
do caminho, premissas, instante UTC e ator; a API de operação recebe
somente SELECT/INSERT, sem UPDATE/DELETE. A prontidão passa a exigir
042. A gravação valida novamente o token do cálculo e aceita repetição
idempotente. As comparações preservam direção, λ e par de portas, sem
associar registros históricos a topologia diferente.
[Critérios e limites](orcamento-bidirecional.md).

## Laboratório de incidentes isolado

A consulta NOC de laboratório executa cenários fixos e determinísticos
com funções de localização, impacto PON, decisão pura de recuperação
e formatação Telegram já utilizadas na operação. A interface apresenta
apenas a topologia fictícia e agregados, não injeta feições no mapa real
e não instancia adaptadores, persistência ou fila de envio.
[Premissas e limites](laboratorio-incidentes.md).

## Monitoramento óptico de enlace

O painel lê o cache do Zabbix, não a fonte remota, em recortes de
um enlace. A configuração opcional valida código, ponta, porta,
host único, chave de item, canal, métrica e unidade. Os valores e
limites remotos expiram; limites manuais têm indicação de origem.
FEC acumulado preserva o inteiro e taxas são itens independentes.
O modo demonstração não se mistura à coleta real. Sem nova migração.
[Critérios e limites](monitoramento-optico-backbone.md).

## Revisão incremental NetBox

A migração 043 adiciona um snapshot de referência confirmado por
objeto à tabela de vínculos existente. A análise compara o estado
remoto e local anterior com os valores atuais; legado sem baseline
é sinalizado. O escopo de importação é separado da visibilidade da
fonte. Ausência nunca é autorização para remover cadastro ou
montagem. A confirmação relembra os parâmetros, verifica a origem
e o retrato remoto e revalida o estado local. A prontidão exige 043.
A prévia ou a aplicação bloqueada não avança referências. Não há
escrita externa ou sincronização autônoma.
[Critérios e limites](revisao-netbox.md).

## Importação em lote de registros de ONU

A migração 044 mantém o relatório normalizado e a prévia paginada
de revisão, sem persistir colunas de assinante nem o arquivo bruto.
A correspondência usa OLT e PON selecionadas, posição e serial
inequívocos; uma consulta recursiva em lote confirma o caminho
óptico cadastrado. O operador confirma um lote revisado; a API
revalida sob bloqueio e só insere registros novos compatíveis.
Incompatibilidades e ativos ausentes ficam pendentes para revisão,
sem criar geometria ou serviço PPPoE. A prontidão exige 044.
[Critérios e limites](importacao-onus.md).

## Manutenção programada e notificações

A migração 045 define janelas com alvo, limites temporais UTC,
confirmação e cancelamento auditável. O indicador amarelo é uma
camada temporária, independente dos estados medidos e da conclusão
de causa. O worker serializa a decisão de novas aberturas com o
cadastro de janelas. Supressão explícita e autenticada vale somente
no escopo verificado e para incidentes com evidência inicial durante
a janela; não cancela avisos em fila nem recuperação de abertura já
enviada. Após o fim ou cancelamento, nova evidência ativa é exigida.
Backbone e modo local sem autenticação recebem somente anotação.
A prontidão exige 045.
[Critérios e limites](manutencao-programada.md).

### Ativação do coletor por VPN na instalação base

A sobreposição opt-in `compose.zabbix-pilot.yaml` restringe o coletor a modo live com grupo(s) obrigatório(s) e conexão direta pela rede da VM, sem proxy. A sonda temporária tem a mesma configuração do coletor e valida primeiro versão HTTPS sem credencial, depois banco atualizado e métodos de leitura limitados. O script verifica checkout/projeto/volume existentes e usa o lock do atualizador. Não inicia dependências, não altera migrações nem ativa incidentes. A validação do cache verifica a origem namespace, grupos e timestamp de uma nova coleta; perda de visibilidade de grupos/hosts rejeita o snapshot completo e preserva o cache anterior. Não configura VPN nem TLS de origem. [Roteiro e aceitação](zabbix-vpn.md).


## Localização pendente e catálogo a partir do NetBox

A migração 046 admite geometria nula em POP e ativo associado a POP; APIs de
cadastro manual continuam exigindo ponto. O gatilho de primeira localização
propaga apenas para ativos ativos ainda sem geometria e preserva coordenadas
existentes. Inventário e elevação de rack não dependem de geometria; mapa,
busca geográfica, trilhas e sobreposições omitem pontos desconhecidos. A
política de importação exige coordenadas válidas para todos os POPs selecionados
no próprio NetBox e bloqueia integralmente o lote caso contrário. A aplicação
reconfirma a origem e rejeita prévias criadas antes dessa política. Registros
legados sem localização não são excluídos; uma prévia válida pode completá-los.

A migração 047 adiciona a categoria de equipamento genérico ao catálogo e
inventário; o planejador vincula tipos NetBox a `equipment_template` somente
com identidade única e usa interfaces físicas observadas, sem produzir
conectores virtuais, fotos ou parâmetros ausentes. Atualização e adoção de
modelo são protegidas pelo mesmo lock e snapshot de conciliação. O tipo
`inet` guarda endereços IP reais com prefixo; o IP do ativo permanece host.
Sem alterações nos sistemas externos. Ver [guia](revisao-netbox.md).

### Resolução visual de modelos importados

A camada de apresentação cruza fabricante/modelo com a biblioteca local, inclusive prefixos de fabricante/tipo e aliases explícitos. Um papel genérico permite consultar as referências de OLT/switch/roteador, sem modificar classificação, portas, altura, identidade ou vínculos persistidos. A foto explicitamente associada tem prioridade; fotos de outra entrada só são reutilizadas quando a referência de hardware é reconhecida e há uma única foto candidata. Não há correspondência parcial por família ou marca nem busca remota de imagens. A descrição completa confirmada do Huawei S6730-H24X6C com o texto adicional 100GB está na lista de aliases visuais; não se removem sufixos técnicos arbitrariamente. Modelos desconhecidos permanecem esquemáticos.

### Sincronização periódica NetBox

A migração 048 mantém um checkpoint único com contadores, horário e lista
limitada de pendências. O processo `app.netbox_periodic` usa trava de sessão
separada da trava transacional de topologia, sem transação de escrita durante
o GET remoto. Reutiliza o planejador e as referências de três vias da importação
manual. Somente uma alteração exclusivamente de nome, em identidade sem
divergência local, ou lote novo isolado que não altera entidades existentes
pode avançar suas próprias referências. Um lote aditivo exige modelo de catálogo
já conhecido, posição válida, portas do próprio equipamento novo e ausência de
conexão; a análise de terminadores desconhecidos falha de forma conservadora.
Nenhuma exclusão, nova conexão, sobrescrita de campo físico ou adoção automática.
Antes da escrita, reconfirma o snapshot remoto e a revisão local sob trava do
inventário; persistência e auditoria são atômicas. O GET de estado é local e
respeita as permissões NetBox. O worker é explicitamente habilitado no Compose
e retorna após reinício da VM; preserva o estado anterior se a fonte falhar.
[Operação](netbox-sincronizacao.md).

### Limpeza controlada da importação NetBox

Migração 049 distingue proveniência de criação e adoção em
`noc.netbox_object.import_owned`. O backfill só reconhece criação explícita
no último resultado, prévia aplicada na primeira vinculação sem adoção
posterior ou auditoria de criação periódica; não deduz posse de nomes.
O reset é local-only, admin-only e tem escopo explícito, prévia determinística
e confirmação textual. Revalidação sob trava de topologia e tabelas de
inventário/NetBox precede arquivamento de ativos comprovadamente importados
sem dependências/edições locais, liberação de vínculos órfãos e remoção de
referências IP/conexão exclusivamente NetBox do recorte. Não há DELETE físico
de inventário. POPs ativos e catálogo compartilhado são mantidos; a referência
confirmada dos POPs selecionados é invalidada, suspendendo o worker até
nova revisão manual. O planejador reserva também códigos arquivados e inclui
todos os vínculos no carimbo de conciliação, invalidando prévias anteriores.
[Operação](netbox-limpeza.md).


### Purga em lote da lixeira

A API reutiliza a função de purga individual e a avaliação de dependências, construindo a ordem topológica dos itens arquivados elegíveis. Inclui guardas de montagem NetBox, vínculos NetBox e manutenção. Confirmação administrativa ESVAZIAR e carimbo da prévia revalidado sob a trava de topologia e bloqueios de inventário; se uma purga falhar, toda a transação é revertida. Não remove em cascata outros ativos nem concede novo privilégio.

### Catálogo visual de infraestrutura auxiliar

`auxiliaryPanelCatalog.ts` reúne fabricantes, modelos e aliases expressos, inclusive a variante de exibição Windows-1252 de descrições UTF-8. Não utiliza identificação por substring ou nomes físicos de ativos. `EquipmentPhoto` oferece arte vetorial original local e referência técnica clicável quando não existe foto cadastrada. Referências de famílias sem revisão definida (DIO, organizador e gaveta) não propagam fotografias de outro modelo por alias. As imagens do catálogo prevalecem; a associação é visual, não ativa interfaces nem modifica posições, dimensões ou dados do NetBox. Não há requisição automática de imagem a servidores de fabricantes.

### Cadastro de interfaces faltantes no POP
A aba Portas consulta o catálogo físico da API para identificar modelos exatos com zero portas registradas. A revisão encaminha ao editor existente e o PATCH explícito com `port_plan` mantém a geração transacional. A UI não conta conectores de uma foto como portas reais. Templates com portas explícitas passam a oferecer preenchimento de unidades existentes (na criação a API já aplica o catálogo). Aliases completos reutilizam os perfis existentes, inclusive a variante descritiva do Huawei S6730-H24X6C. O fabricante confirma 24 SFP+, 6 QSFP28 e gerenciamento RJ45: a licença de 100GE e os rótulos da CLI devem ser revisados na fonte; ver [documentação Huawei](https://info.support.huawei.com/info-finder/vue/tool/en/enterprise/hardwarecenter?keyword=02352FSG). O cadastro local não envia comandos a dispositivos nem altera o NetBox. Preferir importar interfaces físicas cadastradas na fonte, preservando seus IDs.

### Compatibilidade de portas e cabeamento (050)

A política Python em `port_compatibility.py` unifica as categorias de portas admitidas pelo cadastro e planejamento NetBox com a matriz de jumpers. O frontend espelha a regra em `rackPortCompatibility.ts`, valida ambas as ordens de seleção e normaliza o sentido do registro. Interfaces de rede bidirecionais não exigem direção IN artificial; em PON e caminhos passivos, a entrada/saída registrada é obrigatória para continuidade. Um uplink de OLT não passa a ser PON por ser óptico. O campo legado technology teve padrão GPON para todas as portas, portanto o tipo físico registrado (e não esse padrão ou a foto) é a autoridade; o operador confirma módulos, fibra e velocidade. A exceção à ocupação externa é limitada a continuidade interna óptica dos passivos e divisão interna dos splitters, sem liberar portas já conectadas externamente. Mantidos lock de topologia, catálogo de cordões, restrições e verificação de ciclo.
A migração 050 substitui o trigger de tipo de porta sem UPDATE/DELETE de dados. Admite Ethernet em ONU e DIO/ODF e óptica em servidor, quando documentadas; o serviço PPPoE continua exigindo a entrada óptica da ONU. As importações são somente leitura do NetBox e não inventam interfaces. API exige schema 050.

Os modelos explícitos de servidor/equipamentos genéricos e painéis com portas Ethernet podem ser completados pelo editor existente. Um painel com portas de cobre cadastradas no catálogo não recebe pares ópticos por dedução da capacidade.

## Defesa de API e integrações em camadas

Depois da autorização HTTP, a API limita a leitura prévia do corpo e reserva
capacidade por processo para importações e consultas externas. O conector
NetBox limita tamanhos de página/coleção e fixa a rota autorizada; os
endpoints REST do RADIUS preservam a origem do token. A separação entre
perfil de desenvolvimento, produção privada e interface HTTPS no
Windows via túnel SSH está descrita no
[guia de acesso protegido](seguranca-integracoes.md).

### Autenticação multifator e central de segurança (051)

A migração 051 complementa sessões com UUID público desvinculado do token,
horário de emissão, verificação do fator e autorização sensível; adiciona
sementes TOTP cifradas, inscrição pendente vinculada à sessão e hashes de
códigos de recuperação aleatórios. A chave Fernet permanece fora do banco.
O bloqueio de conta global e a trava por fator coordenam troca de senha,
inscrição, consumo de códigos e revogação. Sessões legadas não têm prova
multifator; quando a exigência é habilitada, não autorizam administradores.
O cadastro é realizado antes dessa exigência; o CLI administrativo permite
recuperação sem enfraquecer a política.

A central exige sessão administrativa válida e não expõe hashes de tokens.
Uma autorização para operação irreversível exige senha e fator se
cadastrado; expira em dois minutos e é consumida na mesma transação que a
purga ou revogação. As regras de confirmação de escopo e dependências não
mudam. Modo local sem login continua explicitamente identificado como tal.

### Operação em escala: ordens, mapa e relatórios (052–053)

Uma ordem acompanha um incidente real, mas modela a atividade humana
separadamente da recuperação determinada pelo monitoramento. Alterações
transacionais controlam revisão, transições e trilha de eventos; fotos
são decodificadas, redimensionadas e reencodadas antes de persistir, sem
metadados originais. O papel operacional não pode apagar o histórico.

A projeção de marcadores no zoom detalhado utiliza índice espacial em
memória com margem de visualização. Não é um recorte destrutivo do
inventário nem muda os caminhos ópticos. A fonte GeoJSON utiliza
identificadores estáveis para adicionar/remover/alterar feições sem
substituir todo o conjunto quando a modificação é esparsa.

O histórico gerencial conserva intervalos de estado PON confirmados por
observações consecutivas válidas do coletor live, distribuídos em dias
UTC; lacunas e transições sem instante comprovado não ganham cobertura.
O processamento é local, independente de Telegram e sem consultas
remotas adicionais. Relatórios não alteram dados e as exportações não
contêm nomes, coordenadas ou logins de clientes. Os intervalos conhecidos
não equivalem a SLA quando a cobertura é incompleta.

### Interface operacional, navegação e videowall

O menu principal usa entradas agrupadas e permissões já existentes; em
sessão administrativa, o mapa fica montado durante a navegação interna
para preservar câmera, camadas e estado de trabalho. Favoritos e opções
visuais guardam apenas IDs de áreas e preferências no navegador. O tema
utiliza tokens de cor semânticos, preservando as paletas técnicas e a
cartografia. [Interface operacional](interface-operacional.md) e
[aparência](aparencia-interface.md).

A navegação contextual deriva índices de relações do inventário recebido,
usando identidade por tipo e ID. Hierarquia, portas e extremidades de
cabo só são mostradas onde há vínculo documentado. A lista de visitas é
limitada e não é persistida; localizar é ação explícita separada da
navegação. [Detalhes](navegacao-contextual.md).

O videowall usa o mesmo mapa e conexão WebSocket, não uma segunda sessão
de coleta. Oculta ações e camadas de edição, prévias temporárias e
pontos de assinantes. Valida a origem, atualidade e expiração dos retratos
operacionais; o relatório gerencial por POP usa a API existente e separa
cobertura de disponibilidade. Consulta somente enquanto a aba está
visível. [Videowall](videowall-noc.md). Nenhuma nova migração, endpoint ou
escrita nos sistemas externos.

### Cartografia adaptativa, topologia e triagem visual

A projeção cartográfica opcional aplica níveis de detalhe às feições
já autorizadas pelos filtros. Não altera a fonte de inventário nem
a geometria de uma fibra. As contagens de alarmes derivam de IDs de
problemas distintos, POPs explicitamente associados e telemetria com
validade temporal. Preferências ficam no navegador. O zoom manual e
ferramentas de edição preservam a documentação completa.

A topologia lógica constrói um grafo em memória a partir de portas,
conexões, cabos e backbone existentes, distinguindo uma associação de
extremidade física de uma continuidade elétrica/óptica. O recorte por
POP e a paginação limitam a carga visual. A animação e os estados
operacionais usam o retrato NOC existente; ausência de medição não
significa zero tráfego. Sem nova sessão de coleta.

A triagem visual usa um incidente persistido real e os candidatos
registrados, cruzando o recorte de infraestrutura com a avaliação
NOC atual. O realce acompanha o traçado cadastrado e não calcula
um ponto provável através de mera proximidade. Medidas e contagens
são apresentadas conforme evidência; as coordenadas individuais de
assinantes não são consultadas pela projeção. A pulsação expira quando
a evidência deixa de ser atual; a recuperação registrada retira os
destaques. Preferência de movimento reduzido é respeitada.
Nenhuma API, tabela ou gravação externa adicional.

### Espaços de operação visual

A matriz PON deriva o escopo de vínculos do inventário, combina somente
estados/counters mapeados e leituras dBm verificáveis da API existente e
abre o recorte por PON. A ocupação de CTO é documentação, não telemetria
nem capacidade presumida do equipamento.

Os perfis de mapa guardam camadas e estado de recorte por sessão em memória.
A seleção não muda a câmera automaticamente. A tela dividida aplica
prévia somente leitura ao inventário existente e reutiliza a instância
cartográfica, sem nova sessão NOC. A geometria da seleção é realçada
somente no recorte registrado; nenhuma coordenada de assinante é
projetada como evidência operacional.

As ferramentas de diagrama óptico reorganizam posições em prévia e
rascunho, preservando o fluxo existente de salvamento com revisão. O
realce segue os vínculos documentados, não mede potência nem confirma
serviço. A lupa de rack utiliza portas, módulos e conexões já cadastrados,
preservando a semântica de faces e o editor existente.

O painel inicial personaliza layout, ordem, visibilidade e abertura
opcional no navegador, sem armazenar estados operacionais. A linha do
tempo lê marcos persistidos e eventos de atendimento sob demanda, não
usa textos privados nem interpola falhas ou recuperação. O encerramento
de ordem não equivale à restauração da rede. Não há novas tabelas,
permissões no provedor nem escrita em integrações externas.

### Qualidade óptica no mapa

Agregação somente leitura do cache Zabbix pela correlação revisada ONU–CTO, via endpoint preventivo, sem consultas ao provedor pelo navegador. O limite individual e a validade governam a classificação; amostras e coleta expiradas viram cinza. Anéis MapLibre independentes da seleção e da base cartográfica; sem novos dados persistidos nem coordenadas de clientes. [Contrato e critérios](mapa-calor-optico.md).

### Camadas de utilização e identificação de ramais PON

Os modelos de apresentação partem do inventário autorizado completo e aplicam os recortes ao resultado para não classificar uma ligação parcial como livre ou atribuir um cabo misto a uma PON única. As duas camadas MapLibre são alternativas à cartografia por capacidade e aos destaques de telemetria; são reinstaladas na troca de base, suspensas em edição/rastreio e não persistem mudanças no inventário. Não exibem pontos de assinantes ou ONUs; não interpolam caminhos. [Uso das fibras](mapa-utilizacao-fibras.md) · [Identificação por PON](mapa-cores-pon.md).

### Compatibilidade física de cordões

A API deriva descritores de compatibilidade no inventário a partir do perfil óptico da porta e dos códigos padronizados de cordão. A interface filtra as opções pela seleção de portas; a validação do backend em /rack-links e /links reconsulta as extremidades e o modelo sob o bloqueio de topologia. A migração 054 acrescenta referências RJ45 e reaproveita a referência de modelo da ligação; sem alteração retroativa de vínculos. Não confundir compatibilidade física com negociação, orçamento ou homologação. [Critérios](compatibilidade-cabeamento.md).

### Fluxo de dados nos cordões do rack

A migração 055 adiciona chaves RX e TX por porta. /monitoring/port-states consulta o cache em uma leitura consistente; taxas unitárias e não ambíguas com estado fresco expiram junto da observação. O frontend desenha pulsos pelo sentido RX/TX documentado, trata ponta passiva como não monitorada e respeita preferências de movimento. Nenhuma inferência de ruptura ou tráfego a partir de ocupação, disponibilidade do host ou potência. [Contrato](trafego-cordoes-rack.md).

### Resolução de módulos em Windows e Linux

Arquivos de componente (.tsx) e lógica (.ts) não podem compartilhar o
mesmo nome-base ignorando caixa. Imports sem extensão podem resolver o
arquivo de lógica em vez do componente em sistemas case-insensitive.
Os modelos de timeline, topologia, inspetor, matriz PON, fluxo e tela
dividida usam o sufixo `Model`. O verificador de nomes roda antes do
TypeScript no build, inclusive em Linux, e o TypeScript exige grafia
consistente. Os contratos de API e banco permanecem inalterados.

### Duas posições no DIO e alcance dos módulos

O cordão duplex de uma interface ativa termina em duas posições ópticas
distintas da mesma face do DIO/ODF, identificadas como TX e RX. A segunda
posição é uma reserva física da mesma ligação; não representa uma
segunda interface ativa nem cria evidência de serviço ou potência.
A face traseira mantém continuidade independente para cada fibra.
O catálogo distingue alcance nominal documentado de orçamento óptico,
compatibilidade, FEC e potência medida. Os perfis existentes são
preservados; nenhuma medição ou conexão existente é inventada.

[Contrato duplex](duplex-dio.md) · [Alcance nominal](alcance-modulos-opticos.md).

O editor do rack pré-seleciona o cordão switch–DIO/ODF quando há um único
modelo compatível com os conectores cadastrados, e o RX duplex quando há
uma única posição elegível. Nenhuma escrita é disparada pela sugestão;
a confirmação e as validações transacionais existentes são preservadas.

### Painel de referência com encaixes calibrados

O S6730-H24X6C usa centros de porta medidos na imagem frontal local de
1200 × 112 pixels (ímpares em cima, pares embaixo). A sobreposição acompanha
o mesmo ajuste proporcional da imagem em 2D e 3D. Módulo ilustrado por
perfil ou part number registrado na porta, não inferido da ligação ou
telemetria. Foto própria, referência ausente e rótulo duplicado não usam
a calibração. Sem mudança de topologia, API ou banco.

### Bandeja de fusões do DIO/ODF

O editor usa a mesma transação e revisão das caixas de emenda. Para DIO/ODF,
a ação é limitada à fusão de duas fibras de cabos distintos, com pontas
locais virtuais para representar a emenda. Cada cabo deve declarar a
extremidade no painel correto. Uma fibra já terminada em uma porta física
permanece visível para consulta, mas não entra em uma fusão direta adicional.
Remover uma fusão neste editor não remove cordões, adaptadores ou terminações
existentes. O fluxo do pigtail continua no Painel do DIO. Sem migração.

### Leitura do diagrama após a gravação

O editor espera uma consulta de inventário iniciada depois da confirmação
da API, sem reaproveitar respostas que já estavam em trânsito. Confere
as fusões pelos IDs das duas fibras antes de substituir o rascunho.
Falha de leitura ou inventário atrasado mantém a prévia e oferece nova
consulta sem repetir a escrita. A folha técnica do POP projeta fusões
na bandeja do DIO diretamente entre as pontas dos cabos, usando somente
as arestas persistidas e os seus terminais virtuais correspondentes.

### Identidade de múltiplos racks no NetBox

O planejador preserva o vínculo pelo ID remoto. Um rack já vinculado a outro
ID não é candidato por nome; um novo rack pode ter o mesmo nome em sala
diferente. A adoção por nome/código só ocorre com uma correspondência local
livre e exclusiva no POP; ambiguidades permanecem na prévia. Racks não
dependem da presença de equipamentos para compor a importação. A interface
lista toda a coleção do POP, mas renderiza apenas o rack selecionado.

### Referências visuais de servidores, energia e transporte

`extendedEquipmentPanels.ts` amplia o catálogo auxiliar com aliases exatos.
`EquipmentPhoto` continua priorizando foto cadastrada; em seguida usa a
foto comunitária local, quando houver, ou a ilustração original. Os WebP
Dell R440/R540 vêm da edição CC0 da NetBox Community, com hashes em
[auxiliary-front-images.json](third-party/auxiliary-front-images.json).
Uma referência de família não transmite a foto de outra unidade.
Aliases não reclassificam equipamento nem registram portas, dimensões,
baias, placas, módulos ou telemetria. O modelo ambíguo Positivo/A10
permanece sem correspondência até identificação na fonte.

### Visão geral e inspeção de racks do POP

A grade e a elevação usam a mesma resolução de montagens importadas e
locais por ID. A ocupação usa a união dos intervalos em U já registrados,
sem contar duas vezes intervalos coincidentes nas faces; não inclui 0U,
posições inválidas nem equipamentos sem posição. A miniatura mostra a frente.
O foco usa os IDs das portas e ligações persistidas, inclusive as duas
posições de um duplex. A lupa navega para outra montagem inequívoca no mesmo
POP, preservando porta, face e ligação selecionadas sem simular um trajeto
entre gabinetes. A imagem da lupa é independente da grade de portas e não
transforma conectores desenhados em portas cadastradas.

### Mídia externa de módulos de cobre

A migração 058 só acrescenta referências no catálogo. A porta SFP/SFP+
preserva o tipo documental e a identidade, mas o descritor efetivo de uma
porta óptica com perfil RJ45 explícito é Ethernet, com taxas conhecidas.
A API recalcula mídia, ocupação e categoria sob o bloqueio de topologia;
transições de/para cobre em portas ocupadas exigem remoção prévia do vínculo.
A conexão continua no registro de cabeamento do rack, não no orçamento
óptico nem em uma fibra ou posição adicional. Selecionar o módulo não
muda os campos de telemetria ou a configuração dos equipamentos.

### Preparação de DIO e foto em racks sincronizados

A lupa e o cabeamento encaminham para **Portas** com o ID do DIO selecionado, independentemente do rack. A capacidade do modelo/vínculo explícito prevalece; um número inequívoco marcado como FO ou fibras no nome do modelo é apenas sugestão. A rota local de preparação mantém o bloqueio de topologia e usa a mesma transação para completar os pares. Uma porta óptica sem direção só adota frente/traseira quando o rótulo numerado declara a face e a porta não está ocupada na topologia; portas ambíguas ou em conflito abortam a operação. Portas Ethernet de equipamentos mistos não são transformadas em fibras. Nenhum dado é escrito no NetBox.

A foto local pode ser compartilhada em leitura entre um modelo já vinculado sem foto e a única foto disponível da mesma identidade completa. Se uma das categorias for genérica, uma única foto com fabricante/modelo exatos pode ser usada sem reclassificar o item; referências apenas de família não participam desse cruzamento. Não se copiam imagens nem se altera o vínculo do ativo. Identidades diferentes ou ambíguas não escolhem foto por semelhança. Não há mudança de schema.

### Inspeção do rack, percurso documentado e diagnóstico

Os componentes do rack compartilham a descrição das terminações e consultam as posições já montadas. Um duplex continua sendo uma ligação com uma reserva física de RX, não duas arestas ópticas: o diagrama do rack desenha ambas as vias, mas o rastreador só usa a continuidade topológica gravada. A posição do gabinete não substitui a face lógica da terminação óptica.

O esquema local reaproveita os nós e as arestas do editor de CTO/CEO. A visualização do caminho parte da seleção local e não usa o rascunho não salvo para inferir continuidade operacional. A navegação da fibra reaproveita o diagrama do cabo e o índice do inventário. O MapLibre mantém as cores de capacidade e dá destaque com contorno; nomes de clientes permanecem na interface autorizada, fora das feições geográficas do rastreio.

A busca manual por OTDR para no primeiro trecho que contém a distância física acumulada, ou bloqueia a projeção em uma bifurcação, falta de metragem ou quebra de continuidade do cadastro. O cálculo GPON usa a propagação existente e informa os parâmetros de referência; a leitura RX vem da rota de detalhe da porta já autorizada, sem gravações e sem confundir estimativa com medição. Não há novas APIs nem migrações.
