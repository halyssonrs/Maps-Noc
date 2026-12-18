# Validação do fluxo rack → DIO → fibra → mapa

A base de comparação é a `main` `495725f`, que já contém a padronização de imagens e preparação dos DIOs. O visual e os componentes são do Maps NOC. A [referência visual pública do GeoGrid Maps](https://geogridmaps.com.br/geogridlayout/templates/geogrid.componente.funcoes.html) serviu para o fluxo de consulta por porta/fibra, transição ao mapa e separação de leitura óptica. Não foram copiadas imagens, estilos ou dados daquele sistema para a interface.

## Como conferir

1. Na elevação ou no cabeamento de um POP, selecione uma porta óptica ligada. Confira as duas terminações e as respectivas posições no rack. Para um duplex com as duas posições cadastradas, confira TX e RX separadamente.
2. Abra as posições do DIO. A preparação usa a capacidade vinculada, reaproveita IDs e preserva os vínculos anteriores; não é preciso reimportar o POP. Uma fibra registrada na traseira oferece o atalho para seu rastreio. Se preferir, a porta do rack também oferece **Rastrear porta no mapa**.
3. Na CTO ou caixa de emenda, selecione a fibra no esquema. Mude a direção do destaque se necessário; caminhos não selecionados permanecem visíveis. As lacunas indicam o fim da documentação, não um rompimento.
4. Em **Rastrear fibra**, use **Mostrar caminho no mapa**. O centro da linha mantém a cor do cabo e o contorno identifica o trajeto. O painel lista CTOs e clientes conhecidos no inventário autorizado, sem criar marcadores de clientes.
5. Para OTDR manual, confirme a porta de origem, o sentido e a distância em metros já descontada da bobina de lançamento. A seleção identifica um trecho provável com base em metragem física e reservas cadastradas. Percursos que se bifurcam antes da distância ou que têm metragens ou topologia incompletas não produzem um ponto presumido.
6. Em **Potência no caminho selecionado**, escolha o ponto de avaliação: perdas e estimativa são downstream GPON (1490 nm), e a leitura RX da ONU pelo Zabbix é mostrada separadamente com sua fonte e horário. Valores teóricos ou de referência são identificados, e ausência de TX impede indicar uma potência calculada.

## Ambiente e implantação

Os testes usam somente inventários sintéticos, incluindo dois POPs e um segundo POP importado de uma resposta NetBox simulada. A API e a migração até 058 foram testadas em PostgreSQL/PostGIS descartável. Não houve validação em Boqueirão real nem acesso ao NetBox, Zabbix ou banco de produção. Nenhum rack, cabo ou fusão de produção foi alterado.

A interface muda neste PR; a API da VM deve incluir ao menos o commit completo `495725f02dea1bd3e7cf6f0617c024d43895fda8`. Não há nova migração. A última saída da VM fornecida no chat mostrava `ba51754`; a atualização protegida encontrou primeiro ausência de `age` e depois ausência do destinatário de backup. A instalação do destinatário e a aplicação na VM ainda precisam ser verificadas. Não contorne a rotina de backup: prepare e preserve a chave de recuperação fora da VM, execute o atualizador com a versão revisada em janela apropriada e valide `/internal/ready` antes de testar o frontend.

## Capturas com dados de teste

| Vista | Antes (`495725f`) | Depois |
| --- | --- | --- |
| Rack e duplex | [Lupa original](rastreio-optico/rack-antes.webp) | [Pontas, posição e TX/RX](rastreio-optico/rack-depois.webp) |
| CTO e cascata | [Esquema original](rastreio-optico/cto-antes.webp) | [Fibra selecionada e pontos sem continuidade](rastreio-optico/cto-depois.webp) |
| Potência | [Estimativa original](rastreio-optico/potencia-antes.webp) | [Estimativa e RX com origem, horário e perdas](rastreio-optico/potencia-depois.webp) |
| Mapa | — | [Contorno do trecho preservando a cor da capacidade](rastreio-optico/mapa-depois.webp) |

## Resultados

- Pytest: 62 testes de DIO e NetBox passaram, incluindo a importação de dois POPs fictícios e a preparação idempotente no segundo POP, preservando o ID da porta e o cordão existente.
- Playwright Chromium: 43 cenários da seleção passaram (41 com fixtures e 2 usando o banco descartável para fusão e sangria). O fluxo principal foi verificado da porta/cordão do rack até DIO, fibra e mapa, e também pelo atalho direto da porta ao mapa. O teste pré-existente de recuperação de cabo passou após distinguir o botão do tubo dos novos botões de foco da fibra.
- Validações adicionais no banco descartável: preparação e terminação de DIO e inspeção de fusões CTO/CEO.
- TypeScript, build de produção e configuração do Docker Compose validados. Vite emitiu o aviso de tamanho do bundle: não impediu o build.
