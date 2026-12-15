# Videowall NOC

Abra **Monitoramento → Videowall** com uma conta de operador ou administrador. A tela ocupa a área do navegador; **Tela cheia** também oculta a interface do navegador quando o suporte está disponível. **Janela** sai da tela cheia nativa e **Sair do videowall** volta à área de trabalho. O modo local de desenvolvimento continua acessível, mas não deve ser exposto na rede.

Use **Personalizar** para escolher cartões na lateral ou abaixo do mapa e ocultar cartões. Em telas estreitas os cartões ficam abaixo do mapa e podem ser rolados horizontalmente. O navegador guarda somente o layout e a visibilidade dos cartões. A seleção de POP e os dados operacionais não são persistidos. **Enquadrar rede** ajusta a câmera aos elementos do recorte atual; o mapa reaproveita o mesmo contêiner cartográfico ao entrar e sair.

## O que aparece

- **Mapa:** recorte e camadas do inventário existentes, sem clientes, buscas pessoais, traçados, importações temporárias ou prévias de engenharia. É uma vista de observação, sem cadastro, edição ou exclusão.
- **Alarmes e incidentes:** contagem da rede inteira por severidade, sem texto livre de alarme, hostname, login ou endereço de assinante. Mostra incidentes reais em aberto do retrato já recebido pelo Painel NOC (até 40 registros, com os três mais recentes em destaque). Não confunde um alarme com um incidente registrado.
- **Disponibilidade observada:** escolha um POP. O cartão consulta a API gerencial existente para os sete dias UTC até o instante do cálculo, inclusive o dia atual parcial; identifica cobertura separadamente, não calcula SLA contratual e não preenche lacunas. Não mostra um percentual quando não há evidência. A consulta é feita ao selecionar o POP e renovada em cinco minutos enquanto o cartão e a aba estiverem visíveis.
- **Tráfego do backbone:** até quatro enlaces da rede inteira pela maior utilização medida. Usa somente RX e TX válidos, vinculados ao mapeamento, sem estimar direção física. A utilização usa a maior direção dividida pela capacidade registrada; expiradas as amostras, o número desaparece, sem virar zero ou falha.

O videowall reutiliza a conexão WebSocket do Painel NOC. Retratos vencidos, desconexões, demonstrações e falta de telemetria não são exibidos como estados reais. Não habilita integrações, não envia mensagens, não exige alteração na API nem migração adicional.
