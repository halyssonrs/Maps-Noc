# 2FA de administradores

O 2FA exige login real da aplicação. Não protege o Vite em modo local sem
autenticação. Mantenha a interface no navegador Windows, mas use a URL
HTTPS da implantação autenticada quando ativar o acesso compartilhado.
Não publique a API, o Vite, o banco ou o Redis diretamente na Internet.

## Implantação em etapas

1. Faça backup e aplique a migração 051 pelo fluxo normal. A migração não
   altera senhas nem exige cadastro imediato.
2. Em um terminal administrativo na VM, crie a chave **uma vez**. Use o
   diretório de segredos, fora do Git. Não sobrescreva uma chave existente:

   ```bash
   sudo install -d -m 0750 -o root -g 10001 .secrets/mfa
   sudo bash -euc 'set -o pipefail -o noclobber; umask 077; openssl rand -base64 32 | tr -- "+/" "-_" > .secrets/mfa/key'
   sudo chown root:10001 .secrets/mfa/key
   sudo chmod 0640 .secrets/mfa/key
   ```

   Guarde uma cópia da chave em um cofre separado do banco. A chave é
   necessária para restaurar os autenticadores a partir do backup cifrado.
   Não envie o arquivo, o QR/URI do autenticador ou os códigos pelo chat.
3. Na configuração de produção, mantenha
   `SOUL_MFA_ADMIN_REQUIRED=false` e acrescente
   `SOUL_MFA_KEY_FILE=/run/soul-mfa/key`. Recrie somente a API após validar
   a configuração. Cada administrador entra pelo HTTPS e conclui o
   cadastro na Central de segurança. Cadastre a chave no autenticador
   sem serviço externo. Depois da confirmação, as outras sessões são
   encerradas e a atual recebe um novo cookie. Salve os códigos de
   recuperação em um cofre; são exibidos uma única vez.
4. Confirme que todos os administradores ativos estão prontos:

   ```bash
   bash scripts/production.sh --profile ops run --rm account-admin mfa-status
   ```

   Teste cada conta em uma janela privativa: sem código a sessão não é
   aberta, com um código novo o login funciona. Espere o próximo código
   após cadastrar. Só então configure `SOUL_MFA_ADMIN_REQUIRED=true` e
   recrie a API. Contas de operador e leitura não precisam de 2FA nessa
   política. Uma conta administrativa sem 2FA não entra quando a política
   está ativa; não há inscrição pública usando apenas senha.

## Conta nova com obrigatoriedade ativa ou perda do autenticador

Use um dos códigos de recuperação junto à senha, se disponível. Cada código
só funciona uma vez. Para cadastrar um novo administrador ou substituir o
autenticador de uma conta existente sem diminuir a proteção, use um
terminal confiável de administração da VM. O procedimento mostra a chave
somente no terminal interativo, exige um código correto para aplicar e
revoga os códigos e as sessões anteriores:

```bash
bash scripts/production.sh --profile ops run --rm account-admin mfa-enroll nome-da-conta
```

O processo precisa da mesma chave guardada na VM e de relógio sincronizado.
Se suspeitar de comprometimento, encerre a sessão antiga e troque a senha
também. Preserve ao menos um administrador de recuperação.

O segredo TOTP fica cifrado com Fernet; no banco os códigos de recuperação
são representados por hashes SHA-256 de códigos aleatórios de 144 bits.
O passo TOTP já aceito e o consumo dos códigos são persistidos na mesma
transação que o login. A auditoria não recebe senhas, sementes ou códigos.
