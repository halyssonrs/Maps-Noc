# Relatórios gerenciais

Em **Painel NOC → Relatórios gerenciais**, administradores e operadores
consultam os últimos 7, 30 ou 90 dias corridos (UTC, dia atual parcial).
Selecione um POP e consulte para refinar a lista de PONs. As exportações
são PDF e Excel XLSX genuínos, sem dados de assinantes ou fórmulas a partir
de rótulos do inventário. Cada exportação consulta o mesmo recorte local
novamente; novos dados podem ter chegado desde a prévia.

## Como ler os indicadores

- **Disponibilidade observada** = tempo online dividido pelo tempo com
  evidência online ou offline. Sem cobertura, o valor é desconhecido.
  **Cobertura** mostra quanto do intervalo foi observado. Em POPs,
  o denominador agrega PON-tempo das PONs presentes no inventário, não
  tempo de indisponibilidade de todo o POP nem SLA contratual.
- **Horas offline observadas** vêm apenas de estados operacionais
  verificados. Tempo desconhecido é separado. Um incidente parcial não
  implica porta offline e a ausência de incidentes não implica uptime.
- **MTTR** mede da abertura à recuperação de incidentes resolvidos no
  período, inclusive quando a abertura é anterior. A contagem de aberturas
  tem início no período. **Reincidências** contam as aberturas que seguem
  a primeira na mesma PON, sem afirmar que a causa foi igual.
- A manutenção registrada na abertura é indicada separadamente e não
  retirada dos totais. Não há exclusão automática de janelas de manutenção
  para SLA. O recorte segue a associação atual de inventário; ativos
  removidos não entram neste painel.
- **Capacidade** é um retrato do inventário, não consumo histórico:
  ONUs no cadastro por PON e saídas ligadas/capacidade documentada nas
  CTOs do POP. CTOs sem capacidade informada não entram no denominador.
  Um filtro de PON não atribui a ela capacidade de CTOs do POP.

## Origem e limites

A migração 053 cria cobertura UTC por dia e cursor por PON. O coletor
Zabbix continua somente leitura no provedor. Após coleta live, amostras
de estado PON vinculadas sem ambiguidades são validadas pelas regras de
telemetria já existentes. Cobertura é somada entre medições consecutivas
que preservam estado, origem, escopo e validade, da captura anterior
até a medição nova (não até a consulta ao relatório). Leituras repetidas
não prolongam cobertura; lacunas, falhas de coleta,
transições e tempo após a última observação não são extrapolados. Demo
e amostras futuras não entram. Não há preenchimento retroativo. A
retenção é de 90 dias, com limpeza local incremental.

Uma PON sem item de estado confirmado, ou períodos anteriores à ativação
da migração, mostram cobertura conforme a evidência disponível ou
desconhecida. Ative o coletor live apenas depois de validar a rota, o
HTTPS e o escopo de leitura. O relatório e as exportações não chamam
o provedor. O relatório limita o recorte a 2.000 PONs e os resultados
consultam a política de autorização do Maps NOC.
