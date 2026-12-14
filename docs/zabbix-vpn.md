# Ativar monitoramento Zabbix pela VPN (VM com interface no Windows)

Este roteiro é para uma **instalação base existente** (API/PostgreSQL/Redis no
Ubuntu, frontend Vite no Windows por túnel SSH). Não instala outro Zabbix, não
instala a VPN nem altera o Zabbix do provedor. Em uma instalação nova com Caddy
e configuração de produção, use [o outro roteiro](piloto-zabbix-netbox.md).
É possível ligar só o Zabbix, sem NetBox, RADIUS ou Telegram.

## 1. Solicitar ao provedor

- Perfil de VPN **compatível com Ubuntu/Linux** (tipo de cliente, instruções e
  perfil emitidos pelo responsável). Pedir acesso de menor privilégio, rota
  apenas às redes autorizadas, DNS interno e regra de firewall de saída
  da VM para o frontend/API do Zabbix. Evitar VPN com rota padrão se não for
  necessária, para manter o SSH do Windows e permitir a atualização da VM.
- URL privada HTTPS oficial do frontend Zabbix (exemplo fictício:
  `https://zabbix.noc.example.test/zabbix`), porta e, se necessário, PEM público
  da CA interna. O nome/IP da URL precisa constar no certificado válido.
