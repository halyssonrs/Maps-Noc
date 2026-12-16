# Identificação visual por PON

Ative **Cores por PON** nas visualizações operacionais do mapa.
A sobreposição colore os cabos e as CTOs pela porta PON da OLT. O seletor e
a legenda identificam OLT, rótulo da porta e ID do inventário. Selecione uma
PON para destacar seus elementos documentados; o mapa base permanece visível.
As cores se mantêm ao alterar o recorte da mesma visualização, mas podem parecer
semelhantes em redes maiores. Use a seleção da porta para distingui-las.

- **Cor da porta:** só quando a continuidade óptica cadastrada comprova uma
  única PON entre as fibras com associações documentadas. Não garante que a capa inteira pertence exclusivamente a essa porta. Não representa disponibilidade, potência ou alerta.
- **Cinza claro:** trecho ou CTO compartilhada por múltiplas PONs documentadas.
  Selecionar uma porta não torna o elemento exclusivo.
- **Cinza escuro:** origem não comprovada, alimentação ambígua ou cabo com
  fibra de estado indefinido ou ocupada sem continuidade óptica comprovada. Cabos compartilhados e
  não comprovados aparecem tracejados.

A análise toma a porta de saída PON como origem e percorre conexões dirigidas
cadastradas entre portas, fibras, emendas, DIOs e splitters. Caminhos com
entradas conflitantes não são presumidos. As passagens documentadas em
sangrias seguem o mesmo grafo; cada trecho cadastrado é analisado separadamente,
sem presumir a ocupação dos outros trechos da mesma capa. CTOs resultam de
entradas ópticas na caixa ou nos splitters montados nela. Nem a proximidade
geográfica nem o nome do equipamento criam vínculos. Geometria é exclusivamente
a dos cabos e CTOs cadastrados; não há pontos de clientes ou ONUs na sobreposição.

A visualização é somente leitura. Desativar restaura as cores originais e
não altera configurações de cabo, diagramas, inventário ou monitoramento.
