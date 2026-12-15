# Limpar importação e reimportar NetBox

Esta operação local destina-se a reiniciar o inventário importado de um POP
sem apagar dados no NetBox ou o projeto FTTH. É administrativamente
confirmada. **Não apaga definitivamente nenhum equipamento, porta ou POP.**

## Antes de começar

Atualize a VM/API (migração 049) e o frontend Windows. Durante atualização
deixe o worker `netbox-sync` parado; reconstrua-o após a migração, se utilizado.
Faça backup do banco. Abra **NetBox → Limpar importação**, selecione os POPs
vinculados (inclusive ausentes/na lixeira) e gere a prévia. O limite é de 20
POPs, 500 equipamentos e 3000 referências por lote.

A lista indica exatamente o que acontecerá:

- **Enviar à lixeira:** equipamentos/racks ativos cuja criação pelo NetBox
  pode ser comprovada e que não têm edições locais, portas manuais,
  montagens locais, projetos, manutenção ou outras dependências protegidas.
- **Liberar vínculo:** registros locais ausentes, itens já arquivados elegíveis
  e portas dos equipamentos enviados à lixeira. Portas físicas na lixeira
  permanecem intactas.
- **Remover referência NetBox:** conexões e IPs exclusivamente importados
  que apontam para o equipamento limpo, dentro do recorte confirmado.
  A topologia óptica local jamais é alterada.
- **Preservar:** POPs ativos (incluindo localização), modelos compartilhados,
  equipamentos adotados/manuais, vínculos ambíguos, itens com dependências
  ou edição local, e referências que abrangem outro POP. Se um equipamento
  preservado está montado em um rack, o rack é preservado também.

Catálogo, fabricantes, prefixos e VLANs não são apagados em lote porque
podem ser compartilhados. Uma referência legada sem escopo comprovável
não é selecionada automaticamente. Se um item preserve dados locais que
você realmente pretende descartar, avalie o inventário e a lixeira
individualmente; a limpeza não contorna o controle normal de exclusão.

Digite **LIMPAR** somente depois de revisar o resumo. A prévia é revalidada
sob a mesma trava do inventário antes de aplicar. Se outro usuário ou coletor
mudou a decisão, gere nova prévia. A transação inclui o histórico de auditoria
e é revertida integralmente em caso de falha.

## Reimportar

A limpeza libera vínculos de registros já ausentes/arquivados e pausa os
POPs envolvidos na sincronização periódica, removendo sua referência
confirmada (os demais POPs continuam). Volte à aba **Importar**, selecione
esses POPs e gere nova prévia. O NetBox ainda precisa ter coordenadas
válidas nos POPs escolhidos. Confira o lote e confirme. Os novos registros
não usam códigos já reservados por registros na lixeira, evitando colisões;
o catálogo pode ser reutilizado. Ao confirmar a nova referência do POP, a
sincronização automática volta a incluí-lo.

A lixeira conserva as versões anteriores e seus IDs; a restauração de uma cópia antiga é bloqueada enquanto a mesma identidade NetBox estiver associada a outro registro ativo, evitando duas representações físicas. A exclusão definitiva permanece separada, sujeita
às dependências e à confirmação individual. Nenhuma atualização do NetBox,
equipamento ou monitoramento remoto é feita por essa operação.