- Usuário dedicado somente leitura e token de API associado, com validade.
  ID numérico de um grupo piloto contendo uma OLT e, se possível, um
  switch/roteador. Não confundir o grupo de hosts com o número do dashboard.
  Autorizar os métodos `hostgroup.get`, `host.get`, `item.get`,
  `problem.get`, `trigger.get`; `apiinfo.version` é público.
  Consulte a [API do Zabbix](https://www.zabbix.com/documentation/current/pt/manual/api)
  e [tokens](https://www.zabbix.com/documentation/current/en/manual/web_interface/frontend_sections/users/api_tokens).
- Identificar os templates e as chaves reais de disponibilidade, estado
  de PON, potência óptica e tráfego dos equipamentos. Confirmar as chaves
  de alarme integral/parcial da PON e os estados de normalização.

Não solicite conta de administrador nem acesso direto aos equipamentos para
esse piloto. Não coloque a configuração ou senha da VPN, token, IPs reais,
dados de clientes ou chave privada no GitHub, nem em mensagens de chat.

## 2. Onde conectar a VPN

```text
Windows (tela Maps NOC) ── SSH local:18000 → VM Ubuntu (API loopback:8000)
                                            └─ Docker: zabbix-poller
                                                 └─ VPN autorizada → API HTTPS Zabbix
```

Instale a VPN preferencialmente **dentro da VM**, seguindo as instruções do
provedor. Uma VPN ativa no Windows não garante que o adaptador NAT/bridge da
VM e as redes Docker encaminhem o tráfego por ela. Não abra a API Maps NOC
para a Internet nem troque o adaptador da VM sem avaliar o acesso SSH.
Após conectar, confirme no Windows que o SSH e o túnel ainda funcionam.

No SSH da VM, substitua o nome e o IP pelos fornecidos pelo provedor:

```bash
getent ahostsv4 zabbix.noc.example.test
ip route get 10.123.45.6
```

Uma rota esperada pode passar pela interface da VPN ou por um gateway
autorizado. Se a rede privada remota colidir com uma rede Docker/VM local,
peça ao responsável uma solução de endereçamento/roteamento; não mude
rotas, firewall ou sub-redes por tentativa. A resposta do ping não é requisito
para a API. A VPN fornece conectividade; **não renova certificados nem
converte HTTP em HTTPS**. Se o Zabbix atender apenas por HTTP, solicite
um endpoint HTTPS autorizado antes de usar o token. Não use `curl -k`
ou desative a verificação de TLS, mesmo dentro da VPN.

## 3. Preparar o Maps NOC

Atualize a VM (migrações através de **045**) e o Windows conforme
[operação em escala](operacao-em-escala.md), com backup validado. Faça isso
antes de ativar o coletor e preserve o projeto e seus dados existentes.

No terminal da VM, na pasta do repositório:

```bash
cd ~/Maps-Noc
bash scripts/zabbix-pilot.sh --prepare
nano .env.zabbix-pilot
```

O arquivo local é ignorado pelo Git e nunca substituído pelo roteiro.
Preencha a URL e os grupos autorizados. Mantenha a frequência inicial de
60 segundos. Se o certificado usar CA privada, preencha
`ZABBIX_CA_FILE=/run/soul-zabbix/ca.pem`; para CA pública, deixe vazio.
O arquivo não contém token. As credenciais permanecem em arquivos montados
somente leitura no contêiner do coletor.

Prepare a pasta e o segredo, preservando um token existente:

```bash
sudo test -d .secrets || sudo install -d -o root -g root -m 0700 .secrets
sudo test -d .secrets/zabbix || sudo install -d -o root -g 10001 -m 0750 .secrets/zabbix
sudo test -e .secrets/zabbix/token || sudo install -o root -g 10001 -m 0640 /dev/null .secrets/zabbix/token
sudo nano .secrets/zabbix/token
sudo chown root:10001 .secrets/zabbix/token
sudo chmod 0640 .secrets/zabbix/token
```

Cole somente o token no editor local (sem aspas/variável). Se já existe
e está válido para o grupo piloto, não o substitua. Confira que o diretório
permite travessia e leitura ao GID 10001; não exponha o segredo com `cat`.
Para CA privada, use o arquivo recebido e conferido por canal confiável:

```bash
sudo install -o root -g 10001 -m 0640 /caminho/ca-zabbix.pem .secrets/zabbix/ca.pem
```

Não substitua um certificado existente sem verificar a origem.

## 4. Conferir e iniciar apenas o coletor

O padrão do script é o projeto `soul-maps-noc-limpo`. Para instalação base
com outro projeto, defina explicitamente `SOUL_VM_PROJECT` com o nome
conferido em `sudo docker compose ls`. A instalação alvo, o checkout e
seu volume PostgreSQL precisam existir e coincidir. Não execute com sudo
no script inteiro; autorize somente Docker não interativo:

```bash
cd ~/Maps-Noc
sudo -v
export SOUL_DOCKER_SUDO=1
# Este comando não transmite token, não inicia coletor persistente.
bash scripts/zabbix-pilot.sh --network
# Este confere banco/migrações, token, grupo e métodos somente leitura.
bash scripts/zabbix-pilot.sh --check
# Apenas quando os dois estiverem OK, inicie a coleta de verdade:
bash scripts/zabbix-pilot.sh --start
```

O pré-teste constrói a imagem do coletor, se necessário, e executa
contêineres temporários na mesma rede Compose, sem dependências ou
migrações. O teste de rede valida TLS e a resposta JSON-RPC pública
`apiinfo.version` (sem autenticação); o segundo testa acesso de leitura
limitado a um grupo/host piloto com itens habilitados, sem baixar a coleta
completa. O teste identifica se a VPN/DNS/rota e TLS funcionam **também no
Docker**, não só na VM. Não confunda sucesso do teste com coleta de dados.

O comando de início repete os pré-testes e só sobe `zabbix-poller`, sem
recriar API, banco, Redis ou frontend; recusa coletor duplicado em execução
e worker de incidentes ativo no projeto. O perfil de piloto força modo
real e grupos obrigatórios, conexão direta sem proxy HTTP e token por
arquivo. Aguarda uma nova coleta válida (aproximadamente dois minutos).
A coleta usa todos os hosts visíveis dos grupos escolhidos: **comece com
grupo pequeno**. Se a primeira coleta não for confirmada, o coletor fica
rodando para diagnóstico; não é sucesso. Pare-o se necessário.

```bash
bash scripts/zabbix-pilot.sh --status
# Logs locais, se necessário:
sudo docker compose -p soul-maps-noc-limpo -f compose.yaml -f compose.zabbix-pilot.yaml --env-file .env.zabbix-pilot --profile zabbix logs --tail=30 zabbix-poller
# Desativar somente o coletor:
bash scripts/zabbix-pilot.sh --stop
```

O status verifica o cache local com a configuração efetivamente instalada
no contêiner, exigindo modo live, coleta recente sem falha, grupos/instância
correspondentes e hosts/itens ativos. Reporta quantidades, não nomes dos
hosts nem tokens. Amostras numéricas recentes podem ser zero; isso não prova
monitoramento óptico. Se mudar o arquivo de configuração, faça uma parada e
nova ativação deliberada. Se a VPN cair, o cache anterior fica desatualizado
ou indisponível. Perda de visibilidade do grupo obrigatório ou hosts fora
do escopo rejeita a coleta; não substitui o cache anterior por um snapshot
vazio. O coletor tentará novamente sem reconfigurar a VPN.

## 5. Homologar no Maps NOC

- Abra **Zabbix → Hosts e itens** e compare com o Zabbix real: horários,
  disponibilidade e alarmes ativos. Depois use **Zabbix → Assistente**
  para conferir e vincular uma OLT e um switch cadastrados ao host correto.
- Em **Mapeamentos**/ficha óptica, associe somente chaves verificadas
  de PON (total/parcial + recuperação), RX/TX em dBm, tráfego e status
  de interface; não deduza de nomes de fabricante nem de LED.
- Confirme um POP, uma PON e três CTOs; compare a fonte com o mapa e
  os LEDs. O monitoramento de equipamentos pode funcionar sem RADIUS.
  Contagem real de PPPoE e localização da ruptura por CTO exigem
  [correlação e Accounting](piloto-incidentes-pon.md). NetBox é opcional
  para a coleta Zabbix, útil para inventário.
- Mantenha Telegram desabilitado. Use o Laboratório de incidentes
  sintético para ensaiar alarmes; não derrube links ou clientes para testar.
- Para atualizar a VM posteriormente, pare o coletor com `--stop` em
  janela aprovada, execute o atualizador seguro com backup e migrações e
  depois reative-o com `--start`. Se a VM reiniciar, o Docker pode
  reiniciar o coletor ativo; a VPN também precisa estar conectada.
  A automação de reconexão depende do tipo de VPN autorizado.

**Aceitação:** acesso HTTPS a partir do contêiner → token e grupos válidos →
coleta live nova → host/porta vinculados → leitura com horário válido no mapa.
O piloto só está homologado após comparar com os valores reais. VPN,
Docker na VM e Zabbix do provedor requerem teste naquele ambiente.
