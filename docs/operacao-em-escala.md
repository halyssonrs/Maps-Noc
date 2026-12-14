# Operação em escala e recuperação do Maps NOC

Este guia complementa o [manual de produção](implantacao-linux.md). Os
comandos de atualização abaixo são para **API na VM Linux (Compose base) e
interface Vite separada no Windows**. Não use esse atualizador na pilha
Caddy/HTTPS do Compose de produção. Nada é implantado nem agendado
automaticamente por baixar a nova versão.

## Mapa e saúde

A camada de clientes começa desligada. Sem ela, o mapa não monta os
marcadores GeoJSON dos assinantes a cada atualização do NOC. O contador
da camada mantém o escopo; a visualização operacional bloqueia a camada
de clientes enquanto o Painel NOC está aberto. O cadastro continua
acessível fora do painel. A API de inventário e a busca autorizada não
mudaram; isso é redução de processamento de mapa, não nova regra de
acesso nem redução do download inicial do inventário.

Uma medição local da projeção, com 12.000 clientes e 2.500 ativos
fictícios, passou de 1,78 ms para 0,70 ms de mediana em 100 rodadas.
A medição compara projetar toda a camada antes de descartá-la e omitir
a projeção quando oculta; não mede rede, GPU, banco ou capacidade de
produção. O navegador também exercita ativar a camada com 12.000
marcadores e removê-los ao abrir o NOC. Para reproduzir:

```bash
cd apps/web
npm ci
node benchmarks/map-projection.mjs
npm test -- tests/large-inventory.spec.ts
```

- `GET /api/v1/health`: sonda simples preexistente, sem dados de clientes.
- `GET /api/v1/noc/service-health`: para **Administrador/Operador**,
  no navegador já autenticado, em **Painel NOC → Saúde do sistema**.
  A consulta é manual; a tela expira a resposta após um minuto. Exibe
  estado de resposta da API, estado/versão do
  esquema e atualidade do cache Zabbix. Cache vencido ou ausente não faz
  a API declarar que o banco está fora. Sem consulta a equipamentos ou
  exposição de URL, segredo ou mensagem do servidor externo.
- Na VM, `curl --noproxy '*' -fsS http://127.0.0.1:8000/internal/ready`
  checa o esquema exigido pela API. Essa rota permanece interna no
  Compose com Caddy. O Compose base agora inclui a sonda no serviço API
  e preserva `unless-stopped` para os serviços permanentes quando
  recriados. Uma falha no healthcheck não reinicia o contêiner sozinha.

## Preparar uma chave de recuperação

Gere a identidade em um computador de recuperação confiável com o
programa `age` instalado. Não use a VM como cofre da identidade privada.

```bash
# Na estação de recuperação Linux:
umask 077
age-keygen -o soul-recovery.agekey
age-keygen -y soul-recovery.agekey > backup-recipients.txt
```

Guarde `soul-recovery.agekey` fora da VM. Transfira **apenas**
`backup-recipients.txt` pelo canal administrativo para sua pasta
pessoal na VM. Na VM, aplique:

```bash
cd ~/Maps-Noc
umask 077
mkdir -p .secrets
install -m 0644 ~/backup-recipients.txt .secrets/backup-recipients.txt
```

O destinatário é uma **chave pública**. O script rejeita destinatário
ausente. Instale o programa `age` na VM, por exemplo `sudo apt install age`
em Ubuntu, se necessário. O backup é cifrado antes de gravar no disco;
copie também para armazenamento protegido fora da VM e confira a
retenção e o espaço disponível. O dump não contém as configurações e
os segredos do host: esses exigem backup separado.

## Atualizar a VM e o Windows

Para a primeira atualização que introduz estes scripts, use o fluxo
manual com backup da documentação anterior. A partir daí:

```bash
# VM. Se seu Docker exige sudo, use o caminho abaixo. Se já tem acesso
# direto autorizado, omita sudo -v e SOUL_DOCKER_SUDO=1.
cd ~/Maps-Noc
sudo -v
SOUL_DOCKER_SUDO=1 bash scripts/update-vm.sh --check
# Copie o "Commit disponível" de 40 caracteres e revise-o:
SOUL_DOCKER_SUDO=1 bash scripts/update-vm.sh --apply COLE_O_SHA_COMPLETO_REVISADO
```

