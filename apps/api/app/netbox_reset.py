"""Explicit local-only reset of a NetBox import, never a source deletion.

Keep active POPs/catalog as anchors. Archived/missing mappings can be cleared;
active hardware goes to the trash only with proven NetBox ownership and no
manual modifications/dependencies. No permanent physical deletion.
"""
from collections import Counter, defaultdict

from .deletion import dependency_rows
from .netbox_sync import fingerprint, source_id
from .security import audit_operation
from .topology import lock_topology

MAX_ITEMS = 3000
MAX_ASSETS = 500
TYPES = {"site", "rack", "device", "interface", "connection", "ip_address"}


def reset_sites(db):
    source = source_id(db)
    return db.execute("""SELECT n.object_id AS id, COALESCE(s.name,n.payload->>'name','POP NetBox #'||n.object_id) AS name,
               CASE WHEN s.id IS NULL THEN 'missing' WHEN s.deleted_at IS NOT NULL THEN 'archived' ELSE 'active' END AS state
        FROM noc.netbox_object n LEFT JOIN noc.site s ON n.local_kind='site' AND s.id=n.local_id
        WHERE n.source_id=%s AND n.object_type='site' ORDER BY name,n.object_id""", (source,)).fetchall()


def _map(db, sql, args=()):
    return {r["id"]: dict(r) for r in db.execute(sql,args).fetchall()}


def _manual_edit(db, asset_id, port_ids):
    return db.execute("""SELECT EXISTS (
        SELECT 1 FROM noc.inventory_revision r
        WHERE ((r.entity='asset' AND r.record_id=%s) OR (r.entity='port' AND r.record_id=ANY(%s::bigint[])))
          AND r.operation='UPDATE' AND (r.actor_id IS NOT NULL OR r.request_id IS NOT NULL)
          AND NOT EXISTS (SELECT 1 FROM noc.audit_event a WHERE a.request_id=r.request_id
                          AND a.action='netbox_periodic_rename'))
        OR EXISTS (SELECT 1 FROM noc.port_history WHERE port_id=ANY(%s::bigint[]))
        OR EXISTS (SELECT 1 FROM noc.splice_layout WHERE enclosure_id=%s)
        OR EXISTS (SELECT 1 FROM noc.maintenance_window WHERE
                     (scope='olt' AND target_id=%s) OR (scope='pon' AND target_id=ANY(%s::bigint[])))
        AS edited""",(asset_id,port_ids,port_ids,asset_id,asset_id,port_ids)).fetchone()["edited"]


