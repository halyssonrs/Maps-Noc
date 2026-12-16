"""Explicitly mapped rate observations from the same local cache as port state."""
from collections import Counter, defaultdict
from math import isfinite

from .port_states import SYNC_MAX_AGE
from .zabbix_metrics import TRAFFIC_MULTIPLIERS, matching_templates, quality, target_for, vendor_name

RATE_UNITS = {**TRAFFIC_MULTIPLIERS, "b/s": 1, "B/s": 8}


def compute_port_traffic(ports, hosts, items, rules, sync, now, states):
    if sync["mode"] != "live" or not sync["last_success"] or sync["failure"] or not now-SYNC_MAX_AGE < sync["last_success"] <= now:
        return []
    by_asset, by_host = defaultdict(list), defaultdict(list)
    for host in hosts: by_asset[host["asset_id"]].append(host)
    for item in items: by_host[item["host_id"]].append(item)
    # Reserve explicitly mapped state keys and either RX/TX key across all
    # local ports. One item cannot prove traffic in multiple ports/directions.
    state_keys = {(p["asset_id"], p.get("zabbix_item_key")) for p in ports if p.get("zabbix_item_key")}
    candidates = []
    for p in ports:
        if p.get("editor_fiber_id") is not None: continue
        bound = by_asset[p["asset_id"]]
        if len(bound)!=1 or not bound[0]["monitored"] or str(bound[0]["id"]).startswith("demo:"): continue
        host=bound[0]
        matched=matching_templates(host,rules,vendor_name(p["vendor"]))[1]
        for direction,metric in (("rx","traffic_in"),("tx","traffic_out")):
            key=p.get(f"zabbix_{direction}_key")
            if key:
                rows=[(i,None) for i in by_host[host["id"]] if i["key"]==key]
            else:
                rows=[(i,r) for r in matched if r["metric"]==metric for i in by_host[host["id"]]
                      if target_for(i["key"],r["item_key"])==p["label"]]
            if len(rows)!=1: continue
            item, rule=rows[0]
            if (p["asset_id"],item["key"]) in state_keys: continue
            candidates.append((p,direction,host,item,rule))
    unique=Counter((h["id"],i["key"]) for _,_,h,i,_ in candidates)
    live={s["port_id"]:s for s in states if s["state"]=="online"}
    result=[]
    for p,direction,host,item,rule in candidates:
        state=live.get(p["id"])
        if not state or state["sample_at"]>now or unique[(host["id"],item["key"])]!=1: continue
        unit=item.get("units")
        if unit not in RATE_UNITS or (rule and unit != rule.get("traffic_unit")): continue
        age=min(SYNC_MAX_AGE,p["zabbix_max_age_seconds"],rule["max_age_seconds"] if rule else SYNC_MAX_AGE)
        if quality(item,now,age)!="fresh" or item["sample_at"]>now or abs(item["sample_at"]-state["sample_at"])>SYNC_MAX_AGE: continue
        try:
            bps=float(item["value"])*RATE_UNITS[unit]
        except (ValueError,TypeError,OverflowError):
            continue
        if not isfinite(bps) or not 0<=bps<=2**53-1: continue
        expires=min(sync["last_success"]+SYNC_MAX_AGE,item["sample_at"]+age,now+state["valid_for_seconds"])
        if expires>now:
            result.append(dict(port_id=p["id"],direction=direction,bps=bps,sample_at=item["sample_at"],valid_for_seconds=expires-now))
    return result
