# Central de integrações e conciliação do inventário

Abra **Integrações → Testar fontes**. O botão da fonte inicia uma consulta
de leitura na VM, usando apenas a configuração e credenciais já instaladas
pelo administrador. O navegador não envia endereço, token, login PPPoE nem
recebe os dados brutos. Na instalação autenticada, o painel é restrito a
operadores e administradores; mantenha o modo não autenticado apenas local.

| Fonte | O que a tela verifica | O que o teste não confirma |
| --- | --- | --- |
| Zabbix | Consulta dos grupos piloto, um host e leitura de itens | Coletor em execução, todos os itens, amostras recentes ou chave PON correta |
| NetBox | GET de uma página curta de POPs, equipamentos e interfaces | Permissões de todos os recursos opcionais ou ausência de conflitos na importação |
| RADIUS | Uma sessão pelo adaptador de Accounting configurado | Feed de localização, cobertura por PON ou atualidade de toda a fonte |

Desabilitado e demonstração não são testes externos. O estado **Escopo sem
confirmação** pode significar fonte acessível sem registros no recorte; não
é prova de falha de rede. As categorias de erro são orientações, não mostram
a mensagem original do servidor. Nenhum teste abaixa o nível de TLS. Para
a validação de implantação mais ampla, mantenha o procedimento em
[Zabbix e NetBox na VM](piloto-zabbix-netbox.md).

## Zabbix: habilitação opcional na VM

O token do coletor segue isolado. Para habilitar apenas o teste da tela,
crie no Zabbix uma credencial de leitura separada e restrita ao grupo piloto.
Instale seu token em `.secrets/zabbix-probe/token`, legível pelo processo da API
e somente pelo usuário/grupo autorizados; mantenha o diretório fora do Git.
Se houver CA privada, monte seu PEM público no mesmo diretório e defina
`SOUL_ZABBIX_PROBE_CA_FILE=/run/soul-zabbix-probe/ca.pem` no ambiente Compose.
Use a URL HTTPS válida em `ZABBIX_URL` e o grupo em `ZABBIX_GROUP_IDS`.

Valide a combinação de arquivos na implantação de produção antes da
atualização planejada da API (preserve o mesmo arquivo de ambiente, nome
de projeto e volumes usados na implantação):

```bash
docker compose --env-file .env.production \
  -f compose.yaml -f compose.production.yaml -f compose.integration-probes.yaml \
  --profile inventory config --quiet
```

Inclua a sobreposição opcional nas próximas invocações de Compose da
implantação que usarão essa configuração. Em desenvolvimento leve, omita
o arquivo de produção. Ela não ativa o coletor nem importa equipamentos;
o botão permanece desabilitado se a sobreposição não for usada. Não
cadastre token no navegador e não contorne falha de HTTPS.

## Vínculos pendentes

A aba mostra OLTs, switches, roteadores e servidores sem vínculo local único
com NetBox ou sem host monitorado e visível no cache Zabbix. Filtre por POP.
O cache rotula demonstração ou origem real e informa o último sucesso.
A lista não exige que todos os ativos estejam nas duas fontes. Sem vínculo
não significa equipamento offline. Para alterar o vínculo Zabbix, use o
mapeamento específico, não a importação NetBox.

No **NetBox → Analisar**, comece com um POP e confira o que aparece como
**Vincular existente**, **Criar** ou **Conflito**. A conciliação usa o ID remoto
já confirmado ou evidência exata e não ambígua no mesmo POP. Série divergente,
IP/nome que apontam para candidatos diferentes, vínculos múltiplos ou rótulo
de porta não correspondente em equipamento com portas cadastradas precisam
ser conferidos. A prévia não aproxima nomes de portas nem cria uma porta
nova para substituir uma existente de nome incerto. A ação **Aplicar
importação** pode vincular registros existentes mesmo sem novos cadastros.
Nunca edita a fonte externa. Os IDs locais, conexões físicas e campos já
preenchidos são preservados; conflitos não são aplicados.

A atualização da API invalida prévias antigas ainda não aplicadas. Gere uma
nova análise após instalar a versão ou quando o inventário mudar entre a
prévia e a confirmação. Teste inicial em POP autorizado e somente leitura
das fontes, antes de aprovar qualquer gravação no inventário local.

## Implementação

- `POST /api/v1/integrations/{fonte}/test` (fonte fixa; operação sem parâmetros
  de conexão, sem mutação de dados da fonte). Uma consulta em execução por
  fonte e por processo e janela de 6 s antes de repetir.
- `GET /api/v1/integrations/unconfirmed-equipment` (transação somente leitura,
  filtro por POP e cursor pelo identificador local; não lê assinantes).
- Prévia NetBox guarda uma impressão digital dos registros locais relevantes
  para a conciliação. Aplicação revalida essa impressão sob bloqueio
  transacional antes de escrever. Vínculos por ID preservam os registros
  físicos. Paginação NetBox recusa URLs fora da API configurada.
- Sem alteração do esquema. Os testes usaram fontes sintéticas e banco
  PostgreSQL/PostGIS descartável; a conectividade real fica para homologação.
