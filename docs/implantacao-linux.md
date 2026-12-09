# Manual de implantação em VM Linux

O perfil de produção executa a interface React e o proxy HTTPS no Caddy, a API FastAPI e o PostgreSQL 17 com PostGIS. O Prometheus recebe métricas da API. O coletor Zabbix é opcional. O primeiro banco de produção é criado vazio, com migrações e sem dados de demonstração.

## 1. Preparar a VM

Use uma distribuição Linux suportada pelo Docker Engine, como Ubuntu Server 24.04 LTS, com Docker Compose 2.24.4 ou posterior. Para o primeiro piloto, comece com 4 vCPU, 8 GB de RAM e armazenamento SSD. Confirme latência, memória e crescimento de banco e backups com o volume de serviços do provedor. Configure relógio sincronizado, acesso SSH administrativo restrito e criptografia do volume que contém o Docker e os segredos, com LUKS ou criptografia de volume da nuvem.

Instale Docker Engine com o plugin Compose pelo repositório oficial e confira `docker version` e `docker compose version`. Instale também Git, age, curl e util-linux na VM. Restrinja o acesso ao daemon Docker aos administradores do host. [Instalação do Docker Engine no Ubuntu](https://docs.docker.com/engine/install/ubuntu/)

Use DNS e firewall da VM ou regras de rede do provedor para permitir TCP 80 e 443 do público autorizado. Em rede privada, restrinja a origem à VPN ou rede do NOC. O exemplo abaixo assume instalação em `/opt/soul-maps-noc` e execução como administrador do host.

```sh
git clone https://github.com/halyssonrs/Maps-Noc.git /opt/soul-maps-noc
cd /opt/soul-maps-noc
git rev-parse HEAD
apt-get install -y age curl openssl util-linux
bash scripts/init-production.sh
```

## 2. Definir domínio, TLS e segredos

Edite `.env.production`. Use somente o hostname em `SOUL_DOMAIN`, sem esquema, caminho ou porta. Aplique as variáveis tanto à API quanto ao Caddy com o script de produção.

| Variável | Uso |
| --- | --- |
| `SOUL_DOMAIN` | Nome canônico que os operadores abrirão no navegador |
| `SOUL_TLS_ISSUER` | `acme` para DNS público validável pelo emissor ou `internal` para a CA privada do Caddy |
| `SOUL_BIND` | Interface IPv4 da VM, como o IP privado da VPN. O exemplo inicial usa `127.0.0.1` |
| `SOUL_DATABASE_NAME` | Banco ativo. O padrão é `soul_maps_noc` |
| `SOUL_RADIUS_SOURCE` | `disabled`, `postgres`, `mysql`, `rest` ou `demo` para homologação |
| `SOUL_EXPECT_ZABBIX` | Use `true` quando o coletor estiver habilitado |

Para ACME, aponte DNS para a VM e permita a validação externa nas portas 80/443. Persista os volumes `caddy_data` e `caddy_config`. Com emissão interna, distribua apenas o certificado público da CA aos clientes autorizados depois da primeira inicialização. Faça a conferência do fingerprint por um canal administrativo antes de instalar a CA. [HTTPS automático do Caddy](https://caddyserver.com/docs/automatic-https)

O script `bash scripts/init-production.sh` prepara a configuração e os segredos locais. Em uma instalação existente, não substitui o arquivo de configuração nem os valores já criados para o PostgreSQL e a API.

O grupo numérico 10001 corresponde ao processo da API e do coletor. Use `root:10001` e modo `0640` nos arquivos de integração que esses serviços precisam ler. O arquivo de administração do PostgreSQL fica reservado ao banco e aos serviços operacionais privilegiados.

## 3. Instalar e validar o acesso

```sh
bash scripts/production.sh config --quiet
bash scripts/production.sh up -d --build --wait
bash scripts/production.sh ps -a
bash scripts/production.sh logs --tail=80 postgres inventory-migrate api web
bash scripts/production.sh run --rm --no-deps account-admin create admin-noc admin
```

Digite a senha no prompt do terminal. Crie contas individuais com `operator` e `viewer`. Use o endereço HTTPS do domínio configurado para a interface. Para CA interna, copie o certificado pelo canal administrativo e instale-o no cliente ou passe seu caminho em `CURL_CA_BUNDLE` no teste. O certificado público pode ser extraído por `bash scripts/production.sh cp web:/data/caddy/pki/authorities/local/root.crt ./soul-root.crt`.

```sh
bash scripts/test-production.sh https://noc.example.test
```

Esse teste percorre o proxy real, verifica o certificado, a resposta de saúde, a proteção de inventário e correlação e o isolamento das rotas internas. Entre também no navegador com uma conta de cada perfil. Procure as métricas no Prometheus e o evento de entrada na aba **Auditoria** da conta administrativa.

## 4. Contas, perfis e dados dos assinantes

| Perfil | Acesso |
| --- | --- |
| `viewer` | Resumo agregado do Zabbix, sem cadastros, sessões, identificadores ou mapa de assinantes |
| `operator` | Inventário, mapa, cadastro, correlação, consultas RADIUS e leitura de hosts e itens Zabbix |
| `admin` | Permissões do operador, configuração e sincronização do Zabbix e consulta dos eventos de auditoria |

As contas são locais. Depois de criar a **primeira conta administrativa** pelo comando acima, entre com ela pelo HTTPS e abra **Usuários** na barra superior. Cadastre com **Administrador** (admin do Maps NOC, não root da VM) ou **Somente leitura** (apenas o resumo agregado de monitoramento). A tela lista contas e não mostra senhas. Cadastros são auditados sem segredos. A migração 021 habilita esse fluxo; o perfil Operador existente não é alterado.

A migração 022 limita o sistema a **três contas com perfil Administrador**, tanto no painel quanto pelo CLI. Desativar um administrador não libera a vaga: para liberar, altere seu perfil pelo CLI (por exemplo, `role nome-do-usuario viewer`), sem remover o último administrador ativo. Se já houver mais de três administradores, a migração para sem alterar contas; revise quais devem manter o perfil antes de repetir a atualização.

O CLI permite criar, trocar senha, alterar perfil, desativar e reativar. Cada uma dessas mudanças revoga as sessões existentes da conta alterada. A sessão tem duração máxima de oito horas. A proteção de login limita tentativas numa janela de cinco minutos por conta, origem e orçamento global.

```sh
bash scripts/production.sh run --rm --no-deps account-admin create operador-noc operator
bash scripts/production.sh run --rm --no-deps account-admin password operador-noc
bash scripts/production.sh run --rm --no-deps account-admin role operador-noc viewer
bash scripts/production.sh run --rm --no-deps account-admin disable operador-noc
bash scripts/production.sh run --rm --no-deps account-admin enable operador-noc
```

Use senhas individuais com pelo menos 14 caracteres. Revogue contas inativas ao mudar a equipe. Mantenha ao menos uma conta administrativa além do acesso controlado de recuperação à VM. Para identificar quem executou uma operação de contas pelo CLI, registre e controle as sessões administrativas do sistema operacional.

A aplicação registra autenticações, tentativas limitadas, operações de cadastro e administração, consultas de dados protegidos e recusas por perfil. A auditoria correlaciona início e resultado com um identificador e mantém nomes de operações fora dos parâmetros de negócio. Defina retenção para os eventos, os dados do inventário e os backups conforme o processo interno. Limite os usuários autorizados a exportar arquivos ou acessar discos e dumps. Faça cópia fora da VM com controle de acesso e retenção. O banco lê e grava dados em claro dentro do volume, que deve estar criptografado pela VM ou pelo provedor. O backup lógico produzido pelo script é cifrado antes de ser persistido.

A interface de produção usa cartografia esquemática local e geocodificação externa desativada. Isso evita o envio de buscas e regiões visualizadas a serviços públicos. Use essa configuração para validar os controles de privacidade antes de habilitar cartografia ou geocodificação hospedadas pela própria organização.

## 5. Integrações somente leitura

Para instalar o **Zabbix e o NetBox juntos em uma VM nova**, siga o [guia do piloto](piloto-zabbix-netbox.md). Ele reúne configuração, credenciais e pré-testes no Docker.

Valide primeiro com os exemplos fictícios em ambiente descartável. Em produção, solicite as contas de menor privilégio ao responsável pela fonte. Siga o formato dos arquivos de segredo documentado nas seções Zabbix e RADIUS do README. Configure as conexões por TLS com validação do servidor. Se for necessária uma CA adicional, monte o certificado no contêiner correspondente com leitura apenas e aponte a configuração da integração para o caminho montado.

Para iniciar o Zabbix, configure `SOUL_ZABBIX_MODE=live`, `ZABBIX_URL`, os IDs obrigatórios em `ZABBIX_GROUP_IDS` e `.secrets/zabbix/token`. Use em todas as próximas operações a variante que inclui esse coletor, por exemplo:

```sh
bash scripts/production.sh --profile zabbix up -d --build --wait
```

O RADIUS parte desabilitado. Selecione a origem e crie seu arquivo em `.secrets/radius/`. Recrie a API depois da alteração. Restrinja as conexões de saída da VM aos serviços permitidos. Valide a consulta com uma conta operacional antes de liberar o acesso da equipe.

O painel NOC usa WebSocket na mesma origem em `/api/v1/noc/stream`. Ao acrescentar outro proxy antes do Caddy, encaminhe o upgrade da conexão pelo host HTTPS canônico. Em caso de reconexões repetidas, verifique o proxy e se o navegador está no domínio configurado. Os itens RX/TX do backbone são configurados no painel por um administrador.

## 6. Monitorar e diagnosticar

O Prometheus permanece na porta 9090 de loopback da VM. Abra uma sessão SSH com encaminhamento local e acesse o painel em `http://127.0.0.1:9090` a partir da estação administrativa.

```sh
ssh -L 9090:127.0.0.1:9090 operador@noc.example.test
bash scripts/production.sh exec -T prometheus promtool check config /etc/prometheus/prometheus.yml
```

Consulte **Targets** e **Alerts**. As regras cobrem ausência de coleta da API, banco indisponível, atraso ou falha do Zabbix quando habilitado, falhas de auditoria e erros HTTP. A entrega avalia alertas no Prometheus. Para envio a plantonistas, conecte-o a um Alertmanager da organização e teste o roteamento. Monitore também uso de disco, memória, expiração de certificados e a última cópia externa com o monitoramento da VM. Para acompanhamento remoto, use uma sonda HTTPS autorizada em `/api/v1/health`. [Configuração do Prometheus](https://prometheus.io/docs/prometheus/latest/configuration/configuration/)

| Sintoma | Onde verificar |
| --- | --- |
| HTTPS indisponível | DNS, interface publicada, firewall, logs do Caddy e confiança na CA |
| API retorna 503 | Saúde do Postgres e saída de `inventory-migrate` |
| Login dá 403 | URL no navegador e valor de `SOUL_DOMAIN` |
| Login dá 429 | Aguarde a janela de tentativas e confira repetição automatizada |
| Zabbix atrasado | Estado do perfil `zabbix`, credencial de leitura, grupo e rede até o servidor |
| RADIUS indisponível | Tipo de fonte, permissões do segredo, TLS e disponibilidade da origem |
| Backup atrasado | `systemctl list-timers soul-backup.timer`, `journalctl -u soul-backup.service` e cópia externa |

## 7. Backup e cópia externa

Gere uma identidade age em uma estação de recuperação. Guarde o arquivo privado em cofre fora da VM e copie apenas a linha pública de destinatário para `.secrets/backup-recipients.txt`. O script cria um dump lógico consistente do banco ativo, cifra o fluxo com age e grava os arquivos `.dump.age` e `.sha256`. O PostgreSQL restaura permissões locais via migração. Segredos da aplicação, configuração do host e volumes do Caddy exigem cópias operacionais separadas, protegidas pelo mesmo processo. [pg_dump do PostgreSQL 17](https://www.postgresql.org/docs/17/app-pgdump.html) · [Formato de criptografia age](https://github.com/FiloSottile/age)

```sh
# Estação de recuperação
umask 077
age-keygen -o soul-recovery.agekey
age-keygen -y soul-recovery.agekey

# VM, após provisionar os destinatários públicos
bash scripts/backup.sh
install -m 0644 infra/production/soul-backup.service infra/production/soul-backup.timer /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now soul-backup.timer
systemctl list-timers soul-backup.timer
```

O timer executa diariamente às 03:00 UTC. Ajuste o caminho do unit se a instalação estiver fora de `/opt/soul-maps-noc`. Copie os arquivos cifrados e os checksums para armazenamento independente. Confirme o backup pelo journal e pela presença da cópia externa. Defina retenção conforme a capacidade e o prazo exigido. Como ponto de partida, valide um RPO de até 24 horas para backup diário e meça o RTO num ensaio de recuperação. Uma falha entre a execução local e a cópia externa pode ampliar o RPO.

## 8. Atualizar e migrar

Escolha um commit revisado, registre o hash atual e prepare a janela de manutenção. Se o coletor Zabbix estiver ativo, acrescente `--profile zabbix` aos comandos de produção.

```sh
git rev-parse HEAD
git fetch origin main
bash scripts/production.sh stop web api
# Caso ativo, pare também o zabbix-poller.
bash scripts/backup.sh
git switch --detach COMMIT_APROVADO
bash scripts/production.sh config --quiet
bash scripts/production.sh build api web
bash scripts/production.sh run --rm inventory-migrate
bash scripts/production.sh up -d --build --wait
bash scripts/test-production.sh https://noc.example.test
```

`inventory-migrate` registra versões em `noc.schema_migration`, usa bloqueio transacional e aplica somente versões ausentes. A instalação atual executa 001 no bootstrap e 002 a 023 no serviço de migração. Se a migração falhar, verifique os logs antes de repetir. Se a atualização mudar o esquema e a versão anterior não puder operá-lo, restaure o backup anterior em um banco separado e volte o código ao commit correspondente. Não remova volumes como parte da atualização.

## 9. Restaurar e recuperar

Use um arquivo de backup confiável e a identidade age correspondente em armazenamento temporário criptografado. Inicie o PostgreSQL e use uma versão do código compatível com o backup. O script valida o checksum, cria um banco com nome novo, restaura em transação, reaplica migrações e permissões e invalida sessões recuperadas. Revise o resultado antes de promover o banco.

```sh
bash scripts/production.sh up -d --wait postgres
bash scripts/restore.sh /caminho/soul-HORARIO.dump.age /cofre/soul-recovery.agekey soul_restore_ensaio
```

Para ensaiar o acesso, faça o procedimento completo em uma VM segregada. Confira versão das migrações, login, contagens de clientes e serviços, caminhos ópticos, correlações e os últimos eventos de auditoria. Em caso de perda da VM, reinstale o mesmo commit, reponha segredos e Caddy pelo cofre ou reprovisione o TLS. Depois restaure o banco.

Para promover um banco restaurado na VM operacional, pare `web`, `api` e o coletor se estiver ativo. Configure `SOUL_DATABASE_NAME=soul_restore_ensaio` em `.env.production`, execute `bash scripts/production.sh up -d --build --wait` com os perfis utilizados e rode o teste HTTPS. Confirme o inventário e as integrações antes de reabrir o acesso. O banco anterior pode ser selecionado novamente pela mesma variável. Em recuperação por incidente, rotacione as credenciais que possam ter sido expostas e revise contas reativadas por efeito de um backup mais antigo.

## 10. Executar os testes de integração

Use um PostgreSQL/PostGIS descartável, com schema e fixtures fictícias do perfil de desenvolvimento, e rode a partir de `apps/api`:

```sh
python -m pip install -r requirements-test.txt
SOUL_INVENTORY_TEST_DB=1 SOUL_DATABASE_URL='postgresql://localhost/soul_test' python -m pytest -q
```

A URL aponta para um banco descartável com migrações e fixtures. Ajuste a autenticação local pelo mecanismo padrão do PostgreSQL. Os testes escrevem e excluem dados fictícios. O teste do frontend de autenticação usa resposta simulada e pode ser executado em `apps/web` com `npm ci`, `npx playwright install chromium` e `SOUL_TEST_AUTH=true npm test -- auth.spec.ts`. Complete a validação no Linux com o teste HTTPS do item 3 e um ensaio de backup e restauração do item 9.


## Auditar dados de demonstração existentes

Desativar o modo de demonstração impede nova carga automática, mas não apaga um banco existente. Se você está saindo de uma instalação antiga onde o coletor rodava em demo, pare esse coletor antes da auditoria; não pare um coletor que já esteja em modo real. No Compose base, o comando é `sudo docker compose --profile zabbix stop zabbix-poller`.

A partir da raiz do repositório atualizado, escolha o modo que corresponde à sua instalação:

```bash
sudo bash scripts/audit-demo.sh base
# Ou, na instalação com .env.production:
sudo bash scripts/audit-demo.sh production
```

Se você usou um nome de projeto diferente do padrão, acrescente `--project-name NOME`. O script só lê o banco existente; não inicia contêineres, não imprime segredos e não remove dados. Ele lista **candidatos que coincidem com identificadores das cargas de teste** (inclusive códigos genéricos que podem ter sido usados em registros reais). Revise a origem e as dependências e faça um backup antes de arquivar itens confirmados. Não use a lista como comando de exclusão, não derrube os volumes e não presuma que dados fictícios criados manualmente sejam reconhecidos.
