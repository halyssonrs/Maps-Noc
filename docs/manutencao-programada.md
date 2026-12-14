# Janelas de manutenção programada

No **Painel NOC → Manutenção programada**, escolha a porta PON, OLT,
POP ou enlace do backbone pelo inventário. Preencha início e fim em seu
horário local, confira o fuso do navegador e informe um motivo. A API
normaliza as datas para UTC; a lista mostra ambos os horários quando
diferentes. Confirme o escopo, datas e opções antes de programar. O
limite é de 100 janelas vigentes/futuras, entre um minuto e sete dias
cada, com início em até 90 dias. Janelas do mesmo alvo não se sobrepõem.
Não inclua senhas, endereços de clientes ou outros dados sensíveis no
motivo.

A janela ativa é uma anotação separada (amarela no mapa, **Janela ativa**
no NOC). Os estados medidos, contadores e alarmes reais continuam
visíveis. Uma janela PON aparece junto à sua OLT no mapa; CTOs com
impacto rastreado também podem aparecer. Enlaces sem traçado são
consultáveis no NOC, mas não aparecem no mapa. Nenhum equipamento é
reconfigurado e a janela não confirma que uma falha foi causada pelo
trabalho planejado.

## Telegram

Por padrão, somente a sinalização é aplicada. A opção explícita de
**suprimir somente novas aberturas Telegram** exige sessão administrativa
autenticada. POP vale para as PONs da OLT no POP; OLT vale para suas PONs;
porta PON vale apenas para aquela porta. Backbone não suprime Telegram,
pois esse fluxo de incidentes é óptico e por PON. A opção não afeta
outros avisos do sistema nem muda a configuração global do bot.

Só a abertura de incidente novo com evidência inicial dentro da janela
pode ser retida. Uma abertura já enfileirada ou enviada não é removida e
sua recuperação não é suprimida. A análise, o histórico e a máquina de
estados continuam funcionando. Ao terminar ou cancelar, uma evidência
ativa nova (alarme PON ou LOS qualificado para hipótese óptica) pode
gerar a abertura do mesmo incidente, uma vez. Leitura antiga, falta de
dados ou passagem do relógio não geram aviso nem recuperação fabricada.
Um incidente que recuperou enquanto a abertura ainda estava retida não
envia uma mensagem avulsa de recuperação. A seção de incidentes preserva
a referência à janela, inclusive após cancelamento ou fim.

## Permissões e implantação

Administradores criam e cancelam, operadores consultam. A implantação
local sem autenticação mantém cadastro e cancelamento de janelas apenas
informativas, sem permitir configurar nem cancelar uma supressão
associada a sessão autenticada. O cancelamento registra o motivo e não
exclui nem reescreve o registro original; a auditoria administrativa
inclui o autor autenticado quando houver. Use **Histórico de janelas**
para consultá-lo. Não há edição silenciosa de datas ou de destinatários.

A migração **045** cria os metadados. Atualize banco, API, interface e o
worker opcional de incidentes juntos. O processo que enfileira avisos
precisa estar na versão nova para respeitar a supressão. Nenhuma
mudança é feita em Zabbix, RADIUS, NetBox, equipamentos ou Telegram.