def plan_reset(db, site_ids):
    selected = set(site_ids)
    source = source_id(db)
    objects = {(r["object_type"],r["object_id"]):dict(r) for r in db.execute("""
        SELECT id,object_type,object_id,local_kind,local_id,payload,review_snapshot,import_owned
        FROM noc.netbox_object WHERE source_id=%s AND object_type=ANY(%s::text[])
        ORDER BY object_type,object_id""",(source,sorted(TYPES))).fetchall()}
    if not selected or not all(("site",rid) in objects for rid in selected):
        raise RuntimeError("Selecione POPs já vinculados ao NetBox.")
    sites = _map(db,"SELECT id,code,name,deleted_at FROM noc.site")
    assets = _map(db,"SELECT id,code,name,kind,site_id,mount_id,project_id,deleted_at FROM noc.asset")
    ports = _map(db,"SELECT id,asset_id,label FROM noc.port")
    connections = _map(db,"SELECT id,object_id,local_a_port_id,local_b_port_id FROM noc.netbox_connection WHERE source_id=%s",(source,))
    ips = _map(db,"SELECT id,object_id,asset_id,port_id FROM noc.netbox_ip_address WHERE source_id=%s",(source,))
    placements = db.execute("SELECT asset_id,rack_id FROM noc.netbox_rack_placement").fetchall()
    by_site = defaultdict(set)
    by_asset = defaultdict(list)
    by_port = defaultdict(list)
    asset_ports = defaultdict(list)
    for k,o in objects.items():
        if o["local_id"] is None: continue
        if o["local_kind"]=="site": by_site[o["local_id"]].add(k[1])
        elif o["local_kind"]=="asset": by_asset[o["local_id"]].append(k)
        elif o["local_kind"]=="port": by_port[o["local_id"]].append(k)
    for p in ports.values():
        asset_ports[p["asset_id"]].append(p["id"])

    def asset_scope(aid):
        return by_site.get(assets.get(aid,{}).get("site_id"),set())

    def port_scope(pid):
        return asset_scope(ports.get(pid,{}).get("asset_id"))

    memo = {}
    def scope(key):
        if key in memo: return memo[key]
        o = objects.get(key)
        if not o: return set()
        kind,rid=key
        payload=o["payload"] or {}
        observed=set((o["review_snapshot"] or {}).get("sites") or [])
        memo[key]=observed
        if kind=="site": observed.add(rid)
        elif kind in {"rack","device"}:
            observed.update(asset_scope(o["local_id"]))
            if payload.get("site_netbox_id"): observed.add(payload["site_netbox_id"])
        elif kind=="interface":
            observed.update(port_scope(o["local_id"]))
            observed.update(scope(("device",payload.get("device_netbox_id"))))
        elif kind=="ip_address":
            row=ips.get(o["local_id"],{})
            observed.update(asset_scope(row.get("asset_id")))
            observed.update(port_scope(row.get("port_id")))
            observed.update(scope(("device",payload.get("device_netbox_id"))))
        elif kind=="connection":
            row=connections.get(o["local_id"],{})
            for side in ("a","b"):
                observed.update(port_scope(row.get(f"local_{side}_port_id")))
                observed.update(scope(("interface",payload.get(f"{side}_interface_netbox_id"))))
        return observed

    relevant = {k for k in objects if scope(k)&selected}
    scoped = {k for k in relevant if scope(k) <= selected}
    if len(relevant)>MAX_ITEMS or sum(k[0] in {"device","rack"} for k in scoped)>MAX_ASSETS:
        raise RuntimeError("Limite de registros por limpeza excedido; selecione menos POPs.")
    rows={}
    def note(key,action,reason):
        o=objects[key]; kind,rid=key
        ref=({"site":sites,"asset":assets,"port":ports}.get(o["local_kind"]) or {}).get(o["local_id"],{})
        title=ref.get("code") or ref.get("label") or (o["payload"] or {}).get("name") or f"{kind} #{rid}"
        rows[key]={"type":kind,"netbox_id":rid,"local_id":o["local_id"],"local_kind":o["local_kind"],
                   "title":str(title)[:160],"action":action,"reason":reason}

    # First establish the physical assets that are safe to archive or detach.
    candidates=set()
    asset_key={}
    for k in sorted(relevant):
        o=objects[k]; kind,rid=k
        if k not in scoped:
            note(k,"preserve","Vínculo abrange outro POP; selecione todo o escopo ou preserve.")
            continue
        if kind not in {"rack","device"}: continue
        aid=o["local_id"]
        if aid is not None and o["local_kind"]!="asset":
            note(k,"preserve","Tipo de vínculo local divergente; revisão necessária.")
            continue
        if aid is None or aid not in assets:
            note(k,"unlink","Registro local ausente; remove somente a referência NetBox.")
            continue
        a=assets[aid]
        if len(by_asset[aid])!=1:
            note(k,"preserve","Identidade local possui mais de um vínculo NetBox.")
            continue
        if any(any(pk not in scoped for pk in by_port[pid]) for pid in asset_ports[aid]):
            note(k,"preserve","Há referência de porta fora do escopo.")
            continue
        # Active local records require affirmative provenance and all their ports
        # to be originally imported. Already archived records stay in the trash.
        if a["deleted_at"] is None:
            if not o["import_owned"]:
                note(k,"preserve","Cadastro manual/adotado ou sem comprovação de criação pelo NetBox.")
                continue
            if a["kind"] not in {"rack","olt","switch","router","server","dio","odf","equipment","optical_module"} or a["mount_id"] is not None or a["project_id"] is not None:
                note(k,"preserve","Tipo ou montagem/projeto local exige revisão.")
                continue
            if any(len(by_port[pid])!=1 or not objects[by_port[pid][0]]["import_owned"]
                   for pid in asset_ports[aid]) or _manual_edit(db,aid,asset_ports[aid]):
                note(k,"preserve","Portas manuais ou edição local após a importação.")
                continue
        candidates.add(aid); asset_key[aid]=k
    if len(candidates)>MAX_ASSETS:
        raise RuntimeError("Limite de equipamentos por limpeza excedido; selecione menos POPs.")

    # NetBox IP/connection rows are integration references only. Never remove a
    # cross-POP reference. Every other dependency blocks even soft archive.
    for aid in list(candidates):
        deps,_,_,_=dependency_rows(db,"assets",aid)
        reasons=[]
        for dep in deps:
            entity=dep["entity"]
            if entity in {"netbox_ip","netbox_connection"}:
                record=(ips if entity=="netbox_ip" else connections).get(dep["id"])
                key=("ip_address" if entity=="netbox_ip" else "connection",record["object_id"]) if record else None
                if key not in scoped or objects[key]["local_id"]!=dep["id"] or objects[key]["local_kind"]!=("netbox_ip_address" if entity=="netbox_ip" else "netbox_connection"):
                    reasons.append("referência NetBox fora do escopo")
            else:
                reasons.append(dep["relation"])
        if reasons:
            candidates.remove(aid)
            note(asset_key[aid],"preserve","Dependências locais: "+", ".join(sorted(set(reasons)))[:250])
    # Do not archive a rack which would leave equipment mounted in it. Iterate
    # because another candidate may have been rejected by its own dependencies.
    for _ in range(len(candidates)+1):
        blocked={p["rack_id"] for p in placements if p["rack_id"] in candidates
                 and p["asset_id"] not in candidates and assets.get(p["asset_id"],{}).get("deleted_at") is None}
        if not blocked: break
        for aid in blocked:
            candidates.remove(aid)
            note(asset_key[aid],"preserve","Rack ainda contém equipamento local preservado.")
    for aid in sorted(candidates):
        active=assets[aid]["deleted_at"] is None
        note(asset_key[aid],"archive" if active else "unlink",
             "Enviar equipamento importado à lixeira e liberar o vínculo." if active
             else "Já na lixeira; liberar apenas o vínculo.")
    for k in sorted(scoped):
        if k in rows: continue
        o=objects[k]; kind,rid=k; lid=o["local_id"]
        expected={"site":"site","interface":"port","connection":"netbox_connection","ip_address":"netbox_ip_address"}.get(kind)
        if lid is not None and o["local_kind"]!=expected:
            note(k,"preserve","Tipo de vínculo local divergente; revisão necessária.")
            continue
        if kind=="site":
            s=sites.get(lid)
            if s is None or (s["deleted_at"] is not None and not any(a["site_id"]==lid and a["deleted_at"] is None and a["id"] not in candidates for a in assets.values())):
                note(k,"unlink","POP ausente/arquivado sem equipamento ativo preservado; liberar vínculo.")
            else:
                note(k,"preserve","Preservar o POP existente e sua localização.")
        elif kind=="interface":
            p=ports.get(lid)
            if p is None or p["asset_id"] in candidates:
                note(k,"unlink","Liberar referência de porta; não excluir portas físicas.")
            else:
                note(k,"preserve","Porta de equipamento preservado.")
        elif kind=="connection":
            row=connections.get(lid)
            if (row is None and any(r["object_id"]==rid for r in connections.values())) or (row is not None and row["object_id"]!=rid):
                note(k,"preserve","Referência de conexão divergente; revisão necessária.")
            elif row is None:
                note(k,"unlink","Conexão NetBox local ausente.")
            elif any(ports.get(row[f"local_{side}_port_id"],{}).get("asset_id") in candidates for side in ("a","b")):
                note(k,"reference","Remover somente a referência de conexão NetBox (não ligação óptica local).")
            else:
                note(k,"preserve","Conexão NetBox de equipamento preservado.")
        elif kind=="ip_address":
            row=ips.get(lid)
            if (row is None and any(r["object_id"]==rid for r in ips.values())) or (row is not None and row["object_id"]!=rid):
                note(k,"preserve","Referência IP divergente; revisão necessária.")
            elif row is None:
                note(k,"unlink","Referência IP local ausente.")
            elif row["asset_id"] in candidates or ports.get(row["port_id"],{}).get("asset_id") in candidates:
                note(k,"reference","Remover apenas referência de IP importada.")
            else:
                note(k,"preserve","IP de equipamento preservado.")
    items=[rows[k] for k in sorted(rows)]
    counts=Counter(i["action"] for i in items)
    changes=sum(counts[k] for k in ("archive","unlink","reference"))
    result={"site_ids":sorted(selected),"counts":dict(counts),"changes":changes,"items":items}
    # Bind every action to its local mapping and current explicit reasons.
    result["token"]=fingerprint(result)
    return result


