# Cordões duplex no DIO/ODF

No rack, abra **Cabeamento**, selecione a interface óptica do equipamento
e a primeira posição numerada do DIO/ODF. Selecione o cordão duplex
compatível e a segunda posição livre, na mesma face. A primeira é TX
do módulo; a segunda é RX. Confirme a identificação e polaridade na
instalação. Para editar o conector realmente instalado em uma posição,
clique nela e use **Editar conector do DIO/ODF**.

Exemplo: módulo com LC/UPC duplex e painel com dois adaptadores SC/UPC
podem usar um cordão OS2 duplex LC/UPC–SC/UPC. Não se presume nem se
altera o conector físico. A posição ocupada em uma face não ocupa a
conexão externa da outra face da mesma fibra.

Uma ligação, duas posições reservadas; apagar a ligação libera as duas.
A segunda posição não cria outra aresta de propagação óptica nem simula
continuidade do RX. Links duplex antigos sem a segunda posição são
preservados e identificados como incompletos no editor; revise e recadastre
apenas quando as duas terminações forem conhecidas. Cordões simplex e
duplex entre interfaces ativas continuam usando o fluxo existente.

No editor de cabeamento, a prévia e a ligação salva mostram as duas
ramificações; com telemetria válida, TX e RX animam no sentido de cada
fibra. Na elevação 2D/3D, os dois ramos terminam nas portas rotuladas do
esquema quando todos os conectores cabem na vista; caso contrário, use
**Cabeamento**. Não se presume posição física na foto do equipamento.

Ao clicar no switch e no DIO/ODF, em qualquer ordem, o editor seleciona
o cordão se houver um único modelo compatível com os conectores cadastrados.
Para duplex, preenche o RX se houver uma única posição numerada livre e
compatível na mesma face. Com mais de uma opção, faça a escolha manual.
Por exemplo, para um QSFP28 ZR4 LC-UPC e um DIO SC-APC, o catálogo pode
sugerir OS2 duplex LC-UPC–SC-APC. O operador confere a polaridade e clica em
**Confirmar ligação**; a pré-seleção não grava ou reserva posições.
