import type { OltPanelProfile } from './oltPanelCatalog';

// Native, self-contained artwork. No third-party photo pixels, live status or port IDs.
const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]!));
const rect = (x: number, y: number, w: number, h: number, fill: string, stroke = 'none', radius = 1) =>
  `<rect x="${x}" y="${y}" width="${Math.max(0,w)}" height="${Math.max(0,h)}" rx="${radius}" fill="${fill}" stroke="${stroke}"/>`;
const label = (x: number, y: number, message: string, size: number, color = '#cbd0d3', weight = 600) =>
  `<text x="${x}" y="${y}" fill="${color}" font-size="${size}" font-weight="${weight}" font-family="Arial, sans-serif">${esc(message)}</text>`;
const screw = (x: number,y: number,r=5) => `<circle cx="${x}" cy="${y}" r="${r}" fill="url(#screw)" stroke="#464d50"/><path d="M${x-r*.52} ${y}h${r*1.04}M${x} ${y-r*.52}v${r*1.04}" stroke="#535b60" stroke-width="1.5"/>`;
function socket(x: number, y: number, w: number, h: number, copper = false) {
  return rect(x,y,w,h,'url(#socket-metal)','#070b0d',1.8) +
    rect(x+2,y+2,w-4,h-4,'#090e12','#565d61',.8) +
    rect(x+4,y+h-5,w-8,2,copper?'#9c7135':'#343e46') +
    (copper ? Array.from({length:6},(_,i)=>rect(x+5+i*(w-10)/6,y+3,1.1,3,'#cea766')).join('') : '') +
    rect(x+4,y-3,3,1.7,'#6f857d');
}
function row(x: number, y: number, w: number, h: number, count: number, copper = false, columns = count) {
  const rows = Math.ceil(count/columns), gapX = 5, gapY = 5;
  const sw = Math.min(37,(w-gapX*(columns-1))/columns), sh = Math.min(25,(h-gapY*(rows-1))/rows);
  return Array.from({length:count},(_,i)=>socket(x+(i%columns)*(sw+gapX),y+Math.floor(i/columns)*(sh+gapY),sw,sh,copper)).join('');
}
function vents(x:number,y:number,w:number,h:number,vertical=true){
  const n = Math.max(1,Math.floor((vertical?w:h)/7));
  return rect(x,y,w,h,'#182025','#626e73',2)+Array.from({length:n},(_,i)=>vertical
    ?rect(x+3+i*(w-6)/n,y+3,Math.max(1,(w-6)/n*.38),h-6,'#080d10')
    :rect(x+3,y+3+i*(h-6)/n,w-6,Math.max(1,(h-6)/n*.38),'#080d10')).join('');
}
function plate(x:number,y:number,w:number,h:number,kind:'service'|'control'|'power',dark=false) {
  let out=rect(x,y,w,h,dark?'url(#dark-card)':'url(#silver)','#20262b',1.8);
  out+=rect(x+2,y+2,w-4,1,'#ffffff55')+rect(x+2,y+h-3,w-4,1,'#191d22aa');
  out+=screw(x+12,y+h/2,Math.min(4,h/4))+screw(x+w-12,y+h/2,Math.min(4,h/4));
  const left=x+31, inner=w-62;
  if(kind==='service'){
    out+=label(left,y+h*.26,'SERVICE',Math.max(6,Math.min(11,h*.19)),dark?'#d5dadd':'#343b3f');
    out+=row(left+65,y+h*.36,inner-82,h*.55,16);
  } else if(kind==='control'){
    out+=label(left,y+h*.27,'CONTROL',Math.min(11,h*.22),dark?'#d5dadd':'#343b3f');
    out+=row(left+90,y+h*.38,inner*.49,h*.48,4,true)+row(left+inner*.63,y+h*.38,inner*.32,h*.48,4);
    out+=rect(left+1,y+h*.48,5,5,'#687a70');
  } else {
    out+=label(left,y+h*.3,'POWER',Math.min(11,h*.22),dark?'#d5dadd':'#343b3f');
    out+=rect(left+100,y+h*.28,46,h*.55,'#25352c','#7c8a82')+vents(x+w-165,y+4,118,h-8,false);
  }
  return out;
}
function horizontal(p:OltPanelProfile,H:number){
  const hw=p.style.startsWith('huawei'), fh=p.style.startsWith('fiberhome');
  const bodyX=54, bodyW=hw?829:fh?867:878, top=14;
  const slots=p.serviceSlots??2, bottom=14, rows=slots+3, h=(H-top-bottom-2*(rows-1))/rows;
  let out=rect(bodyX-4,top-5,bodyW+8,H-top-bottom+10,'#0a1115','#647278',3);
  // Huawei has service cards across the middle and two control boards below.
  // TITAN C650 and AN6000-7 use control rows between service banks.
  const before=hw?slots:Math.ceil(slots/2);
  const order:('service'|'control'|'power')[]=hw?['power',...Array(slots).fill('service'),'control','control']:
    [...Array(before).fill('service'),'control','control',...Array(slots-before).fill('service'),'power'];
  order.forEach((role,i)=>{out+=plate(bodyX,top+i*(h+2),bodyW,h,role,fh&&role==='service')});
  const fanX=bodyX+bodyW+7;out+=rect(fanX,10,962-fanX,H-20,'url(#dark-card)','#6a777d',3);
  out+=label(fanX+5,24,p.vendor.toUpperCase(),Math.min(13,(962-fanX)/7),'#e3e6e8');
  out+=vents(fanX+8,34,Math.max(14,950-fanX),H-75,false)+screw(949,H-23,4);
  return out;
}
function vertical(p:OltPanelProfile,H:number){
  const x=41,y=H*.17,w=918,h=H*.8,slots=p.serviceSlots??15;
  let out=rect(42,13,916,y-20,'url(#dark-card)','#68747a',3)+vents(160,23,782,y-42,true);
  out+=label(55,38,p.vendor.toUpperCase(),18,'#dce4e9')+label(55,55,p.model,10,'#acbac0');
  const cols=slots+2, cw=(w-2*(cols-1))/cols;
  const middle=Math.floor(slots/2);
  for(let i=0;i<cols;i++){
    const control=i===middle||i===middle+1, xx=x+i*(cw+2);
    out+=rect(xx,y,cw,h,'url(#silver)','#20282c',1.3)+screw(xx+cw/2,y+11,4)+screw(xx+cw/2,y+h-12,4);
    const count=control?8:16, sh=Math.min(24,(h-62)/count-4);
    out+=label(xx+4,y+25,control?'CTRL':'PON',8,'#333b40')+
      Array.from({length:count},(_,j)=>socket(xx+cw*.19,y+38+j*(sh+4),cw*.62,sh,control&&j<2)).join('');
    out+=rect(xx+cw*.28,y+h-30,cw*.44,6,'#a18a40');
  }
  return out;
}
function compact(p:OltPanelProfile,H:number){
  const silver=p.style==='huawei-compact'||p.style==='intelbras-silver';
  const park=p.style.startsWith('parks'), uf=p.style==='ufiber-compact', tp=p.style==='tplink-compact', fh=p.style==='fiberhome-compact';
  const fill=silver?'url(#silver)':'url(#dark-card)', color=silver?'#28343a':'#e0e5e7';
  let out=rect(39,8,922,H-16,fill,'#161c20',2)+rect(42,9,915,2,'#ffffff4a');
  const brandX=park?54:uf?54:fh?68:54;
  out+=label(brandX,H*.31,p.vendor==='TP-Link'?'DeltaStream':p.vendor.toUpperCase(),17,color,700);
  out+=label(brandX,H*.54,p.model,11,color,600);
  out+=rect(brandX,H*.69,5,4,'#647d70')+rect(brandX+10,H*.69,5,4,'#647d70');
  const count=p.pon??8;
  if(park&&p.style==='parks-compact'){
    out+=vents(250,13,292,10,false)+row(534,36,110,42,count, false,count<=4?2:4)+row(680,36,146,42,8,true,4)+row(862,36,42,42,2,false,1);
    out+=label(534,30,'GPON',10,color)+label(680,30,'ETH',10,color)+label(862,30,'10GE',10,color);
    out+=row(443,39,38,36,2,true,1)+rect(42,H-11,916,3,'#ac2624');
  } else if(uf){
    out+=rect(223,26,176,39,'#0b1116','#566269',3)+label(247,50,'UFIBER',14,'#758b9c');
    out+=row(535,23,260,48,count,false,count>4?4:2)+row(833,23,70,48,count>4?2:1,false,1);
  } else if(tp){
    const start=count===8?550:210;
    out+=row(start,28,Math.min(490,790-start),42,count,false,count===8?4:8)+row(809,28,102,43,count===8?2:4,false,2)+label(start,22,'PON',10,color)+label(809,22,'UPLINK',10,color);
  } else if(park || fh){
    out+=rect(194,16,150,H-32,'#131e26','#49565c',3)+label(204,32,'POWER',11,'#b9c4cb')+
      vents(204,40,128,H-58,false)+row(387,31,435,45,count,false,8)+row(846,31,86,45,4,true,2);
    out+=label(387,25,'PON',10,color)+label(846,25,'UPLINK',10,color);
  } else {
    out+=row(297,32,266,45,count,false,count>8?8:4)+row(582,32,160,45,p.style.startsWith('intelbras')?8:4,true,4)+row(787,32,125,45,p.style.startsWith('intelbras')?2:4,false,2);
    out+=label(297,25,'PON',10,color)+label(582,25,'ETH',10,color)+label(787,25,'UPLINK',10,color);
    if(p.style.startsWith('intelbras'))out+=rect(186,44,70,19,'#28463b','#698e7b',2);
    else out+=vents(191,24,78,48,false);
  }
  return out;
}