def apply_reset(db,site_ids,token,actor,request_id):
    db.execute("SET LOCAL lock_timeout='5s'")
    db.execute("SET LOCAL statement_timeout='30s'")
    lock_topology(db)
    db.execute("""LOCK TABLE noc.site,noc.asset,noc.port,noc.equipment_template,
        noc.netbox_object,noc.netbox_ip_address,noc.netbox_connection,
        noc.netbox_rack_layout,noc.netbox_rack_placement IN SHARE ROW EXCLUSIVE MODE""")
    plan=plan_reset(db,site_ids)
    if plan["token"]!=token or not plan["changes"]:
        raise RuntimeError("A prévia mudou ou não possui registros elegíveis. Gere uma nova prévia.")
    source=source_id(db)
    db.execute("SELECT set_config('soul.inventory_actor',%s,true),set_config('soul.inventory_request',%s,true)",
               (str(actor) if actor is not None else "",str(request_id)))
    # Archive before unregistering; never delete a physical record. The existing
    # NetBox rack placements remain attached to the archived IDs in the trash.
    for item in plan["items"]:
        if item["action"]=="archive":
            if not db.execute("UPDATE noc.asset SET deleted_at=now() WHERE id=%s AND deleted_at IS NULL RETURNING id",(item["local_id"],)).fetchone():
                raise RuntimeError("Equipamento mudou durante a limpeza.")
    for item in plan["items"]:
        if item["action"]=="preserve": continue
        if item["action"]=="reference":
            table={"ip_address":"netbox_ip_address","connection":"netbox_connection"}[item["type"]]
            db.execute(f"DELETE FROM noc.{table} WHERE source_id=%s AND object_id=%s AND id=%s",
                       (source,item["netbox_id"],item["local_id"]))
        deleted=db.execute("""DELETE FROM noc.netbox_object WHERE source_id=%s AND object_type=%s AND object_id=%s
                            AND local_id IS NOT DISTINCT FROM %s RETURNING id""",
                          (source,item["type"],item["netbox_id"],item["local_id"])).fetchone()
        if not deleted: raise RuntimeError("O vínculo mudou durante a limpeza.")
        audit_operation(db,actor,"netbox_reset_"+item["action"],200,request_id,item["local_kind"],item["local_id"],
                        {"object_type":item["type"],"netbox_id":item["netbox_id"],"site_ids":plan["site_ids"]})
    # Remove only the confirmed baseline for the selected POP anchors so the
    # periodic worker cannot recreate the cleared records until manual review.
    db.execute("""UPDATE noc.netbox_object SET review_snapshot=NULL WHERE source_id=%s AND object_type='site'
                 AND object_id=ANY(%s::bigint[])""",(source,plan["site_ids"]))
    return {"counts":plan["counts"],"changes":plan["changes"],"site_ids":plan["site_ids"]}
