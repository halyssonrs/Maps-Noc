# Mapa com inventários grandes

O mapa mantém o inventário completo disponível para busca, edição, filtros de
região/POP/projeto e rastreio. No panorama, o agrupamento padrão continua
representando todos os pontos visíveis pelas camadas. Em inventários com
5 mil ou mais pontos projetados, a partir do nível de zoom 17 (fora do
agrupamento), o mapa envia ao motor cartográfico apenas os marcadores da área
visível mais uma margem de 35% por lado. Pequenos deslocamentos dentro da margem
não recarregam a fonte. Mudar de área carrega o novo recorte local. Antimeridiano
e geometrias de linhas não são recortados por esse mecanismo, preservando
travessias, seleção de cabos e rastreio.

O mapa recompõe a geometria quando muda o inventário ou recorte de operação,
não a cada atualização do monitoramento. IDs estáveis por tipo separam POPs,
ativos, clientes, cabos e backbone. O motor cartográfico recebe apenas
diferenças pequenas (incluindo atualizações de propriedades); uma grande mudança
ou troca de estilo pode carregar a fonte atual de novo. Cabos não são enviados
de novo quando apenas o estado operacional dos marcadores mudou. A camada de
clientes segue desativada por padrão e não é projetada na visão NOC de incidentes,
mesmo se o usuário a habilitou na visão de inventário.

Bench sintético: `cd apps/web && node benchmarks/map-detail.mjs`. Em um cenário
com 12 mil marcadores, o recorte de detalhe teve 1.200 (aprox. 245 kB contra
2,49 MB da coleção integral), e a alteração de um estado serializou 145 bytes.
Esses números medem o volume enviado ao worker do mapa, não o tempo total nem
o tráfego entre navegador e API. A primeira leitura continua usando o snapshot
integral já existente. Não há migração, configuração do provedor ou exposição
adicional de dados de clientes.
