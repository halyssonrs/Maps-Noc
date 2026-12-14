# Revisão incremental de inventário NetBox

Depois da migração **043**, abra **NetBox → Importar**, selecione os POPs e
conteúdos e clique **Analisar e criar prévia**. Em **Comparação com a última
importação**, filtre o resultado e abra o detalhe de cada item. A comparação
mostra separadamente os valores conhecidos da confirmação anterior, em cada
lado, e os valores atuais do NetBox e do Maps NOC.

- **Mudou no NetBox / Maps NOC / nos dois:** houve mudança desde a referência
  confirmada. O detalhe permite comparar nome, POP, equipamento, modelo,
  interface, altura, face, posição e pontas conforme o tipo. Campos disponíveis
  só na origem, por exemplo o tipo original da interface, não fazem o Maps NOC
  inferir um valor correspondente.
- **Sem referência anterior:** importação feita antes da melhoria, sem as duas
  observações disponíveis. Não presume que o cadastro tenha mudado nem inventa
  um histórico. Revise ambas as colunas; a confirmação estabelece a primeira
  referência, sem substituir campos locais existentes.
- **Não retornado pelo NetBox:** o ID vinculado não apareceu na leitura
  concluída. Pode ter sido removido ou ficado invisível para as permissões do
  token; a aplicação não pode distinguir os dois. Não remove o cadastro, o
  vínculo ou sua última referência.
- **Fora do recorte:** o objeto segue visível, mas não está no recorte da
  importação. Um cabo que cruza POPs só é elegível quando as duas interfaces
  fazem parte do recorte. **Local ausente ou arquivado** exige revisão manual.

## Importação de registros novos com localização obrigatória (046–047)

Após atualizar a API e o banco, gere uma **nova prévia**. A importação só
pode ser aplicada quando **todos os POPs selecionados têm latitude e longitude
válidas no próprio NetBox** (0,0 não é aceito). A localização local existente
não substitui essa exigência. A lista de POPs indica os sites sem localização.
Preencha as coordenadas reais no NetBox e gere outra prévia, ou selecione
apenas os POPs válidos. O bloqueio vale para o lote inteiro, incluindo racks,
equipamentos, interfaces e catálogo; a API reconfirma a localização e rejeita
prévias antigas. Nenhum registro existente é apagado.

Registros legados eventualmente sem geometria permanecem acessíveis em
**Inventário → Cadastro → POP → Abrir POP**, sem marcador fictício. Com a
localização válida na origem, uma nova prévia pode preencher a localização
pendente, incluindo os equipamentos que ainda não têm geometria, sem mover
posições já registradas.

Fontes, baterias, conversores, nobreaks e papéis sem categoria especializada
entram como **Equipamento genérico**. Quando fabricante, modelo e categoria
são inequívocos, um modelo existente é vinculado ou um modelo real é criado
no catálogo com código automático e altura inteira em U quando disponível.
O perfil de portas reutilizável contém somente interfaces físicas observadas
em unidades com lista compatível; uma lista insuficiente ou divergente não
gera portas teóricas. A foto e demais detalhes seguem pendentes se ausentes.
O inventário da unidade usa as interfaces documentadas na fonte. Uma porta
nova em uma unidade local já cadastrada só é criada se suas portas existentes
forem identificadas sem ambiguidade; rótulos incompatíveis e conflitos de
identidade continuam exigindo revisão. Interfaces lógicas não viram portas
físicas novas. Endereços IP preservam o host e a máscara do NetBox, sem
atribuir uma rede inteira ao equipamento.

A prévia compara POPs, racks, equipamentos (incluindo a montagem importada
e a montagem local separadamente), interfaces e conexões diretas entre
interfaces. Uma divergência de identidade física bloqueia o lote: corrija
a documentação que estiver errada ou restrinja os POPs e gere outra prévia.
O planejador preserva IDs, portas, conexões e montagens locais. Remover um
equipamento do rack no NetBox não apaga automaticamente a montagem anterior.
Ligações duplicadas pelas mesmas pontas não são recriadas. Sem processo de
escrita automática, exclusão em cascata ou agendamento.

Se a prévia estiver adequada, marque a confirmação e clique **Aplicar
importação** ou **Registrar referências revisadas**. Só esse passo avança
as referências elegíveis; uma consulta ou um lote bloqueado não o faz.
A confirmação refaz as leituras GET e rejeita a prévia se a fonte ou o
inventário consultado mudar, ou se a fonte não puder ser lida. Por segurança,
mudança de registros em outro POP durante a leitura pode pedir nova prévia.
Paginação truncada, repetida ou com IDs duplicados não vira uma lista de
remoções. Não há garantia de snapshot transacional entre os endpoints NetBox;
evite aplicar em paralelo com uma manutenção de inventário.

A instância é verificada pela identificação da URL configurada (hash sem
credencial na referência); não troque para outra base com os mesmos IDs.
Essa identificação não detecta outra base reinstalada por trás da mesma URL.
Uma mudança autorizada de URL exige revisão administrativa da origem;
não descarte referências legadas para contornar o alerta. O token continua
somente leitura e o TLS continua obrigatório. Registros anteriores não
recebem referências retroativas na migração. Nenhum comando ou escrita
é feito no NetBox ou nos equipamentos.
