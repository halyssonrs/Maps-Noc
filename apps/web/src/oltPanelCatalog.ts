import { visualModelKeys } from './equipmentModelIdentity';
// Original front elevations, based on public manufacturer photographs and hardware guides.
// Chassis capacity is not the number of installed boards. These graphics never create ports.
export type PanelStyle = 'huawei-horizontal' | 'huawei-vertical' | 'zte-horizontal' | 'zte-vertical'
  | 'fiberhome-horizontal' | 'fiberhome-vertical' | 'huawei-compact' | 'zte-compact'
  | 'parks-compact' | 'parks-40016' | 'intelbras-black' | 'intelbras-silver'
  | 'fiberhome-compact' | 'tplink-compact' | 'ufiber-compact';

export interface OltPanelProfile {
  vendor: string;
  model: string;
  units: number;
  style: PanelStyle;
  serviceSlots?: number;
  pon?: number;
  reference: string;
  photoReference?: string;
  aliases?: string[];
}

const huawei = 'https://e.huawei.com/br/products/optical-access/ma5800';
const ea = 'https://e.huawei.com/br/products/optical-access/ea5800';
const compact = 'https://e.huawei.com/jp/products/optical-access/ma5801';
const legacyHuawei = 'https://enterprise.huawei.com/nla/products/network/access-network/olt/hw-144215.htm';
const zte = 'https://www.zte.com.cn/global/home_and_enterprise/campus_network/zxa10_';
const intelbras = 'https://backend.intelbras.com/sites/default/files/2025-05/Catalogo_de_Provedores%202025.pdf#page=9';
const fiberhome = 'https://en.fiberhome.com/AN6000Series/20240118/';

