# Linha do tempo de incidentes

Em **Painel NOC → Central de incidentes**, expanda **Linha do tempo** em um
registro. O mesmo controle está nos cartões de incidentes persistidos do
painel operacional. A ordem dos marcos usa horário registrado, apresentado
no fuso do navegador. Abertura e recuperação indicam registros do incidente.
A última evidência de impacto, se disponível, tem sua própria data e não
equivale a um histórico completo de alterações ou ao estado atual da rede.
Contagens de impacto são agregadas; sem Accounting válido não se assume
zero clientes offline.

Em incidentes reais, a expansão consulta sob demanda a ordem de serviço
vinculada e suas páginas de eventos, usando a API e as permissões
existentes. São mostrados os horários de abertura, reconhecimento,
atendimento e encerramento da ordem, além do tipo e horário de registros
de atribuição, anotação, medição e foto. Não são mostrados conteúdos,
atores, nomes, logins, fotos ou coordenadas de assinantes. O encerramento
da ordem não confirma a recuperação da rede. Se a consulta da ordem
falhar, os marcos do incidente permanecem. Se houver mais de cinco páginas,
a consulta integral continua na tela de Ordens de serviço.

Dados de demonstração ficam identificados e não consultam ordens. A
interface é somente leitura. Não há migração, nova API nem consulta aos
equipamentos ou aos serviços externos.
