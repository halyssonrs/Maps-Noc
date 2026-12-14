from collections import Counter, defaultdict
import math
import re
import unicodedata


from .geogrid_support import PolePlanner, annotate, INFERRED_NOTE

AUTO_PROFILE = "maps_noc"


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
AUTO_FIELDS = {
    "type": ("tipo objeto", "tipoobjeto", "elementtype", "tipoelemento", "object type", "objecttype"),
    "code": ("codigo fisico", "cod elemento", "codigoelemento", "asset code", "assetcode"),
    "origin": ("ponta a", "extremidade a", "origemid", "idorigem", "sourceid", "fromid"),
    "destination": ("ponta z", "ponta b", "extremidade z", "extremidade b", "destinoid", "iddestino", "targetid", "toid"),
    "pole": ("idposte", "posteid", "codigoposte", "id suporte", "supportid", "poleid", "mountid"),
    "pop": ("idpop", "popid", "siteid", "codigopop"),
    "strands": ("qtd fibras", "qtdfibras", "numerofibras", "quantidadefibras", "quantidadedefibras", "fiber count", "fibercount", "strandcount", "fibrecount", "n fibras", "nfibras"),
    "capacity": ("capacidadecto", "qtd portas", "qtdportas", "quantidade de portas", "quantidadeportas"),
    "construction": ("tipocabo", "tipo cabo optico", "familia cabo"),
}
AUTO_TYPES = {
    **TYPES, "caixas terminais opticas": "cto", "caixa terminal optica cto": "cto",
    "caixas de atendimento": "cto", "caixa de atendimento": "cto",
    "cabos de fibra optica": "cable", "fibra optica": "cable", "aereo asu": "cable",
    "adss": "cable", "duto": "cable", "microduto": "cable",
    "point of presence": "pop", "ponto de presenca": "pop",
    "ceo": "splice", "ceos": "splice", "caixa de emenda": "splice",
    "caixas de emenda": "splice", "caixa de emendas": "splice", "caixas de emendas": "splice", "caixa de emenda optica": "splice",
    "caixas de emenda optica": "splice", "splice": "splice", "splice closure": "splice",
}
TERMINAL_KINDS = {"pop", "pole", "cto", "dio", "odf", "olt", "ont", "splitter", "splice"}
ORDER = {"pop": 0, "pole": 1, "cto": 2, "splice": 2, "cable": 3}


def normalized(value):
    plain = "".join(char for char in unicodedata.normalize("NFKD", value.casefold()) if not unicodedata.combining(char))
    return " ".join(re.findall(r"[a-z0-9]+", plain))


def read_field(row, options, field):
    configured = options.get(f"{field}_field")
    aliases = FIELDS[field] + (AUTO_FIELDS.get(field, ()) if options.get("profile") == AUTO_PROFILE else ())
    values = {entry for key, entries in row.attributes.items()
              if (key == configured if configured is not None else normalized(key.rsplit("}", 1)[-1]) in aliases)
              for entry in entries if entry}
    if len(values) > 1:
        raise ValueError(f"Valores conflitantes para {configured or FIELDS[field][0]}.")
    return next(iter(values), None)


def infer_kind(row, options):
    auto = options.get("profile") == AUTO_PROFILE
    types = AUTO_TYPES if auto else TYPES
    explicit = read_field(row, options, "type")
    if explicit is not None:
        signal = normalized(explicit)
        if signal in types:
            return types[signal]
        if auto and re.fullmatch(r"(?:cabo|asu|adss|drop|duto|microduto)(?: [0-9]{1,3} ?(?:fo|fibras?))", signal):
            return "cable"
        return None
    hints = (row.name, *reversed(row.folders), row.style.rsplit("#", 1)[-1]) if auto else (*reversed(row.folders), row.name, row.style.rsplit("#", 1)[-1])
    for hint in hints:
        signal = normalized(hint)
        if signal in types:
            return types[signal]
        prefix = signal.split(" ", 1)[0]
        prefixes = ("poste", "pole", "cto", "pop", "cabo", "cable")
        if auto:
            prefixes += ("postes", "ctos", "cabos", "asu", "adss", "drop", "duto", "microduto")
        if auto:
            prefixes += ("ceo", "ceos", "splice")
            if re.match(r"^(?:caixa|caixas) de emendas?(?: optica)?(?: |$)", signal):
                return "splice"
        if prefix in prefixes and len({types.get(part) for part in signal.split()} - {None}) == 1:
            return types[prefix]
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


