# Acesso protegido no Windows e segurança das integrações

Esta opção mantém a interface no Windows e a API no Ubuntu. Não altera o
perfil local de desenvolvimento nem muda o Windows, o Docker ou o firewall
automaticamente. Use um commit revisado, verifique o backup e planeje
a troca em uma janela. Não use o modo local sem login para acesso de terceiros.

## Fluxo protegido

`Navegador → HTTPS local no Windows → Caddy → túnel SSH → API no loopback da VM`.

- A interface autenticada é compilada e servida **no Windows**. O endereço
  passa a ser `https://localhost:8443`. Os endereços Vite/HTTP antigos não
  são um substituto para o login protegido.
- A API Docker segue exclusivamente em `127.0.0.1:8000` na VM. O túnel
  encaminha o loopback do Windows `127.0.0.1:18000` para esse destino. Não
  exponha nenhum desses serviços, PostgreSQL ou Redis na rede.
- A sessão usa cookie seguro e a API compara a origem gerada pelo navegador
  com `https://localhost:8443`. O proxy não reescreve `Origin`. Não crie
  exceções CORS nem encaminhe os cookies para fornecedores externos.
- A VM deve aceitar SSH apenas das estações/redes autorizadas. A chave do
  túnel não precisa de shell: basta encaminhamento local restrito a
  `127.0.0.1:8000`. Valide a chave de host da VM pelo canal administrativo.
- Para uso por uma equipe, prefira o
  [perfil de produção em rede privada](implantacao-linux.md) com DNS,
  certificado e acesso pelo NOC/VPN, não a publicação do Caddy local.

## Ativação planejada

1. **VM:** confira a conta administrativa individual antes da troca. Em uma
   janela autorizada, atualize a VM, verifique a migração exigida e execute
   a validação não destrutiva abaixo. Mantenha a sessão SSH administrativa
   aberta para recuperação. Substitua `maps-noc-local` pelo **mesmo nome** do
   projeto Compose atual; não crie outro banco.

   ```bash
   cd ~/Maps-Noc
   dc=(sudo docker compose -f compose.yaml -f compose.windows-secure.yaml -p maps-noc-local --profile inventory)
   "${dc[@]}" config --quiet
   # Prepare a chave conforme mfa-admin.md antes de iniciar a API.
   # Caso ainda não exista nenhuma conta administrativa (verifique com mfa-status):
   # "${dc[@]}" --profile ops run --rm account-admin create nome-do-admin admin
   # Só após conferir backup, versão/migração 051 e usuário administrativo:
   "${dc[@]}" up -d --build --no-deps api
   ```

   Na primeira ativação, confirme que SOUL_MFA_ADMIN_REQUIRED=false na configuração local.
   Cadastre o segundo fator antes de exigir o 2FA para todos os
   administradores. Siga o [guia de MFA](mfa-admin.md) para preparar o
   arquivo de chave e preservar a recuperação. Depois da inscrição pelo HTTPS,
   execute o teste na VM com o mesmo projeto:

   ```bash
   "${dc[@]}" --profile ops run --rm account-admin mfa-status
   ```

   Somente depois de todas as contas ativas aparecerem como prontas e testarem
   o login, salve SOUL_MFA_ADMIN_REQUIRED=true no .env local (não no Git) e
   recrie a API com o mesmo overlay. Para novas contas administrativas sob
   essa política use `account-admin mfa-enroll nome-da-conta` no terminal
   autorizado; não desative a exigência.

   O exemplo aplica somente o perfil da API; a migração deve ter sido
   concluída antes. Observe `docker compose ... ps` e
   `curl -fsS http://127.0.0.1:8000/internal/ready`. Nas próximas atualizações
   use o mesmo overlay na etapa que recria a API. Um atualizador da pilha
   base que recrie a API sem o overlay desativa a autenticação. A partir
   desta versão, `scripts/update-vm.sh` aceita `SOUL_VM_WINDOWS_SECURE=1`
   para preservar o overlay e bloqueia redução de autenticação/2FA. Não use
   um script pessoal anterior que desconheça essa configuração.

