# Sincronização periódica do NetBox

O worker separado consulta o NetBox **a cada cinco minutos após concluir
o ciclo anterior**, mesmo com o navegador fechado. Usa a URL HTTPS,
CA e token de leitura já configurados para a API, sem expor credenciais
e sem POST/PATCH/DELETE na origem. Não depende do Zabbix nem do RADIUS.

## Ativação na VM existente

1. Atualize o checkout e a API com backup validado, migração **048** e
   verificação de `/internal/ready`. Atualize o Windows ao mesmo commit.
2. Em **NetBox → Importar**, confirme pelo menos um POP com latitude e
   longitude válidas na origem. A sincronização não expande por conta
   própria para novos POPs ou muda a primeira referência de importação.
3. Na VM, habilite o coletor uma única vez, usando o projeto em operação.
   Para o projeto de exemplo `soul-maps-noc-limpo`:

   ```bash
   cd ~/Maps-Noc
   sudo -v
   sudo -n docker compose -p soul-maps-noc-limpo --profile inventory --profile netbox-sync up -d --no-deps --build netbox-sync </dev/null
   sudo -n docker compose -p soul-maps-noc-limpo --profile netbox-sync ps netbox-sync
   ```

   Em produção com sobreposições, preserve os mesmos arquivos Compose e
   nome de projeto da API. O worker reutiliza o arquivo de token e CA
   montados somente para leitura e não publica portas. O Docker reinicia
   automaticamente o serviço após reboot, salvo se parado explicitamente.

4. Abra **NetBox → Sincronização periódica** (cartão na interface).
   Confira tentativa, último ciclo concluído, quantidade de alterações
   aplicadas, pendências e último horário de alteração. A tela consulta
   esse estado a cada 30 segundos quando visível e recarrega o inventário
   quando houver uma alteração automática nova.

## O que é automático

- Nome de exibição de POP, rack ou equipamento com vínculo estável
  previamente confirmado, quando **somente** o nome mudou no NetBox,
  o nome local ainda corresponde à referência anterior e não há ambiguidade.
  Código, modelo, série, IP, localização, portas e posição são preservados.
- Lote inteiramente aditivo em POPs confirmados: novos racks, equipamentos
  internos **com modelo de catálogo conhecido e ainda sem conexões NetBox**,
  suas portas físicas e sua montagem documentada, caso todas as identidades,
  posições e dependências sejam inequívocas. Não são criados novos POPs,
  novos modelos desconhecidos, associações a ativos locais preexistentes,
  portas adicionais de equipamentos existentes ou conexões. Se houver
  terminação de cabo que não possa ser reconhecida com segurança, a inclusão
  automática de novos equipamentos fica para revisão.
- Até 100 mutações por ciclo, sem dividir um lote maior. Alterações de nome
  têm precedência; inclusões seguras podem ocorrer no ciclo seguinte.
- Se qualquer POP do escopo perder localização válida na origem, o lote
  inteiro fica impedido de escrever.

## O que continua para revisão

O cartão mostra novos elementos que não se qualificam, conflitos de
identidade, alterações físicas e registros ausentes ou deslocados. Gere
uma nova prévia na aba **Importar** e confira os registros. A revisão
incremental não autoriza exclusões e não permite sobrescrever divergências
por confirmação cega. Primeiro reconcilie o cadastro local e o NetBox;
depois gere a prévia novamente. IPAM, modelos ainda não conhecidos e
campos fora dessas regras continuam na importação manual.

Falha de TLS, credencial, rede, leitura incompleta, mudança da fonte
durante a confirmação, edição concorrente ou conflito transacional
preservam o inventário. O cartão sinaliza falha e mantém as últimas
pendências conhecidas; não interpreta indisponibilidade como remoção.
A leitura é completa para detectar ausências e alterações de escopo;
não se inventam coordenadas ou conexões. Uma trava de sessão no banco
impede dois coletores simultâneos. O inventário e as referências só são
gravados em uma transação após revalidar a fonte e o estado local, com
histórico de auditoria. Pendências são limitadas a 100 linhas por ciclo
na interface; o contador informa o total.

## Pausar e retomar

```bash
sudo docker compose -p soul-maps-noc-limpo --profile netbox-sync stop netbox-sync
# Após manutenção ou atualização, com a API pronta:
sudo docker compose -p soul-maps-noc-limpo --profile inventory --profile netbox-sync up -d --no-deps --build netbox-sync
```

Pare o coletor antes de **qualquer** atualização da VM/backup de migração
e reconstrua-o na mesma versão da API. O atualizador do repositório recusa
a atualização com esse worker ativo. Não remova volumes nem arquivos de
segredos. A validação com a instância real do provedor deve começar com
um único POP e uma mudança de cadastro que já se tenha decidido fazer.
