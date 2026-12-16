import os
from uuid import uuid4
import pytest
from fastapi.testclient import TestClient
from app.cabling import endpoint, model_profile, compatible
from app.main import app

def end(code=None, connector=None, kind='optical', technology=None, media=None):
    return endpoint(dict(module_profile_code=code,connector=connector,kind=kind,technology=technology,media=media))
def cable(code):
    return model_profile(dict(code=code))
@pytest.mark.parametrize('module,valid,invalid',[
    ('ETH-QSFP28-LR4','COR-OS2-DUPLEX-LC-UPC-LC-UPC','COR-OS2-SIMPLEX-LC-UPC-LC-UPC'),
    ('ETH-QSFP28-ZR4','COR-OS2-DUPLEX-LC-UPC-LC-UPC','COR-OS2-DUPLEX-LC-APC-LC-APC'),
    ('ETH-QSFP28-SR4','COR-OM4-MPO-12F-TIPO-B-MPO-UPC-MPO-UPC','COR-OS2-DUPLEX-LC-UPC-LC-UPC'),
    ('ETH-QSFP28-PSM4','COR-OS2-MPO-12F-TIPO-B-MPO-APC-MPO-APC','COR-OM4-MPO-12F-TIPO-B-MPO-UPC-MPO-UPC'),
    ('ETH-SFPPLUS-LR','COR-OS2-DUPLEX-LC-UPC-LC-UPC','COR-OM4-DUPLEX-LC-UPC-LC-UPC'),
    ('ETH-SFPPLUS-SR','COR-OM3-DUPLEX-LC-UPC-LC-UPC','COR-OS2-DUPLEX-LC-UPC-LC-UPC'),
    ('ETH-SFPPLUS-BIDI','COR-OS2-SIMPLEX-LC-UPC-LC-UPC','COR-OS2-DUPLEX-LC-UPC-LC-UPC'),
])
def test_profile_cords(module,valid,invalid):
    a=end(module)
    assert compatible(a,a,cable(valid))
    assert not compatible(a,a,cable(invalid))
    assert not compatible(a,a,None)
    assert not compatible(a,end(),cable(valid))

def test_pon_and_panel_hybrid_orientation_and_copper():
    pon=end('GPON-CP','SC/APC','pon')
    panel=end(connector='SC/UPC',media='smf')
    assert compatible(pon,panel,cable('COR-OS2-SIMPLEX-SC-APC-SC-UPC'))
    assert compatible(panel,pon,cable('COR-OS2-SIMPLEX-SC-APC-SC-UPC'))
    assert not compatible(pon,panel,cable('COR-OS2-SIMPLEX-SC-APC-SC-APC'))
    assert not compatible(end('GPON-CP',kind='pon'),panel,cable('COR-OS2-SIMPLEX-SC-APC-SC-UPC'))
    assert not compatible(end('ETH-QSFP28-LR4','LC/APC'),end('ETH-QSFP28-LR4'),cable('COR-OS2-DUPLEX-LC-UPC-LC-UPC'))
    assert not compatible(end('ETH-SFPPLUS-LR'),end('ETH-QSFP28-LR4'),cable('COR-OS2-DUPLEX-LC-UPC-LC-UPC'))
    ten=end(kind='ethernet',technology='10GBASE-T')
    assert compatible(ten,ten,cable('COR-ETH-CAT6A'))
    assert not compatible(ten,ten,cable('COR-ETH-CAT6'))
    assert not compatible(ten,ten,None)

@pytest.mark.skipif(os.getenv('SOUL_INVENTORY_TEST_DB')!='1',reason='Banco descartável')
def test_api_filters_and_rejects_incompatible_cords():
    client=TestClient(app)
    base='/api/v1/inventory'
    tag=uuid4().hex[:8]
    def post(path,body):
        r=client.post(base+path,json=body)
        assert r.status_code==201,r.text
        return r.json()['id']
    site=post('/sites',dict(code='POP-'+tag,name='POP teste',point=[-46,-23]))
    devices=[post('/assets',dict(code='SW-'+tag+str(i),kind='switch',site_id=site,point=[-46,-23],name='SW teste')) for i in range(2)]
    ports=[post('/ports',dict(asset_id=d,label='QSFP28',kind='optical',direction='out')) for d in devices]
    for port in ports:
        r=client.patch(f'/api/v1/ports/{port}/optical',json=dict(revision=1,module_profile_code='ETH-QSFP28-LR4',module_form_factor='QSFP28'))
        assert r.status_code==200,r.text
    data=client.get(base).json()
    catalog={e['code']:e for e in data['equipment_templates']}
    assert catalog['COR-ETH-CAT6A']['cabling']['speed']==10
    assert next(p for p in data['ports'] if p['id']==ports[0])['cabling']['connector']=='LC-UPC'
    def wire(a,b,code,status):
        r=client.post(base+'/rack-links',json=dict(kind='patch',upstream_port_id=a,downstream_port_id=b,cord_template_id=catalog[code]['id'] if code else None))
        assert r.status_code==status,r.text
    wire(*ports,'COR-OS2-SIMPLEX-LC-UPC-LC-UPC',422)
    wire(*ports,'COR-OM4-DUPLEX-LC-UPC-LC-UPC',422)
    wire(*ports,'COR-OS2-DUPLEX-LC-UPC-LC-UPC',201)
    copper=[post('/ports',dict(asset_id=d,label='RJ45-10G',kind='ethernet',direction='out')) for d in devices]
    for port in copper:
        r=client.patch(f'/api/v1/ports/{port}/optical',json=dict(revision=1,technology='10GBASE-T',media='copper',connector='RJ45'))
        assert r.status_code==200,r.text
    wire(*copper,'COR-ETH-CAT5E',422)
    wire(*copper,None,422)
    wire(*copper,'COR-ETH-CAT6A',201)
