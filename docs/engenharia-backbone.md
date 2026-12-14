# Engenharia de backbone e contingência

Em **Engenharia → Backbone e contingência**, carregue as pontas dos enlaces
do inventário. A leitura local usa as portas reais A/Z, seus equipamentos,
POPs e a capacidade, inclusive para um enlace que ainda não tem traçado
no mapa. Não usa proximidade, códigos coincidentes, itens Zabbix nem
conectividade presumida entre dois aparelhos no mesmo POP.

1. Selecione o equipamento que representa a saída principal e, quando
   aplicável, uma segunda saída independente. Exclua do cenário os enlaces
   já indisponíveis ou que não deveriam participar. Os restantes são
   caminhos físicos possíveis, inclusive os de reserva que você incluir.
2. Em **Grupos LACP declarados**, agrupe somente enlaces que você confirmou
   no equipamento. O cenário exige duas pontas nos mesmos equipamentos,
   etiquetas/pontas distintas identificadas e a mesma taxa nominal.
   Enlaces paralelos não formam um LACP por si só. Portas repetidas em
   mais de um enlace, autoslaços e capacidades inválidas ficam fora da
   simulação e aparecem como pendência. Enlaces de agregações distribuídas
   (MLAG, stack ou outro equipamento lógico) não são inferidos.
3. Simule perda de um circuito ou de um membro LACP. O diagrama e a
   análise comparam alcance físico antes/depois. Anel ou paralelismo é
   reconhecido pela existência de outro caminho entre as pontas, sem o
   circuito em análise. A queda de membro mantém a soma nominal dos
   demais membros. Topologias com mais de 24 equipamentos ou 70 circuitos
   ainda têm relatório numérico, apenas sem o diagrama compacto.
4. Para avaliar a capacidade, escolha salto a salto um caminho entre as
   pontas do circuito. Você decide se esse caminho corresponde à
   política de contingência. Informe, em Gb/s, a carga base de cada
   salto e o tráfego adicional em **A → Z** e, separadamente, em
   **Z → A**. O segundo sentido percorre a mesma sequência ao contrário;
   se na rede for outra rota, teste-a em outro cenário. Zero é válido
   como valor informado; campo vazio é desconhecido. O cálculo soma base
   mais tráfego redirecionado, sem descontar fluxos presumidos. Evite
   contar a demanda também na base.
5. Abra **Salvar ou recuperar cenário** para baixar ou reabrir o JSON
   (até 2 MiB). O arquivo é local, não enviado à API, e contém IDs de
   topologia e as premissas do operador; compartilhe-o apenas com pessoal
   autorizado. A leitura recusa mudanças em portas, dispositivos, POPs
   ou capacidades e valida grupos, exclusões e a sequência de saltos
   antes de substituir o cenário atual.

Um POP marcado sem caminho perdeu todas as unidades anteriormente
alcançáveis **no modelo cadastrado**. Um POP com unidades alcançáveis e
outras isoladas tem impacto parcial no cenário. Dispositivos já sem
caminho antes da simulação ficam separados e equipamentos sem enlace
cadastrado ficam fora da avaliação. Nada comprova que o POP real esteja
fora ou que a rede vá convergir. O cenário não conhece STP, OSPF, IS-IS,
BGP, VLANs, VRFs, ECMP, QoS, reserva forçada ou falhas de causa comum.
A soma LACP é um teto nominal agregado, não promessa de distribuição
do hash nem de vazão por fluxo. Ultrapassar a capacidade sinaliza falta
de margem; uma projeção de pelo menos 80% merece atenção, ainda que
abaixo do teto. Dados que faltam não viram zero.

Exemplo fictício: o anel A–B–C–A tem A–C e C–B a 40 Gb/s. Se A–B cai,
a rota A–C–B tem base de 25 Gb/s no primeiro trecho. Redirecionar mais
25 Gb/s para esse sentido exigiria 50 Gb/s nesse salto, que não cabe
mesmo com conectividade preservada. Uma ramificação de C sem caminho
alternativo pode ficar isolada quando seu único enlace cai.

A API somente leitura `GET /api/v1/inventory/backbone-topology` usa a
mesma autorização de inventário para administradores/operadores.
Acima de 10.000 enlaces, recusa a simulação em vez de fornecer uma rede
truncada. Sem nova migração. Nenhum cenário ativa interfaces, simula
uma falha real, consulta fontes externas ou dispara alertas.
