# Nova VM: piloto Zabbix e NetBox

Este guia prepara o **Maps NOC** para ler um Zabbix e um NetBox já instalados. Não instala nem altera esses sistemas. Use uma VM Linux autorizada, com DNS e rota para os dois serviços, Docker Engine com Compose 2.24.4 ou mais recente e OpenSSL. Não é preciso usar a mesma sub-rede, abrir uma porta pública ou mover a instalação antiga. O contexto de produção executa Caddy e PostgreSQL e não carrega inventário fictício.

## 1. Preparar a VM nova

Clone o repositório e entre na raiz. Não copie toda a pasta de segredos da VM anterior.

```bash
git clone https://github.com/halyssonrs/Maps-Noc.git
cd Maps-Noc
sudo bash scripts/init-production.sh
sudo nano .env.production
```

O script cria o arquivo de configuração e as senhas locais do banco sem sobrescrever conteúdo existente. Não inicia contêineres. Em `.env.production`, defina `SOUL_DOMAIN` e `SOUL_BIND` (IP privado da *nova VM* se o painel precisar ser aberto de outro computador) conforme o [manual de produção](implantacao-linux.md#2-definir-domínio-tls-e-segredos). Mantenha o painel restrito à rede autorizada. A CA do painel Maps NOC e a CA dos serviços de origem são assuntos distintos.

Para o piloto, ajuste as linhas de integração já presentes no arquivo. **São valores fictícios de exemplo**:

```dotenv
SOUL_ZABBIX_MODE=live
ZABBIX_URL=https://zabbix.noc.example.test/zabbix
ZABBIX_GROUP_IDS=123
ZABBIX_INTERVAL_SECONDS=60
NETBOX_URL=https://netbox.noc.example.test
NETBOX_TIMEOUT=20
```

Use o endereço do frontend Zabbix, sem URL de dashboard. O NetBox aceita a base com ou sem `/api`. Não use HTTP ou IP sem SAN correspondente no certificado. O grupo piloto é obrigatório no modo real da produção. `SOUL_EXPECT_ZABBIX` pode ficar no padrão `false` durante o piloto; deixar o painel acessível ajuda a diagnosticar uma interrupção do coletor.

## 2. Contas de leitura, tokens e certificados

- **Zabbix:** crie um usuário dedicado com leitura apenas ao grupo piloto (por exemplo, uma OLT e um switch). Coloque o **ID numérico do grupo de hosts** na configuração, não o ID do dashboard. Permita `hostgroup.get`, `host.get`, `item.get`, `problem.get` e `trigger.get`. Gere um token de API com validade. [Tokens do Zabbix](https://www.zabbix.com/documentation/current/en/manual/web_interface/frontend_sections/users/api_tokens)
- **NetBox:** use um usuário com permissões *view* para os tipos que a prévia consulta (sites, localizações, racks, fabricantes, modelos, equipamentos, interfaces, IPs, prefixos, VLANs e cabos). Restrinja os objetos ao piloto quando sua política permitir. Desative a permissão de escrita do token. A integração admite tokens v1 (NetBox 4.3.4) e v2 (onde disponíveis). [Autenticação do NetBox](https://netboxlabs.com/docs/netbox/integrations/rest-api/#authentication)

Em cada arquivo abaixo, cole **só o token**, sem aspas e sem nome de variável. Não envie tokens no chat ou no GitHub:

```bash
sudo nano .secrets/zabbix/token
sudo nano .secrets/netbox/token
sudo chown root:10001 .secrets/zabbix/token .secrets/netbox/token
sudo chmod 0640 .secrets/zabbix/token .secrets/netbox/token
```

Se as origens usam CA privada, obtenha os **certificados públicos da CA** por um canal confiável. Copie apenas os PEMs adequados e habilite as respectivas linhas em `.env.production`. Certificados com CA pública não precisam desses arquivos:

```bash
sudo install -o root -g 10001 -m 0640 /caminho/ca-zabbix.pem .secrets/zabbix/ca.pem
sudo install -o root -g 10001 -m 0640 /caminho/ca-netbox.pem .secrets/netbox/ca.pem
```

```dotenv
ZABBIX_CA_FILE=/run/soul-zabbix/ca.pem
NETBOX_CA_BUNDLE=/run/soul-netbox/ca.pem
```

Nunca copie chaves privadas. Mantenha a validação TLS ativa.

## 3. Validar e iniciar

A verificação usa contêineres temporários com a mesma rede, configuração e montagem de segredos dos serviços reais. Pode construir imagens, mas não inicia nem recria a aplicação ou o banco, não importa inventário e não imprime tokens.

```bash
sudo bash scripts/integrations.sh check
# Para isolar um problema:
sudo bash scripts/integrations.sh check zabbix
sudo bash scripts/integrations.sh check netbox
```

- **Zabbix OK:** o cliente negociou a versão e consultou um host dentro dos grupos autorizados e os métodos de coleta. Não cria alarmes nem exige que haja problema ativo.
- **NetBox OK:** o cliente fez GET nas rotas usadas pela prévia, solicitando só um registro por rota e sem seguir paginação. Ao menos um POP tem de estar visível.
- **Falha de conexão:** confirme DNS, rota e ACL **a partir da VM**, e se existe HTTPS no destino. **Erro de certificado:** confira a CA, validade e se o nome da URL está coberto pelo certificado. **Erro de autorização:** verifique a validade do token, o usuário, o grupo ou a rota mencionada no erro. HTTP 200 sem JSON não confirma que a API está operacional.

Na **VM nova**, execute:

```bash
sudo bash scripts/integrations.sh start
sudo bash scripts/production.sh --profile zabbix ps -a
sudo bash scripts/production.sh --profile zabbix logs --tail=40 zabbix-poller
```

O comando `start` roda as duas verificações novamente e só sobe a instalação se ambas passarem. Crie a primeira conta administrativa conforme o [manual de produção](implantacao-linux.md#3-instalar-e-validar-o-acesso). Não use `start` para atualizar uma instalação em produção sem seguir o procedimento de backup e atualização do manual.

## 4. Aceitar o piloto no painel

1. Aguarde `Coleta Zabbix concluída (live).` Abra **Zabbix**, confira o grupo e vincule uma OLT e um switch ao inventário. Compare disponibilidade, RX/TX e horário da última coleta com a origem. Não desligue links para criar alarmes.
2. Abra **NetBox**, selecione um POP e use **Analisar e criar prévia**. Revise tipos, contadores e possíveis conflitos. **Não clique em Aplicar** até confirmar o mapeamento e estar pronto para escrever no inventário local. O NetBox não recebe alterações.
3. Se precisar parar apenas o coletor, use `sudo bash scripts/production.sh --profile zabbix stop zabbix-poller`. O PostgreSQL e o painel não são parados por esse comando.