2. **Windows:** mantenha o túnel existente ou abra um túnel com OpenSSH
   (`-N -T -L 127.0.0.1:18000:127.0.0.1:8000`, com
   `-o ExitOnForwardFailure=yes` e sua chave/configuração autorizada).
   Abra um PowerShell na raiz do checkout, instale o binário
   [Caddy oficial](https://caddyserver.com/download), versão compatível com a
   diretiva [request_body](https://caddyserver.com/docs/caddyfile/directives/request_body),
   e adicione-o ao PATH. Não salve senhas ou tokens na compilação.

   ```powershell
   $env:VITE_SOUL_AUTH_REQUIRED = 'true'
   $env:VITE_PHOTON_URL = ''
   $env:VITE_SATELLITE_TILE_URL = ''
   Push-Location apps\web
   try { npm.cmd run build; if ($LASTEXITCODE -ne 0) { throw 'Falha no build' } }
   finally { Pop-Location }
   caddy validate --config infra/windows/Caddyfile --adapter caddyfile
   caddy run --config infra/windows/Caddyfile --adapter caddyfile
   ```

   Execute o Caddy sem elevação. Instale **apenas o certificado público da
   CA local gerada por esse Caddy**, no armazenamento de confiança desse
   usuário, depois de conferir a origem e a impressão digital. Não copie
   nem compartilhe a chave privada da CA. A
   [documentação do Caddy](https://caddyserver.com/docs/caddyfile/directives/tls#internal)
   descreve o procedimento de confiança; não ignore avisos TLS.

3. **Validação:** no Windows, as requisições abaixo devem dar `200`, `401`
   e `404` respectivamente, sem ignorar a validação TLS. Abra
   `https://localhost:8443`, teste o login e confira editor e leitura em
   contas distintas. Se falhar, não libere portas nem desative a validação TLS.
   As etapas não exigem mudança em Zabbix, NetBox ou RADIUS.

   ```powershell
   curl.exe -sS -o NUL -w '%{http_code}\n' https://localhost:8443/api/v1/health
   curl.exe -sS -o NUL -w '%{http_code}\n' https://localhost:8443/api/v1/inventory
   curl.exe -sS -o NUL -w '%{http_code}\n' https://localhost:8443/internal/ready
   ```

   O perfil base de desenvolvimento continua disponível para dados fictícios
   isolados. Não volte a abrir acesso a dados reais sem autenticação como
   solução definitiva de um erro de implantação.

## Integrações de leitura e VPN

Use contas técnicas independentes e **somente leitura**. NetBox deve ter
um token sem permissão de escrita; restrinja o alcance aos objetos necessários.
Zabbix deve ter usuário dedicado, grupos autorizados e métodos de leitura
previstos no [guia VPN](zabbix-vpn.md). No RADIUS, use credencial com apenas
`SELECT` nas visões necessárias ou token de leitura. No PostgreSQL use
`sslmode=verify-full`; MySQL/MariaDB deve verificar CA e identidade. As
rotas REST de sessões, resumo e coordenadas precisam da mesma origem HTTPS.
Nenhum token deve ir ao navegador, repositório, linha de comando ou logs.

Antes de ativar as coletas, valide o caminho da VM e do contêiner até os
endereços privados e portas aprovados no firewall/VPN. Use somente a rota
necessária; preserve a rota padrão e o caminho administrativo. Use
`python -m app.integrations_check` no contêiner de integração correspondente
e verifique apenas escopo mínimo. O repositório não autoriza acesso à rede do
provedor nem configura regras reais. Verifique certificado HTTPS com o nome
correto e CA confiável antes de usar credenciais. Nunca substitua por HTTP
fora de testes locais.

## Limites da API

- Corpos HTTP até 3 MB, inclusive sem `Content-Length`, e 25 s para
  recebimento. O limite vem antes da análise de JSON/XML; limites menores de
  formato (KML/KMZ, ONU, CSV) continuam valendo.
- Por processo, até oito requisições com corpo em processamento, duas
  importações e quatro consultas externas simultâneas no filtro HTTP.
  Os testes manuais de integração têm limite de doze por minuto; coletores
  em segundo plano continuam separados. Clientes recebem `429` e devem
  respeitar `Retry-After`. Esses limites não são distribuídos nem substituem
  controle de rede; a implantação padrão usa um processo da API.
- O conector NetBox não segue redirecionamentos, confere o recurso de
  paginação e lê no máximo 8 MiB por página, 48 MiB ou 100 mil registros por
  coleção. Se o limite for alcançado, revise o volume/escopo e o plano em
  vez de aplicar uma importação parcial.


## Central de segurança

O menu Segurança aparece apenas para administradores autenticados. Mostra
sessões válidas, horários de início/expiração, identificação da sessão atual
e até 50 eventos recentes, sem retornar hashes de tokens ou segredos.
Revogar outra sessão, purgar um registro, esvaziar a lixeira ou desfazer um
lote GeoGrid exige reautenticação com a senha e, se cadastrado, o segundo
fator. A autorização tem dois minutos e é consumida em uma única transação
bem-sucedida. As confirmações de escopo e dependências existentes permanecem.
Não use o modo de desenvolvimento sem login para operação compartilhada.
