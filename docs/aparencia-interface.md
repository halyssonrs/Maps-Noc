# Aparência da interface

Use o botão **Tema claro** na interface. Quando ativado, o botão mostra o sol;
quando desativado, mostra a lua. A preferência é salva no navegador e reaplicada
ao abrir o Maps NOC. O padrão é escuro, inclusive se não for possível ler o
armazenamento do navegador. Escolher um tema não muda a base cartográfica.

A identidade visual usa uma paleta CSS comum para superfícies, texto,
bordas, foco, ações e estados. Formulários, tabelas, avisos, diálogos e painéis
usam a paleta do tema. Na tela pequena, as ações principais têm alvos maiores
e os campos de texto do inventário e do login evitam o zoom automático em
navegadores móveis. Telas largas oferecem espaço adicional aos painéis.

A folha óptica e os painéis técnicos DIO/OLT continuam com fundo claro para
leitura; o gabinete do rack e a área de desenho React Flow preservam os
contrastes de seus componentes. Cores de fibras, cabos, LEDs e a cartografia
são independentes da aparência da interface. Estados operacionais não
dependem só da cor.

## Manutenção

Em novos componentes, use os tokens semânticos de `apps/web/src/theme.css`
em vez de definir uma paleta paralela. Por exemplo, use `--panel`, `--ink`,
`--muted`, `--line` e `--accent`. Tons legados que exigem manter sua cor escura
são ajustados com `light-dark(claro, escuro)`. Em diagramas técnicos, fixe o
`color-scheme` local somente quando a representação precisar de contraste
independente. Não use filtros de inversão em imagens, ícones GIS ou cabos.

`ThemeProvider` e `ThemeControl` compartilham a escolha no modo local e no
modo autenticado. A única informação gravada é a preferência claro/escuro
em `localStorage`, sem nomes, dados de operação ou credenciais. Não há
mudança de API, banco, permissões, autenticação ou integrações.
