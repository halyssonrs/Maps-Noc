# Mapa de utilização das fibras

Em **Mapa → Visualizações operacionais → Mapa de utilização das fibras**, consulte os cabos do recorte atual. A camada usa traçados já cadastrados e contabiliza fibras livres, ocupadas, reservadas e em manutenção. Abra **Inspecionar cabos** para buscar por código ou nome, ver a contagem e localizar um traçado.

| Cor | Na visão de todos os cabos |
| --- | --- |
| Rosa | Tem fibra em manutenção. |
| Amarelo | Tem fibra reservada e não tem manutenção. |
| Cinza | Cadastro incompleto ou capacidade nominal desconhecida, sem manutenção nem reserva. |
| Verde | Cadastro completo e tem pelo menos uma fibra livre. |
| Azul | Cadastro completo, sem fibra livre, com fibras ocupadas. |

Em um cabo misto, a cor da visão geral segue essa ordem. Com um filtro ativo, são destacados todos os cabos que têm pelo menos uma fibra do estado escolhido; selecione **Não documentadas** para conferir cadastros incompletos. As contagens permanecem separadas, mesmo quando o cabo tem só uma cor.

Reservas e manutenção respeitam o estado registrado. Uma ligação documentada ou o estado de ocupação retornado pelo inventário conta como ocupado, nunca como livre. Posições não cadastradas, duplicadas ou sem estado conhecido não contam como disponibilidade. Diferenças entre o modelo nominal e o inventário real são indicadas como cadastro incompleto; não são preenchidas automaticamente. Estado de inventário não confirma potência óptica, tráfego nem passagem de serviço. A visualização não usa dados de assinantes, não altera ligações, não consulta o Zabbix e não exige migração.
