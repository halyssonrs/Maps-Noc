# Modo visual de rompimento

Em **Monitoramento → Modo de rompimento**, escolha um incidente real em
aberto do recorte atual. A ação **Abrir modo de rompimento** na Central de
incidentes abre o mesmo modo. **Enquadrar evidências** ajusta o mapa às
geometrias disponíveis. O modo não abre/fecha chamados, não escreve em
integrações e não envia avisos.

- **CTO vermelha:** o incidente registrou impacto. Em PON parcial, a CTO
  pode ter clientes simultaneamente online e offline.
- **CTO âmbar:** impacto possível, não observado; falta de Accounting não
  conta como cliente offline.
- **Faixa laranja tracejada:** realça o traçado cadastrado quando o motor
  já registrou um cabo/fibra candidato com confiança baixa ou média. A
  largura é visual, não medida nem um raio de busca. Uma hipótese de impacto em
  uma fibra não prova a ruptura do cabo inteiro. Sem traçado válido a
  hipótese só aparece na lista, não no mapa.
- **Pulso:** só no candidato também presente, no mesmo escopo e, quando
  aplicável, na mesma fibra, na avaliação real atual do NOC. Desaparece
  quando a fonte/cache envelhece, fica indisponível, muda a hipótese, a
  janela fica em segundo plano ou o usuário prefere movimento reduzido.
  Sem evidência atual, a tela identifica explicitamente o último registro e usa marcador cinza. Se
  a leitura atual não corrobora um trecho anteriormente candidato, a
  hipótese fica apenas na lista.
- **Recuperação:** remove os destaques do modo e informa a mudança de
  estado; registros de demonstração não entram no modo.

A área é a referência operacional registrada no incidente. Um alarme de
PON não comprova rompimento físico. A localização permanece hipótese,
sem marcador de corte inventado. A leitura usa a conexão existente e o
inventário, sem migração nem chamada nova. O overlay só recebe IDs e
geometrias de infraestrutura; não usa pontos, logins ou nomes de
assinantes. Contagens de clientes são agregados já disponíveis no
incidente e campos desconhecidos são exibidos com traço, nunca como zero.
