# Laboratório de incidentes

No **Painel NOC → Laboratório de incidentes**, selecione um cenário e
clique **Iniciar reprodução**. Use **Próxima etapa** e **Anterior** para
comparar o que o motor deveria retornar com o resultado observado.
O diagrama usa somente uma OLT, uma PON e três CTOs de laboratório.
O mapa operacional não recebe suas feições.

| Cenário | O que conferir na abertura |
| --- | --- |
| Queda parcial com LOS | Dois de seis clientes vinculados offline; quatro online para comparação. CTO-LAB-A e seu ramal são suspeitos, com confiança média. O tronco compartilhado pelas sessões online não é acusado. |
| Queda total da PON | Seis de seis offline observados; área de impacto nas três CTOs, sem indicação de cabo rompido. |
| Queda total sem Accounting | Seis clientes vinculados sem evidência de estado; as três CTOs são potencialmente afetadas. Offline não confirmado, não é zero confirmado. |

A segunda etapa mostra que um alarme normalizado não encerra o incidente
quando ainda falta confirmar a reconexão de um cliente. Na última etapa,
todas as sessões são posteriores à queda e o alarme normalizado permite
a recuperação. A abertura e a recuperação mostram o texto que o
formatador Telegram prepararia nessa situação fictícia. O endereço
`maps-noc.example.invalid` é propositalmente inválido e não vira link
clicável na interface.

## Isolamento e limites

`GET /api/v1/noc/incidents/lab?scenario=partial|total|no-radius` é uma
consulta autenticada com a permissão de leitura de incidentes; na
configuração sem autenticação acompanha a política local da aplicação.
Aceita somente cenários fixos e retorna uma sequência curta determinística.
O laboratório reutiliza a localização óptica, a agregação de impacto,
a decisão de recuperação do worker e o formatador de avisos, mas não
invoca o worker, persistência, fila, clientes HTTP externos ou leitura de
segredos. Não grava incidentes nem altera histórico e mapas operacionais.
A resposta divulga apenas agregados e topologia fictícia, sem logins,
identificadores de assinantes ou coordenadas individuais.
A autenticação e auditoria HTTP normais continuam em vigor.

A aprovação dos resultados esperados não homologa mapeamentos reais,
integração com o provedor, tempos de coleta ou entrega de Telegram.
Para esses itens, use o [guia de piloto](piloto-incidentes-pon.md) em uma
PON controlada. Nenhuma migração ou configuração extra é necessária.
