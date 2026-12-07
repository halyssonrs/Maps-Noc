# Roadmap do SOUL Maps NOC

Cada etapa começa com autorização explícita. Ao concluí-la, registrar decisões, executar os testes, apresentar resultados e pendências e aguardar autorização para avançar.

| Etapa | Escopo | Critério de conclusão |
| --- | --- | --- |
| 1. Arquitetura e dados | Arquitetura, diretórios, PostgreSQL/PostGIS, Redis, migração inicial, dados fictícios e regras do projeto. | Compose validado, testes de banco e cache executados e resultados apresentados. |
| 2. Inventário e mapa | API FastAPI versionada e interface React, TypeScript, Tailwind CSS e MapLibre GL JS. Consultas por área, camadas de rede e detalhes de ativos e ligações. | Navegar e consultar o inventário fictício no mapa. Testar contratos da API e o fluxo de visualização. |
| 3. Telemetria | Adaptadores independentes de Zabbix e RADIUS, normalização, deduplicação e distribuição por WebSocket. Começar com simuladores. | Validar ingestão, atraso, reenvio, reconexão e comportamento quando uma fonte fica indisponível. |
| 4. Impacto e diagnóstico | Rastreamento óptico, dependências de backbone, correlação de incidentes e painel NOC. | Demonstrar estimativa de impacto por PON, cabo e infraestrutura redundante em cenários sintéticos. |
| 5. Preparação operacional | Autenticação, autorização, auditoria, observabilidade, backup, restauração e testes de carga com mais de 10.000 serviços simulados. | Validar recuperação e metas de desempenho acordadas. Qualquer piloto com fontes reais terá autorização própria e acesso somente leitura. |

## Entrega do módulo de mapas

O módulo inclui navegação, pesquisa, camadas, marcadores, agrupamento, desenho, medição e importação. A interface usa o inventário PostgreSQL/PostGIS quando a API está disponível e oferece um cenário local de navegação para demonstração.

O build de produção e os oito testes da suíte passaram no Chromium com cartografia externa habilitada. A suíte verificou a atribuição do OpenStreetMap e a troca para o esquema local quando a base pública falhou. O contrato de busca Photon foi exercitado com resposta simulada.

### Bases cartográficas

O seletor oferece Liberty, Bright, Positron, Dark e Fiord via OpenFreeMap, sem chave de API. A troca reinstala as camadas NOC e preserva dados, traçados, filtros e câmera; o controle funciona com teclado e há fallback esquemático quando uma base falha. A suíte de mapas passou 13/13 no Chromium com cartografia externa habilitada; em execução offline, os quatro testes que dependem do OpenFreeMap são ignorados e os nove demais passam.

## Entrega do inventário georreferenciado

O perfil `inventory` integra FastAPI, PostgreSQL/PostGIS e o mapa. A migração 002 acrescenta cadastro, documentação, relacionamentos, ocupação de CTO e rastreamento óptico de inventário. A correlação de alarmes e a estimativa operacional de impacto continuam em etapas posteriores.

Passaram o build do frontend, os quatro testes da API, os nove testes no navegador e a regressão SQL da etapa 1 sobre o esquema atualizado. A validação integrada usou PostgreSQL/PostGIS via PGlite. A configuração do Compose foi validada e a execução dos contêineres segue pendente por indisponibilidade do Docker Engine local.

### Melhoria no cadastro técnico

A migração 003 adiciona catálogos reutilizáveis, configuração de portas, lançamento de cabo no mapa, agrupamento por tubo, reserva técnica e fichas com ocupação. O cadastro manual segue disponível para itens sem modelo.

Passaram os cinco testes da API, os dez testes no navegador, a regressão SQL e a validação do Compose. A API foi exercitada com PostgreSQL/PostGIS via PGlite, incluindo a preservação de cabos anteriores à migração.

### Fase 1+2 — visão editável e criação no mapa

