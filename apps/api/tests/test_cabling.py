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

@pytest.mark.skipif(os.getenv('SOUL_INVENTORY_TEST_DB')!='1',reason='Banco descartável')
def test_duplex_switch_dio_reserves_two_positions_in_one_link():
    client = TestClient(app)
    base = '/api/v1/inventory'
    tag = uuid4().hex[:8]

    def post(path, body, expected=201):
        r = client.post(base + path, json=body)
        assert r.status_code == expected, r.text
        return r.json()

    site = post('/sites', dict(code='POP-' + tag, name='POP teste', point=[-46,-23]))['id']
    def asset(kind, name):
        return post('/assets', dict(kind=kind, site_id=site, code=f'{name}-{tag}', name=name, point=[-46,-23], capacity=24 if kind in ('dio','olt') else None))['id']

    sw = asset('switch', 'SW')
    dio = asset('dio', 'DIO')
    dio2 = asset('dio', 'DIO2')
    olt = asset('olt', 'OLT')

    def port(device, label, direction='in', kind='optical', connector=None, profile=None, cage=None):
        p = post('/ports', dict(asset_id=device,label=label,kind=kind,direction=direction))['id']
        if connector or profile:
            detail = dict(revision=1, connector=connector)
            if profile:
                detail.update(module_profile_code=profile,module_form_factor=cage)
            r = client.patch(f'/api/v1/ports/{p}/optical', json=detail)
            assert r.status_code == 200, r.text
        return p

    sw_a = port(sw, 'SFP1', 'out', profile='ETH-SFPPLUS-LR', cage='SFP+')
    sw_b = port(sw, 'SFP2', 'out', profile='ETH-SFPPLUS-LR', cage='SFP+')
    pon = port(olt, 'PON1', 'out', 'pon', 'SC/APC')
    tx = port(dio, 'IN-01', connector='SC/UPC')
    rx = port(dio, 'IN-02', connector='SC/UPC')
    alias = port(dio, 'FRONT-01', connector='SC/UPC')
    rear = port(dio, 'OUT-02', 'out', connector='SC/UPC')
    spare = port(dio, 'IN-03', connector='SC/UPC')
    other = port(dio2, 'IN-02', connector='SC/UPC')
    off = port(dio, 'IN-04', connector='SC/APC')
    # Rear termination is physically separate from the front jack.
    post('/links', dict(kind='patch',upstream_port_id=rx,downstream_port_id=rear))
    models = {m['code']:m['id'] for m in client.get(base).json()['equipment_templates']}
    duplex = models['COR-OS2-DUPLEX-LC-UPC-SC-UPC']
    simplex = models['COR-OS2-SIMPLEX-SC-APC-SC-UPC']

    def wire(a, z, model, second, result=201, path='/rack-links'):
        return post(path, dict(kind='patch', upstream_port_id=a, downstream_port_id=z,
                               cord_template_id=model, secondary_dio_port_id=second), result)

    for invalid in (None, tx, alias, rear, other, off):
        wire(sw_a, tx, duplex, invalid, 422)
    link = wire(sw_a, tx, duplex, rx)['id']
    assert next(e for e in client.get(base).json()['links'] if e['id'] == link)['secondary_dio_port_id'] == rx
    wire(sw_b, spare, duplex, rx, 409)
    wire(sw_b, rx, duplex, spare, 409)
    wire(pon, spare, simplex, rx, 422)
    wire(pon, rx, simplex, None, 409, '/links')
    wire(pon, spare, simplex, None, 201, '/links')
    assert client.delete(f'{base}/links/{link}').status_code == 204
    wire(sw_a, tx, duplex, rx)


def test_legacy_pon_without_module_is_not_duplex_or_multimode():
    pon = endpoint({"kind": "pon"})
    panel = endpoint({"kind": "optical"})
    assert compatible(pon, panel, model_profile({"code": "COR-OS2-SIMPLEX-SC-UPC-SC-UPC"}))
    assert not compatible(pon, panel, model_profile({"code": "COR-OS2-DUPLEX-SC-UPC-SC-UPC"}))
    assert not compatible(pon, panel, model_profile({"code": "COR-OM3-SIMPLEX-SC-UPC-SC-UPC"}))


