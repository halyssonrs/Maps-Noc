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
