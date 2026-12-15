# Interface operacional do SOUL Maps NOC

A interface continua trabalhando com o inventário, os diagramas ópticos e as fontes
existentes. A modernização não cria equipamentos, ligações, clientes ou medições e
não exige uma nova migração do banco de dados.

## Navegação

O menu principal reúne as áreas Mapa, Monitoramento, Inventário, Engenharia e
Integrações. Em sessão autenticada, a área Administração é disponibilizada ao
administrador. Os perfis e controles da API continuam valendo; o menu não é uma
fronteira de segurança.

No desktop o menu pode ser recolhido para liberar espaço e expandido para mostrar
os nomes e favoritar funções. Camadas cartográficas são independentes do menu.
No celular há acesso rápido e um menu completo. Os atalhos Alt + Shift + 1 a 4
abrem Mapa, Painel NOC, Inventário e Engenharia, respectivamente. Não atuam sobre
campos de texto nem sobre uma confirmação modal.

## Aparência

Alterne o tema pelo botão Tema claro na barra da aplicação. A escolha clara ou
escura é guardada no navegador. Os elementos de interface compartilham uma paleta
para superfícies, texto, botões, formulários e indicadores. As cores físicas das
fibras, cabos e equipamentos, as imagens de catálogo e a base cartográfica não
são invertidas nem substituídas ao alternar o tema.

## Navegação do inventário

A navegação contextual utiliza apenas relações realmente cadastradas: POP,
montagem em rack, equipamento, porta, extremidade de cabo e vínculos ópticos.
Quando um relacionamento não existe no inventário, a interface não o presume.
O painel permite seguir relações, voltar e avançar, redimensionar os detalhes
no desktop e localizar elementos no mapa. A pesquisa por ativos e portas usa
os registros da instalação; a consulta contextual não cria nem altera vínculos.

## Videowall NOC

O modo Videowall no menu Monitoramento ocupa a janela com o mapa e cartões
operacionais, com opção de tela cheia do navegador quando suportada.
A apresentação é somente leitura e não exibe coordenadas individuais de
assinantes. É possível personalizar a disposição e os cartões visíveis.
Informações de monitoramento dependem de coleta real e válida. Leituras
vencidas, ausência de coleta e o modo de demonstração são distintos de
falhas confirmadas; a ausência de evidência não significa zero alarmes.
O tráfego apresenta somente enlaces com leituras RX/TX válidas,
e a disponibilidade dos últimos sete dias por POP exige cobertura observada.
Não é um SLA; nenhum histórico anterior à coleta é inventado.
As preferências visuais são locais ao navegador, sem gravar credenciais,
registros do provedor ou medições em armazenamento de preferências.

## Implantação

Esta alteração é de frontend e mantém o schema 053. Para instalações ainda
em commits anteriores a 679b717, aplicar as migrações e o procedimento de
backup/atualização já documentado antes de abrir a nova interface. Quem já
possui a API compatível pode atualizar e reconstruir a interface no Windows.
O modo HTTPS protegido continua a usar o build autenticado e Caddy; o modo
Vite local permanece destinado ao desenvolvimento.
