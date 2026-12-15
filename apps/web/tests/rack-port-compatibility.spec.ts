import { expect,test } from '@playwright/test';
import { rackPortPair,isRackInternalPassThrough } from '../src/rackPortCompatibility';
import type { Asset,Port } from '../src/inventory';
const asset=(id:number,kind:Asset['kind'],site=1)=>({id,kind,site_id:site}) as Asset;
const port=(id:number,a:Asset,kind:Port['kind'],direction:Port['direction']='out')=>({id,asset_id:a.id,kind,direction}) as Port;

test('matriz do rack permite interfaces de dados de todas as categorias compatíveis',()=>{
  const optical=['olt','switch','router','server','equipment'] as const;
  const ethernet=[...optical,'ont','dio','odf'] as const;
  for(const [medium,kinds] of [['optical',optical],['ethernet',ethernet]] as const){
    for(const first of kinds)for(const second of kinds){
      const a=asset(1,first),b=asset(2,second),p=port(10,a,medium),q=port(20,b,medium);
      expect(rackPortPair(p,q,a,b,medium)?.map(x=>x.id)).toEqual([10,20]);
      expect(rackPortPair(q,p,b,a,medium)?.map(x=>x.id)).toEqual([10,20]);
    }
  }
});
test('caminho óptico exige orientação, não confunde PON e uplinks, protege portas internas e POPs',()=>{
  const olt=asset(1,'olt'),dio=asset(2,'dio'),odf=asset(3,'odf'),split=asset(4,'splitter'),onu=asset(5,'ont'),router=asset(6,'router');
  const pon=port(10,olt,'pon'),din=port(20,dio,'optical','in'),dout=port(21,dio,'optical','out');
  const ofin=port(30,odf,'optical','in'),sin=port(40,split,'optical','in'),sout=port(41,split,'optical','out');
  const oin=port(50,onu,'optical','in'),up=port(60,router,'optical');
  expect(rackPortPair(din,pon,dio,olt,'optical')?.map(p=>p.id)).toEqual([10,20]);
  expect(rackPortPair(sin,pon,split,olt,'optical')?.map(p=>p.id)).toEqual([10,40]);
  expect(rackPortPair(oin,sout,onu,split,'optical')?.map(p=>p.id)).toEqual([41,50]);
  expect(rackPortPair(ofin,dout,odf,dio,'optical')?.map(p=>p.id)).toEqual([21,30]);
  expect(rackPortPair(up,dout,router,dio,'optical')?.map(p=>p.id)).toEqual([21,60]);
  expect(rackPortPair(up,oin,router,onu,'optical')).toBeUndefined();
  expect(rackPortPair(pon,up,olt,router,'optical')).toBeUndefined();
  expect(rackPortPair(din,ofin,dio,odf,'optical')).toBeUndefined();
  expect(rackPortPair(din,dout,dio,dio,'optical')).toBeUndefined();
  expect(rackPortPair(pon,{...din,editor_fiber_id:1},olt,dio,'optical')).toBeUndefined();
  expect(rackPortPair(pon,din,olt,{...dio,site_id:2},'optical')).toBeUndefined();
  expect(isRackInternalPassThrough('split',sin,sout,split)).toBe(true);
  expect(isRackInternalPassThrough('patch',din,dout,dio)).toBe(true);
  expect(isRackInternalPassThrough('patch',dout,ofin,dio)).toBe(false);
});
