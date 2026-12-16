import os
from uuid import uuid4
import pytest
from fastapi.testclient import TestClient
from app.main import app
from app.port_traffic import compute_port_traffic
from app.port_states import cache_keys

PORT=dict(id=1,asset_id=9,asset_kind='switch',vendor='Huawei',kind='optical',label='10GE1',
          editor_fiber_id=None,zabbix_item_key='state',zabbix_metric_role='interface_state',
          zabbix_max_age_seconds=60,zabbix_rx_key='rx',zabbix_tx_key='tx')
HOST=dict(id='host-test',asset_id=9,monitored=True,templates=['Template Teste'])
SYNC=dict(mode='live',last_success=990,failure=None)
STATE=[dict(port_id=1,state='online',sample_at=990,valid_for_seconds=30)]
def item(key,value,unit,at=980):
    return dict(host_id=HOST['id'],key=key,value=str(value),units=unit,sample_at=at,active=True,supported=True)

def compute(ports=[PORT],hosts=[HOST],items=None,rules=(),sync=SYNC,states=STATE):
    return compute_port_traffic(ports,hosts,items if items is not None else [item('rx',125,'Mbps'),item('tx',125000,'Bps')],rules,sync,1000,states)

def test_fresh_rates_and_expiration():
    result=compute()
    assert result==[dict(port_id=1,direction='rx',bps=125_000_000,sample_at=980,valid_for_seconds=30),
                    dict(port_id=1,direction='tx',bps=1_000_000,sample_at=980,valid_for_seconds=30)]
    assert compute(items=[item('rx',0,'bps')])[0]['bps']==0
    assert compute(states=[])==[]
    assert compute(states=[{**STATE[0],'state':'offline'}])==[]
@pytest.mark.parametrize('change',[dict(units='B'),dict(units=''),dict(sample_at=939),dict(sample_at=1001),dict(active=False),dict(supported=False),dict(value='nan'),dict(value='-1')])
def test_invalid_rates_never_become_zero(change):
    assert compute(items=[{**item('rx',100,'bps'),**change}])==[]
def test_failure_demo_and_duplicate_reads():
    assert not compute(sync={**SYNC,'mode':'demo'})
    assert not compute(sync={**SYNC,'failure':'erro'})
    assert not compute(hosts=[HOST,{**HOST,'id':'other'}])
    assert not compute(items=[item('rx',10,'bps'),item('rx',20,'bps')])
    assert not compute(ports=[PORT,{**PORT,'id':2,'label':'other','zabbix_tx_key':None}],items=[item('rx',10,'bps')])
def test_template_requires_exact_port_and_matching_units():
    p={**PORT,'zabbix_rx_key':None}
    rule=dict(metric='traffic_in',vendor='Huawei',template='Template Teste',item_key='in[{target}]',traffic_unit='bps',max_age_seconds=60)
    assert compute(ports=[p],rules=[rule],items=[item('in[10GE1]',5,'bps')])[0]['bps']==5
    assert not compute(ports=[p],rules=[rule],items=[item('in[10GE2]',5,'bps')])
    assert not compute(ports=[p],rules=[rule],items=[item('in[10GE1]',5,'Bps')])
    assert cache_keys([PORT],[rule],traffic=True)==(['rx','state','tx'],['in[%]'])

@pytest.mark.skipif(os.getenv('SOUL_INVENTORY_TEST_DB')!='1',reason='Banco descartável')
def test_exact_keys_persist_and_duplicate_rejected():
    c=TestClient(app); base='/api/v1/inventory'; tag=uuid4().hex[:8]
    def post(path,body):
        r=c.post(base+path,json=body)
        assert r.status_code==201,r.text
        return r.json()['id']
    site=post('/sites',dict(code='POP-TRAFFIC-'+tag,name='POP sintético',point=[-46,-23]))
    asset=post('/assets',dict(code='SW-TRAFFIC-'+tag,kind='switch',site_id=site,point=[-46,-23],name='SW teste'))
    p=post('/ports',dict(asset_id=asset,label='10GE',kind='optical',direction='out'))
    url=f'/api/v1/ports/{p}/optical'
    r=c.patch(url,json=dict(revision=1,zabbix_item_key='state',zabbix_metric_role='interface_state',zabbix_rx_key='rx',zabbix_tx_key='tx'))
    assert r.status_code==200,r.text
    assert r.json()['port']['zabbix_rx_key']=='rx'
    assert r.json()['port']['zabbix_tx_key']=='tx'
    assert c.patch(url,json=dict(revision=2,zabbix_tx_key='rx')).status_code==422
    assert next(x for x in c.get(base).json()['ports'] if x['id']==p)['zabbix_tx_key']=='tx'

    from time import time
    from app.db import connect_database
    now=int(time())
    host="live-test-"+tag
    with connect_database() as db:
        saved=db.execute("SELECT mode,last_success,last_attempt,failure FROM noc.zabbix_sync").fetchone()
        db.execute("""INSERT INTO noc.zabbix_host(id,code,name,monitored,availability,availability_at,group_ids,templates)
                   VALUES (%s,%s,%s,true,'online',%s,ARRAY[]::text[],ARRAY[]::text[])""",(host,host,host,now))
        db.execute("""INSERT INTO noc.external_reference(source_id,object_kind,external_key,asset_id)
                   SELECT id,'host',%s,%s FROM noc.integration_source WHERE code='ZABBIX-NOC'""",(host,asset))
        for key,value,unit in [('state','1',''),('rx','125000000','bps'),('tx','0','bps')]:
            db.execute("""INSERT INTO noc.zabbix_item(id,host_id,key,name,units,active,supported,sample_at,value)
                       VALUES (%s,%s,%s,%s,%s,true,true,%s,%s)""",(host+key,host,key,key,unit,now-1,value))
        db.execute("UPDATE noc.zabbix_sync SET mode='live',last_success=%s,failure=NULL",(now,))
    try:
        response=c.get('/api/v1/monitoring/port-states',params={'site_id':site})
        assert response.status_code==200,response.text
        actual=response.json()
        assert actual['ports'][0]['state']=='online'
        assert {(r['port_id'],r['direction'],r['bps']) for r in actual['traffic']}=={(p,'rx',125_000_000),(p,'tx',0)}
        with connect_database() as db:
            db.execute("UPDATE noc.zabbix_item SET units='B' WHERE host_id=%s AND key='rx'",(host,))
        assert [r['direction'] for r in c.get('/api/v1/monitoring/port-states',params={'site_id':site}).json()['traffic']]==['tx']
    finally:
        with connect_database() as db:
            db.execute("UPDATE noc.zabbix_sync SET mode=%(mode)s,last_success=%(last_success)s,last_attempt=%(last_attempt)s,failure=%(failure)s",saved)
