# Orçamento óptico bidirecional GPON e XGS-PON

Em **Engenharia → Orçamento bidirecional**, selecione a entrada óptica de
uma ONU, a tecnologia e o sentido. O Maps NOC lê o caminho cadastrado até
uma única porta PON. A PON e a ONU devem ter a mesma tecnologia nas fichas
ópticas (**Detalhes → Parâmetros ópticos → Tecnologia**). Um caminho incompleto, arquivado, com fibra em manutenção/reserva,
com mais de uma derivação fora de um splitter ou com equipamento ativo
intermediário fica **desconhecido**, sem estimativa.

| Tecnologia | OLT → ONU | ONU → OLT |
| --- | ---: | ---: |
| GPON nominal | 1490 nm | 1310 nm |
| XGS-PON, conjunto básico nominal | 1577 nm | 1270 nm |

Planos de onda conforme [ITU-T G.984.2](https://www.itu.int/rec/T-REC-G.984.2)
e [ITU-T G.9807.1](https://www.itu.int/rec/T-REC-G.9807.1). A ferramenta não
cobre o conjunto opcional XGS-PON, extensores de alcance, caminho ativo nem
combinação de múltiplos transmissores. No upstream, a estimativa é para o
burst de uma ONU no receptor da OLT, nunca para uma soma de potências.

## Parâmetros

1. O TX vem da porta transmissora cadastrada ou de um valor explícito para o
   cenário. Informe a sensibilidade e o limite superior para obter margens.
   Se houver sensibilidade no cadastro da porta receptora, é usada quando
   o valor fica em branco. A classe do módulo não fornece valores padrão.
2. A perda da fibra usa o comprimento medido cadastrado ou, se ausente,
   o traçado geográfico, mais a reserva técnica. O coeficiente vem do
   catálogo para o **λ exato**; se faltar, informe a perda total desse
   trecho no sentido/λ escolhido. Não se interpola nem se copia outro λ.
3. Os componentes são listados em ordem física no sentido selecionado. Pode
   informar perda por componente em dB. Uma passagem registrada sem corte
   por sangria mantém 0 dB adicionais e não pode receber sobreposição.
   Fusões identificadas pelo vínculo do editor e conexões/jumpers podem
   usar **0,10 / 0,30 dB**, respectivamente, só com a opção explícita. As
   referências não incluem conectores ou filtros omitidos no inventário.
4. A perda de um splitter corresponde à saída física, inclusive em cascatas
   mistas e em sentido inverso. O perfil antigo não contém curva espectral;
   o sistema só usa a perda de inserção dessa saída ou a divisão ideal mais
   excesso cadastrado se o operador confirmar a aplicabilidade no λ e a
   reciprocidade entre a saída e a porta comum de um dispositivo passivo.
   Sem essa hipótese, informe perda específica para cada saída percorrida.
5. Com dado ausente o cálculo é **incompleto**. Não trate parcela conhecida
   como perda total. O RX estimado é TX − perda total; margem de
   sensibilidade = RX estimado − mínimo RX − reserva em dB; margem até
   sobrecarga = máximo RX − RX estimado. Margens são indicativas, não uma
   certificação de classe óptica, alcance, cobertura, BER ou interoperabilidade.

O orçamento downstream GPON na ficha de porta, nas caixas e no cabo, e o
Sandbox anterior permanecem inalterados.

## Evidência de campo

Calcule o caminho e confira o receptor, sentido e comprimento de onda no
resultado. Registre **RX medido, método e horário local**, com TX medido
opcional, usando a leitura no mesmo par de portas. No upstream o medidor
deve distinguir a rajada da ONU selecionada; não registre como RX de ONU a
potência de outro dispositivo ou a leitura agregada da PON. Se TX e RX
forem medidos juntos, o relatório mostra a perda TX−RX; a estimativa
guardada usa o TX medido quando informado. A diferença no registro usa
essa estimativa; a diferença contra o cenário atual aparece separadamente.

A migração **042** cria somente o log de medições de campo, sem preencher
histórico anterior. A gravação registra instante UTC, operador quando
autenticação estiver ativa, faixa, sentido, portas, identidade do caminho e
a estimativa com premissas daquele momento. O evento entra no log de
auditoria; repetição da mesma gravação não cria outro lançamento. Alterações
na topologia ou parâmetros durante a operação pedem recalcular antes de
gravar. A tela mostra até as 25 últimas medições do **mesmo par, caminho,
tecnologia, sentido e λ**. Mudança de rota não reatribui as antigas. A
diferença contra o cenário **atual** não é uma comparação de telemetria ao
vivo, nem reaplica seus parâmetros a dados históricos. Não há dados de
assinantes, alarmes, escrita em equipamento ou reserva física.

Atualize banco, API e interface juntos. A medição de campo é manual no
Maps NOC; uma integração de upstream em tempo real ou importação de
medidores exige homologação separada.