def test_rj45_modules_filter_copper_categories_and_preserve_optical_cage_kind():
    one = end('ETH-SFP-RJ45', 'LC/UPC')
    ten = end('ETH-SFPPLUS-RJ45')
    assert one['connector'] == 'RJ45' and one['medium'] == 'ethernet'
    cat5e, cat6a = cable('COR-ETH-CAT5E'), cable('COR-ETH-CAT6A')
    monitor = end(kind='ethernet', technology='100BASE-TX', connector='RJ45')
    rb = end(kind='ethernet', technology='1000BASE-T', connector='RJ45')
    for left, right in ((one, monitor), (ten, rb), (rb, ten), (one, ten)):
        assert compatible(left, right, cat5e)
        assert not compatible(left, right, None)
    assert not compatible(one, end(kind='ethernet', technology='10GBASE-T'), cat6a)
    assert not compatible(ten, ten, cat5e)
    assert compatible(ten, ten, cat6a)
    assert not compatible(one, end('ETH-SFP-LX'), cat5e)
    assert not compatible(one, end(kind='ethernet', connector='LC/UPC'), cat5e)
    assert not compatible(one, rb, cable('COR-OS2-DUPLEX-LC-UPC-LC-UPC'))


@pytest.mark.skipif(os.getenv('SOUL_INVENTORY_TEST_DB')!='1',reason='Banco descartável')
def test_rj45_module_assignment_and_confirmed_connections():
    client = TestClient(app)
    base = '/api/v1/inventory'
    tag = uuid4().hex[:8]

    def post(path, body, status=201):
        r = client.post(base + path, json=body)
        assert r.status_code == status, r.text
        return r.json()

    site = post('/sites', dict(code='COPPER-' + tag, name='POP fictício', point=[-46,-23]))['id']
    def device(kind, name):
        return post('/assets', dict(code=name+'-'+tag, kind=kind, site_id=site, point=[-46,-23], name=name))['id']
    def port(device_id, label, kind):
        return post('/ports', dict(asset_id=device_id, label=label, kind=kind, direction='out'))['id']
    def update(port_id, revision=1, expected=200, **fields):
        response = client.patch(f'/api/v1/ports/{port_id}/optical', json=dict(revision=revision, **fields))
        assert response.status_code == expected, response.text
        return response.json()

    switch = device('switch', 'Switch')
    rb = port(device('router', 'RB'), 'ether1', 'ethernet')
    meter = port(device('equipment', 'ENERGIA'), 'RJ45-MGMT', 'ethernet')
    sfp = port(switch, 'SFP 1', 'optical')
    sfp_plus = port(switch, 'SFP+ 2', 'optical')
    lx = port(device('switch', 'SW-LX'), 'SFP óptico', 'optical')
    update(meter, connector='RJ45', technology='100BASE-TX')
    update(rb, connector='RJ45', technology='1000BASE-T')
    update(lx, module_profile_code='ETH-SFP-LX', module_form_factor='SFP')
    update(sfp, expected=422, module_profile_code='ETH-SFP-RJ45')
    update(sfp, expected=422, module_profile_code='ETH-SFP-RJ45', module_form_factor='QSFP28')
    response = update(sfp, module_profile_code='ETH-SFP-RJ45', module_form_factor='SFP', module_part_number='S-RJ01')
    assert response['port']['kind'] == 'optical'
    assert response['port']['cabling']['medium'] == 'ethernet'
    assert response['port']['cabling']['connector'] == 'RJ45'
    update(sfp_plus, module_profile_code='ETH-SFPPLUS-RJ45', module_form_factor='SFP+')
    update(rb, revision=2, expected=422, module_profile_code='ETH-SFP-RJ45', module_form_factor='SFP')

    models = {template['code']:template['id'] for template in client.get(base).json()['equipment_templates']}
    cat5e = models['COR-ETH-CAT5E']
    fiber = models['COR-OS2-DUPLEX-LC-UPC-LC-UPC']
    def wire(a, b, cord, status, path='/rack-links'):
        return post(path, dict(kind='patch', upstream_port_id=a, downstream_port_id=b, cord_template_id=cord), status)
    wire(sfp, rb, None, 422)
    wire(sfp, rb, fiber, 422)
    wire(sfp, lx, cat5e, 422)
    wire(sfp, rb, cat5e, 422, '/links')
    wire(sfp, rb, cat5e, 201)
    wire(meter, sfp_plus, cat5e, 201)
    wire(sfp, meter, cat5e, 409)
    update(sfp, revision=2, expected=409, module_profile_code=None, module_form_factor=None, module_part_number=None)
    ports = {row['id']: row for row in client.get(base).json()['ports']}
    assert ports[sfp]['cabling']['rates'] == [.01, .1, 1]
    assert ports[lx]['cabling']['medium'] == 'optical'
