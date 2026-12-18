import type { NetworkPanelProfile } from './networkPanelCatalog';

const esc=(s:string)=>s.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]!));
const r=(x:number,y:number,w:number,h:number,fill:string,stroke='none',rx=1)=>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill}" stroke="${stroke}" rx="${rx}"/>`;
const label=(x:number,y:number,t:string,size=9,color='#2c3439')=>`<text x="${x}" y="${y}" fill="${color}" font-size="${size}" font-family="Arial,sans-serif" font-weight="600">${esc(t)}</text>`;
const socket=(x:number,y:number,w:number,h:number,copper:boolean)=>r(x,y,w,h,'url(#socket)','#363d40',1.5)+r(x+2,y+2,w-4,h-4,'#11161a','#5e666a',1)+
  (copper?Array.from({length:6},(_,i)=>r(x+4+i*(w-8)/6,y+3,1,4,'#d4b06b')).join(''):'')+r(x+3,y+h-3,w-6,1,'#657178');
type Group={name:string;count:number;copper:boolean;rows:number;preferred:number};
const cache=new Map<string,string>();
export function networkPanelImage(profile:NetworkPanelProfile){
  const old=cache.get(profile.model);if(old)return old;
  const layout=profile.layout;if(!layout)return '';
  const compact=Boolean(layout.compact), hw=profile.vendor==='Huawei', dark=compact || profile.vendor==='Grandstream', W=compact?570:1000,H=92;
  const color=dark?'#cbd5df':'#253039',caseFill=dark?'url(#dark)':'url(#metal)';
  const start=compact?18:hw?38:36,end=compact?W-18:W-(layout.lcd?190:125);
  const groups:Group[]=[
    {name:layout.poe?'ETH / PoE':'ETH',count:layout.copper,copper:true,rows:layout.copper>16||profile.vendor==='Grandstream'?2:1,preferred:30},
    {name:profile.vendor==='Grandstream'?'SFP 1G':'SFP / SFP+',count:layout.sfp,copper:false,rows:layout.sfp>16?2:1,preferred:29},
    {name:'SFP28',count:layout.sfp28??0,copper:false,rows:(layout.sfp28??0)>16?2:1,preferred:29},
    {name:'QSFP',count:layout.qsfp,copper:false,rows:layout.qsfp>4?2:1,preferred:48},
  ].filter(g=>g.count>0);
  const desired=groups.reduce((n,g)=>n+Math.ceil(g.count/g.rows)*(g.preferred+4)+13,0);
  const scale=Math.min(1,(end-start)/Math.max(1,desired));
  let x=start;
  let face=r(2,2,W-4,H-4,caseFill,'#161a1e',3);
  if(!compact)face+=r(2,2,25,H-4,'url(#ear)','#293239')+r(W-27,2,25,H-4,'url(#ear)','#293239')+
    [15,W-15].map(a=>[15,77].map(y=>r(a-5,y-2,10,5,'#12171b','#969da0',3)).join('')).join('');
  face+=r(start,10,end-start,7,compact?'#57636e':'#3a4248')+
    Array.from({length:Math.floor((end-start)/10)},(_,i)=>r(start+i*10+1,10,3,7,'#0e1419')).join('');
  for(const group of groups){
    const cols=Math.ceil(group.count/group.rows),w=group.preferred*scale,gap=Math.max(1,4*scale),h=group.rows===2?18:26;
    const sectionW=cols*(w+gap);
    face+=label(x,26,group.name,8,color);
    for(let i=0;i<group.count;i++){
      const xx=x+(i%cols)*(w+gap),yy=group.rows===2?30+Math.floor(i/cols)*24:36;
      face+=socket(xx,yy,w,h,group.copper)+r(xx+2,yy-2,3,1.3,'#87928b');
    }
    x+=sectionW+Math.max(5,13*scale);
  }
  const brandX=compact?20:Math.min(end+7,W-115);
  if(layout.lcd)face+=r(W-177,32,70,39,'#434b50','#666d70',2)+r(W-172,36,60,31,'#252d30');
  face+=label(brandX,compact?85:20,profile.vendor.toUpperCase(),compact?10:14,color);
  face+=label(compact?180:start,84,profile.model,10,color);
  if(!compact)face+=label(W-102,84,'REF. VISUAL',7,color);
  const svg=`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">
    <title>${esc(profile.vendor+' '+profile.model)} · elevação ilustrativa, não reflete portas instaladas</title>
    <defs><linearGradient id="metal" x2="0" y2="1"><stop stop-color="#d5dadd"/><stop offset=".4" stop-color="#b8c0c4"/><stop offset=".8" stop-color="#a9b3b8"/><stop offset="1" stop-color="#899398"/></linearGradient>
    <linearGradient id="dark" x2="0" y2="1"><stop stop-color="#4b535a"/><stop offset="1" stop-color="#1a2127"/></linearGradient>
    <linearGradient id="socket" x2="0" y2="1"><stop stop-color="#b5bdc1"/><stop offset="1" stop-color="#5d686e"/></linearGradient>
    <linearGradient id="ear"><stop stop-color="#3b444a"/><stop offset=".5" stop-color="#b6bec0"/><stop offset="1" stop-color="#4d575d"/></linearGradient></defs>${face}</svg>`;
  const src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(svg);cache.set(profile.model,src);return src;
}