export const oltPanelCatalog: OltPanelProfile[] = [
  ...(['MA5800', 'EA5800'] as const).flatMap(family => ([
    [2, 2, 'huawei-horizontal'], [7, 6, 'huawei-horizontal'], [15, 11, 'huawei-vertical'], [17, 11, 'huawei-vertical'],
  ] as const).map(([serviceSlots, units, style]): OltPanelProfile => ({
    vendor: 'Huawei', model: family + '-X' + serviceSlots, units, serviceSlots, style,
    reference: family === 'MA5800' ? huawei : ea, aliases: [family + ' X' + serviceSlots, ...(family === 'MA5800' && serviceSlots === 15 ?
      ['MA5800 – X15', 'MA5800 â X15', 'MA5800 - X15'] : [])],
  }))),
  ...([['GP08', 8], ['GP16', 16], ['FL04', 4], ['FL16', 16]] as const).map(([suffix, pon]): OltPanelProfile => ({
    vendor: 'Huawei', model: 'MA5801-' + suffix, units: 1, style: 'huawei-compact', pon, reference: compact,
  })),
  { vendor: 'Huawei', model: 'MA5603T', units: 6, style: 'huawei-horizontal', serviceSlots: 6, reference: legacyHuawei },
  { vendor: 'Huawei', model: 'MA5608T', aliases: ['Smart AX MA5608T', 'SmartAX MA5608T'], units: 2, style: 'huawei-horizontal', serviceSlots: 2, reference: legacyHuawei },
  { vendor: 'ZTE', model: 'ZXA10 C320', units: 2, style: 'zte-horizontal', serviceSlots: 2, aliases: ['C320','ZXA10-C320'], reference: 'https://www.zte.com.cn/china/about/magazine/zte-technologies/2020/4-cn/7/2.html' },
  { vendor: 'ZTE', model: 'ZXA10 C610', units: 1, style: 'zte-compact', pon: 16, aliases: ['C610','ZXA10-C610'], reference: 'https://www.zte.com.cn/global/about/news/20190624e2.html' },
  { vendor: 'ZTE', model: 'ZXA10 C620', units: 2, style: 'zte-horizontal', serviceSlots: 2, aliases: ['C620','ZXA10-C620'], reference: zte + 'c620.html', photoReference: 'https://www.zte.com.cn/content/dam/zte-site/res-www-zte-com-cn/index-resource/global/enterprise/d2/c620/ZXA10%20C620%202.png' },
  { vendor: 'ZTE', model: 'ZXA10 C650', units: 6, style: 'zte-horizontal', serviceSlots: 7, aliases: ['C650','ZXA10-C650'], reference: zte + 'c650.html', photoReference: 'https://www.zte.com.cn/content/dam/zte-site/res-www-zte-com-cn/index-resource/global/enterprise/d1/zxa10-c650/ZXA10%20C650-3.png' },
  { vendor: 'ZTE', model: 'ZXA10 C600', units: 11, style: 'zte-vertical', serviceSlots: 15, aliases: ['C600','ZXA10-C600'], reference: zte + 'c600.html', photoReference: 'https://www.zte.com.cn/content/dam/zte-site/res-www-zte-com-cn/index-resource/global/enterprise/d1/zxa10-c600/ZXA10%20C600-2.png' },
  { vendor: 'Parks', model: 'Fiberlink 30024', units: 1, pon: 4, style: 'parks-compact', aliases: ['30024'], reference: 'https://www.parks.com.br/en/_files/ugd/77cdd2_41f6207436b0483283af4f92fa30c722.pdf' },
  { vendor: 'Parks', model: 'Fiberlink 30028', units: 1, pon: 8, style: 'parks-compact', aliases: ['30028'], reference: 'https://www.parks.com.br/_files/ugd/77cdd2_398b1a9728f546aaa026800080818594.pdf' },
  { vendor: 'Parks', model: 'Fiberlink 40016', units: 1, pon: 16, style: 'parks-40016', aliases: ['40016'], reference: 'https://www.parks.com.br/en/_files/ugd/77cdd2_228b439d01754452b653c36922b46505.pdf' },
  { vendor: 'Intelbras', model: 'OLT 8820 I', units: 1, pon: 8, style: 'intelbras-black', aliases: ['8820 I','8820I','OLT 8820I'], reference: 'https://backend.intelbras.com/sites/default/files/2020-11/Datasheet_A4_OLT_8820_I.pdf' },
  { vendor: 'Intelbras', model: 'OLT 8820 G', units: 1, pon: 8, style: 'intelbras-silver', aliases: ['8820 G','8820G','OLT 8820G'], reference: 'https://backend.intelbras.com/sites/default/files/2019-02/Datasheet_OLT_8820_G.pdf' },
  { vendor: 'Intelbras', model: 'OLT G08', units: 1, pon: 8, style: 'intelbras-black', aliases: ['G08'], reference: 'https://olts-guias-e-manuais.intelbras.com.br/G08/GuiaDeInstalacao.html' },
  ...(['Intelbras','FiberHome'] as const).flatMap(vendor => ([
    ['AN6000-2', 2, 2, 'fiberhome-horizontal', '46015.html'],
    ['AN6000-7', 6, 7, 'fiberhome-horizontal', '46016.html'],
    ['AN6000-15', 11, 15, 'fiberhome-vertical', '46017.html'],
  ] as const).map(([model, units, serviceSlots, style, page]): OltPanelProfile => ({
    vendor, model, units, serviceSlots, style, reference: vendor === 'Intelbras' ? intelbras : fiberhome + page,
  })).concat([{
    vendor, model: 'AN6001-G16', units: 1, pon: 16, style: 'fiberhome-compact',
    reference: vendor === 'Intelbras' ? intelbras : fiberhome + '46014.html',
  }])),
  { vendor: 'FiberHome', model: 'AN6001-GF16', units: 1, pon: 16, style: 'fiberhome-compact', reference: 'https://en.fiberhome.com/u/cms/fhgj/202602/27165400rcdf.pdf' },
  { vendor: 'TP-Link', model: 'DS-P7001-08', units: 1, pon: 8, style: 'tplink-compact', reference: 'https://www.tp-link.com/br/service-provider/pon-olt/ds-p7001-08/', photoReference: 'https://static.tp-link.com/upload/image-line/DS-P7001-08(UN)-1.0_normal_20210927054720g.jpg' },
  { vendor: 'TP-Link', model: 'DS-P7001-16', units: 1, pon: 16, style: 'tplink-compact', reference: 'https://www.tp-link.com/br/service-provider/pon-olt/ds-p7001-16/', photoReference: 'https://static.tp-link.com/upload/image-line/DS-P7001-16_1.0_F_2000px_normal_20240306093033f.jpg' },
  { vendor: 'Ubiquiti', model: 'UF-OLT', units: 1, pon: 8, style: 'ufiber-compact', reference: 'https://dl.ui.com/ds/uf_gpon.pdf#page=9' },
  { vendor: 'Ubiquiti', model: 'UF-OLT-4', units: 1, pon: 4, style: 'ufiber-compact', reference: 'https://dl.ui.com/ds/uf_gpon.pdf#page=10' },
];

const key = (s?: string | null) => (s ?? '').normalize('NFC').toLowerCase().trim().replace(/\s+/g, ' ');
const identities = new Map(oltPanelCatalog.flatMap(panel =>
  [panel.model, ...(panel.aliases ?? [])].map(model => [key(panel.vendor) + '\0' + key(model), panel] as const)));
export function findOltPanel(equipment: { kind: string; vendor?: string | null; model?: string | null }) {
  if (equipment.kind !== 'olt') return undefined;
  return visualModelKeys(equipment.vendor, equipment.model, 'olt').map(key => identities.get(key)).find(Boolean);
}
