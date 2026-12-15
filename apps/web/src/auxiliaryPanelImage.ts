import type { AuxiliaryPanelProfile } from './auxiliaryPanelCatalog';

// Original, deliberately non-operational illustrations. Compact equipment
// remains compact; rack reservations are controlled by inventory, not artwork.
const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]!));
const r = (x:number,y:number,w:number,h:number,fill:string,stroke='none',rx=1) =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}" fill="${fill}" stroke="${stroke}"/>`;
const t = (x:number,y:number,text:string,size=12,fill='#d9e1e5') =>
  `<text x="${x}" y="${y}" fill="${fill}" font-family="Arial,sans-serif" font-size="${size}" font-weight="600">${esc(text)}</text>`;
const c = (x:number,y:number,rad:number,fill:string,stroke='none') => `<circle cx="${x}" cy="${y}" r="${rad}" fill="${fill}" stroke="${stroke}"/>`;
const vents = (x:number,y:number,n:number,h:number,step=9) =>
  Array.from({length:n},(_,i)=>r(x+i*step,y,4,h,'#11171c','#5b646b',1.5)).join('');
const socket = (x:number,y:number,w:number,h:number) => r(x,y,w,h,'#11171a','#a0a6a8',1.5)+r(x+3,y+3,w-6,h-6,'#20272a')+r(x+5,y+4,w-10,2,'#bba26c');
const frame = (height:number) => r(2,2,996,height-4,'url(#metal)','#10171c',4)+r(3,3,29,height-6,'#48525c','#82898e')+r(968,3,29,height-6,'#48525c','#82898e')+
  [16,984].map(x=>c(x,14,4,'#161b21','#848c90')+c(x,height-14,4,'#161b21','#848c90')).join('');
const cache = new Map<AuxiliaryPanelProfile,string>();

