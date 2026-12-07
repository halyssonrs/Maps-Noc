# Regras de desenvolvimento do SOUL Maps NOC

1. Trabalhe em uma etapa do [roadmap](ROADMAP.md) por vez. Aguarde autorização explícita antes de iniciar a próxima etapa.
2. Documente decisões técnicas e seus efeitos em [docs/arquitetura.md](docs/arquitetura.md) ou em registros de decisão vinculados a esse documento. Mantenha o roadmap atualizado.
3. Use dados fictícios inicialmente, inclusive em seeds, exemplos, testes e demonstrações.
4. Mantenha credenciais em mecanismos de segredo. Exclua credenciais, tokens e identificadores reais de testes, código, histórico Git, logs e documentação compartilhada.
5. Implemente integrações externas somente para leitura. Use um adaptador independente para cada fonte, começando por Zabbix e RADIUS.
6. Preserve os equipamentos de produção. São proibidos comandos de configuração, alterações em OLTs ou backbone e alterações de dados nos sistemas monitorados.
7. Execute os testes aplicáveis ao concluir a etapa. Apresente o que passou, as pendências e qualquer limite de validação.
8. Preserve a compatibilidade das APIs, esquemas e módulos entregues. Evolua bancos existentes por migrações versionadas e mantenha o histórico no Git.
9. Ao concluir e validar cada implementação autorizada, registre as mudanças no Git, publique-as na branch `main` do [repositório SOUL Maps NOC](https://github.com/halyssonrs/Maps-Noc) e confira o commit remoto. Informe o link do commit e eventuais pendências de publicação.

## 1. OBJETIVO

Desenvolver uma plataforma profissional de
documentação GIS, engenharia FTTH e monitoramento NOC.

## 2. ARQUITETURA

Preservar a stack existente:

- React e TypeScript.
- MapLibre GL JS.
- React Flow.
- FastAPI.
- PostgreSQL/PostGIS.
- Redis.
- WebSocket.
- Docker Compose.

Não alterar a arquitetura sem justificativa técnica
e autorização do responsável pelo projeto.

## 3. FLUXO DE DESENVOLVIMENTO

Antes de modificar qualquer arquivo:

1. Ler README.md e ROADMAP.md.
2. Consultar a arquitetura existente.
3. Verificar o estado do Git.
4. Identificar componentes reutilizáveis.
5. Carregar as skills relevantes.
6. Definir critérios de aceitação.

Implementar uma etapa autorizada por vez.

## 4. SELEÇÃO DE SKILLS

Utilizar conforme a tarefa:

- GIS: maplibre-cartography, maplibre-source-wiring
  e maplibre-tile-sources.
- Diagramas: react-flow.
- Frontend: vercel-react-best-practices e frontend-design.
- Backend: fastapi.
- Banco: supabase-postgres-best-practices.
- Infraestrutura: docker-compose-patterns.
- Docker: docker-build-strategies.
- Proteção de dados: docker-destructive-guardrails.
- Diagnóstico: systematic-debugging.
- Testes: test-driven-development e webapp-testing.
- Revisão: requesting-code-review.
- GitHub: github.

Verificar se as skills estão instaladas antes de utilizá-las.

## 5. REGRAS GIS

- Utilizar coordenadas WGS84 / EPSG:4326.
- Validar todas as geometrias.
- Preservar os elementos ao trocar a base cartográfica.
- Permitir cadastro, edição e exclusão controlada.
- Implementar filtros e agrupamento de marcadores.
- Manter bom desempenho com grandes inventários.

## 6. REGRAS FTTH

- CTOs aéreas devem estar associadas a postes.
- Equipamentos internos devem estar associados a POPs.
- Modelos de equipamentos devem ser reutilizáveis.
- Cada equipamento físico deve possuir ID próprio.
- Cabos devem possuir origem e destino documentados.
- Suportar cabos de 1 a 144 fibras.
- Suportar padrões de cores brasileiro, TIA-598
  e personalizados por fabricante.
- Permitir múltiplos splitters em cada caixa.
- Impedir ocupação duplicada de portas e fibras.
- Validar a continuidade óptica.
- Impedir ciclos inválidos.
- Não inventar conexões ou medições.

## 7. EDITOR DE FUSÕES

Permitir:

- Adicionar e movimentar componentes.
- Conectar fibras visualmente.
- Criar fusões e passagens.
- Adicionar splitters em cascata.
- Identificar fibras por cabo, tubo, número e cor.
- Exibir portas livres e ocupadas.
- Persistir posições e conexões.
- Rastrear o caminho óptico até a OLT.

O diagrama deve representar a topologia real
registrada no banco de dados.

## 8. INTEGRAÇÕES

Zabbix:
- Telemetria.
- Alarmes.
- Potência óptica.
- Tráfego e disponibilidade.

NetBox:
- Inventário.
- Equipamentos.
- Racks.
- Interfaces e IPAM.

RADIUS:
- Sessões PPPoE.

Utilizar APIs autorizadas exclusivamente para leitura.
Não executar alterações em equipamentos externos.

## 9. BANCO DE DADOS

- Utilizar migrações versionadas.
- Preservar registros existentes.
- Utilizar transações e integridade referencial.
- Criar índices conforme necessidade.
- Evitar consultas desnecessárias.
- Não duplicar estruturas existentes.
- Testar migrações em ambiente descartável.

## 10. FRONTEND

- Interface profissional e responsiva.
- Temas claro e escuro.
- Componentes reutilizáveis.
- Animações com desempenho controlado.
- Estados de carregamento e erro.
- Identificação de dados fictícios.
- Atualização de métricas sem recarregar a página.

## 11. TESTES OBRIGATÓRIOS

Após cada implementação:

- Executar testes do backend com Pytest.
- Executar testes do frontend com Playwright.
- Verificar TypeScript e build.
- Validar Docker Compose.
- Verificar regressões.
- Testar regras de integridade.
- Validar visualmente as interfaces modificadas.

Nunca informar que um teste passou
sem realmente executá-lo.

## 12. SEGURANÇA

- Nunca publicar tokens ou senhas.
- Não modificar equipamentos de produção.
- Não apagar volumes Docker.
- Não utilizar dados reais em testes.
- Não excluir registros sem confirmação.
- Validar permissões no backend.
- Registrar operações no histórico de auditoria.

## 13. GIT E GITHUB

Repositório oficial:
https://github.com/halyssonrs/Maps-Noc

- Preservar alterações existentes.
- Criar commits descritivos.
- Não utilizar force push.
- Revisar o diff antes de publicar.
- Publicar somente alterações autorizadas.
- Confirmar o commit remoto.
- Atualizar README.md e ROADMAP.md.

## 14. IMPLANTAÇÃO

- Preservar o banco de dados.
- Validar backups antes de migrações.
- Solicitar aprovação para reiniciar produção.
- Verificar a saúde dos serviços.
- Documentar procedimentos de recuperação.

## 15. CRITÉRIOS DE CONCLUSÃO

Uma tarefa somente estará concluída quando:

- O código estiver implementado.
- Os testes aplicáveis estiverem executados.
- A documentação estiver atualizada.
- As limitações estiverem informadas.
- As funcionalidades existentes forem preservadas.