A etapa transforma a visão do inventário em edição direta no mapa e adiciona a ficha de porta óptica. A Fase 1 libera cadastro e edição de equipamentos, cabos, clientes e portas, com fichas técnicas, ocupação e histórico. A Fase 2 oferece ferramentas de registro no mapa para OLT, ONU, DIO e switch, além da leitura de portas com métricas do Zabbix e versionamento por `revision`.

A validação atual inclui o build de produção do frontend e a suíte completa da API (33 passando) em PostgreSQL 18.6 com PostGIS 3.6.4 em banco descartável, incluindo a migração 009 e o teste de atualização/histórico. A migração também foi validada sintaticamente com `pglast`. Nenhum equipamento de produção foi alterado.

## Integração Zabbix

A migração 004 e o coletor Zabbix acrescentam hosts, grupos, itens, problemas, mapeamento por fabricante e atualização de disponibilidade no mapa. O perfil local começa com dados fictícios. A distribuição por WebSocket e o adaptador RADIUS continuam no escopo posterior da etapa de telemetria.

Passaram a compilação, nove testes da API e do coletor, onze testes no navegador e a regressão SQL. A validação usou a API Zabbix simulada e PostgreSQL/PostGIS via PGlite. A configuração do Compose foi validada. A execução em contêiner e a conexão a um Zabbix real seguem pendentes.

## Validação da etapa 1

- Configuração do Compose validada, incluindo rede interna, montagens e arquivo de segredo local.
- Migração, dados fictícios e suíte SQL passaram com PostgreSQL 19 e PostGIS 3.7 em memória via PGlite.
- O teste integrado com PostgreSQL 17, PostGIS 3.5 e Redis permanece pendente. O Docker Engine local estava indisponível.

## Integração RADIUS Accounting

O painel RADIUS da etapa 3 consulta sessões PPPoE ativas e o histórico por assinante, com adaptadores PostgreSQL, MySQL/MariaDB e REST e demonstração fictícia. Atraso de Accounting e ausência de sessão têm representação própria. O transporte de telemetria por WebSocket permanece pendente.

Passaram os 15 testes de backend, incluindo seis casos de Accounting, a regressão SQL e uma consulta pelo driver PostgreSQL a uma radacct sintética em PGlite. O build e a configuração do Compose passaram. O teste do painel no Chromium cobriu sessão ativa, encerramento, busca sem resultado e falha da fonte. MySQL/MariaDB e REST foram exercitados com contratos simulados. A homologação com os servidores e APIs do provedor segue pendente.

## Correlação FTTH, Zabbix e RADIUS

A migração 005 e o painel de correlação vinculam cliente, serviço PPPoE, identificação da ONU, posição PON, CTO, coordenadas e host Zabbix. O operador pode revisar um vínculo por vez ou revisar um lote JSON antes de confirmá-lo. O Accounting é consultado pelo login para conferência.

Passaram 18 testes de backend, 11 testes no Chromium, o build, a regressão SQL e a validação do Compose. A API e a migração foram testadas sobre inventário fictício no PostgreSQL/PostGIS via PGlite. Os testes de cartografia externa ficaram fora desta rodada. A execução com Docker Engine e a homologação com fontes reais permanecem pendentes.

## Preparação para implantação Linux

A entrega inclui migração 006, contas e perfis, HTTPS, auditoria, proteção de dados, monitoramento e scripts de backup cifrado e recuperação. [Manual de implantação](docs/implantacao-linux.md)

Passaram 20 testes de backend com PostgreSQL/PostGIS via PGlite, a regressão SQL, os testes de permissões da função de banco, o teste Chromium de autenticação e o build de produção. A configuração do Compose, as regras Prometheus e os scripts Linux passaram nas validações estáticas. A execução local com Caddy confirmou TLS com CA privada, redirecionamento, rotas protegidas, login e auditoria. Permanecem pendentes o ensaio completo no Docker Engine Linux, a restauração a partir de um dump de contêiner, a homologação com as fontes reais e os testes de carga.

