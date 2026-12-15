# Ordens de serviço vinculadas a incidentes

Em **Painel NOC → Central de incidentes**, use **Ordem de serviço deste incidente** no
registro real. A aba **Ordens de serviço** abre com o incidente selecionado.
Também é possível abrir a aba diretamente e indicar o ID de um incidente
real persistido. Cada incidente tem no máximo uma ordem, inclusive após o
seu encerramento; incidentes simulados ou IDs inexistentes são recusados.

1. Informe título, nota inicial e, se já souber, equipe responsável.
2. Reconheça a ocorrência. Atribua uma equipe antes de iniciar o atendimento.
3. Registre notas, fotos e medições de potência em dBm, indicando o
   comprimento de onda e o contexto da leitura feito em campo.
4. Para concluir, registre a solução e confirme o encerramento. Para
   cancelar, registre e confirme o motivo.

A situação **Concluída** é administrativa. Não encerra o incidente de
telemetria, altera alarmes, dispara avisos, confirma a localização de um
rompimento nem afeta o cálculo de disponibilidade da rede. A equipe
responsável é um rótulo local da ordem, não uma conta de acesso e não recebe
mensagens automáticas. Só a coleta do NOC altera a recuperação do incidente.

Administradores e operadores podem trabalhar nas ordens; o perfil de
consulta não tem acesso. As mudanças são auditadas sem notas e fotos no
log de auditoria. O histórico da ordem preserva mudanças de etapa,
atribuição e evidências. Alterações antigas em outra sessão são recusadas.
O modo local sem login mantém as permissões do ambiente de desenvolvimento.

Fotos são opcionais: JPEG, PNG ou WebP estático. O navegador reduz a foto
para envio de até 500 kB; a API valida a imagem e grava somente um JPEG de
até 1600 px no lado maior, sem nome ou metadados do arquivo original. Há
até cinco fotos por ordem, até 200 evidências, e as fotos são entregues
somente por rotas do painel, sem publicação externa. Não inclua imagens de
pessoas, dados de clientes ou segredos; as fotos integram o backup da base.

O fluxo requer migração **052**. Atualize com backup pelo procedimento
normal. Não há cadastro automático de ordens ao atualizar, nenhuma alteração
nos dispositivos do provedor e nenhum envio a sistemas externos.
