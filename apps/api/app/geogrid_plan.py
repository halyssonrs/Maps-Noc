from collections import Counter, defaultdict
import math
import re
import unicodedata


TYPES = {
    "poste": "pole", "postes": "pole", "pole": "pole", "poles": "pole",
    "cto": "cto", "ctos": "cto", "caixa terminal optica": "cto", "terminal de atendimento": "cto",
    "pop": "pop", "pops": "pop", "estacao": "pop", "estacoes": "pop", "site": "pop",
    "cabo": "cable", "cabos": "cable", "cable": "cable", "cabos opticos": "cable", "cabo optico": "cable",
    "asu": "cable", "as": "cable", "drop": "cable", "subterraneo": "cable",
}
FIELDS = {
    "type": ("tipo", "tipo elemento", "tipo de elemento", "element type", "type", "kind", "categoria"),
    "code": ("codigo", "code", "identificador", "codigo elemento"),
    "origin": ("origem", "origem id", "id origem", "codigo origem", "origin", "origin id", "source", "from"),
    "destination": ("destino", "destino id", "id destino", "codigo destino", "destination", "destination id", "target", "to"),
    "pole": ("poste", "poste id", "id poste", "codigo poste", "suporte", "mount", "pole", "pole id", "mount id"),
    "pop": ("pop", "pop id", "id pop", "codigo pop", "site", "site id"),
    "strands": ("fibras", "quantidade de fibras", "quantidade fibras", "fiber count", "strand count", "fo", "numero fibras"),
    "capacity": ("capacidade cto", "capacidade", "portas", "cto capacity"),
    "city": ("cidade", "municipio", "city"),
    "vendor": ("fabricante", "vendor", "manufacturer"),
    "model": ("modelo", "model"),
    "construction": ("construcao", "tipo de cabo", "tipo cabo", "construction"),
    "measured": ("metragem", "metragem medida", "measured m", "comprimento medido"),
    "reserve": ("reserva tecnica", "reserva m", "reserve m"),
}
TERMINAL_KINDS = {"pop", "pole", "cto", "dio", "odf", "olt", "ont", "splitter", "splice"}
ORDER = {"pop": 0, "pole": 1, "cto": 2, "cable": 3}


def normalized(value):
    plain = "".join(char for char in unicodedata.normalize("NFKD", value.casefold()) if not unicodedata.combining(char))
    return " ".join(re.findall(r"[a-z0-9]+", plain))


def read_field(row, options, field):
    configured = options.get(f"{field}_field")
    values = {entry for key, entries in row.attributes.items()
              if (key == configured if configured is not None else normalized(key.rsplit("}", 1)[-1]) in FIELDS[field])
              for entry in entries if entry}
    if len(values) > 1:
        raise ValueError(f"Valores conflitantes para {configured or FIELDS[field][0]}.")
    return next(iter(values), None)


def infer_kind(row, options):
    explicit = read_field(row, options, "type")
    if explicit is not None:
        return TYPES.get(normalized(explicit))
    for hint in (*reversed(row.folders), row.name, row.style.rsplit("#", 1)[-1]):
        signal = normalized(hint)
        if signal in TYPES:
            return TYPES[signal]
        prefix = signal.split(" ", 1)[0]
        if prefix in ("poste", "pole", "cto", "pop", "cabo", "cable") and len({TYPES.get(part) for part in signal.split()} - {None}) == 1:
            return TYPES[prefix]
    return None


def limited(value, size, label):
    if value is not None and len(value) > size:
        raise ValueError(f"{label} excede {size} caracteres.")
    return value


def quantity(text, minimum, maximum, label, integral=False):
    if text is None:
        return None
    syntax = r"[0-9]+" if integral else r"[0-9]+(?:[.,][0-9]{1,2})?"
    if len(text) > 16 or not re.fullmatch(syntax, text):
        raise ValueError(f"{label} deve ser um número válido entre {minimum} e {maximum}.")
    result = int(text) if integral else float(text.replace(",", "."))
    if not math.isfinite(result) or not minimum <= result <= maximum:
        raise ValueError(f"{label} deve estar entre {minimum} e {maximum}.")
    return result