def cable_strands(row, options):
    raw = read_field(row, options, "strands")
    if options.get("profile") != AUTO_PROFILE:
        return quantity(raw, 1, 864, "Quantidade de fibras", True)
    if raw is not None:
        match = re.fullmatch(r"([0-9]+)(?:\s*(?:fo|fibras?))?", raw.strip(), re.IGNORECASE)
        return quantity(match[1] if match else raw, 1, 864, "Quantidade de fibras", True)
    # A number alone can be a route/asset identifier, not capacity.
    hints = {int(match) for field in (row.name, *row.folders, read_field(row, options, "type") or "")
             for match in re.findall(r"(?<![a-z0-9])([0-9]{1,3})\s*(?:fo|fibras?)(?![a-z0-9])", normalized(field))}
    if len(hints) > 1:
        raise ValueError("Quantidades de fibras conflitantes no nome ou nas pastas.")
    if hints:
        return quantity(str(next(iter(hints))), 1, 864, "Quantidade de fibras", True)
    return None


def candidate(row, options):
    kind = infer_kind(row, options)
    auto = options.get("profile") == AUTO_PROFILE
    explicit_code = read_field(row, options, "code")
    code = explicit_code or row.name or row.source_id
    # Anonymous points/lines cannot be linked by real name or ID, but the
    # profile can import their validated geometry with a generated unit ID.
    if auto and not code and kind:
        code = {"pole": "Poste", "cto": "CTO", "pop": "POP", "cable": "Cabo", "splice": "Caixa de emenda"}[kind]
    if not kind:
        raise ValueError("Tipo indefinido ou fora do escopo deste perfil de importação.")
    if row.error:
        raise ValueError(row.error)
    if not code:
        raise ValueError("A feição não possui código, nome ou ID no arquivo.")
    if row.geometry["type"] != ("LineString" if kind == "cable" else "Point"):
        raise ValueError("A geometria não corresponde ao tipo identificado.")
    data = {"kind": kind, "code": code if auto and not explicit_code else limited(code, 80, "Código"), "name": limited(row.name or code, 180, "Nome"),
            "notes": limited(row.description, 8000, "Descrição"), "geometry": row.geometry}
    if auto:
        data["explicit_code"] = explicit_code
        data["source_code"] = code
    if kind == "pop":
        data["city"] = limited(read_field(row, options, "city"), 120, "Cidade")
    if kind in ("cto", "splice", "cable"):
        data["vendor"] = limited(read_field(row, options, "vendor"), 180, "Fabricante")
        data["model"] = limited(read_field(row, options, "model"), 180, "Modelo")
    if kind == "cto":
        data["capacity"] = quantity(read_field(row, options, "capacity"), 1, 256, "Capacidade", True)
    if kind == "cable":
        construction = read_field(row, options, "construction")
        data.update(
            strands=cable_strands(row, options),
            measured=quantity(read_field(row, options, "measured"), 0.01, 1_000_000, "Metragem"),
            reserve=quantity(read_field(row, options, "reserve"), 0, 1_000_000, "Reserva técnica"),
            construction={"asu": "asu", "as": "as", "drop": "drop", "subterraneo": "duct", "duto": "duct", "duct": "duct", "personalizado": "other",
                          **({"adss": "as", "microduto": "duct"} if auto else {})}.get(normalized(construction or "")),
        )
    return data


def signature(record):
    geometry = record["geometry"]
    if geometry is None:
        return record["kind"], normalized(record["name"]), None
    if geometry["type"] == "LineString":
        points = tuple(tuple(round(n, 7) for n in point) for point in geometry["coordinates"])
        location = min(points, points[::-1])
    else:
        location = tuple(round(n, 7) for n in geometry["coordinates"])
    return record["kind"], normalized(record["name"]), location


def table_for(kind):
    return {"pop": "site", "cable": "cable"}.get(kind, "asset")