const cache = new Map<string,string>();
export function oltPanelImage(p:OltPanelProfile){
  const key=p.vendor+'|'+p.model, saved=cache.get(key); if(saved)return saved;
  const H=92*p.units;
  const modular=p.style.endsWith('horizontal')||p.style.endsWith('vertical');
  const graphic= p.style.endsWith('vertical')?vertical(p,H):p.style.endsWith('horizontal')?horizontal(p,H):compact(p,H);
  const svg=`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 ${H}" width="1000" height="${H}">
  <title>${esc(p.vendor+' '+p.model)} · ilustração do painel frontal</title>
  <defs>
   <linearGradient id="silver" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#e2e5e4"/><stop offset=".15" stop-color="#b3bcc0"/><stop offset=".5" stop-color="#c6cdd0"/><stop offset=".84" stop-color="#8b969b"/><stop offset="1" stop-color="#626d73"/></linearGradient>
   <linearGradient id="dark-card" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#555b5e"/><stop offset=".18" stop-color="#303940"/><stop offset=".75" stop-color="#1d2429"/><stop offset="1" stop-color="#101719"/></linearGradient>
   <linearGradient id="socket-metal" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#c4c9c9"/><stop offset=".24" stop-color="#8c9496"/><stop offset=".5" stop-color="#555e61"/><stop offset="1" stop-color="#3d484d"/></linearGradient>
   <radialGradient id="screw" cx=".35" cy=".32" r=".67"><stop stop-color="#edf1f1"/><stop offset=".5" stop-color="#b2bcc2"/><stop offset="1" stop-color="#515d64"/></radialGradient>
   <linearGradient id="ear"><stop stop-color="#2a3238"/><stop offset=".45" stop-color="#78838c"/><stop offset="1" stop-color="#222b30"/></linearGradient>
  </defs>
  ${rect(2,2,996,H-4,'url(#dark-card)','#262c30',4)}
  ${rect(2,2,36,H-4,'url(#ear)','#12171c',3)}${rect(962,2,36,H-4,'url(#ear)','#12171c',3)}
  ${[12,H-12].map(y=>[19,981].map(x=>`<rect x="${x-6}" y="${y-3}" width="12" height="6" rx="3" fill="#080c0e" stroke="#9aa5aa"/>`).join('')).join('')}
  ${graphic}
  ${modular?label(55,H-4,p.vendor+' · '+p.model+' · referência visual',Math.max(9,Math.min(15,H*.027)),'#d7e0e3'):''}
  </svg>`;
  const src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(svg);cache.set(key,src);return src;
}