Se já habilitou a sobreposição `compose.integration-probes.yaml` no perfil
base, inclua `SOUL_VM_INTEGRATION_PROBES=1` tanto no `--check` como no
`--apply`, mantendo a configuração/segredos originais. O script recusa
outros arquivos Compose usados pela API atual; não reconstrói uma pilha
personalizada como se fosse base.

O projeto esperado é `soul-maps-noc-limpo`. A checagem confirma Compose,
PostgreSQL saudável, volume existente e checkout correto. A aplicação
recusa árvore suja, divergência, outro projeto ou coletores opcionais em
execução; requer janela de manutenção se esses perfis forem usados.
Faz backup cifrado com checksum, atualiza só por fast-forward,
recompila a API, aplica a migração no banco existente e confirma a
sonda de prontidão. Não derruba o banco, não remove volumes e não executa
`reset --hard`. Execute como dono do checkout: `SOUL_DOCKER_SUDO=1`
usa `sudo -n docker` só para Docker, sem virar root no Git. Se a
autorização sudo expirar, renove com `sudo -v` e confira os logs antes
de repetir. Não execute se estiver operando coletor sem janela.

No Windows, execute no PowerShell a partir da pasta do Maps NOC:

```powershell
.\scripts\update-windows.ps1
.\scripts\update-windows.ps1 -Apply -Commit COLE_O_MESMO_SHA_COMPLETO
```

Feche somente o Vite desse checkout se seu PID for indicado. O script
não encerra nenhum processo e não altera o túnel SSH. Confere branch e
árvore limpa, restringe a atualização ao SHA revisado, instala as
dependências travadas e compila a interface. Ao concluir, reabra seu
atalho do Maps NOC e confira `http://127.0.0.1:5173` e
`http://127.0.0.1:18000/api/v1/health`. O script não promove a VM ou o
Windows sozinho, não contorna política de execução e não verifica que
a VM está no mesmo commit a partir do Windows.

## Backup manual, agendamento e ensaio

O backup manual da pilha base pode ser feito sem aplicar atualização:

```bash
# Se Docker exige sudo, primeiro sudo -v e prefixe SOUL_DOCKER_SUDO=1.
SOUL_BACKUP_DIR="$HOME/.local/state/soul-maps-noc/backups" \
  bash scripts/backup.sh base --project-name soul-maps-noc-limpo
```

O [timer de produção existente](implantacao-linux.md#7-backup-e-cópia-externa)
é separado. Para a pilha base, **somente se decidir agendar**, e se a conta
já tiver acesso direto autorizado ao Docker e gerenciador systemd de
usuário:

```bash
bash scripts/install-backup-timer.sh --enable
systemctl --user list-timers soul-maps-backup.timer
journalctl --user -u soul-maps-backup.service
```

O timer é diário às 03:00 UTC, não apaga backups antigos e não cria
privilégios ou autorizações sudo. O administrador deve conferir o
`linger` e o Docker quando for necessário executar sem login. Sem
acesso direto, use backup manual com sudo não interativo ou peça ao
administrador um timer de serviço devidamente provisionado. Para parar
o timer de usuário: `systemctl --user disable --now soul-maps-backup.timer`.

Na estação de recuperação autorizada, com Docker e a imagem
`postgis/postgis:17-3.5` já disponíveis, copie o dump e o checksum:

```bash
bash scripts/verify-backup.sh /caminho/backup.dump.age /cofre/soul-recovery.agekey
```

O ensaio confere **esse** arquivo, abre um PostGIS descartável sem rede,
porta publicada ou volume compartilhado e valida a restauração e as
contagens agregadas. O alvo não é o PostgreSQL existente. Reserve
memória/disco de swap; o limite padrão de tmpfs é 1 GiB e pode ser
ajustado com `SOUL_RESTORE_TMPFS_SIZE=2g`. O ensaio não promove banco,
não importa segredos e não substitui verificação completa de serviços
nem a retenção de cópia externa. Use apenas dumps de origem confiável.

Validação de desenvolvimento: testes sintéticos de autorização e saúde,
shims de Docker para guardas, `pg_dump` + age + `pg_restore` reais em
PostgreSQL 17/PostGIS descartável, build web e browser com 12 mil pontos.
O ensaio local não exercitou o daemon Docker nem a estação Windows
operacional. Antes de agendar ou atualizar na VM real, faça um primeiro
ensaio em ambiente segregado.
