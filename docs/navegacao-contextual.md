# Navegação contextual do inventário

A pesquisa no topo aceita código ou nome do POP, equipamento, cabo e porta.
Para uma porta, digite também o equipamento, por exemplo `OLT-01 0/1/8`.
Equipamentos sem ponto geográfico ainda podem ser pesquisados. A busca local
respeita o recorte do mapa; não indexa nomes ou posições de assinantes.

A partir da ficha de um POP, escolha **Explorar vínculos no mapa**, ou abra um
resultado pela pesquisa. O painel lista os vínculos cadastrados e tem filtro
próprio. Abra um rack, selecione a OLT montada, escolha uma PON e siga os cabos,
terminações e portas que estiverem registrados. Os itens só aparecem quando
há registro de montagem, vínculo, terminação ou extremidade no inventário.
A vizinhança geográfica não cria conexões, e o painel não infere continuidade
óptica nem substitui o editor de fusões ou o rastreamento.

A linha acima do título indica POP, rack e equipamento, quando aplicáveis.
As setas **Voltar na navegação** e **Avançar na navegação** percorrem as últimas
24 visitas. Abrir um vínculo não muda o zoom nem os filtros; **Localizar no mapa**
é uma ação separada, disponível quando o elemento tem geometria cadastrada.
As ações de abrir POP, rack, diagrama ou ficha reutilizam as telas existentes.
O histórico fica no navegador durante a sessão da página, sem gravar o
inventário, enviar dados à API ou sobreviver à atualização da página.

No desktop, arraste a borda esquerda do painel para redimensionar, ou
foque a divisória e use as setas esquerda e direita. No celular, os mesmos
detalhes aparecem na parte inferior do mapa, em um painel com rolagem própria que
mantém parte da cartografia visível. O painel não é um novo perfil de acesso;
as ações de edição continuam subordinadas às permissões existentes.

A implementação usa índices locais do inventário já carregado e limita a lista
inicial de cada grupo. Não há novos endpoints, dependências ou migração.