def candidate(row, options):
    kind = infer_kind(row, options)
    code = read_field(row, options, "code") or row.name or row.source_id
    if not kind:
        raise ValueError("Tipo indefinido ou fora do escopo de postes, CTOs, POPs e cabos.")
    if row.error:
        raise ValueError(row.error)
    if not code:
        raise ValueError("A feição não possui código, nome ou ID no arquivo.")
    if row.geometry["type"] != ("LineString" if kind == "cable" else "Point"):
        raise ValueError("A geometria não corresponde ao tipo identificado.")
    data = {"kind": kind, "code": limited(code, 80, "Código"), "name": limited(row.name or code, 180, "Nome"),
            "notes": limited(row.description, 8000, "Descrição"), "geometry": row.geometry}
    if kind == "pop":
        data["city"] = limited(read_field(row, options, "city"), 120, "Cidade")
    if kind in ("cto", "cable"):
        data["vendor"] = limited(read_field(row, options, "vendor"), 180, "Fabricante")
        data["model"] = limited(read_field(row, options, "model"), 180, "Modelo")
    if kind == "cto":
        data["capacity"] = quantity(read_field(row, options, "capacity"), 1, 256, "Capacidade", True)
    if kind == "cable":
        construction = read_field(row, options, "construction")
        data.update(
            strands=quantity(read_field(row, options, "strands"), 1, 864, "Quantidade de fibras", True),
            measured=quantity(read_field(row, options, "measured"), 0.01, 1_000_000, "Metragem"),
            reserve=quantity(read_field(row, options, "reserve"), 0, 1_000_000, "Reserva técnica"),
            construction={"asu": "asu", "as": "as", "drop": "drop", "subterraneo": "duct", "duto": "duct", "duct": "duct", "personalizado": "other"}.get(normalized(construction or "")),
        )
    return data


def signature(record):
    geometry = record["geometry"]
    if geometry["type"] == "LineString":
        points = tuple(tuple(round(n, 7) for n in point) for point in geometry["coordinates"])
        location = min(points, points[::-1])
    else:
        location = tuple(round(n, 7) for n in geometry["coordinates"])
    return record["kind"], normalized(record["name"]), location


def table_for(kind):
    return {"pop": "site", "cable": "cable"}.get(kind, "asset")


def plan_rows(rows, existing, options):
    occupied_codes = {(table_for(record["kind"]), record["code"].casefold()) for record in existing}
    occupied_shapes = {signature(record) for record in existing}
    references = defaultdict(set)
    for record in existing:
        if record["active"]:
            references[record["code"].casefold()].add((record["kind"], "existing", record["id"]))

    prepared, reports = {}, {}
    for row in rows:
        report = reports[row.number] = {"row": row.number, "name": row.name or row.source_id, "code": None, "kind": None,
                                        "geometry": row.geometry, "status": "rejected", "reason": None, "dependencies": {}}
        try:
            data = candidate(row, options)
        except ValueError as error:
            report["reason"] = str(error)
        else:
            report.update(code=data["code"], kind=data["kind"])
            prepared[row.number] = data

    codes = Counter((table_for(data["kind"]), data["code"].casefold()) for data in prepared.values())
    shapes = Counter(map(signature, prepared.values()))
    source_ids = Counter(row.source_id for row in rows if row.source_id)

    def resolve(raw, allowed, field):
        matches = [candidate for candidate in references[raw.casefold()] if candidate[0] in allowed]
        if len(matches) != 1:
            raise ValueError(f"{field}: referência {'ambígua' if matches else 'inexistente ou incompatível'} ({raw}).")
        return matches[0]

    accepted = {}
    for row in sorted(rows, key=lambda current: ORDER.get(prepared.get(current.number, {}).get("kind"), 4)):
        if row.number not in prepared:
            continue
        data = prepared[row.number]
        kind = data["kind"]
        report = reports[row.number]
        code_key = table_for(kind), data["code"].casefold()
        shape = signature(data)
        if (code_key in occupied_codes or shape in occupied_shapes or codes[code_key] > 1 or shapes[shape] > 1
                or (row.source_id and source_ids[row.source_id] > 1)):
            report.update(status="duplicate", reason="Código, ID ou feição equivalente já existe ou está repetido no lote.")
            continue
        dependencies = {}
        try:
            if kind in ("pole", "cto"):
                pop = read_field(row, options, "pop")
                if pop:
                    dependencies["pop"] = resolve(pop, {"pop"}, "POP")
                    report["dependencies"]["pop"] = pop
            if kind == "cto":
                pole = read_field(row, options, "pole")
                if not pole:
                    if not options.get("allow_pending_ctos"):
                        raise ValueError("A CTO precisa de referência explícita a um poste.")
                    data["pending_support"] = True
                else:
                    dependencies["pole"] = resolve(pole, {"pole"}, "Poste")
                    report["dependencies"]["pole"] = pole
            if kind == "cable":
                for end, label in (("origin", "Origem"), ("destination", "Destino")):
                    raw = read_field(row, options, end)
                    if raw:
                        report["dependencies"][end] = raw
                        dependencies[end] = resolve(raw, TERMINAL_KINDS, label)
                if "origin" in dependencies and dependencies["origin"] == dependencies.get("destination"):
                    raise ValueError("Origem e destino apontam para o mesmo elemento.")
        except ValueError as error:
            report["reason"] = str(error)
            continue
        data["references"] = dependencies
        accepted[row.number] = data
        if data.get("pending_support"):
            report.update(status="pending", reason="Aguardando confirmação do poste físico.")
            # Pending points cannot terminate cables or be referenced by other items.
            continue
        result = (kind, "row", row.number)
        references[data["code"].casefold()].add(result)
        if row.source_id:
            references[row.source_id.casefold()].add(result)
            references[f"#{row.source_id.casefold()}"].add(result)
        report["status"] = "ready"
    return accepted, list(reports.values())
