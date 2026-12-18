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

## Integração NetBox

A migração 020 e o adaptador NetBox acrescentam leitura de sites, racks, fabricantes, modelos, equipamentos, interfaces, IPs, prefixos, VLANs e conexões, uma tabela de prévia com plano, contadores, escopo e token de confirmação, e aplicação transacional com vínculos locais. O painel permite escolher POPs e conteúdos, analisar, filtrar, paginar, confirmar e aplicar, além de consultar os registros já vinculados.

Passaram o build do frontend, o teste de montagem das rotas no app completo e 32 testes de API (37 ignorados por dependência de banco), incluindo prévia, aplicação com ids locais resolvidos, token errado sem escrita e prévia já aplicada. A validação usou servidor NetBox simulado e conexão simulada. A aplicação em PostgreSQL real e a leitura do NetBox 4.3.4 em `https://10.167.59.30/` seguem pendentes por falta de CA e token de leitura no ambiente.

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

## Migração GeoGrid Maps

O inventário recebe lotes KML/KMZ com detecção de tipo, mapeamento configurável de campos, validação das dependências, prévia cartográfica e relatório. A migração 018 registra a origem dos dados, dá suporte a extremidades do cabo em POPs e permite desfazer lotes intactos. [Guia de migração](README.md#migrar-inventário-do-geogrid-maps)

Passaram 52 testes de API, o cenário de migração no navegador, três cenários de inventário, o build e a validação do Compose. O `psql` 17 validou a atualização 017 → 018 e a reexecução em PostgreSQL/PostGIS via PGlite com dados fictícios. A aplicação na VM e a validação com exportações reais do GeoGrid permanecem pendentes.

## Editor visual de fusões em CTOs e caixas

A migração 019 acrescenta perfis de splitter e posições de diagrama. O editor de tela cheia trabalha com fibras, portas e conexões existentes e dá acesso ao rastreamento e ao orçamento óptico por saída. [Guia do editor](README.md#editor-visual-de-fusões-ópticas)

Passaram 54 testes de API, sete testes de navegador, o build e a validação do Compose. O `psql` 17 validou a atualização 018 → 019 e sua reexecução com PostgreSQL/PostGIS via PGlite e dados fictícios. A aplicação na VM permanece pendente.

### Preparação conjunta em VM Linux

O setup de produção inicializa a configuração local sem substituir valores existentes, monta os segredos de cada integração separadamente e permite verificar Zabbix e NetBox nos contêineres antes de subir a pilha. O checklist do primeiro POP e do grupo piloto está no [guia da VM](docs/piloto-zabbix-netbox.md). A validação contra as fontes reais exige conectividade HTTPS e credenciais de leitura na VM de destino.

### Cadastro de usuários no painel

A migração 021 habilita cadastro e listagem web para administradores. A criação aceita os perfis administrador e somente leitura, valida a sessão administrativa também no banco e registra auditoria sem credenciais. O CLI é mantido para a primeira conta administrativa e manutenção das contas existentes.

A migração 022 limita a três as contas com perfil administrador. O painel mostra vagas ocupadas, reserva o perfil para vagas livres e mantém o cadastro de leitores disponível. A regra também vale no CLI e no PostgreSQL.

### Operação sem demonstração automática

Instalações novas partem sem inventário ou telemetria fictícios. Os exemplos de interface ficam restritos ao desenvolvimento explícito e os dados de testes continuam separados. Para volumes existentes há uma auditoria somente leitura dos candidatos, sem exclusão automática.

### Códigos de catálogo reutilizáveis

A migração 023 acrescenta códigos padrão globais por tipo e reaproveita os códigos explícitos dos modelos existentes. O cadastro, a listagem e a exportação distinguem o código herdado do identificador físico, sem mudar vínculos nem preencher códigos fictícios. [Como configurar](README.md#códigos-de-catálogo-por-tipo-ou-modelo)

Passaram 95 testes da API em PostgreSQL 17/PostGIS 3.5 descartável, seis cenários no Chromium, a compilação TypeScript/Vite e a validação do Compose. A atualização 022 → 023 e sua reexecução foram verificadas, sem modificar os ativos preexistentes. A migração na VM operacional permanece pendente.

O assistente de migração distingue o identificador físico do código de catálogo. A prévia aceita `01` como suporte quando esse é o identificador do poste real e não utiliza coincidência de catálogo para vincular uma CTO.

### Identificador automático de poste

A migração 024 acrescenta uma sequência para gerar códigos individuais ao salvar postes sem código manual. O catálogo, os postes existentes e os identificadores recebidos em importações permanecem inalterados. [Como cadastrar](README.md#identificador-automático-de-poste)

Passaram 99 testes da API em PostgreSQL 17/PostGIS 3.5 descartável, seis testes no Chromium, o build e a validação do Compose. A atualização 023 → 024 foi reexecutada sem mudar ativos existentes. A VM operacional ainda não foi atualizada.

### Importação de CTOs pendentes de poste

A migração 025 permite salvar pontos de CTO sem referência de poste, quando solicitado na prévia. Pontos pendentes ficam separados da topologia, aparecem no mapa e podem ser vinculados posteriormente a um poste ativo. Reimportações ignoram itens já cadastrados ou pendentes. [Fluxo de migração](README.md#ctos-pendentes-de-poste)

Passaram 100 testes da API, a verificação do fluxo com o papel da API no PostgreSQL/PostGIS descartável, cinco testes no Chromium, a compilação de produção e a validação do Compose. A migração 024 → 025 foi reexecutada sem alterar ativos existentes. A implantação na VM operacional ainda não foi feita.

### Catálogo inicial FTTx e cadastro rápido

A migração 026 acrescenta códigos para tipos sem cadastro, perfis de cabo por família e contagem de fibras, e identificadores automáticos para POPs, CTOs, ONUs, OLTs e switches. Não adiciona itens físicos, não preenche especificações desconhecidas e não substitui códigos ou modelos existentes. [Como usar](README.md#catálogo-inicial-fttx-e-cadastro-rápido)

Passaram 102 testes de API em PostgreSQL/PostGIS descartável, oito testes no Chromium, o build de produção e a validação do Compose. A atualização 025 → 026 e sua reexecução preservaram os ativos e o código de catálogo previamente configurado. A VM operacional ainda não foi atualizada.

### Exclusão de inventário e permissões do banco

A migração 027 corrige a exclusão definitiva com o papel operacional da API sem conceder DELETE irrestrito. Inventário, mapa, equipamentos do POP e catálogo usam a confirmação com dependências; a lixeira mantém restauração e confirmação administrativa. [Fluxo de exclusão](README.md#arquivar-e-excluir-itens-do-inventário)

Passaram 104 testes de API em PostgreSQL/PostGIS descartável, a repetição do fluxo com o papel `soul_api`, cinco testes no Chromium, o build e a validação do Compose. A atualização 026 → 027 foi reexecutada sem alterar os ativos existentes. A VM operacional não foi atualizada.

### Diagrama interativo A/Z e rastreio por fibra

O mapa e a ficha de cabo abrem a seção de tubos recolhíveis, até 144 FO. A fibra selecionada mostra terminações, fusões registradas e atalho para a CTO ou caixa. O rastreio segue o grafo salvo nos dois sentidos, apresenta ramais e lacunas e realça as geometrias cadastradas. [Como usar](README.md#diagrama-interativo-do-cabo). A homologação na VM permanece pendente.

### Visão e fusão guiada na CTO ou caixa de emenda

A abertura pelo mapa mostra cabos por direção, tubos, portas, splitters e um resumo das fusões. A seleção guiada destaca as duas pontas e distingue rascunho, vínculo salvo e porta ocupada. A gravação continua no editor com as validações preexistentes. [Guia do editor](README.md#editor-visual-de-fusões-ópticas). A homologação na VM permanece pendente.

### Rastreio da fibra a partir da caixa ou do cabo

O operador escolhe ambos os sentidos ou recorta a navegação para montante/jusante. O mapa distingue o cabo inicial dos demais trechos e localiza a porta em que o registro termina sem continuidade. O recorte não altera dados nem atribui falha óptica. [Guia de rastreio](README.md#rastrear-fibra). A homologação na VM permanece pendente.

### Vincular pontas e editar o traçado de cabos pelo mapa

A ficha do cabo abre ações explícitas de vincular A/Z e editar. As caixas podem ser escolhidas diretamente no mapa. Vértices do traçado existente podem ser movidos, inseridos e removidos no rascunho. O salvamento preserva IDs de fibras e conexões. [Guia](README.md#vincular-e-editar-um-cabo-pelo-mapa). A homologação na VM permanece pendente.

### Esquema técnico da CTO e da caixa

O clique no mapa abre uma folha com fibras/portas, splitters e ligações salvas. Cabeamento vinculado sem emenda aparece sem linhas de ligação. O editor de fusões continua acessível sem perder o rascunho. [Guia](README.md#editor-visual-de-fusões-ópticas). A homologação na VM permanece pendente.

### Localizador de trecho provável — piloto de backend

A etapa 1 entrega o motor de evidências de PPPoE/Zabbix e candidatos por cabo ou fibra, com cenários automatizados para ramal coletivo, queda isolada, falha parcial e leituras vencidas. O motor pode retornar múltiplos candidatos ou dados insuficientes. Permanecem pendentes a projeção no Painel NOC/mapa, o estado persistente de incidente, o Telegram e a homologação com fontes reais. [Teste local](README.md#localizador-de-trecho-provável-piloto-de-backend).

### Trechos candidatos no painel e no mapa — etapa 2

O painel NOC lê as observações e os caminhos do inventário em lote, apresenta as evidências e sinaliza os cabos candidatos no mapa. A projeção é somente leitura; não grava incidentes nesta etapa.

### Histórico e avisos de incidentes — etapa 3

A migração 028 registra abertura, evolução e recuperação de um incidente por PON, com aviso em fila e deduplicação por evento. O worker é independente do navegador e o Telegram requer habilitação e destino explícitos. A homologação no ambiente real e a entrega em grupo real permanecem pendentes. [Operação](README.md#incidentes-e-avisos-no-telegram).

### Biblioteca de splitters FTTx

A migração 029 adiciona perfis PLC e FBT ao catálogo reutilizável. O cadastro de uma entrada cria portas e divisões pelo perfil; o de duas entradas preserva apenas a representação física, sem presumir fluxo óptico. [Fluxo do catálogo](README.md#catálogo-de-splitters-ópticos).

### Cores de cabos no mapa

A migração 030 habilita cores automáticas por capacidade e uma cor opcional por cabo, sem alterar as cores físicas nem as camadas operacionais. [Como configurar](README.md#cores-dos-cabos-no-mapa).

### Ícones da infraestrutura óptica

A migração 031 permite escolher a cor por CTO, caixa de emenda e ONU/ONT. O mapa usa símbolos distintos para cada equipamento sem alterar os indicadores operacionais. [Como editar](README.md#ícones-de-cto-caixa-de-emenda-e-onuont).

### Identificação visual dos equipamentos de rede

A migração 032 amplia a paleta para todo o cadastro de equipamentos e acrescenta formatos de OLT, switch e roteador. A alternativa manual também funciona para modelos não reconhecidos. [Como editar](README.md#ícones-dos-demais-equipamentos).

O marcador dos POPs agora tem formato de casa, distinto dos equipamentos que compartilham a camada.

### Elevação dos racks NetBox

A migração 033 traz altura, posição, face e profundidade para a elevação exibida no POP. A prévia separa conflitos de montagem da importação do equipamento. Homologação em um POP real depende de HTTPS confiável e token somente leitura.

A visão de POP também oferece rack 3D esquemático com controle de rotação para racks manuais e NetBox, sem substituir a leitura 2D. A confirmação de arquivamento distingue os bloqueios ativos e orienta onde resolver os vínculos sem apagar itens em cascata.

### Folha óptica de CTO, caixa de emenda e POP

As três vistas usam o mesmo desenho técnico, com linhas curvas e realce por ligação. O POP ganhou a aba Esquema óptico, que mostra cabos, DIOs, OLTs e demais equipamentos internos com as ligações cadastradas, sem inferir passagens. O editor de fusões e o rack mantêm suas abas próprias.

### Fotos de equipamentos nos POPs

A frente do rack e as fichas de equipamentos reutilizam a foto do catálogo, por vínculo explícito ou por correspondência única de tipo, fabricante e modelo. Não altera o NetBox e não inclui fotografias de terceiros. O cadastro das fotos do inventário real depende da lista de modelos e de imagens autorizadas.

### Painel de OLT e cordões ópticos

O Esquema óptico do POP mostra as portas registradas e permite abrir a conexão ao DIO/ODF por cordão de catálogo. Migração 034 adiciona o vínculo opcional ao modelo e 105 perfis genéricos; instalações e diagramas reais não são preenchidos automaticamente.

### Cabeamento interativo no rack

A vista Cabeamento reaproveita as montagens do rack e o catálogo de cordões. Desenha a prévia antes de confirmar ligações OLT → DIO/ODF, mostra os vínculos nas portas e compartilha o mesmo inventário com o Esquema óptico. Agora também registra uplinks ópticos ou Ethernet entre switches distintos, switch e OLT/roteador, e ópticos entre switch e DIO/ODF, com a migração 035. A PON continua reservada ao fluxo óptico OLT–DIO/ODF. O editor não inventa roteamento físico.

### Gabinete físico do rack inspirado no Packet Tracer

A vista padrão do rack usa uma moldura de gabinete com trilhos numerados, lateral, porta, áreas sem equipamentos e canaleta decorativa. Os cabos registrados passam sobre o painel da face exibida, sem inferir a posição dos conectores em fotos. Reutiliza a montagem do NetBox e o catálogo de fotos; não substitui a aba Cabeamento nem desenha conexões para outra face como se fossem locais.

### Abertura de tubos e fusão de fibras sem terminação remota

O diagrama do cabo abre diretamente o editor da ponta A/Z. Os tubos se expandem individualmente, o editor evita sobreposição de cabos posicionados automaticamente e permite seleção de terminais por clique. A fusão local aceita pontas remotas passivas cadastradas ainda sem terminação, sem inventar interfaces ativas. A sangria no meio de um traçado não é inferida; os segmentos devem ter as pontas documentadas.

### Recuperação de cabos sem fibras

O editor não deixa mais o botão Abrir cabo sem ação quando o traçado não tem fibras. A capacidade real é confirmada pelo usuário (ou pelo modelo já vinculado); os registros individuais são criados no mesmo cabo e o editor recarrega a revisão antes de conectar. Não há redimensionamento de cabos existentes nem inferência de fusões.

### Continuidade do DIO e terminação de cabos externos

Painel frontal/traseiro com pares numerados preserva os cordões existentes, habilita a terminação de múltiplas fibras de um cabo já documentado até uma caixa e permite rastreio pela continuidade interna. A confirmação do operador é exigida para associar as fibras e, quando aplicável, orientar o percurso.

### Localizações dos clientes e análise geográfica dos incidentes

Importação revisada em lote por login PPPoE (CSV/JSON), com revalidação e
auditoria, atualiza as posições de clientes existentes sem alterar topologia.
O painel compara ONUs afetadas e online, agrupa clientes por CTO, informa
distâncias geográficas e realça os grupos e traçados candidatos no mapa.
A posição dos clientes não determina o ponto de ruptura nem modifica as
regras de alerta. Não há migração. A homologação com exportação/Accounting
real, Zabbix e um POP operacional continua pendente.

Validação: 177 testes da API em PostgreSQL 17/PostGIS 3.5 descartável,
incluindo a regressão de incidentes/Telegram, dois testes do importador
reexecutados com o papel operacional `soul_api`, oito testes Chromium dos
fluxos de correlação, importação e painel NOC, build de produção e
configuração Compose base/produção. Dados de teste exclusivamente fictícios.

### Mapa operacional centrado nas CTOs

A consulta PPPoE continua alimentando a análise geográfica de falhas nos
bastidores. A camada de suspeitas contém apenas CTOs com impacto coletivo e
traçados candidatos; não projeta posições nem disponibilidade de assinantes.
A camada manual de clientes começa desligada e, se habilitada, mostra registros
neutros do inventário. A agregação por CTO, a comparação online e as regras de
diagnóstico/Telegram permanecem disponíveis, sem mudanças na API ou banco.

Validação: 15 testes Chromium em modo local/simulado (seis cenários externos
ou dependentes de API ignorados); três testes de localização reexecutados com
sucesso após o ajuste final. Build e Compose base/produção passaram. A suíte
API sem banco executou 114 testes, com 63 dependentes de banco ignorados.

### Fluxo de impacto por PON e notificação automática

A etapa 4 separa impacto de causa óptica com a migração 036. O worker reutiliza
os estados explicitamente mapeados de PON integral e parcial, conta clientes
distintos com sessões recentes, calcula contexto geográfico apenas em PONs
alarmadas e projeta CTOs confirmadas, mistas ou potencialmente afetadas.
A fila persistente envia abertura/recuperação sem exigir um cabo suspeito.
Sessão ausente ou coleta vencida não é convertida em offline ou recuperação.
O teste sintético cobre 7 de 12 offline, 4 online, 1 desconhecido, duplicidade
de serviço, PON indisponível com RADIUS indisponível e recuperação confirmada.
O [guia de configuração](docs/piloto-incidentes-pon.md) documenta os mapeamentos
e o adaptador de instalações, o piloto com fontes reais ainda é pendente.

### Padronização do intercâmbio KML/KMZ

O perfil **Padrão Maps NOC (automático)** reutiliza o importador, os códigos
de tipo e a cor por capacidade existentes. Detecta aliases comuns e rótulos
de quantidade de fibras, planeja identificadores únicos em namespace KMZ
sem consumir as sequências de cadastro manual e preserva nomes e referências
explícitas. A prévia mostra catálogo, capacidade, cor e pendências, com
confirmação e revalidação antes de gravar. Não cria vínculos por proximidade,
não importa tipos desconhecidos e mantém o modo manual anterior. Não exige
nova migração. [Guia](README.md#perfil-padrão-maps-noc-automático).

### Suporte automático de CTOs e CEOs no KMZ

O perfil automático passa a reconhecer caixas de emenda e planejar os postes
ausentes pela coordenada da caixa, reaproveitando apenas um suporte ativo
inequívoco no mesmo ponto. O suporte inferido recebe identificação de origem
e anotação de conferência. A prévia inclui os novos postes; caixas co-localizadas
compartilham um suporte. A migração 037 estende o desfazimento de lotes às CEOs.
A fila já existente oferece prévia e confirmação de resolução em lote de
CTOs pendentes, preservando registros e sem inventar fibras ou fusões.
[Guia](README.md#postes-automáticos-em-ctos-e-caixas-de-emenda).

### Sangria seletiva no meio do cabo

A migração 038 acrescenta a continuidade sem corte e o código do cabo
físico. O assistente divide um traçado em dois segmentos na posição da
caixa escolhida; protege ligações existentes, reserva e estados de fibras.
A seleção de fibras livres permite fazer fusões com o ramal pelo editor
existente. O rastreio percorre as duas metades e não soma perda por
passagem intacta. A prévia validada é obrigatória; a VM não é alterada
durante os testes. [Guia](README.md#sangria-seletiva-de-um-cabo-principal).

## Catálogo de chassi de OLT e ocupação de rack
- Migração 039: seleção por fabricante/modelo no POP e inventário, 38 perfis de altura nominal e validação de ocupação multi-U local e NetBox. [Uso](README.md#olt-por-fabricante-modelo-e-altura-em-rack).

## Elevações visuais de OLT
- Biblioteca local por fabricante/modelo para os 38 perfis da migração 039; vistas de rack, cadastro, catálogo e portas com fontes primárias consultáveis. Fotos próprias/autorizadas têm prioridade e podem ser substituídas no catálogo, sem migração adicional.

## Montagem de rack proporcional
- Elevação 2D/3D em escala nominal 19″ com trilhos, ocupação integral dos painéis, recorte visual não destrutivo de margens, escala responsiva e manutenção das conexões reais do cadastro. Sem migração.

## Elevações de switches e roteadores
- 45 referências físicas Huawei S6730/S6720 e MikroTik (24 imagens CC0 catalogadas e 21 desenhos locais), seleção de modelo e altura nominal, correspondência por fabricante/modelo no Rack/NetBox; sem alteração de schema e sem geração de portas.

## LEDs operacionais de interfaces no rack
- Indicadores por porta conectada: verde pulsante online, vermelho fixo offline e cinza sem leitura válida. Rack 2D/3D, editor de cabeamento, portas do POP e painel OLT.
- API local de leitura por POP, mapeamento PON existente ou chave exata de estado operacional IF-MIB; expiração e modo simulado explícitos. Sem migração adicional. Homologação com hosts/interfaces reais do Zabbix pendente.

## Módulos ópticos por porta
- Migração 040: catálogo de perfis GPON/XGS-PON e Ethernet óptico, vínculo opcional e histórico por interface; validação no banco e na API.
- Seleção e identificação no cabeamento do rack, painel OLT e ficha do POP. Compatibilidade real de módulos/placas e potências depende de conferência dos modelos de campo.

### Propagação de potência em cascata GPON

Estimativa downstream por fibra, PON e CTO/CEO, a partir do TX explicitamente cadastrado e da topologia salva. Suporta splitters desbalanceados em cascata, perda total de inserção opcional por saída e passagem sem corte. Sem nova migração; a propriedade opcional do perfil JSON preserva registros antigos. Nenhuma estimativa é tratada como telemetria. [Guia](README.md#propagação-gpon-em-cascata-engenharia-óptica).

## Correção de cadastro duplicado e edição no POP

A edição de identificação física no POP usa PATCH do cadastro existente, com seleção visual de modelo para OLT/switch/roteador sem vínculo de catálogo. O código, as portas e a montagem são preservados. O cadastro detecta código já ativo na interface, sugere edição quando aplicável e mantém a restrição única no banco. Sem nova migração.

## Portas físicas automáticas pelo modelo selecionado

83 perfis de referência (45 de rede e 38 OLTs), variantes e placas PON instaladas selecionáveis, DIO/ODF com continuidade por posição, portas expressas nos modelos de catálogo preservadas. Criação/edição explícita no POP e criação no inventário, com preenchimento transacional sem inventar módulos, portas de placas vazias ou ligações externas. Sem nova migração; verificar modelos e revisão em campo.

## Evolução do NOC — fase 1

Central de incidentes com histórico persistente, filtros e paginação por ID;
auditoria de topologia somente leitura e comparação GPON estimada/RX real
na mesma entrada de ONU. Preserva os estados desconhecidos, a segregação de
fontes e a privacidade do assinante. Sem nova migração. Validação em fontes
sintéticas; homologação operacional após integração autorizada.

## Evolução do NOC — fase 2

Painel Engenharia: simulação de corte por fibra ou segmento com diagrama
da árvore óptica da PON, planejamento de ampliação por capacidade
documentada e leitor local de eventos OTDR SOR 2.x com projeção estimada
A/Z. Camadas temporárias distintas de incidentes reais; nenhum cadastro,
reserva ou aviso operacional gerado. Sem nova migração. Leitura de arquivos
SOR reais e carga de inventários maiores requerem homologação adicional.

## Evolução do NOC — fase 3

Animação opt-in do backbone por utilização RX/TX com expiração automática,
mapa de calor por incidência observada em CTOs (7/30/90 dias), seletor
Satélite com fonte XYZ autorizada configurável e rotas de campo por link
de direções. Não altera permissões, não transmite assinantes nem acessa
fontes externas automaticamente. Sem nova migração; configurações reais
de Zabbix/RADIUS/cartografia precisam ser homologadas.

### Validação das três fases

- Fase 1: 271 testes da API em PostgreSQL 17/PostGIS descartável, 25
  verificações focadas com papel operacional, 18 testes de interface e build.
- Fase 2: 272 testes API, 22 testes de interface, build e configuração Compose.
- Fase 3: 278 testes API em banco descartável, 38 testes de interface
  no modo padrão e 5 com fonte raster simulada (incluindo carga/fallback).
  Build e Compose base/produção passaram. Testes que exigem cartografia
  pública ou serviços reais foram deixados fora da rodada.
  Nenhuma VM operacional, equipamento externo ou Telegram real foi alterado.

## Confiabilidade operacional — fase 1

Central de integrações com testes explícitos de leitura das três fontes e
lista paginada de vínculos pendentes. NetBox concilia unidades/portas por
identidade verificada, permite vinculação sem novo cadastro e rejeita
prévia vencida ou ambígua. Sem nova migração. Requer configurar credenciais
e HTTPS válidos no ambiente autorizado; nenhum servidor real foi testado.
[Guia](docs/central-integracoes.md).

Validação: 287 testes da API em PostgreSQL/PostGIS descartável, seis
testes de interface (incluindo celular, vínculo e rack), build e
configuração Compose base/produção com sobreposição opcional.

## Confiabilidade operacional — fase 2

Migração 041: histórico local de RX por ONU/PON e estados individuais,
regras para degradação recorrente e intermitência observada, comparação com
estimativa atual e camada de CTOs com evidência recente. Não exibe clientes,
não modifica equipamentos nem envia alarmes; dados simulados são separados.
O histórico requer coleta válida e acumula após a implantação. [Guia](docs/manutencao-preventiva.md).

Validação: 289 testes da API em PostgreSQL/PostGIS descartável, nove
testes de interface, build, configuração Compose e reaplicação da migração
041 verificadas em ambiente descartável.

## Confiabilidade operacional — fase 3

O mapa evita projetar clientes com camada oculta/abertura do NOC; o
Painel NOC permite consulta à saúde da API, banco e cache Zabbix. Scripts
base VM/Windows exigem commit revisado, backup e validações. Backup cifrado
agendável por adesão e ensaio isolado de recuperação, com correção das
permissões do código na imagem e política de reinício dos serviços.
[Guia de operação em escala](docs/operacao-em-escala.md). Não altera a VM,
não ativa serviços externos e não executa atualização automática.

### Validação final da rodada

- 295 testes da API em PostgreSQL 17/PostGIS descartável; os quatro
  testes de guardas de scripts também foram repetidos após a proteção
  contra sobreposições Compose não reconhecidas.
- 87 testes de interface em modo padrão aprovados, 43 ignorados por
  configuração externa/API real; build e quatro combinações Compose
  (base/produção, com e sem sondas opcionais) aprovados.
- A projeção sintética de 12.000 clientes e 2.500 ativos foi medida
  novamente em 100 rodadas: mediana de 3,061 ms projetando todos e
  0,877 ms omitindo a camada oculta. Não representa latência total.
- Ensaio descartável de backup cifrado e recuperação com pg_dump,
  age e pg_restore reais, transporte Docker simulado; contagens de
  inventário e esquema do teste preservadas. Windows nativo, Docker
  Engine e provedores reais ainda precisam de homologação.

- Cinco testes adicionais com fonte raster simulada passaram (um
  teste sem configuração foi ignorado nessa rodada).

## Configuração assistida do monitoramento

Assistente de vínculos por POP com identidade exata, revisão de templates,
unidades, chaves e amostras recentes, conferência de vínculos NetBox e
RADIUS Accounting opcional. A prévia exige confirmação administrativa e é
revalidada antes da gravação exclusivamente local; regras ópticas via OLT
podem ser exportadas para revisão, sem instalar configurações.
[Guia de uso](docs/assistente-monitoramento.md).
A homologação com as fontes reais permanece pendente; não há migração.

## Engenharia avançada de backbone

Simulação de conectividade física a partir das portas A/Z cadastradas,
anéis, enlaces paralelos e agregações LACP declaradas. A comparação antes
e depois distingue unidades já isoladas e impacto potencial nos POPs.
A análise de capacidade usa rotas, cargas e demandas explícitas por
sentido; cenários locais recuperáveis passam pela revalidação da topologia.
Sem migração ou alteração nos equipamentos. A homologação do roteamento
real e das cargas operacionais permanece pendente.
[Guia de uso](docs/engenharia-backbone.md).

## Engenharia óptica bidirecional

Migração 042: log de medições de campo auditável; cálculo sobre caminho
documentado de uma ONU, GPON (1490/1310 nm) e XGS-PON conjunto básico
(1577/1270 nm), sem somar potências de transmissores. Perdas por trecho,
splitters balanceados/desbalanceados, sangria e parâmetros explícitos
de recepção/TX. A estimativa separa referências de campo e diferenças
do cenário atual. O cálculo downstream existente permanece compatível.
A análise de medições reais e sua calibração permanecem pendentes.
[Guia de uso](docs/orcamento-bidirecional.md).

## Laboratório de incidentes PON

Reprodução local determinística, com três cenários sintéticos e comparação
esperado/observado. São reutilizados localização, agregação, decisão de
recuperação e texto de notificação do fluxo real, sem persistir eventos
ou contatar fontes e Telegram. A recuperação incompleta permanece em
espera. Sem migração. A homologação de uma PON real segue pendente.
[Guia de uso](docs/laboratorio-incidentes.md).

## Monitoramento óptico do backbone

Leitura local de DOM e FEC por interface e canal nas pontas A/Z;
mapeamento explícito e opcional de itens Zabbix, validade temporal
e limites de potência/temperatura identificados pela origem.
Sem inferência por classe de transceptor, soma de dBm ou cálculo de
taxa a partir de contagem isolada. Sem migração ou coleta sob demanda.
A confirmação dos itens e limites dos módulos reais é pendente.
[Guia de uso](docs/monitoramento-optico-backbone.md).

## Revisão incremental NetBox

Migração 043: referência remota e local separada por identidade
vinculada, registrada apenas por aplicação confirmada. A prévia
compara os valores anteriores e atuais e informa divergências,
ausência e recorte. Confirmação revalida leituras completas e o
estado local; conflitos bloqueiam a aplicação, sem excluir objetos
ou remover montagens. Registros legados não ganham histórico fictício.
Integração externa usa GET com TLS e token somente leitura.
A homologação com a instância NetBox do provedor segue pendente.
[Guia de uso](docs/revisao-netbox.md).

## Importação em massa de ONUs

Migração 044: lotes locais de revisão de relatórios CSV/TSV normalizados,
com quatro perfis de cabeçalho e mapeamento explícito de colunas.
O recorte por OLT/PON, serial, slot, ONU ID e caminho documentado
evita associações imprecisas. Pendências persistentes e reprocessamento;
aplicação transacional apenas de registros locais elegíveis, sem
duplicar ou alterar equipamentos e clientes. Nenhuma consulta à OLT.
A homologação com os relatórios reais de cada fabricante segue pendente.
[Guia de uso](docs/importacao-onus.md).

## Janelas de manutenção programada

Migração 045: agenda por POP, OLT, PON e enlace backbone, com motivo,
confirmação, cancelamento auditável e indicação separada no NOC/mapa.
O administrador autenticado pode reter novas aberturas Telegram de
incidentes dentro do escopo e intervalo planejados. O fluxo continua
monitorando; a recuperação de uma abertura já enviada é preservada e a abertura
retida só é liberada por evidência ativa nova após o término/cancelamento.
O comportamento em fontes e avisos reais precisa de homologação.
[Guia de uso](docs/manutencao-programada.md).

## Futuro — versionamento de projetos de rede

Adiado: cenários de planejamento separados do inventário operacional,
comparação de mudanças e aprovação antes de aplicar. Não implementado nesta etapa.

### Preparação do piloto Zabbix via VPN

Roteiro dedicado à instalação base, com configuração local preservada, pré-testes HTTPS sem token e de leitura autenticada, validação de migrações e ativação exclusiva do coletor. Verificação de uma coleta live nova, recusa de escopo obrigatório indisponível e preservação do cache. Sem migração nova; a VPN do provedor, a conectividade real e os itens/hosts de uma PON ainda precisam ser homologados na VM. [Guia](docs/zabbix-vpn.md).


## Importação de inventário NetBox (046–047)

A política posterior exige localização válida na origem para **todos os POPs
selecionados**: lote bloqueado sem ela, mesmo quando o POP já tem coordenadas
locais. Corrija o NetBox ou restrinja a seleção, e gere nova prévia. A migração
046 permanece compatível com registros legados sem geometria, sem excluir
ou deslocar ativos. Equipamentos auxiliares genéricos, modelos inequívocos,
portas adicionais reconciliadas e endereços de host continuam suportados.
[Guia](docs/revisao-netbox.md).

### Referências visuais do inventário NetBox

- Reutiliza painéis locais por identidade exata, inclusive aliases reconhecidos e papel genérico. Foto cadastrada única para o mesmo painel é reaproveitada; conflitos visuais mantêm referência ou esquema. O alias descritivo confirmado S6730-H24X6C 100GB utiliza o mesmo painel H24X6C, sem aproximar variantes. Apenas frontend, sem nova migração, alteração de portas, posições ou dados externos.

### Sincronização periódica NetBox (048)

Worker opt-in independente do navegador, intervalo de cinco minutos, escopo de
POPs previamente confirmados e localização obrigatória. Nomes sem conflito e
novas unidades isoladas com modelo conhecido entram em transação auditada;
alterações físicas, vínculos, modelos desconhecidos e ausências não são
aplicados automaticamente. Painel de último ciclo, pendências, estado antigo e
atualização do inventário sem F5. [Roteiro](docs/netbox-sincronizacao.md).

### Limpeza controlada e reimportação NetBox (049)

Proveniência persistida para criação (distinta de adoção); prévia por POP
e confirmação administrativa revalidada sob trava. Equipamentos elegíveis
vão à lixeira, referências órfãs e dependências exclusivamente NetBox são
liberadas, cadastros locais protegidos e POPs pausados até nova confirmação.
Códigos arquivados permanecem reservados. [Guia](docs/netbox-limpeza.md).


### Esvaziar lixeira em lote

Prévia de dependências e ordem de exclusão, confirmação textual de administrador, revalidação e purga transacional com auditoria. Preserva bloqueados, itens ativos, referências NetBox e históricos; não concede DELETE adicional nem muda o esquema.

### Referências visuais de infraestrutura auxiliar

Expandir a apresentação dos equipamentos importados com aliases explícitos e ilustrações independentes para alimentação, organização, distribuição e equipamentos compactos. Preservar imagem cadastrada, foto hEX existente, papel técnico registrado e posições do rack; não inferir portas a partir de imagens. Verificação em inventário sintético.

Validação: 13 testes de interface selecionados passaram (dois testes longos repetidos com prazo ampliado); build e Compose OK. API sem alterações: 377/378 na suíte com PostgreSQL/PostGIS descartável; o único teste KMZ falhou por contagem na suíte e passou isoladamente em um banco novo. A instalação operacional não foi testada.

### Portas ausentes em equipamento importado
Alinhar aliases visuais e físicos do S6730-H24X6C e hEX RB750Gr3. Distinguir foto de inventário, apresentar opção de geração confirmada para modelo reconhecido ou catálogo explícito e preservar as portas existentes. Nenhum preenchimento por aproximação ou escrita no NetBox.

Validação: 37 testes API selecionados em banco descartável PostgreSQL/PostGIS, 6 testes de interface selecionados (incluindo confirmação de geração e proteção de modelo desconhecido) e build/Compose aprovados. Não houve acesso à instalação operacional.

### Correção de ligação entre switches
Permitir documentação de cordões ópticos e Ethernet entre switches distintos na mesma face/POP, sem exigir direção IN em interfaces bidirecionais. Preservar validações de ocupação, tipo, catálogo e ciclo no grafo de portas. Nenhuma migração ou configuração de equipamento.

Validação: 38 testes API selecionados em PostgreSQL/PostGIS descartável, 4 testes de interface (incluindo confirmação do cordão em dois switches e Ethernet), build e Compose aprovados. Sem acesso à instalação operacional.

### Matriz de cabeamento para equipamentos compatíveis (050)

Ampliar conexões físicas entre equipamentos de rede, servidores, dispositivos genéricos, portas LAN de ONU e painéis documentados. Respeitar tipo de porta, POP, direção de passagem óptica e ocupação externa; permitir splitters com continuidade interna sem confundir PON com uplink de dados. Migração 050 substitui apenas validação de tipo, amplia importação e cadastro explícito. Nenhuma criação de interfaces por imagem, criação automática de ligações ou escrita externa.

Validação: migração 049→050 e reaplicação idempotente, 421 testes da API em PostgreSQL/PostGIS descartável antes do ajuste final de catálogos; 71 testes direcionados passaram na versão final em banco novo e o teste integrado também passou com a conta soul_api. Interface: 10 testes passaram, 1 ignorado por depender do ambiente integrado; a edição de modelo genérico também passou na repetição final. Build e Compose OK; inspeção visual sintética. Nenhum acesso à instalação operacional.

### Segurança administrativa (051)

- Autenticação de dois fatores TOTP com inscrição autenticada, chave
  cifradora externa ao banco, códigos de recuperação de uso único, proteção
  contra repetição, revogação de sessões antigas e obrigatoriedade
  administrativa após inscrição e teste das contas. CLI de recuperação.
- Central de segurança com sessões ativas, revogação e eventos recentes;
  reautenticação consumida transacionalmente em purgas e reversão de lotes.
- API com limites de corpo, concorrência e testes manuais de integração;
  paginação NetBox limitada à coleção HTTPS configurada e origem REST RADIUS
  validada. Perfil HTTPS local no Windows preserva o túnel SSH; atualização
  do Compose não deve reduzir autenticação ou 2FA.
- Guias: [2FA](docs/mfa-admin.md) e [HTTPS no Windows/integrações](docs/seguranca-integracoes.md).
  Homologação Windows/VM real, ativação da exigência de 2FA e validação de
  rede/firewall do provedor continuam pendentes. Nenhuma credencial ou dado
  operacional usado em testes.

Validação desta entrega: 450 testes de API em PostgreSQL/PostGIS
descartável; 6 testes de autenticação/central também com a conta limitada
soul_api. Migração 050→051 e reaplicação confirmadas. Sete testes Playwright
de autenticação, cadastro 2FA, central e purga protegida passaram; no perfil
local, o teste de esvaziamento passou (dois testes de exclusão que requerem
integração completa não foram executados nessa rodada de navegador). Build
TypeScript/Vite, configurações Compose base, produção e Windows e validação
do Caddy passaram. Um ensaio HTTPS local em Linux com CA descartável
confirmou proteção de inventário e origem e bloqueio de rotas internas.
Não constitui auditoria ou homologação da VM/Windows operacional.

### Gestão de ocorrências e ordens de serviço (052)

Ordem única por incidente persistente real, atribuição à equipe e etapas
de reconhecimento, atendimento e conclusão/cancelamento. Controle de
revisão para evitar sobrescrever trabalho concorrente, notas, medição óptica
e fotos de campo com limites e remoção de metadados. A recuperação por
telemetria permanece independente do estado de atendimento.
[Guia](docs/ordens-de-servico.md).

### Desempenho do mapa para redes grandes

Recorte com margem dos marcadores no zoom de detalhe, preservação do
inventário completo, fontes de mapa com IDs estáveis e atualização
incremental. O agrupamento no panorama, as camadas e os caminhos documentados
continuam disponíveis. Medição sintética não representa latência da rede
do provedor ou da API em produção. [Guia](docs/mapa-em-escala.md).

### Relatórios gerenciais e disponibilidade observada (053)

Relatórios por POP/PON, recorte temporal em dias UTC, disponibilidade no
tempo observado e cobertura, horas offline e sem evidência, incidentes
abertos/recuperados, reincidência por PON e tempo até recuperação. Cadastro
atual de ONUs e capacidade de CTO do POP. Exportações PDF e Excel sem PII
de assinantes. Captura local conservadora de estados PON validados em modo
live; intervalos sem leitura, mudança de estado ou evidência vencida
não são preenchidos por hipótese. Não se retroage histórico nem infere SLA.
[Guia](docs/relatorios-gerenciais.md).

Validação integrada: 462 testes da suíte API em PostgreSQL/PostGIS
descartável; 25 testes direcionados finais (incluindo a captura de
telemetria e operações com papel soul_api restrito), com dois testes de
exportação repetidos após acabamento do PDF. Atualização 051→052→053
e reaplicação preservaram as versões únicas. Treze testes Chromium
direcionados (12 na rodada integrada e o de relatório repetido com
rótulos acessíveis) passaram. Build, Compose base, produção e HTTPS
Windows passaram. Cenário de 12 mil marcadores: 2,49 MB de coleção integral
contra 245 kB no recorte de detalhe (redução de cerca de 90% no volume
entre aplicação e worker cartográfico; não de toda a latência do sistema).
A mudança de um estado enviou 145 bytes. Fotos, PDF e painel foram
inspecionados com registros fictícios. Não houve teste com equipamentos,
VM Windows/Ubuntu operacional, dados de clientes nem avisos reais.

### Modernização da interface operacional

- Menu principal agrupado por áreas, modo recolhido, favoritos e atalhos;
  organização móvel e acesso administrativo por perfil.
- Tema claro/escuro em controles e superfícies da aplicação, com
  representação técnica independente (diagramas, fibras, rack e mapa).
- Busca e navegação contextual entre POP, rack, equipamento, porta e
  cabo, com vínculos existentes, histórico, detalhes redimensionáveis e
  localização explícita.
- Videowall somente leitura com mapa, alarmes/incidentes, disponibilidade
  observada por POP e tráfego recente; cartões configuráveis e tela cheia.
  Sem estados inventados a partir de ausência de dados ou demonstração.

[Guia de uso](docs/interface-operacional.md). Alteração de frontend,
sem mudança de schema (053); homologação em ambiente operacional pendente.

Validação: 463 testes Pytest com PostgreSQL/PostGIS descartável; 52 cenários
Chromium aprovados (13 novos, 7 de segurança/autenticação e 32 regressões
do mapa, rack, cabos, fusões, integrações e operação); testes que requerem
cartografia externa ou ambiente de integração completo não foram executados.
Build TypeScript/Vite e configuração Compose base/produção/HTTPS Windows
verificados. Temas e menu móvel inspecionados com registros fictícios.
Nenhum servidor operacional ou dado real foi alterado.

### Evolução visual da operação de rede

- Zoom inteligente opcional com três faixas cartográficas, contagem de
  fibras cadastradas e alarmes reais agrupados por município e POP,
  respeitando filtros, cadastro e recorte de desempenho.
- Topologia interativa de backbone e equipamentos por POP consultando
  somente vínculos existentes; portas e tráfego condicionados à
  telemetria válida em vez de estados presumidos.
- Modo visual de rompimento para incidentes reais em aberto, com CTOs,
  faixa de hipótese de trecho, agregados e confiança da evidência.
  Sem inventar ponto de corte ou exibir assinantes individuais.

[Mapa inteligente](docs/mapa-inteligente.md) ·
[Topologia](docs/topologia-interativa.md) ·
[Modo de rompimento](docs/modo-visual-rompimento.md).
Somente frontend; schema 053, sem novas consultas aos sistemas externos.

Validação: 463 testes Pytest em PostgreSQL/PostGIS descartável; 44
cenários de interface distintos aprovados, incluindo 12 novos testes
e a revisão do assistente no menu móvel. A repetição após os ajustes
de enquadramento, escala e escopo aprovou 18 cenários. Nove testes
condicionais de integração/autenticação/cartografia externa foram
ignorados neste ambiente. Build TypeScript/Vite e Compose base,
produção e HTTPS Windows verificados. Capturas sintéticas em desktop
e celular inspecionadas. Nenhum dado ou servidor operacional alterado.

### Painéis, perfis e espaços de trabalho

- Matriz PON visual por OLT, estados e contagens com evidências registradas,
  potência observada e investigação da rede de acesso no mapa.
- Organização óptica reversível, minimapa e caminhos documentados.
- Perfis de mapa, com camadas e recorte restaurados durante a sessão.
- Tela dividida com prévias e seleção sincronizada no mesmo mapa.
- Lupa do rack: portas, módulos e ligações entre faces.
- Linha do tempo por incidente e ordem de serviço, sem preencher lacunas.
- Painel inicial personalizável e abertura automática opcional.

Somente aplicação web, mantendo schema 053 e permissões existentes.
Guias vinculados no README; a homologação operacional depende das
fontes reais e da implantação pelo responsável.

Validação: 463 testes Pytest com PostgreSQL/PostGIS descartável; 54
cenários Playwright distintos aprovados, incluindo 18 novos, e cinco
condicionais ignorados. Depois de inspecionar visualmente o minimapa,
os componentes foram renderizados corretamente e cinco testes de
diagrama/fusão foram repetidos com sucesso (um condicional ignorado).
Build TypeScript/Vite e Compose base, produção e HTTPS Windows
verificados. Capturas das sete funcionalidades com dados sintéticos
inspecionadas; nenhuma alteração à VM ou às integrações reais.

## Mapa de calor óptico das CTOs

Camada opcional de qualidade atual por CTO, com agregados de RX das ONUs correlacionadas, margem configurada, cobertura e expiração; separada do cálculo óptico e do mapa de incidentes. [Guia](docs/mapa-calor-optico.md). A homologação com Zabbix real permanece pendente.

## Visualizações de utilização das fibras e ramais PON

Camadas opcionais e mutuamente exclusivas com os demais destaques operacionais: ocupação documentada por cabo e classificação cromática por PON com caminhos registrados. Respeitam recortes de inventário, projeto e NOC; não modificam a topologia, não exibem assinantes e não exigem migração. [Utilização](docs/mapa-utilizacao-fibras.md) · [Cores por PON](docs/mapa-cores-pon.md). Validação com rede real permanece pendente.

## Cabeamento guiado por módulos

Filtro físico por perfil óptico, conector, mídia, velocidade e código padronizado do catálogo; validação de registro na API. Migração 054 adiciona modelos Ethernet e preserva registros anteriores. [Compatibilidade](docs/compatibilidade-cabeamento.md). Validação com módulos físicos permanece pendente.

## Tráfego animado no rack

Camada de fluxo de dados baseada em taxa RX/TX real mapeada e estado operacional fresco; detalhes por sentido, sem simular tráfego ou falhas. Migração 055 aditiva. [Guia](docs/trafego-cordoes-rack.md). Homologação com Zabbix real pendente.

## Compatibilidade Windows da interface

Removidas seis ambiguidades de resolução entre componentes React e
modelos TypeScript. A verificação automática de nomes de módulos é
executada antes de cada build; não modifica a API nem exige migração.

## Cordão duplex no DIO e alcance óptico nominal

Correção do vínculo físico entre interface óptica ativa e DIO/ODF: duas
posições identificadas para TX e RX pertencem ao mesmo cordão, sem
duplicar a ligação de serviço. O catálogo de transceptores informa
distâncias nominais de referência por tipo, não uma garantia de alcance.
Migrações aditivas 056 e 057; preservar topologia e atribuições anteriores.

[Duplex no DIO](docs/duplex-dio.md) · [Alcance dos módulos](docs/alcance-modulos-opticos.md).

A pré-seleção no editor switch–DIO/ODF usa o catálogo e a ocupação da face
selecionada. Opções ambíguas continuam manuais; sem alteração de API ou esquema.

## Atividade e terminações rotuladas no rack

LED por interface com tráfego real e cordões ancorados nas portas cadastradas,
incluindo os dois ramos do duplex no DIO. Sem calibração física na foto ou
migração de banco. Homologação com o Zabbix da rede segue pendente.

## Encaixes QSFP no painel frontal

Calibração da foto de referência do S6730-H24X6C: seis posições à direita,
cordões ligados pelos IDs do inventário e módulos ilustrados quando cadastrados.
Sem migração; variantes e fotos próprias conservam a vista esquemática.

## Fusões entre cabos na bandeja do DIO/ODF

O POP abre o editor por DIO/ODF, com cabos, tubos e fibras independentes
da frente e dos pigtails. Registra fusão direta entre cabos distintos
com pontas declaradas no painel, sem alterar cordões ou pares de adaptadores.
Sem migração de banco.

## Confirmação de fusões após salvar

O editor confirma as fusões em uma leitura de inventário posterior ao
salvamento. Se a tela ainda não puder confirmá-las, mantém o desenho e
permite repetir só a consulta. O esquema do POP mostra fusões de bandeja
sem transformá-las em portas físicas do DIO. Sem migração.

## Vários racks NetBox por POP

Preservar os vínculos por ID, importar racks vazios e homônimos de diferentes
locais e mostrar o seletor completo no POP. A adoção automática não escolhe
um rack local ambíguo. Sem migração.

## Referências de imagem para equipamentos importados

Ampliação por identidade explícita: servidores, equipamentos DWDM, energia,
DIOs e switches. Arquivos comunitários licenciados quando disponíveis;
ilustrações próprias para os demais. Informações insuficientes não são
reclassificadas nem mapeadas para a foto de outro modelo. Sem migração.

## Visão geral e inspeção de racks do POP

Grade de racks com ocupação sem dupla contagem das faces, ampliação do
painel de equipamento e foco no cabeamento registrado. A lupa distingue as
duas posições do duplex e navega para a outra ponta em um rack do mesmo POP.
Não cria portas, cordões ou posições e não exige migração.

## Módulos RJ45 no rack

A migração 058 adiciona perfis SFP de cobre 10/100/1000 e SFP+ multigig.
O cabeamento usa as taxas declaradas das duas pontas para filtrar categorias
Ethernet, não aceita fibras no módulo RJ45 e preserva portas e cordões
existentes. Não configura equipamentos ou monitoração externa.

### Padronização dos racks importados

- Usar as fotos do catálogo por identidade exata, sem depender do POP ou de o tipo importado ter foto própria.
- Preparar posições ópticas frente/traseira pelo rack, com confirmação da capacidade e reaproveitamento de portas numeradas com face conhecida.

### Diagnóstico óptico a partir do inventário

- Identificação de pontas e fibras duplex no rack; inspeção do DIO existente sem reimportação.
- Destaque direcionado nas caixas, contorno no mapa por rota e investigação de trecho por OTDR sem preencher lacunas por suposição.
- Perdas discriminadas no caminho GPON e leitura RX da ONU separada da estimativa. A validação em campo de metragens, ligações e telemetria continua necessária.
