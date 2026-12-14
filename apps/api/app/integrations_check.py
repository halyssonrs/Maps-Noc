"""Verifica as conexões das imagens Compose sem gravar dados nem exibir segredos."""

import argparse
import os
from urllib.parse import urlsplit

from .netbox_client import NetBoxError
from .netbox_service import NetBoxConfigurationError, build_client
from .zabbix_client import ZabbixClient, ZabbixError, group_ids_from_env


class CheckError(RuntimeError):
    pass


def require_https(variable):
    url = urlsplit(os.getenv(variable, "").strip())
    if url.scheme != "https" or not url.hostname or url.username is not None or url.query or url.fragment:
        raise CheckError(f"Defina {variable} com a URL HTTPS, sem credenciais, parâmetros ou fragmento.")


def check_zabbix(*, require_enabled_item=False):
    if os.getenv("SOUL_ZABBIX_MODE", "live") != "live":
        raise CheckError("Defina SOUL_ZABBIX_MODE=live para validar o piloto real.")
    require_https("ZABBIX_URL")
    groups = group_ids_from_env(required=True)
    client = ZabbixClient.from_env()
    visible_groups = client.call("hostgroup.get", {"groupids": groups, "output": ["groupid"]})
    if {str(group.get("groupid")) for group in visible_groups} != set(groups):
        raise CheckError("Nem todos os grupos piloto estão visíveis. Confira IDs e permissões.")
    host_filter = {"monitored_hosts": True, "with_monitored_items": True} if require_enabled_item else {}
    hosts = client.call("host.get", {"groupids": groups, "output": ["hostid"], "limit": 1, **host_filter})
    if not hosts or not hosts[0].get("hostid"):
        raise CheckError("Nenhum host monitorado com itens habilitados visível no grupo piloto." if require_enabled_item
                         else "Nenhum host visível no grupo piloto. Confira permissões e vínculos.")
    scope = {"hostids": [hosts[0]["hostid"]], "limit": 1}
    items = client.call("item.get", {**scope, "output": ["itemid"], **({"monitored": True} if require_enabled_item else {})})
    if require_enabled_item and (not items or not items[0].get("itemid")):
        raise CheckError("Nenhum item habilitado visível no host piloto.")
    client.call("problem.get", {**scope, "output": ["eventid"], "source": 0, "object": 0})
    client.call("trigger.get", {**scope, "output": ["triggerid"]})
    return "Zabbix OK: API, grupo piloto, host e permissões dos métodos de coleta."


def check_netbox():
    require_https("NETBOX_URL")
    with build_client() as client:
        client.check_inventory_access()
    return "NetBox OK: POP visível e rotas de inventário acessíveis por GET."


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("integration", choices=("zabbix", "netbox"))
    selected = parser.parse_args().integration
    try:
        message = {"zabbix": check_zabbix, "netbox": check_netbox}[selected]()
    except (CheckError, ZabbixError, NetBoxConfigurationError, NetBoxError) as error:
        parser.exit(1, f"{selected}: {error}\n")
    except (OSError, ValueError, KeyError, TypeError):
        parser.exit(1, f"{selected}: verificação falhou. Confira URL, arquivos de CA e formato da resposta.\n")
    print(message)


if __name__ == "__main__":
    main()