def plan_rows(rows, existing, options, catalog=None):
    auto = options.get("profile") == AUTO_PROFILE
    auto_support = auto and options.get("auto_supports") is not False
    catalog = catalog or {}
    occupied_codes = {(table_for(record["kind"]), record["code"].casefold()) for record in existing}
    occupied_shapes = {signature(record) for record in existing}
    by_shape = defaultdict(list)
    for record in existing:
        by_shape[signature(record)].append(record)
    references = defaultdict(set)
    for record in existing:
        if record["active"]:
            references[record["code"].casefold()].add((record["kind"], "existing", record["id"]))

    blocked_aliases = set()
    def block(row, data=None):
        if not auto:
            return
        if row.name:
            blocked_aliases.add(row.name.casefold())
        if data and data.get("source_code"):
            blocked_aliases.add(data["source_code"].casefold())
        if row.source_id:
            blocked_aliases.update((row.source_id.casefold(), f"#{row.source_id.casefold()}"))

    prepared, reports = {}, {}
    rejected_pole_points = []
    for row in rows:
        report = reports[row.number] = {"row": row.number, "name": row.name or row.source_id, "code": None, "kind": None,
                                        "geometry": row.geometry, "status": "rejected", "reason": None, "dependencies": {}}
        try:
            data = candidate(row, options)
        except ValueError as error:
            report["reason"] = str(error)
            block(row)
            if auto_support and row.geometry:
                try:
                    if infer_kind(row, options) == "pole":
                        rejected_pole_points.append(row.geometry)
                except ValueError:
                    pass
        else:
            report.update(code=data["code"], kind=data["kind"])
            prepared[row.number] = data

    if auto:
        # Plan codes without advancing a database sequence in preview. The
        # import recalculates under the inventory lock and validates its token.
        reserved = occupied_codes | {(table_for(d["kind"]), d["code"].casefold()) for d in prepared.values()}
        base_counts = Counter((table_for(d["kind"]), d["code"].casefold()) for d in prepared.values())
        # Distinct namespace avoids exhausting the manual creation sequences,
        # even after importing thousands of unnamed poles in one batch.
        prefixes = {"pole": "POSTE-KMZ", "cto": "CTO-KMZ", "pop": "POP-KMZ", "cable": "CABO-KMZ", "splice": "CEO-KMZ"}
        counters = defaultdict(int)
        for _, code in reserved:
            match = re.fullmatch(r"(poste-kmz|cto-kmz|pop-kmz|cabo-kmz|ceo-kmz)-([0-9]{1,12})", code)
            if match:
                counters[match[1].upper()] = max(counters[match[1].upper()], int(match[2]))
        for number, data in prepared.items():
            kind, original = data["kind"], data["code"]
            key = (table_for(kind), original.casefold())
            generic = normalized(original) in AUTO_TYPES or (bool(catalog.get(kind)) and normalized(original) == normalized(catalog[kind]))
            data["source_collision"] = key in occupied_codes and not generic
            generated = not data["explicit_code"] and (kind == "pole" or generic or len(original) > 80 or base_counts[key] > 1)
            if generated:
                prefix = prefixes[kind]
                while True:
                    counters[prefix] += 1
                    code = f"{prefix}-{counters[prefix]:06d}"
                    if (key[0], code.casefold()) not in reserved:
                        reserved.add((key[0], code.casefold()))
                        break
                data["code"] = code
            warnings = []
            if not catalog.get(kind):
                warnings.append("Categoria sem código cadastrado no catálogo.")
            if kind == "cto" and data["capacity"] is None:
                warnings.append("Capacidade da CTO não informada.")
            if kind == "cable" and data["strands"] is None:
                warnings.append("Quantidade de fibras não informada; apenas o traçado será criado.")
            reports[number].update(code=data["code"], source_code=original,
                                   code_generated=generated, catalog_code=catalog.get(kind),
                                   strands=data.get("strands"), warnings=warnings)

    pole_plan = PolePlanner(existing, reserved, max((row.number for row in rows), default=0)+1) if auto_support else None
    if pole_plan:
        for geometry in rejected_pole_points:
            pole_plan.block(geometry)
    codes = Counter((table_for(data["kind"]), data["code"].casefold()) for data in prepared.values())
    shapes = Counter(map(signature, prepared.values()))
    source_ids = Counter((row.source_id.casefold() if auto else row.source_id) for row in rows if row.source_id)
    def source_repeated(row):
        return row.source_id and source_ids[row.source_id.casefold() if auto else row.source_id] > 1

    def aliases(row, data, target):
        references[data["code"].casefold()].add(target)
        if auto:
            # A source display name equal to the shared catalogue code is
            # not a physical identifier. Preserve explicit physical codes.
            shared = catalog.get(data["kind"], "").casefold()
            if shared and not data["explicit_code"] and data["source_code"].casefold() == shared:
                blocked_aliases.add(shared)
            if data["explicit_code"] or data["source_code"].casefold() != shared:
                references[data["source_code"].casefold()].add(target)
            if row.name and (data["explicit_code"] or row.name.casefold() != shared):
                references[row.name.casefold()].add(target)
        if row.source_id:
            references[row.source_id.casefold()].add(target)
            references[f"#{row.source_id.casefold()}"].add(target)

    def resolve(raw, allowed, field):
        if auto and raw.casefold() in blocked_aliases:
            raise ValueError(f"{field}: referência conflitante no arquivo ({raw}).")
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
                or source_repeated(row) or (auto and data["source_collision"])):
            report.update(status="duplicate", reason="Código, ID ou feição equivalente já existe ou está repetido no lote.")
            if auto and shapes[shape] == 1 and not source_repeated(row):
                matches = by_shape.get(shape, [])
                if len(matches) == 1 and matches[0]["active"]:
                    record = matches[0]
                    # Match only an unambiguous same-name, same-geometry record;
                    # never treat a code collision alone as a confirmed match.
                    target = (record["kind"], "existing", record["id"])
                    existing_key = (table_for(record["kind"]), record["code"].casefold())
                    original_key = (table_for(kind), data["source_code"].casefold())
                    if original_key not in occupied_codes or existing_key == original_key:
                        data["code"] = record["code"]
                        report.update(code=record["code"], code_generated=False)
                        aliases(row, data, target)
                        continue
            block(row, data)
            if pole_plan and kind == "pole":
                pole_plan.block(data["geometry"])
            continue
        dependencies = {}
        try:
            if kind in ("pole", "cto", "splice"):
                pop = read_field(row, options, "pop")
                if pop:
                    dependencies["pop"] = resolve(pop, {"pop"}, "POP")
                    report["dependencies"]["pop"] = pop
            if kind in ("cto", "splice"):
                pole = read_field(row, options, "pole")
                allow_pending = kind == "cto" and (options.get("allow_pending_ctos") if options.get("allow_pending_ctos") is not None else auto)
                if pole:
                    dependencies["pole"] = resolve(pole, {"pole"}, "Poste")
                    report["dependencies"]["pole"] = pole
                elif pole_plan:
                    try:
                        target, assignment, generated = pole_plan.choose(data["geometry"], dependencies.get("pop"), data["code"])
                    except ValueError as error:
                        if not allow_pending:
                            raise
                        data["pending_support"] = True
                        data["support_review_required"] = str(error)
                        report["warnings"].append(str(error))
                    else:
                        dependencies["pole"] = target
                        data["support_assignment"] = assignment
                        data["notes"] = annotate(data["notes"], INFERRED_NOTE)
                        report["support_assignment"] = assignment
                        report["dependencies"]["pole"] = assignment["pole_code"]
                        report["warnings"].append(INFERRED_NOTE)
                        if generated:
                            number, support = generated
                            accepted[number] = support  # commit support before the box
                            reports[number] = {"row": number, "name": support["name"], "code": support["code"], "kind": "pole",
                                "geometry": support["geometry"], "status": "ready", "reason": None, "dependencies": {},
                                "catalog_code": catalog.get("pole"), "code_generated": True, "generated_support": True,
                                "source_code": data["code"], "warnings": [INFERRED_NOTE]}
                elif allow_pending:
                    data["pending_support"] = True
                else:
                    raise ValueError("A caixa precisa de referência explícita a um poste.")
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
            block(row, data)
            if pole_plan and kind == "pole":
                pole_plan.block(data["geometry"])
            continue
        if auto and kind == "cable" and not all(end in dependencies for end in ("origin", "destination")):
            report["warnings"].append("Origem e/ou destino não informados; não serão inventados.")
        data["references"] = dependencies
        accepted[row.number] = data
        if data.get("pending_support"):
            report.update(status="pending", reason="Aguardando confirmação do poste físico.")
            # Pending points cannot terminate cables or be referenced by other items.
            continue
        result = (kind, "row", row.number)
        aliases(row, data, result)
        if pole_plan and kind == "pole":
            pole_plan.register(data["geometry"], result, data["code"], dependencies.get("pop"))
        report["status"] = "ready"
    return accepted, list(reports.values())
