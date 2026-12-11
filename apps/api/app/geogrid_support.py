"""Plan explicitly authorized inferred aerial supports without moving any geometry."""
from collections import defaultdict
import re


INFERRED_NOTE = "Suporte inferido automaticamente da coordenada da caixa no KML/KMZ; conferir em campo."


def point_key(geometry):
    if not geometry or geometry.get("type") != "Point":
        return None
    point = tuple(round(float(v), 9) for v in geometry["coordinates"])
    return point if len(point) == 2 and point != (0, 0) else None


def annotate(notes, text):
    # Preserve the original text, including a maximal-size imported description.
    combined = f"{notes}\n{text}" if notes else text
    return combined if len(combined) <= 8000 else notes


class PolePlanner:
    """Reserve a unique ID and reuse only a single explicit/coincident pole.

    References are typed (kind, row/existing, id). Exact coordinate comparison
    is at the nine-decimal precision already used by the map; no nearest-neighbor
    searches or separate positions are invented.
    """
    def __init__(self, existing, reserved, next_row):
        self.reserved = set(reserved)
        self.next_row = next_row
        self.candidates = defaultdict(dict)
        self.archived = set()
        self.blocked = set()
        self.generated = {}
        self.inactive_sites = {row["id"] for row in existing if row["kind"] == "pop" and not row["active"]}
        self.counter = max((int(m[1]) for table, code in reserved if table == "asset"
                            if (m := re.fullmatch(r"poste-kmz-([0-9]{1,12})", code))), default=0)
        for record in existing:
            if record["kind"] != "pole":
                continue
            point = point_key(record["geometry"])
            if point is None:
                continue
            if record["active"]:
                site = ("pop", "existing", record["site_id"]) if record.get("site_id") else None
                self.register(record["geometry"], ("pole", "existing", record["id"]), record["code"], site)
            else:
                self.archived.add(point)

    def register(self, geometry, target, code, site):
        key = point_key(geometry)
        if key is not None:
            self.candidates[key][target] = (code, site)

    def block(self, geometry):
        key = point_key(geometry)
        if key is not None:
            self.blocked.add(key)

    def choose(self, geometry, site, box_code):
        point = point_key(geometry)
        if point is None:
            raise ValueError("Coordenada inválida para inferir um poste.")
        choices = self.candidates[point]
        if point in self.blocked or len(choices) > 1 or (not choices and point in self.archived):
            raise ValueError("Postes conflitantes, arquivados ou ambíguos nesta coordenada; confira o suporte real.")
        if choices:
            target, (code, pole_site) = next(iter(choices.items()))
            if pole_site and pole_site[1] == "existing" and pole_site[2] in self.inactive_sites:
                raise ValueError("O POP do poste coincidente não está ativo.")
            if site and pole_site and site != pole_site:
                raise ValueError("O POP da caixa e o do poste coincidente são diferentes.")
            generated = self.generated.get(target[2]) if target[1] == "row" else None
            if generated:
                generated["derived_from_boxes"].append(box_code)
                if site and not pole_site:
                    generated["references"]["pop"] = site
                    choices[target] = (code, site)
            return target, {"mode": "generated" if generated else "coincident", "pole_code": code}, None

        while True:
            self.counter += 1
            code = f"POSTE-KMZ-{self.counter:06d}"
            if ("asset", code.casefold()) not in self.reserved:
                self.reserved.add(("asset", code.casefold()))
                break
        number = self.next_row
        self.next_row += 1
        data = {"kind": "pole", "code": code, "name": "Poste automático KMZ", "geometry": geometry,
                "notes": INFERRED_NOTE, "references": {"pop": site} if site else {},
                "generated_support": True, "derived_from_boxes": [box_code]}
        self.generated[number] = data
        target = ("pole", "row", number)
        self.register(geometry, target, code, site)
        return target, {"mode": "generated", "pole_code": code}, (number, data)