## Painel NOC por WebSocket

A migração 007 acrescenta cidade aos POPs e mapeamento de tráfego por enlace. O painel atualiza indicadores PPPoE e ópticos, alarmes Zabbix, utilização do backbone e cores do mapa. Cidade, POP, OLT e PON recortam a visualização. O WebSocket revalida origem e sessão em produção e recupera a leitura após reconexão.

Foram validados 23 testes de backend, integração do painel e reconexão no Chromium, regressões do mapa e dos módulos integrados, build de produção, SQL e configuração do Compose e Caddy. A validação usou PostgreSQL/PostGIS via PGlite e dados fictícios. Permanecem pendentes a execução do perfil em um Docker Engine Linux, a homologação com fontes reais e a medição de carga.

## Sandbox de orçamento óptico FTTH

O simulador usa um cenário fictício ou uma cópia do caminho cadastrado para estimar distância, perdas e margem de recepção downstream. Há parâmetros por componente, suporte a divisões balanceadas e desbalanceadas e comparação com leituras RX em dBm do Zabbix. [Guia de uso](README.md#sandbox-óptico-ftth)

Passaram 25 testes de backend, o recálculo no Chromium, a regressão SQL, o build e a validação do Compose. A comparação foi validada com telemetria fictícia de um host de OLT. A calibração com medições de campo permanece pendente.

## Motor de correlação de eventos

O painel NOC apresenta hipóteses sobre OLTs, PONs, CTOs, sessões PPPoE, uplinks e níveis ópticos, com horário e confiança. A configuração de itens específicos e os critérios de evidência estão no [guia de diagnóstico](README.md#diagnóstico-por-correlação-de-eventos).

Passaram 28 testes de backend, os testes de evidências, filtros e reconexão no Chromium, a regressão SQL, o build e a validação do Compose. A validação usou fontes fictícias. A homologação de chaves e limites com os equipamentos monitorados permanece pendente.

## Evolução do editor GIS FTTH

| Subetapa | Escopo |
| --- | --- |
| GIS 1. Projetos e cadastro no mapa | Projetos por cidade, região e POP, vínculo de elementos, barra de cadastro, recorte do mapa, histórico e persistência. |
| GIS 2. Edição de rede | Reposicionamento por arraste, editor visual de cabos e tubos, identificação por cores e diagrama de fusões. Integração com catálogo, ocupação e rastreamento existentes. |
| GIS 3. Intercâmbio geográfico | Importação e exportação KML, KMZ e GeoJSON, com validação de conteúdo e opção de persistência no projeto. |

A GIS 1 passou em 29 testes de backend, três testes no Chromium, regressão SQL, build e validação do Compose. A migração foi aplicada sobre o inventário anterior em PostgreSQL/PostGIS via PGlite. Os testes usaram dados fictícios. A execução da migração na VM Linux e as subetapas GIS 2 e GIS 3 permanecem pendentes.

## Editor de infraestrutura FTTH — Módulo 1

O Módulo 1 entrega o ambiente interno de POP com visão de racks, cadastro de equipamentos, portas PON/ópticas/Ethernet, ligações com fibra, emenda/divisão e patch cord e rastreamento até a ONU. O escopo inclui racks, OLTs, switches, roteadores Huawei NE8000, DIOs, servidores, patch cords, módulos ópticos, splitters, CTOs e ONUs, com fabricante, modelo, série, capacidade, posições em rack e suporte em rack/poste/CTO.

| Entregável | Estado |
| --- | --- |
| Cadastro de POP diretamente no mapa e abrir o workspace por clique | Implementado |
| Equipamentos, racks, suportes, slots e capacidade | Implementado |
| Portas PON, ópticas e Ethernet com validação de tipo | Implementado |
| Ligações fibra/emenda/divisão/patch e rastreamento | Implementado |
| Migrações 010/011 e `inventory-upgrade.sql` | Implementado |
| Testes de API, build e documentação | Implementado |
| Smoke test visual em navegador | Pendente no ambiente: dependências system do Chromium ausentes |

A validação usou PostgreSQL 18.6 + PostGIS 3.6.4, o banco de teste descartável e a demo `POP-FTTH`. A suíte de API passou em 40/40; o build de TypeScript/Vite passou. A próxima etapa é o smoke test visual e a documentação do fluxo de homologação em Linux.

## Editor de infraestrutura FTTH — Módulo 2 (infraestrutura externa)

O Módulo 2 entrega a barra **Cadastro no mapa** para postes, CTOs, caixas de emenda, splitters, cabos ópticos, reservas técnicas e clientes, com pré-preenchimento do suporte ao clicar em um poste e as regras aéreas no frontend e no backend.

| Entregável | Estado |
| --- | --- |
| Barra de cadastro externo no mapa (7 ferramentas) | Implementado |
| CTO e caixa de emenda exigem poste; splitter aceita poste/CTO | Implementado |
| Clique em poste pré-preenche o suporte no formulário | Implementado |
| Exclusão de poste bloqueada com equipamentos/cabos (`409`) | Implementado |
| Migração 012 e gatilho `asset_aerial_support_bi` | Implementado |
| Testes 40/40, build e documentação | Implementado |
| Smoke test visual em navegador | Pendente no ambiente: dependências system do Chromium ausentes |

A migração 012 adiciona o gatilho de validação de suporte aéreo e é aplicada pelo perfil de instalação. A validação usou o banco de teste descartável e a demo `POP-FTTH`; a suíte passou em 40/40 e o build passou. O smoke test visual permanece pendente por dependências system do Chromium no ambiente.

## Módulos 4 e 5 · Fusões e interface GIS

- Módulo 4 entregue com seleção gráfica de portas, fibras por tubo e ocupação, identificação por cor e número, prévia e gravação de conexões pela API existente. O rastreamento da PON até a ONU permanece integrado.
- Módulo 5 entregue com ferramentas laterais, cadastro por clique, encaixe em postes, edição de localização, fichas, filtros de POP/OLT/PON pelo inventário e seletor de bases existente.

Passaram 40 testes de backend, seis testes Chromium de inventário e editor e nove regressões Chromium de mapa com fontes locais ou simuladas. Também passaram a regressão SQL, o build e a validação do Compose. A rodada usou dados fictícios com PostgreSQL/PostGIS via PGlite. A validação com provedores cartográficos ao vivo e a implantação da migração 013 na VM permanecem pendentes.

## Biblioteca central de equipamentos e cabos

A migração 014 amplia o catálogo existente com códigos únicos, imagem, dimensões, pesquisa e seleção em todos os POPs. As portas e fibras são geradas por unidade. A identificação, o serial, o IP de gerenciamento e as conexões permanecem no inventário físico. [Guia da biblioteca](README.md#biblioteca-central-de-modelos)

Passaram 41 testes de backend, dois testes Chromium de inventário, a regressão SQL, o build e a validação do Compose. A migração foi exercitada sobre o inventário anterior com PostgreSQL/PostGIS em PGlite e dados fictícios. A aplicação na VM Linux permanece pendente.

## Módulo 3 · Cabos ópticos

A migração 015 amplia o lançamento pelo mapa com origem e destino, metragem medida, dados de fabricação, tubos e paleta de catálogo. As terminações são conciliadas com as portas das fibras no editor de fusões. A ficha distingue traçado, metragem medida e reserva. [Guia de cabos](README.md#módulo-3--cabos-ópticos)

Passaram 43 testes de backend, três testes no Chromium, a regressão SQL, o build e a validação do Compose. Os testes usaram PostgreSQL/PostGIS via PGlite e dados fictícios. A aplicação da migração na VM Linux permanece pendente.

O script de atualização do inventário teve os fechamentos condicionais das migrações 010 e 011 corrigidos. O `psql` 17 reproduziu o erro anterior e confirmou a aplicação das versões até 015 e a reexecução em instalações descartáveis com e sem demonstração e em uma atualização a partir da versão 009. A validação usou PostgreSQL/PostGIS via PGlite. As configurações Compose de desenvolvimento e produção passaram. [Execução das migrações](docs/arquitetura.md#execução-das-migrações-de-inventário)

## Ajustes de interface do POP e do mapa

O cadastro de equipamento ganhou janela arrastável com rolagem interna e ações visíveis em telas baixas. O mapa reserva espaço para as ferramentas, a base cartográfica e o painel de camadas no celular. A cobertura automatizada verifica as dimensões da janela, o arraste, a navegação por teclado e a separação entre menus e mapa. [Decisões de interface](docs/arquitetura.md#janela-de-equipamento-e-área-cartográfica)

## Catálogo óptico e fusões entre cabos

A migração 016 amplia a biblioteca global com formação de 1 a 144 fibras, tipo óptico, atenuação por comprimento de onda e identificação de fibra e tubo. A ficha exibe ocupação, reserva e manutenção. O editor usa as terminações existentes para registrar fusões entre cabos com padrões diferentes e preserva o rastreamento óptico. [Decisões do catálogo óptico](docs/arquitetura.md#catálogo-óptico-estado-de-fibra-e-fusões)

Passaram 44 testes de API, cinco testes de frontend com Playwright, o build e a validação das configurações Compose. O `psql` 17 executou a atualização 015 → 016 e a reexecução em PostgreSQL/PostGIS via PGlite, com e sem dados fictícios. A aplicação da migração na VM permanece pendente.

## Importação assistida de KML/KMZ

O assistente importa KML e KMZ de GeoGrid Maps (ou QGIS/Google Earth) para POP, poste, CTO e cabo, preservando o que está no arquivo e sem criar topologia óptica. A migração 018 adiciona `noc.import_batch` (manifesto, status, resumo e relatório) e `noc.import_record` (ledger dos registros criados). O preview escreve nada; o commit é transacional; o undo apaga apenas o ledger do lote, em ordem inversa e bloqueando dependentes.

| Entregável | Estado |
| --- | --- |
| Leitura de KML/KMZ com recusa de `DOCTYPE`/`ENTITY` e SHA-256 | Implementado |
| Classificação automática e leitura de `ExtendedData` | Implementado |
| Mapeamento por tipo, com sugestão e override | Implementado |
| Duplicidade por código e por geometria do mesmo tipo | Implementado |
| Validação de geometria, capacidade e dependências | Implementado |
| Referências intra-lote e commit em ordem site → poste → CTO → cabo | Implementado |
| Preview sem escrita e relatório por feição | Implementado |
| Commit transacional com ledger | Implementado |
| Undo por lote, sem sobrescrever registros existentes | Implementado |
| Teste automatizado com PostgreSQL/PostGIS real | Implementado (`tests/test_kml_import.py`) |
| Exportação KML/KMZ/GeoJSON e atualização de registro existente | Fora do escopo desta rodada |

A política de lote misto é: feições válidas são importadas e as rejeitadas ficam no relatório com motivo; o commit retorna `201` com `summary.imported` e `summary.rejected`. O undo remove apenas os registros do lote e marca `partially_undone` quando algum item tem dependente ativo. A importação não cria `optical_edge`, `optical_edge_layers`, `optical_ports` nem fibras, e um CTO sobre um POP na mesma coordenada não é tratado como duplicado.

Validação: **57/57** testes de API em PostgreSQL 18.6 + PostGIS 3.6.4 com migrações 001–018 e a demonstração completa, incluindo 7 testes de KML/KMZ (preview sem escrita, commit/undo 4/4, reimport duplicado, duplicidade por geometria, referência faltante, geometria inválida e KMZ). A aplicação da migração 018 na VM Linux e a integração com um GeoGrid real permanecem pendentes; os testes usam dados fictícios.