export function auxiliaryPanelImage(p: AuxiliaryPanelProfile) {
  const old=cache.get(p); if(old)return old;
  let w=1000,h=92,body='';
  switch(p.face) {
    case 'converter':
      w=530;
      body=r(2,2,526,88,'url(#silver)','#616971',4)+
        t(18,16,'ISOLATED DC/DC CONVERTER',10,'#242d33')+
        t(18,32,'INPUT',9,'#242d33')+r(18,39,46,36,'#579e79','#376c55',3)+
        c(31,54,5,'#355b48')+c(51,54,5,'#355b48')+
        t(91,49,'ALGcom',21,'#30383e')+
        [223,305].map(x=>t(x,31,'OUTPUT',10,'#30383e')+r(x,37,70,38,'#252b2e','#51575b',3)+c(x+19,56,10,'#939ca1','#535c61')+c(x+50,56,10,'#939ca1','#535c61')).join('')+
        t(391,34,'MODELO',10,'#30383e')+t(391,57,p.rating!,15,'#252d32');
      break;
    case 'rectifier':
      h=184;
      body=frame(h)+r(40,12,920,160,'#b5bcc0','#5c666e')+
        r(48,24,170,135,'#353d42','#737c81',4)+t(62,45,'DISTRIBUIÇÃO',12)+vents(62,61,15,66)+
        r(226,24,184,135,'#646d73','#3d484e',2)+r(239,38,158,38,'#20292d','#acb4b7',2)+
        t(242,99,'ETP4890-A2',16)+t(242,126,p.rating!,13)+
        Array.from({length:3},(_,i)=>{const x=421+i*176;return r(x,24,168,135,'url(#silver)','#484f53',3)+vents(x+10,38,13,84)+r(x+142,37,12,88,'#384047','#92999d',3)+t(x+15,147,'30 A',13,'#262b2e');}).join('');
      break;
    case 'dio':
      // Family-only: closed drawer, no invented connector type/count/layout.
      body=frame(h)+r(38,9,924,74,'#272c32','#737e85',3)+r(93,22,814,49,'#191f25','#4b5660',3)+
        r(105,31,76,31,'#343c44','#818b90',3)+r(819,31,76,31,'#343c44','#818b90',3)+t(420,52,'DIO 36 FO',19);
      break;
    case 'organizer':
      body=frame(h)+r(42,9,916,74,'#11191e','#546069',3)+
        Array.from({length:22},(_,i)=>r(55+i*41,17,21,57,'#39434a','#69737b',3)).join('')+r(45,35,910,22,'#252d33','#606b72',3);
      break;
    case 'drawer':
      body=frame(h)+r(42,9,916,74,'#24282c','#5f666d',3)+r(65,21,870,55,'#303438','#10151b',3)+
        r(94,52,197,6,'#c1c6c9')+r(710,52,195,6,'#c1c6c9')+
        r(300,43,400,18,'#181d21','#858a8e',10)+t(95,42,'RESERVA TÉCNICA',13)+t(794,42,'FIBRACEM',13);
      break;
    case 'poe':
      body=frame(h)+r(38,8,924,76,'#22292f','#646d74')+t(53,27,'JFA · PoE GIGA',13)+
        Array.from({length:10},(_,i)=>{const x=52+i*67;return socket(x,33,48,23)+t(x+17,70,String(i+1),9);}).join('')+
        r(755,22,170,49,'#10171b','#68747a',3)+t(775,43,'GERENCIÁVEL',13)+t(775,59,'10 PORTAS',11);
      break;
    case 'battery':
      w=410; h=248;
      body=r(30,35,350,205,'#20282f','#59636b',10)+r(19,20,372,40,'url(#silver)','#454e54',7)+
        r(48,8,32,23,'#8f3434','#883030',4)+r(330,8,32,23,'#434e54','#838d91',4)+
        r(61,83,288,106,'#18364e','#73848d',6)+t(84,119,'MOURA',29)+t(84,150,'NOBREAK · 12MN105',18)+t(84,178,p.rating!,18);
      break;
    case 'camera':
      w=460;h=242;
      body=r(90,73,276,113,'url(#white)','#afb9c1',54)+r(53,61,236,34,'#e9edf0','#b3bdc4',12)+
        c(108,130,62,'#e7ecef','#9ea8b1')+c(108,130,53,'#20282f','#78858e')+c(108,130,24,'#10161f','#61747f')+c(108,130,11,'#3c5267')+
        r(334,140,35,55,'#c5cbd0','#929da7',6)+r(319,191,87,21,'#c6ced3','#909da6',7)+t(184,137,'Intelbras',20,'#52616b')+t(184,158,'iM5 SC',16,'#52616b');
      break;
    case 'equalizer':
      w=440;h=230;
      body=r(17,14,406,202,'url(#metal)','#707a82',8)+r(38,32,364,164,'#3c454d','#9ca4a9',6)+
        t(62,67,'JFA · EQUALIZADOR',20)+t(60,100,'BAT 1',13)+t(277,100,'BAT 2',13)+
        [60,277].map(x=>Array.from({length:6},(_,i)=>c(x+i*18,119,5,'#59636a','#a4a9ad')).join('')).join('')+
        r(63,145,314,31,'#242c32','#6c777e',4)+t(143,165,'BALANCEADOR',13);
      break;
    case 'wifi':
      w=450;h=164;
      body=r(46,9,14,100,'url(#white)','#a0aeb7',7)+r(390,9,14,100,'url(#white)','#a0aeb7',7)+
        r(22,75,406,79,'url(#white)','#b9c4cb',14)+r(39,94,372,41,'#f0f2f3','#c2ccd2',8)+
        t(59,124,'TP-Link',22,'#58656f')+t(246,124,'TL-WR820N',15,'#58656f');
      break;
  }
  const footer = p.familyOnly ? 'FAMÍLIA · REF. VISUAL' : 'REF. VISUAL';
  const svg=`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}">
    <title>${esc(p.vendor+' '+p.model)} · ${esc(footer)}; sem estado operacional</title>
    <defs><linearGradient id="metal" x2="0" y2="1"><stop stop-color="#59636b"/><stop offset=".3" stop-color="#303942"/><stop offset="1" stop-color="#1a222a"/></linearGradient>
    <linearGradient id="silver" x2="0" y2="1"><stop stop-color="#e0e4e6"/><stop offset="1" stop-color="#8a969e"/></linearGradient>
    <linearGradient id="white" x2="0" y2="1"><stop stop-color="#fff"/><stop offset="1" stop-color="#c3cbd0"/></linearGradient></defs>
    ${body}</svg>`;
  const src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(svg);
  cache.set(p,src);return src;
}
