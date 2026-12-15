# Painel inicial personalizável

Em **Monitoramento → Painel inicial**, selecione um POP (“Toda a rede” por padrão). Cada cartão mostra o recorte atual:

- **Saúde dos POPs:** indica falhas observadas nas PONs ou OLTs já vinculadas, sem tomar estados ausentes por rede saudável. Abra os detalhes de um POP pelo seu cartão.
- **Estado das PONs:** informa cadastro total e estados confirmados, com portas indefinidas separadas. Abra uma porta em falha ou afetada no inspetor, ou consulte todas as portas cadastradas na lista paginada.
- **Utilização do backbone:** exibe RX, TX e maior taxa em relação à capacidade cadastrada, apenas para amostras atuais, identificadas e válidas das duas direções. Uma leitura de zero só aparece se foi medida. O detalhe pode abrir um POP de ponta documentado.
- **Incidentes ativos:** lista incidentes reais abertos do retrato atualmente recebido e associados a PONs cadastradas; não representa a totalidade do histórico. É possível abrir a PON no inspetor.
- **Capacidade das CTOs:** apresenta ocupação de cadastro, não consumo observado em tempo real. A soma considera somente CTOs com denominador registrado. Uma CTO excedida não é truncada a 100%.

Use **Personalizar** para ocultar, reordenar e alternar os cartões entre grade ou lista. Opcionalmente, marque **Abrir ao iniciar neste navegador**; fora dessa preferência o mapa continua sendo a tela inicial. Só escolhas de interface são persistidas no navegador. Os recortes de POP e os dados operacionais não são armazenados pelo painel.

O painel é somente leitura, reutiliza inventário e retrato da conexão NOC existente, não consulta equipamentos e não expõe dados individuais de assinantes. Sem API nova ou migração. Dados sintéticos são usados somente nos testes.
