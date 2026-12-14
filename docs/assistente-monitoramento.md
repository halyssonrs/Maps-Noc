# Configuração assistida do monitoramento

Com a aplicação atualizada e uma coleta recente do Zabbix autorizada, abra
**Zabbix → Assistente** como **administrador**. A configuração de hosts e
portas usa as mesmas permissões administrativas do painel Zabbix existente.

1. Selecione um POP piloto. Use o código, nome ou modelo para recortar o
   lote. Aparecem OLTs, switches, roteadores e ONUs do POP, incluindo ONUs
   já registradas em PON desse POP.
2. Opcionalmente marque **Conferir uma amostra de Accounting no RADIUS**.
   A prévia consulta até 50 logins distintos de serviços ativos já
   correlacionados. A resposta só mostra contagens, nunca logins, coordenadas
   de assinantes ou o conteúdo das sessões. Falta de sessão não significa
   queda. O NetBox é conferido pelos vínculos já importados de equipamentos e
   portas, sem consultar ou alterar o NetBox nessa etapa.
3. Clique **Gerar prévia de vínculos**. Confira identidade e templates do
   host, a chave e a unidade da métrica, divergências da correlação OLT e
   conflitos NetBox. Quando a regra é inconclusiva, volte à aba **Hosts e
   itens** ou **Mapeamentos** para revisão manual.
4. Marque somente as sugestões que conferiu. Marcar uma porta que depende
   de um host novo também seleciona esse host e o mostra na lista. Revise
   a seleção, marque a confirmação e clique **Aplicar vínculos selecionados**.
   Não há gravação no Zabbix, NetBox ou RADIUS. A única escrita é no banco
   local do Maps NOC, incluindo histórico de alterações nas portas.

O cache de demonstração é rotulado e não permite aplicar. Um vínculo de
host depende de código físico ou série exatos, ou de nome exato e
fabricante/modelo confirmados no template. Identidades concorrentes locais
ou remotas não são adotadas; vínculos existentes nunca são substituídos.

O assistente não deduz OID ou alias por proximidade, palavra solta,
foto ou número de porta:

- **Interface/LED:** requer o formato reconhecido
  `net.if.status[ifOperStatus.N]`, nome operacional com o rótulo exato,
  uma única chave ativa e suportada, amostra recente sem unidade e valor
  IF-MIB 1 ou 2. Em PON, isso é estado da interface, não alarme de
  serviço, queda total/parcial ou estado dos assinantes.
- **PON:** regra já cadastrada por fabricante/template é conferida com
  rótulo exato e valores explicitamente definidos. Não é sobrescrita
  mesmo se temporariamente não houver amostra.
- **ONU independente:** a sugestão de RX exige um host identificado,
  entrada óptica única, chave/nome reconhecidos e leitura em dBm válida.
- **ONU via OLT:** quando a PON, ONU, CTO e host da OLT já foram
  revisados, pode aparecer **Baixar proposta óptica (JSON)**. É apenas
  um trecho de regras no formato existente: exige continuidade
  documentada e inequívoca, chave `onu.rx[{pon},{onu_id}]` com leitura
  válida no host correto e limite de RX já cadastrado na porta. Não
  substitui configuração atual, não adivinha potência mínima e não
  ativa alertas.

### Verificar a proposta óptica antes de instalar

Combine apenas as entradas revisadas de `optical` com uma **cópia** do
arquivo JSON de diagnóstico já utilizado, sem substituir as demais
seções nem duplicar uma regra para a mesma ONU. Com o mesmo arquivo de
ambiente e projeto Compose da instalação, valide a cópia pela API já
instalada, sem gravar nem alterar o contêiner:

```bash
docker compose exec -T api python -c 'import sys; from app.diagnostics import Rules; Rules.model_validate_json(sys.stdin.buffer.read()); print("Estrutura válida")' < regras-revisadas.json
```

Guarde backup do arquivo anterior; só instale a cópia revisada no
caminho autorizado que alimenta `SOUL_DIAGNOSTIC_RULES_FILE` durante uma
janela planejada. O assistente não instala arquivos, reinicia serviços ou
altera os segredos da VM. Arquivo válido não confirma que a coleta ou
a topologia estão corretas; valide um POP piloto conforme
[guia de incidentes PON](piloto-incidentes-pon.md).

### Contrato

`POST /api/v1/monitoring/assistant/preview` lê inventário e cache de forma
consistente e só chama o RADIUS autorizado se solicitado explicitamente
e houver logins já correlacionados. `POST /api/v1/monitoring/assistant/apply`
recalcula as sugestões no servidor, sem chamar as fontes externas. Usa
bloqueio transacional de topologia e vínculos, verifica revisão de portas
e rejeita uma prévia modificada ou seleção inconsistente. Sem migração
de banco, dependência nova ou configuração instalada automaticamente.
