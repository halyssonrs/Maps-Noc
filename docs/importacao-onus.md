# Importação em lote de registros de ONU

Abra **Correlação → Importar ONUs** como operador ou administrador. Selecione
a OLT cadastrada e as portas PON incluídas. A tela não fala com a OLT, não
ativa nada na rede e não substitui o provisionamento ou a conferência em campo.

## Preparar o relatório

Converta o relatório autorizado para CSV ou TSV UTF-8 com um cabeçalho e uma
ONU por registro. Não inclua logins, senhas, coordenadas ou dados de clientes.
Não cole saída de terminal bruta: os perfis abaixo são nomes aceitos neste
importador, não um contrato de comandos de cada firmware.

| Perfil | Aliases adicionais (além do cabeçalho comum) |
| --- | --- |
| Huawei | `F/S/P` ou `frame/slot/port`, `ONT SN` |
| Parks | `interface pon`, `serial onu` |
| ZTE | `slot/pon`, `ONU SN` |
| Intelbras | `porta gpon`, `série onu` |

Exemplo fictício, com cabeçalho comum:

```csv
serial,slot,pon,onu_id
TESTE00010001,1,0/1/0,12
TESTE00010002,1,0/1/0,13
```

Use **Mapear colunas manualmente** para indicar a posição de cada campo no
cabeçalho (a primeira é 1). Variações de capitalização, espaços e acentos
nos cabeçalhos conhecidos não exigem mapeamento. O slot pode vir da coluna
ou da posição composta `F/S/P` / `S/P` quando não há coluna de slot.
Um número de porta simples só é resolvido quando o slot e a numeração
levam a uma única PON na OLT, sem ignorar outras placas ou frames.
O limite é de 1 MB, 64 colunas, 10 mil registros e 256 portas selecionadas.
O conteúdo bruto é descartado; somente os campos normalizados necessários
e os números das linhas ficam persistidos. A tela mascara os seriais e não
inclui dados de assinantes. Não anexe o banco ou relatórios reais a chamados.

## Revisar, aplicar e reprocessar

Use **Gerar prévia de ONUs**, filtre por estado e confira o número da linha.
**Prontas** exige uma única ONU ativa com serial exato (sem conversão de
hexadecimal para texto, sem remoção de separadores), uma única entrada
óptica e caminho ativo até a PON selecionada. ONUs sem ativo, sem topologia
completa ou fora do recorte permanecem pendentes. Caminhos invertidos,
arquivados, ambíguos, em manutenção, superiores ao limite de 64 portas ou
que terminam em outra PON não são aceitos. Serial e posição conflitantes não
são gravados; repetições idênticas entram apenas uma vez. Registros idênticos
já existentes são preservados.

A confirmação grava somente as linhas prontas, juntas numa transação, em
`onu_registration`. A revisão vence após 24 horas; divergência de topologia,
serial ou ocupação da posição pede nova análise. Nada altera ativos, portas,
clientes, correlação PPPoE, alarmes ou vínculos anteriores. Registro da ONU
não equivale a correlação de cliente revisada, que é outro fluxo.

Use **Lotes anteriores → Reprocessar lote** após documentar o ativo ou
terminar seu caminho óptico. Uma linha já aplicada volta como “Já registrada” quando reprocessada. A fila é compartilhada entre os operadores da
mesma instalação. Uma linha originalmente inválida ou com erro no relatório
precisa ser corrigida na origem e importada em novo lote. Reprocessar nunca
duplica os registros que já foram confirmados. Lotes e quantidades da
aplicação ficam registrados localmente; acesso ao banco deve ser restrito.
A migração **044** cria apenas a tabela de revisão, sem modificar cadastros
existentes.
