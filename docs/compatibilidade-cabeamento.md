# Compatibilidade de cabeamento por módulo

Em **POP → rack → Cabeamento**, selecione as portas primeiro ou escolha um cabo e
depois selecione as portas. O catálogo é recalculado a cada ponta escolhida: seleção
incompatível é descartada, a prévia exige um modelo elegível e a API valida
novamente a combinação antes do INSERT. O formulário **Conexões → Cordão óptico
OLT → DIO/ODF** usa a mesma compatibilidade.

## Regras físicas

- QSFP28 LR4, ER4, ZR4 e CWDM4 de referência: OS2 LC-UPC duplex.
- QSFP28 SR4: MPO-12F UPC multimodo (OM3/OM4/OM5); em ligação direta entre dois
  módulos paralelos, tipo B. PSM4/DR4 de referência: MPO-12F APC monomodo.
  Confirme polaridade, ferrule e pinagem no equipamento real.
- SFP/SFP+/SFP28 SX/SR: LC-UPC duplex multimodo; LX/LR/ER/ZR: LC-UPC
  duplex monomodo; BiDi: LC-UPC simplex monomodo. Confirme as variantes do fabricante.
- GPON e XGS-PON: OS2 simplex. Classe B+/C+/C++ não define conector ou polimento;
  preencha o conector exato (por exemplo SC/APC) na ficha da porta.
- A outra ponta deve corresponder ao conector da porta ou módulo. Um cordão híbrido
  LC-UPC/SC-APC é aceito quando cada ponta tem o conector correspondente, nunca
  conectando UPC diretamente em APC. Duas portas ópticas com velocidades de módulo
  explicitamente diferentes não são elegíveis.
- RJ45: a migração 054 acrescenta Cat5e, Cat6 e Cat6A. Registre a tecnologia da porta
  na ficha (por exemplo `1000BASE-T`, `2.5GBASE-T`, `5GBASE-T` ou `10GBASE-T`).
  A triagem conservadora admite Cat5e até 1 Gb/s, Cat6 até 5 Gb/s e Cat6A até
  10 Gb/s, sem afirmar alcance ou negociação física; Cat6 pode atender 10G em
  condições específicas, mas Cat6A é a recomendação conservadora sem comprimento
  conhecido. Cabos Ethernet novos na interface usam o modelo do catálogo.

O filtro físico usa o perfil de módulo cadastrado e os códigos padronizados do
catálogo de cordões (migração 034/054), não tenta adivinhar características pelo
nome ou fotografia. Perfis genéricos sem variante e conectores de módulo PON
desconhecidos precisam ser revisados. Se um módulo foi selecionado, a outra ponta
também precisa de conector comprovado (por perfil ou cadastro). Portas antigas
sem dados explícitos continuam documentáveis, mas a UI identifica a validação
incompleta; dados legados não são inventados nem alterados. O modelo selecionado
prevalece sobre a mídia padrão de portas antigas; confira a ficha física.
Cordões de origem não reconhecida não servem para comprovar compatibilidade
de módulos. Cabos e ligações existentes, inclusive NetBox, não são recriados
ou removidos. A API preserva o contrato de ligações Ethernet legadas sem modelo
somente quando a velocidade não está informada.

Compatibilidade de cabeamento não garante interoperabilidade: comprimento,
perdas, potência, alcance, complemento de comprimentos de onda BiDi,
polaridade, FEC, breakout, pinagem e revisão do módulo ainda exigem validação.
A migração é aditiva, sem modificar ligações existentes.

Referências: [Cisco 100G QSFP](https://www.cisco.com/c/en/us/products/collateral/interfaces-modules/transceiver-modules/datasheet-c78-736282.html),
[Cisco 10G SFP+](https://www.cisco.com/c/en/us/products/collateral/interfaces-modules/transceiver-modules/data_sheet_c78-455693.html),
[Cisco 10GBASE-T](https://www.cisco.com/c/en/us/products/collateral/interfaces-modules/transceiver-modules/q-and-a-c67-743938.html),
[FS ZR4](https://resource.fs.com/mall/file/datasheet/100g-qsfp28-zr4.pdf).

### SFP e SFP+ de cobre (RJ45)

Os perfis 058 representam transceptores Ethernet de cobre; a gaiola continua
a mesma porta no inventário. A escolha do perfil determina a interface
externa RJ45. Um cabo Ethernet liga o módulo a uma porta RJ45 cadastrada,
sem criar outra porta no switch ou usar uma fibra. A compatibilidade usa a
maior taxa comum documentada às duas pontas, ou a maior taxa conhecida se
a outra ponta não tem dados de velocidade. A categoria sugerida pode ser
trocada por outra compatível antes de confirmar. Nenhuma taxa negociada
é presumida. Para trocar de/para um perfil RJ45 numa porta ocupada,
remova a ligação registrada primeiro.

Referências de capacidade: [MikroTik S-RJ01](https://mikrotik.com/product/S-RJ01)
e [MikroTik S+RJ10](https://mikrotik.com/product/s_rj10/). Os perfis são de
capacidade, não homologação cruzada: verifique o P/N, a revisão, o fabricante
da gaiola, a ventilação, o comprimento e o cabo reais. Não há alcance
nominal fixo para toda a família multigig. Não há PoE pelo transceptor
nem coleta automática do dispositivo conectado: o Zabbix continua dependendo
de host e itens reais configurados.
