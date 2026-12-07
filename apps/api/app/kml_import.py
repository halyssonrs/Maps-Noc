"""Importação assistida de KML/KMZ originados no GeoGrid Maps.

O parser preserva ExtendedData/SimpleData como atributos de origem. A conversão
não cria fibras, fusões nem ligações ópticas: apenas POPs (site), postes, CTOs
e cabos com geometria. Campos não mapeados não são preenchidos com valores
inventados.
"""
from __future__ import annotations

import hashlib
import io
import json
import math
import re
import unicodedata
import uuid
import zipfile
from dataclasses import dataclass, field
from typing import Any, Iterable, Literal
from urllib.parse import unquote

import xml.etree.ElementTree as ET
from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile
from psycopg import Connection
from psycopg.rows import dict_row

from .db import database

router = APIRouter(prefix="/api/v1/imports", tags=["Importação KML/KMZ"])

MAX_FILE_BYTES = 20 * 1024 * 1024
MAX_UNCOMPRESSED_BYTES = 50 * 1024 * 1024
MAX_FEATURES = 5_000
MAX_ATTRIBUTES_PER_FEATURE = 200
MAX_ATTRIBUTE_LENGTH = 4_000
MAX_CODE_LENGTH = 80
MAX_NAME_LENGTH = 180
MAX_LINE_LENGTH = 100_000

Kind = Literal["pop", "pole", "cto", "cable", "unsupported"]
TargetField = Literal[
    "code", "name", "city", "notes", "vendor", "model", "capacity", "pole", "site",
    "strand_count", "origin", "destination",
]
TargetFields = dict[Kind, list[TargetField]]

TARGET_FIELDS: TargetFields = {
    "pop": ["code", "name", "city", "notes"],
    "pole": ["code", "name", "vendor", "model", "notes"],
    "cto": ["code", "name", "capacity", "pole", "site", "notes"],
    "cable": ["code", "name", "strand_count", "origin", "destination", "notes"],
}

KIND_LABELS = {
    "pop": "POP / site",
    "pole": "Poste",
    "cto": "CTO",
    "cable": "Cabo óptico",
    "unsupported": "Não convertido",
}

STATUS_LABELS = {
    "import": "Importar",
    "duplicate": "Duplicado",
    "rejected": "Rejeitado",
}

CODE_KEYS = ("code", "codigo", "id", "element_id", "geocode", "codigo_do_item")
NAME_KEYS = ("name", "nome", "descricao", "description")
CITY_KEYS = ("city", "cidade", "localidade")
VENDOR_KEYS = ("vendor", "fabricante", "marca")
MODEL_KEYS = ("model", "modelo")
CAPACITY_KEYS = ("capacity", "capacidade", "portas", "fibers", "fibra", "cto_capacity")
POLE_KEYS = ("pole", "poste", "apoio", "support", "pole_code", "poste_code")
SITE_KEYS = ("site", "pop", "site_code", "pop_code")
STRAND_KEYS = ("strand_count", "fibra", "fibers", "n_fibra", "nfiber", "capazes")
ORIGIN_KEYS = ("origin", "origem", "from", "source", "inicio")
DESTINATION_KEYS = ("destination", "destino", "to", "target", "fim")
NOTES_KEYS = ("notes", "note", "observacao", "descricao", "description")


class KmlImportError(ValueError):
    pass


@dataclass
class RawFeature:
    id: str
    name: str
    description: str
    geometry: dict[str, Any] | None
    attributes: dict[str, str]
    folder: str = ""


@dataclass
class Prepared:
    feature: RawFeature
    kind: Kind
    mapped: dict[str, str]
    status: Literal["import", "duplicate", "rejected"] = "import"
    reasons: list[str] = field(default_factory=list)
    duplicate_of: dict[str, Any] | None = None
    table: str | None = None
    record_id: int | None = None
    payload: dict[str, Any] | None = None
    warnings: list[str] = field(default_factory=list)


@dataclass
class ExistingData:
    sites: list[dict[str, Any]]
    assets: list[dict[str, Any]]
    cables: list[dict[str, Any]]

    def site_by_code(self, code: str) -> dict[str, Any] | None:
        return next((row for row in self.sites if row["_key"] == code.casefold()), None)

    def asset_by_code(self, code: str) -> dict[str, Any] | None:
        return next((row for row in self.assets if row["_key"] == code.casefold()), None)

    def cable_by_code(self, code: str) -> dict[str, Any] | None:
        return next((row for row in self.cables if row["_key"] == code.casefold()), None)


def _local(tag: str) -> str:
    return tag.rsplit("}", 1)[-1]


def _text(element: ET.Element | None) -> str:
    if element is None:
        return ""
    return " ".join("".join(element.itertext()).split())


def _children(element: ET.Element, name: str) -> list[ET.Element]:
    return [child for child in list(element) if _local(child.tag) == name]


def _first(element: ET.Element | None, name: str) -> ET.Element | None:
    if element is None:
        return None
    return next((child for child in list(element) if _local(child.tag) == name), None)


def _strip_html(value: str) -> str:
    import html
    import re

    value = re.sub(r"<[^>]*>", " ", value or "")
    return " ".join(html.unescape(value).split())


def _coord_pair(value: str) -> list[float]:
    parts = value.strip().replace(",", " ").split()
    if len(parts) < 2:
        raise KmlImportError("Coordenada KML inválida.")
    longitude, latitude = float(parts[0]), float(parts[1])
    if not (math.isfinite(longitude) and math.isfinite(latitude)):
        raise KmlImportError("Coordenada KML inválida.")
    if not (-180 <= longitude <= 180 and -90 <= latitude <= 90):
        raise KmlImportError("Coordenada fora do censo WGS 84.")
    return [longitude, latitude]


def _point_geometry(element: ET.Element) -> dict[str, Any]:
    return {"type": "Point", "coordinates": _coord_pair(_text(_first(element, "coordinates")))}


def _line_geometry(element: ET.Element) -> dict[str, Any]:
    raw = _text(_first(element, "coordinates"))
    if not raw:
        raise KmlImportError("Linha KML sem coordenadas.")
    coordinates = [_coord_pair(part) for part in raw.split() if part]
    if len(coordinates) < 2:
        raise KmlImportError("Linha KML precisa de ao menos dois pontos.")
    return {"type": "LineString", "coordinates": coordinates}


def _polygon_geometry(element: ET.Element) -> dict[str, Any]:
    outer = _first(element, "outerBoundaryIs")
    coordinates = []
    if outer is not None:
        linear = _first(outer, "LinearRing")
        raw = _text(_first(linear, "coordinates")) if linear is not None else ""
        coordinates = [_coord_pair(part) for part in raw.split() if part]
    if len(coordinates) < 4 or coordinates[0] != coordinates[-1]:
        raise KmlImportError("Polígono KML inválido.")
    return {"type": "Polygon", "coordinates": [coordinates]}


def _multigeometry(element: ET.Element) -> dict[str, Any]:
    geometries: list[dict[str, Any]] = []
    for child in list(element):
        name = _local(child.tag)
        if name == "Point":
            geometries.append(_point_geometry(child))
        elif name == "LineString":
            geometries.append(_line_geometry(child))
        elif name == "Polygon":
            geometries.append(_polygon_geometry(child))
        else:
            raise KmlImportError("MultiGeometry contém um tipo não suportado.")
    if not geometries:
        raise KmlImportError("MultiGeometry vazio.")
    kinds = {item["type"] for item in geometries}
    if len(kinds) > 1:
        raise KmlImportError("MultiGeometry misturo pontos e linhas.")
    if geometries[0]["type"] == "Point":
        return {"type": "MultiPoint", "coordinates": [item["coordinates"] for item in geometries]}
    if geometries[0]["type"] == "LineString":
        return {"type": "MultiLineString", "coordinates": [item["coordinates"] for item in geometries]}
    return {"type": "MultiPolygon", "coordinates": [item["coordinates"] for item in geometries]}


def _geometry(element: ET.Element) -> dict[str, Any] | None:
    for name in ("Point", "LineString", "Polygon"):
        child = _first(element, name)
        if child is not None:
            try:
                if name == "Point":
                    return _point_geometry(child)
                if name == "LineString":
                    return _line_geometry(child)
                return _polygon_geometry(child)
            except KmlImportError:
                raise
    multi = _first(element, "MultiGeometry")
    if multi is not None:
        return _multigeometry(multi)
    return None


def _extended_data(element: ET.Element) -> dict[str, str]:
    attributes: dict[str, str] = {}
    for extended in _children(element, "ExtendedData"):
        for data in _children(extended, "Data"):
            name = data.get("name")
            value = _first(data, "value")
            if name and value is not None:
                attributes[name] = _strip_html(_text(value))
        for simple in _children(extended, "SimpleData"):
            name = simple.get("name")
            if name:
                attributes[name] = _strip_html(_text(simple))
    return attributes


def _read_kml(content: bytes) -> bytes:
    if content[:2] != b"PK":
        if b"<!DOCTYPE" in content[:4096].upper() or b"<ENTITY" in content[:4096].upper():
            raise KmlImportError("KML com DTD/entidades externas não é aceito.")
        return content
    try:
        with zipfile.ZipFile(io.BytesIO(content)) as archive:
            infos = archive.infolist()
            if len(infos) > 200:
                raise KmlImportError("O KMZ contém muitos arquivos.")
            total = sum(info.file_size for info in infos)
            if total > MAX_UNCOMPRESSED_BYTES:
                raise KmlImportError("O KMZ excede o limite descomprimido de 50 MB.")
            names = [info.filename for info in infos if info.filename.lower().endswith(".kml")]
            if not names:
                raise KmlImportError("O KMZ não contém um arquivo KML.")
            names.sort(key=lambda name: (name.lower() != "doc.kml", name))
            return archive.read(names[0])
    except zipfile.BadZipFile as error:
        raise KmlImportError("O arquivo KMZ está corrompido ou não é um ZIP válido.") from error


def parse_kml(content: bytes) -> list[RawFeature]:
    kml = _read_kml(content)
    if b"<!DOCTYPE" in kml[:4096].upper() or b"<ENTITY" in kml[:4096].upper():
        raise KmlImportError("KML com DTD/entidades externas não é aceito.")
    try:
        root = ET.fromstring(kml)
    except ET.ParseError as error:
        raise KmlImportError("O KML não é um XML válido.") from error

    features: list[RawFeature] = []

    def walk(element: ET.Element, folder_attrs: dict[str, str], folder: str) -> None:
        for child in list(element):
            name = _local(child.tag)
            if name in ("Document", "Folder"):
                attrs = _extended_data(child)
                walk(child, {**folder_attrs, **attrs}, child.findtext("name") or folder)
            elif name == "Placemark":
                attrs = _extended_data(child)
                merged = {**folder_attrs, **attrs}
                if len(merged) > MAX_ATTRIBUTES_PER_FEATURE:
                    raise KmlImportError("Um ponto possui mais de 200 atributos ExtendedData.")
                clean: dict[str, str] = {}
                for key, value in merged.items():
                    if not key or len(value) > MAX_ATTRIBUTE_LENGTH:
                        continue
                    clean[key] = value
                name = _text(_first(child, "name")) or folder or "Sem nome"
                description = _strip_html(_text(_first(child, "description")))
                try:
                    geometry = _geometry(child)
                except KmlImportError:
                    geometry = None
                payload = json.dumps(
                    {"name": name, "description": description, "geometry": geometry,
                     "attributes": clean, "folder": folder},
                    sort_keys=True, ensure_ascii=False, default=str,
                )
                feature_id = hashlib.sha1(payload.encode("utf-8")).hexdigest()[:20]
                features.append(RawFeature(
                    id=feature_id, name=name[:MAX_NAME_LENGTH], description=description[:MAX_NAME_LENGTH],
                    geometry=geometry, attributes=clean, folder=folder,
                ))
    walk(root, {}, "")
    if not features:
        raise KmlImportError("O arquivo não contém placemarks.")
    if len(features) > MAX_FEATURES:
        raise KmlImportError(f"O arquivo contém mais de {MAX_FEATURES} feições.")
    return features


def normalize_key(value: str) -> str:
    return " ".join(value.replace("_", " ").replace("-", " ").split()).casefold()


def _source_keys(features: Iterable[RawFeature]) -> list[str]:
    keys: list[str] = ["name", "description"]
    seen = {"name", "description"}
    for feature in features:
        for key in feature.attributes:
            if key and key not in seen:
                seen.add(key)
                keys.append(key)
    return keys


def _pick(keys: list[str], candidates: Iterable[str]) -> str:
    normalized = {normalize_key(key): key for key in keys}
    for candidate in candidates:
        if normalize_key(candidate) in normalized:
            return normalized[normalize_key(candidate)]
    return ""


def suggest_mapping(features: Iterable[RawFeature]) -> dict[str, dict[str, str]]:
    keys = _source_keys(features)
    mapping: dict[str, dict[str, str]] = {}
    for kind in TARGET_FIELDS:
        mapping[kind] = {
            "code": _pick(keys, CODE_KEYS),
            "name": _pick(keys, NAME_KEYS),
        }
        if "city" in TARGET_FIELDS[kind]:
            mapping[kind]["city"] = _pick(keys, CITY_KEYS)
        if "vendor" in TARGET_FIELDS[kind]:
            mapping[kind]["vendor"] = _pick(keys, VENDOR_KEYS)
        if "model" in TARGET_FIELDS[kind]:
            mapping[kind]["model"] = _pick(keys, MODEL_KEYS)
        if "capacity" in TARGET_FIELDS[kind]:
            mapping[kind]["capacity"] = _pick(keys, CAPACITY_KEYS)
        if "pole" in TARGET_FIELDS[kind]:
            mapping[kind]["pole"] = _pick(keys, POLE_KEYS)
        if "site" in TARGET_FIELDS[kind]:
            mapping[kind]["site"] = _pick(keys, SITE_KEYS)
        if "strand_count" in TARGET_FIELDS[kind]:
            mapping[kind]["strand_count"] = _pick(keys, STRAND_KEYS)
        if "origin" in TARGET_FIELDS[kind]:
            mapping[kind]["origin"] = _pick(keys, ORIGIN_KEYS)
        if "destination" in TARGET_FIELDS[kind]:
            mapping[kind]["destination"] = _pick(keys, DESTINATION_KEYS)
        if "notes" in TARGET_FIELDS[kind]:
            mapping[kind]["notes"] = _pick(keys, NOTES_KEYS)
    return {kind: {key: value for key, value in fields.items() if value} for kind, fields in mapping.items()}


def normalize_mapping(value: Any) -> dict[str, dict[str, str]]:
    if value in (None, "", "{}"):
        return {}
    if not isinstance(value, dict):
        raise KmlImportError("O mapeamento deve ser um objeto JSON.")
    normalized: dict[str, dict[str, str]] = {}
    for kind, fields in value.items():
        if kind not in TARGET_FIELDS:
            raise KmlImportError(f"Tipo de elemento não suportado no mapeamento: {kind}")
        if not isinstance(fields, dict):
            raise KmlImportError(f"O mapeamento de {kind} deve ser um objeto.")
        clean: dict[str, str] = {}
        for target, source in fields.items():
            if target not in TARGET_FIELDS[kind]:
                raise KmlImportError(f"Campo de destino não suportado para {kind}: {target}")
            if source in (None, ""):
                continue
            clean[target] = str(source)
        normalized[kind] = clean
    return normalized


def _number(value: Any) -> float | None:
    if value is None:
        return None
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        return float(value) if math.isfinite(float(value)) else None
    text = str(value).strip().replace("\u00a0", " ").replace(" ", "")
    if not text:
        return None
    if "," in text and "." in text:
        if text.rfind(",") > text.rfind("."):
            text = text.replace(".", "").replace(",", ".")
        else:
            text = text.replace(",", "")
    elif "," in text:
        text = text.replace(",", ".")
    try:
        number = float(text)
    except ValueError:
        return None
    return number if math.isfinite(number) else None


def _integer(value: Any) -> int | None:
    number = _number(value)
    if number is None or not number.is_integer():
        return None
    return int(number)


def _feature_value(feature: RawFeature, source: str) -> str | None:
    if source == "name":
        return feature.name
    if source == "description":
        return feature.description
    value = feature.attributes.get(source)
    if value is None or not str(value).strip():
        return None
    return str(value).strip()


def apply_mapping(feature: RawFeature, kind: Kind, mapping: dict[str, dict[str, str]]) -> dict[str, str]:
    allowed = set(TARGET_FIELDS[kind])
    mapped: dict[str, str] = {}
    for target, source in mapping.get(kind, {}).items():
        if target not in allowed:
            raise KmlImportError(f"Campo de destino não suportado para {kind}: {target}")
        value = _feature_value(feature, source)
        if value:
            mapped[target] = value[:MAX_NAME_LENGTH if target in {"name", "vendor", "model", "pole", "site", "origin", "destination"} else MAX_CODE_LENGTH]
    if "name" not in mapped:
        mapped["name"] = feature.name[:MAX_NAME_LENGTH]
    return mapped


def _haversine(first: list[float], second: list[float]) -> float:
    radius = 6_371_000
    lat1, lon1 = math.radians(first[1]), math.radians(first[0])
    lat2, lon2 = math.radians(second[1]), math.radians(second[0])
    dlat, dlon = lat2 - lat1, lon2 - lon1
    haversine = math.sin(dlat / 2) ** 2 + math.cos(lat1) * math.cos(lat2) * math.sin(dlon / 2) ** 2
    return 2 * radius * math.asin(math.sqrt(min(1, haversine)))


class PointIndex:
    def __init__(self, tolerance: float = 1.0):
        self.tolerance = tolerance
        self.cell = 0.00001
        self.buckets: dict[tuple[int, int], list[dict[str, Any]]] = {}

    def _bucket(self, coordinate: list[float]) -> tuple[int, int]:
        return int(coordinate[1] / self.cell), int(coordinate[0] / self.cell)

    def add(self, row: dict[str, Any]) -> None:
        self.buckets.setdefault(self._bucket(row["geometry"]), []).append(row)

    def find(self, coordinate: list[float]) -> dict[str, Any] | None:
        bx, by = self._bucket(coordinate)
        for dx in (-1, 0, 1):
            for dy in (-1, 0, 1):
                for row in self.buckets.get((bx + dx, by + dy), []):
                    if _haversine(coordinate, row["geometry"]) <= self.tolerance:
                        return row
        return None


class CableIndex:
    def __init__(self) -> None:
        self.items: list[dict[str, Any]] = []

    @staticmethod
    def _ends(row: dict[str, Any]) -> tuple[tuple[float, float], tuple[float, float], float]:
        coordinates = row["geometry"]["coordinates"]
        return coordinates[0], coordinates[-1], abs(row["geometry"]["coordinates"][-1][0] - coordinates[0][0]) + abs(
            coordinates[-1][1] - coordinates[0][1]
        )

    def add(self, row: dict[str, Any]) -> None:
        self.items.append(row)

    def find(self, row: dict[str, Any]) -> dict[str, Any] | None:
        start, end = row["geometry"]["coordinates"][0], row["geometry"]["coordinates"][-1]
        for existing in self.items:
            other_start, other_end, _ = self._ends(existing)
            if (_haversine(start, other_start) <= 1 and _haversine(end, other_end) <= 1) or (
                _haversine(start, other_end) <= 1 and _haversine(end, other_start) <= 1
            ):
                return existing
        return None


def _classify(feature: RawFeature) -> Kind:
    values: list[str] = [feature.name, feature.description, *feature.attributes.values()]
    haystack = " ".join(values).casefold()
    normalized = " ".join(
        unicodedata.normalize("NFKD", haystack).encode("ascii", "ignore").decode()
    )
    compact = re.sub(r"\s+", "", normalized)
    # O campo tipo tem prioridade quando existe.
    for key in ("tipo", "type", "categoria", "class", "kind", "object_type", "element_type", "asset_type"):
        raw = feature.attributes.get(key)
        if raw:
            value = " ".join(
                unicodedata.normalize("NFKD", raw.casefold()).encode("ascii", "ignore").decode()
            )
            tokens = set(value.replace("-", " ").split())
            compact_value = re.sub(r"\s+", "", value)
            if tokens & {"poste", "pole", "pote"} or "poste" in compact_value:
                return "pole"
            if tokens & {"cto", "caixa", "emenda"} or "caixadeemenda" in compact_value or compact_value == "cto":
                return "cto"
            if tokens & {"pop", "operadora", "olts"} or "pointofpresence" in compact_value or "pontodepresenca" in compact_value:
                return "pop"
            if tokens & {"cabo", "fiber", "fibra", "trilha", "rota", "linha"} or "cabo" in compact_value or "fiber" in compact_value:
                return "cable"
    geometry_type = (feature.geometry or {}).get("type")
    if geometry_type == "LineString":
        return "cable"
    if geometry_type == "Polygon":
        return "unsupported"
    # Para pontos, usa o nome/descrição sem inferir tipo físico não informado.
    for term in ("poste", "pole"):
        if term in normalized:
            return "pole"
    for term in ("cto", "caixadeemenda", "caixa", "emenda"):
        if term in compact or term in normalized:
            return "cto"
    for term in ("pop", "operadora"):
        if term in compact or term in normalized:
            return "pop"
    return "unsupported"


def _code_value(value: str) -> str:
    code = " ".join(value.split())
    if not code:
        raise KmlImportError("Código vazio.")
    if len(code) > MAX_CODE_LENGTH:
        raise KmlImportError("Código acima de 80 caracteres.")
    if any(character in code for character in "\r\n\t\x00"):
        raise KmlImportError("Código contém caracteres inválidos.")
    return code


def _point_coordinates(value: Any) -> list[float]:
    if isinstance(value, dict):
        return [float(value["coordinates"][0]), float(value["coordinates"][1])]
    if isinstance(value, str) and value.lstrip().startswith("{"):
        return [float(item) for item in json.loads(value)["coordinates"]]
    coords = getattr(value, "coords", None)
    if coords is not None:
        return [float(coords[0][0]), float(coords[0][1])]
    raise ValueError("Geometria ponto não reconhecida")


def _line_coordinates(value: Any) -> list[list[float]]:
    if isinstance(value, dict):
        return [[float(point[0]), float(point[1])] for point in value["coordinates"]]
    if isinstance(value, str) and value.lstrip().startswith("{"):
        return [[float(point[0]), float(point[1])] for point in json.loads(value)["coordinates"]]
    coords = getattr(value, "coords", None)
    if coords is not None:
        return [[float(point[0]), float(point[1])] for point in coords]
    raise ValueError("Geometria linha não reconhecida")


def _load_existing(db: Connection) -> ExistingData:
    sites = db.execute("SELECT id, code, ST_AsGeoJSON(geom) AS geom FROM noc.site WHERE deleted_at IS NULL").fetchall()
    assets = db.execute("SELECT id, code, kind, ST_AsGeoJSON(geom) AS geom FROM noc.asset WHERE deleted_at IS NULL").fetchall()
    cables = db.execute("SELECT id, code, ST_AsGeoJSON(geom) AS geom FROM noc.cable WHERE deleted_at IS NULL").fetchall()
    return ExistingData(
        sites=[{**dict(row), "_key": row["code"].casefold(), "table": "site",
               "geometry": _point_coordinates(row["geom"])} for row in sites],
        assets=[{**dict(row), "_key": row["code"].casefold(), "table": "asset",
                "geometry": _point_coordinates(row["geom"])} for row in assets],
        cables=[{**dict(row), "_key": row["code"].casefold(), "table": "cable",
                "geometry": {"type": "LineString", "coordinates": _line_coordinates(row["geom"])}}
                for row in cables],
    )


def _prepare(
    features: list[RawFeature],
    mapping: dict[str, dict[str, str]],
    existing: ExistingData,
) -> list[Prepared]:
    prepared: list[Prepared] = []
    used_codes: dict[str, str] = {}
    points = PointIndex()
    cables = CableIndex()
    for row in existing.sites:
        points.add({**row, "table": "site"})
    for row in existing.assets:
        points.add({**row, "table": "asset"})
    for row in existing.cables:
        cables.add(row)

    for raw in features:
        item = Prepared(feature=raw, kind="unsupported", mapped={})
        try:
            item.kind = _classify(raw)
            if item.kind == "unsupported":
                item.reasons.append("Tipo de elemento não identificado ou não suportado.")
                prepared.append(item)
                continue
            if item.kind == "cable":
                if (raw.geometry or {}).get("type") not in {"LineString", "MultiLineString"}:
                    item.reasons.append("Cabo deve ter geometria LineString.")
                    prepared.append(item)
                    continue
            elif (raw.geometry or {}).get("type") != "Point":
                item.reasons.append("Equipamento deve ter geometria Point.")
                prepared.append(item)
                continue

            item.mapped = apply_mapping(raw, item.kind, mapping)
            code = _code_value(item.mapped.get("code", ""))
            item.mapped["code"] = code
            key = code.casefold()
            if key in used_codes:
                item.status = "duplicate"
                item.reasons.append(f"Código duplicado no arquivo: {used_codes[key]}.")
                item.duplicate_of = {"table": used_codes[key], "code": code}
                prepared.append(item)
                continue

            existing_site = existing.site_by_code(code) if item.kind == "pop" else None
            existing_asset = existing.asset_by_code(code) if item.kind in {"pole", "cto"} else None
            existing_cable = existing.cable_by_code(code) if item.kind == "cable" else None
            duplicate = existing_site or existing_asset or existing_cable
            if duplicate:
                item.status = "duplicate"
                item.reasons.append(
                    f"Código já existe em {duplicate.get('table', 'equipamento').lower() if 'table' in duplicate else 'inventário'}."
                )
                item.duplicate_of = {"id": duplicate["id"], "code": duplicate["code"]}
                prepared.append(item)
                continue

            geometry = raw.geometry
            if item.kind in {"pop", "pole", "cto"}:
                point = geometry["coordinates"]
                hit = points.find(point)
                compatible = (
                    hit is not None
                    and ((item.kind == "pop" and hit.get("table") == "site")
                         or (item.kind != "pop" and hit.get("table") == "asset" and hit.get("kind") == item.kind))
                )
                if compatible and hit is not None:
                    item.status = "duplicate"
                    item.reasons.append(f"Mesma localização de um registro existente ({hit['table']} {hit['code']}).")
                    item.duplicate_of = {"id": hit["id"], "code": hit["code"]}
                    prepared.append(item)
                    continue
            elif item.kind == "cable":
                hit = cables.find({**raw.__dict__, "geometry": geometry})
                if hit:
                    item.status = "duplicate"
                    item.reasons.append(f"Mesma trajetoria de um cabo existente ({hit['code']}).")
                    item.duplicate_of = {"id": hit["id"], "code": hit["code"]}
                    prepared.append(item)
                    continue

            if item.kind == "pop":
                item.table = "site"
                item.payload = {
                    "code": code, "name": item.mapped.get("name", raw.name)[:MAX_NAME_LENGTH],
                    "point": geometry["coordinates"],
                    "city": item.mapped.get("city") or None,
                    "notes": item.mapped.get("notes") or "",
                }
            elif item.kind == "pole":
                item.table = "asset"
                item.payload = {
                    "kind": "pole", "code": code, "name": item.mapped.get("name", raw.name)[:MAX_NAME_LENGTH],
                    "point": geometry["coordinates"], "site_code": item.mapped.get("site") or None,
                    "vendor": item.mapped.get("vendor") or None, "model": item.mapped.get("model") or None,
                    "notes": item.mapped.get("notes") or "",
                }
            elif item.kind == "cto":
                item.table = "asset"
                capacity = _integer(item.mapped.get("capacity"))
                if capacity is None or not (1 <= capacity <= 256):
                    item.reasons.append("Capacidade da CTO deve ser um número inteiro entre 1 e 256.")
                pole_code = item.mapped.get("pole")
                if not pole_code:
                    item.reasons.append("Informe o poste de suporte da CTO.")
                site_code = item.mapped.get("site") or None
                item.payload = {
                    "kind": "cto", "code": code, "name": item.mapped.get("name", raw.name)[:MAX_NAME_LENGTH],
                    "point": geometry["coordinates"], "site_code": site_code,
                    "pole_code": pole_code or None, "cto_capacity": capacity,
                    "notes": item.mapped.get("notes") or "",
                }
            else:
                item.table = "cable"
                item.payload = {
                    "code": code, "name": item.mapped.get("name", raw.name)[:MAX_NAME_LENGTH],
                    "line": geometry["coordinates"], "origin_code": item.mapped.get("origin") or None,
                    "destination_code": item.mapped.get("destination") or None,
                    "notes": item.mapped.get("notes") or "",
                }
                if item.mapped.get("strand_count"):
                    item.warnings.append(
                        "A quantidade de fibras foi lida, mas esta importação não cria fibras nem ligações ópticas."
                    )
            prepared.append(item)
        except KmlImportError as error:
            item.reasons.append(str(error))
            prepared.append(item)

    for item in prepared:
        if item.reasons and item.status == "import":
            item.status = "rejected"

    # Resolve referências depois de todas as feições conhecerem o lote.
    batch_sites = {item.payload["code"].casefold(): item for item in prepared if item.table == "site" and item.status == "import"}
    batch_assets: dict[str, Prepared] = {}
    for item in prepared:
        if item.table == "asset" and item.status == "import":
            batch_assets[item.payload["code"].casefold()] = item
    for item in prepared:
        if item.table not in {"asset", "cable"} or item.status != "import":
            continue
        if item.table == "asset" and item.payload["kind"] == "cto":
            pole = batch_assets.get((item.payload["pole_code"] or "").casefold())
            if pole is None:
                pole = next((row for row in existing.assets if row["code"].casefold() == (item.payload["pole_code"] or "").casefold()), None)
            pole_kind = None
            if pole is not None:
                pole_payload = pole["payload"] if isinstance(pole, dict) else pole.payload
                pole_kind = pole_payload["kind"]
            if item.payload["pole_code"] and (pole is None or pole_kind != "pole"):
                item.reasons.append(f"Poste de suporte não encontrado: {item.payload['pole_code']}.")
                item.status = "rejected"
            if item.payload.get("site_code"):
                site = batch_sites.get(item.payload["site_code"].casefold())
                if site is None:
                    site = next((row for row in existing.sites if row["code"].casefold() == item.payload["site_code"].casefold()), None)
                if site is None:
                    item.reasons.append(f"POP de referência não encontrado: {item.payload['site_code']}.")
                    item.status = "rejected"
        elif item.table == "cable":
            for key in ("origin_code", "destination_code"):
                code = item.payload.get(key)
                if not code:
                    continue
                asset = next((row for row in existing.assets if row["code"].casefold() == code.casefold()), None)
                asset = batch_assets.get(code.casefold()) or asset
                if asset is None:
                    item.reasons.append(f"Referência óptica não encontrada: {key} {code}.")
                    item.status = "rejected"
    return prepared


def _summary(prepared: list[Prepared]) -> dict[str, Any]:
    by_kind = {kind: 0 for kind in TARGET_FIELDS}
    by_status = {"import": 0, "duplicate": 0, "rejected": 0}
    for item in prepared:
        by_kind[item.kind] = by_kind.get(item.kind, 0) + 1
        by_status[item.status] += 1
    return {
        "total": len(prepared),
        "imported": by_status["import"],
        "duplicates": by_status["duplicate"],
        "rejected": by_status["rejected"],
        "byKind": by_kind,
        "byStatus": by_status,
        "warnings": sum(len(item.warnings) for item in prepared if item.status == "import"),
    }


def _feature_report(item: Prepared, include_attributes: bool) -> dict[str, Any]:
    return {
        "id": item.feature.id,
        "kind": item.kind,
        "name": item.feature.name,
        "description": item.feature.description,
        "geometry": item.feature.geometry,
        "status": item.status,
        "reasons": item.reasons,
        "warnings": item.warnings,
        "mapped": item.mapped,
        "duplicateOf": item.duplicate_of,
        **({"attributes": item.feature.attributes} if include_attributes else {}),
    }


def _report(
    prepared: list[Prepared],
    *,
    filename: str,
    file_hash: str,
    mapping: dict[str, dict[str, str]],
    include_attributes: bool,
    created: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    summary = _summary(prepared)
    if created is not None:
        summary["created"] = created
    return {
        "filename": filename,
        "fileHash": file_hash,
        "mapping": mapping,
        "summary": summary,
        "features": [_feature_report(item, include_attributes) for item in prepared],
    }


def _persist(
    db: Connection,
    prepared: list[Prepared],
    existing: ExistingData,
    *,
    filename: str,
    file_hash: str,
    mapping: dict[str, dict[str, str]],
) -> dict[str, Any]:
    valid = [item for item in prepared if item.status == "import"]
    if not valid:
        report = _report(prepared, filename=filename, file_hash=file_hash, mapping=mapping, include_attributes=False)
        return {"status": "rejected", "report": report}

    batch = db.execute(
        """INSERT INTO noc.import_batch (filename, file_hash, mapping, status, summary, report)
           VALUES (%s, %s, %s::jsonb, 'committed', '{}'::jsonb, '{}'::jsonb) RETURNING id""",
        (filename, file_hash, json.dumps(mapping)),
    ).fetchone()
    batch_id = batch["id"]
    created: list[dict[str, Any]] = []
    sites_by_code = {row["code"].casefold(): row["id"] for row in existing.sites}
    assets_by_code = {row["code"].casefold(): row["id"] for row in existing.assets}

    def remember(item: Prepared, table: str, record_id: int) -> None:
        item.record_id = record_id
        db.execute(
            """INSERT INTO noc.import_record (batch_id, table_name, record_id, kind, code, feature_id)
               VALUES (%s, %s, %s, %s, %s, %s)""",
            (batch_id, table, record_id, item.kind, item.mapped["code"], item.feature.id),
        )
        created.append({"table": table, "id": record_id, "code": item.mapped["code"], "kind": item.kind})

    def _import_order(item: Prepared) -> int:
        if item.table == "site":
            return 0
        if item.table == "asset":
            return 1 if item.payload and item.payload.get("kind") == "pole" else 2
        if item.table == "cable":
            return 3
        return 4

    ordered = sorted(valid, key=_import_order)

    for item in ordered:
        payload = item.payload or {}
        if item.table == "site":
            row = db.execute(
                """INSERT INTO noc.site (code, name, geom, notes, city)
                   VALUES (%s, %s, ST_GeomFromGeoJSON(%s), %s, %s) RETURNING id""",
                (payload["code"], payload["name"], json.dumps({"type": "Point", "coordinates": payload["point"]}),
                 payload["notes"], payload["city"]),
            ).fetchone()
            remember(item, "site", row["id"])
            sites_by_code[payload["code"].casefold()] = row["id"]
        elif item.table == "asset" and payload.get("kind") == "pole":
            site_code = payload.get("site_code")
            site_id = sites_by_code.get(site_code.casefold()) if site_code else None
            if site_code and site_id is None:
                item.status = "rejected"
                item.reasons.append(f"POP de referência não encontrado: {site_code}.")
                continue
            row = db.execute(
                """INSERT INTO noc.asset (code, name, kind, site_id, mount_id, vendor, model,
                                          cto_capacity, capacity, geom, notes)
                   VALUES (%s, %s, 'pole', %s, NULL, %s, %s, NULL, NULL,
                           ST_GeomFromGeoJSON(%s), %s) RETURNING id""",
                (payload["code"], payload["name"], site_id, payload.get("vendor"),
                 payload.get("model"), json.dumps({"type": "Point", "coordinates": payload["point"]}),
                 payload["notes"]),
            ).fetchone()
            remember(item, "asset", row["id"])
            assets_by_code[payload["code"].casefold()] = row["id"]
        elif item.table == "asset" and payload.get("kind") == "cto":
            pole_code = payload.get("pole_code")
            pole_id = assets_by_code.get(pole_code.casefold()) if pole_code else None
            if not pole_id:
                item.status = "rejected"
                item.reasons.append(f"Poste de suporte não encontrado: {pole_code}.")
                continue
            site_code = payload.get("site_code")
            site_id = sites_by_code.get(site_code.casefold()) if site_code else None
            if site_code and site_id is None:
                item.status = "rejected"
                item.reasons.append(f"POP de referência não encontrado: {site_code}.")
                continue
            row = db.execute(
                """INSERT INTO noc.asset (code, name, kind, site_id, mount_id, vendor, model,
                                          cto_capacity, capacity, geom, notes)
                   VALUES (%s, %s, 'cto', %s, %s, NULL, NULL, %s, NULL,
                           ST_GeomFromGeoJSON(%s), %s) RETURNING id""",
                (payload["code"], payload["name"], site_id, pole_id, payload["cto_capacity"],
                 json.dumps({"type": "Point", "coordinates": payload["point"]}), payload["notes"]),
            ).fetchone()
            remember(item, "asset", row["id"])
            assets_by_code[payload["code"].casefold()] = row["id"]
        elif item.table == "cable":
            origin_code = payload.get("origin_code")
            destination_code = payload.get("destination_code")
            origin_id = assets_by_code.get(origin_code.casefold()) if origin_code else None
            destination_id = assets_by_code.get(destination_code.casefold()) if destination_code else None
            if origin_code and origin_id is None:
                item.status = "rejected"
                item.reasons.append(f"Referência óptica não encontrada: origin {origin_code}.")
                continue
            if destination_code and destination_id is None:
                item.status = "rejected"
                item.reasons.append(f"Referência óptica não encontrada: destination {destination_code}.")
                continue
            row = db.execute(
                """INSERT INTO noc.cable (code, name, geom, notes, origin_asset_id, destination_asset_id)
                   VALUES (%s, %s, ST_GeomFromGeoJSON(%s), %s, %s, %s) RETURNING id""",
                (payload["code"], payload["name"], json.dumps({"type": "LineString", "coordinates": payload["line"]}),
                 payload["notes"], origin_id, destination_id),
            ).fetchone()
            remember(item, "cable", row["id"])

    report = _report(prepared, filename=filename, file_hash=file_hash, mapping=mapping, include_attributes=False, created=created)
    summary = report["summary"]
    db.execute(
        """UPDATE noc.import_batch SET summary = %s::jsonb, report = %s::jsonb WHERE id = %s""",
        (json.dumps(summary), json.dumps(report), batch_id),
    )
    return {"status": "committed", "batchId": str(batch_id), "report": report}


def _asset_has_dependents(db: Connection, asset_id: int) -> bool:
    return bool(db.execute(
        """SELECT EXISTS (
             SELECT 1 FROM noc.port WHERE asset_id = %s
             UNION ALL
             SELECT 1 FROM noc.optical_edge e
               JOIN noc.port p ON p.id IN (e.upstream_port_id, e.downstream_port_id)
              WHERE p.asset_id = %s
             UNION ALL
             SELECT 1 FROM noc.cable c WHERE c.origin_asset_id = %s OR c.destination_asset_id = %s
             UNION ALL
             SELECT 1 FROM noc.access_service s JOIN noc.port p ON p.id = s.ont_port_id WHERE p.asset_id = %s
             UNION ALL
             SELECT 1 FROM noc.asset WHERE mount_id = %s
           ) AS blocked""",
        (asset_id, asset_id, asset_id, asset_id, asset_id, asset_id),
    ).fetchone()["blocked"])


def _cable_has_dependents(db: Connection, cable_id: int) -> bool:
    return bool(db.execute(
        """SELECT EXISTS (
             SELECT 1 FROM noc.fiber WHERE cable_id = %s
             UNION ALL
             SELECT 1 FROM noc.cable_pole WHERE cable_id = %s
             UNION ALL
             SELECT 1 FROM noc.optical_edge e JOIN noc.fiber f ON f.id = e.fiber_id WHERE f.cable_id = %s
           ) AS blocked""",
        (cable_id, cable_id, cable_id),
    ).fetchone()["blocked"])


def _site_has_dependents(db: Connection, site_id: int) -> bool:
    return bool(db.execute(
        """SELECT EXISTS (
             SELECT 1 FROM noc.asset WHERE site_id = %s
             UNION ALL
             SELECT 1 FROM noc.gis_project WHERE site_id = %s
           ) AS blocked""",
        (site_id, site_id),
    ).fetchone()["blocked"])


@router.post("/preview")
async def preview_import(
    file: UploadFile = File(...),
    mapping: str = Form("{}"),
    db: Connection = Depends(database),
):
    content = await file.read()
    if len(content) > MAX_FILE_BYTES:
        raise HTTPException(413, "O arquivo excede o limite de 20 MB.")
    try:
        raw = parse_kml(content)
        mapping_data = normalize_mapping(json.loads(mapping or "{}"))
    except (KmlImportError, json.JSONDecodeError) as error:
        raise HTTPException(422, str(error)) from error
    if not mapping_data:
        mapping_data = suggest_mapping(raw)
    existing = _load_existing(db)
    prepared = _prepare(raw, mapping_data, existing)
    return _report(prepared, filename=file.filename or "arquivo.kml", file_hash=hashlib.sha256(content).hexdigest(),
                  mapping=mapping_data, include_attributes=True)


@router.post("", status_code=201)
async def commit_import(
    file: UploadFile = File(...),
    mapping: str = Form("{}"),
    db: Connection = Depends(database),
):
    content = await file.read()
    if len(content) > MAX_FILE_BYTES:
        raise HTTPException(413, "O arquivo excede o limite de 20 MB.")
    try:
        raw = parse_kml(content)
        mapping_data = normalize_mapping(json.loads(mapping or "{}"))
    except (KmlImportError, json.JSONDecodeError) as error:
        raise HTTPException(422, str(error)) from error
    if not mapping_data:
        mapping_data = suggest_mapping(raw)
    existing = _load_existing(db)
    prepared = _prepare(raw, mapping_data, existing)
    if not any(item.status == "import" for item in prepared):
        raise HTTPException(422, _report(prepared, filename=file.filename or "arquivo.kml",
                                          file_hash=hashlib.sha256(content).hexdigest(),
                                          mapping=mapping_data, include_attributes=False))
    result = _persist(db, prepared, existing, filename=file.filename or "arquivo.kml",
                     file_hash=hashlib.sha256(content).hexdigest(), mapping=mapping_data)
    if result["status"] == "rejected":
        raise HTTPException(422, result["report"])
    return {"batchId": result["batchId"], "summary": result["report"]["summary"]}


def _get_batch(db: Connection, batch_id: str) -> dict[str, Any]:
    try:
        parsed = str(__import__("uuid").UUID(batch_id))
    except ValueError as error:
        raise HTTPException(404, "Lote de importação não encontrado.") from error
    batch = db.execute("SELECT * FROM noc.import_batch WHERE id = %s", (parsed,)).fetchone()
    if not batch:
        raise HTTPException(404, "Lote de importação não encontrado.")
    return dict(batch)


@router.get("/{batch_id}")
def get_import(batch_id: str, db: Connection = Depends(database)):
    batch = _get_batch(db, batch_id)
    return {"id": str(batch["id"]), "filename": batch["filename"], "status": batch["status"],
            "summary": batch["summary"], "report": batch["report"], "createdAt": batch["created_at"],
            "undoneAt": batch["undone_at"]}


@router.get("")
def list_imports(db: Connection = Depends(database), limit: int = Query(50, ge=1, le=200)):
    rows = db.execute(
        """SELECT id, filename, status, summary, created_at, undone_at
           FROM noc.import_batch ORDER BY created_at DESC LIMIT %s""",
        (limit,),
    ).fetchall()
    return [{"id": str(row["id"]), "filename": row["filename"], "status": row["status"],
             "summary": row["summary"], "createdAt": row["created_at"], "undoneAt": row["undone_at"]} for row in rows]


@router.delete("/{batch_id}")
def undo_import(batch_id: str, db: Connection = Depends(database)):
    batch = _get_batch(db, batch_id)
    if batch["status"] in {"undone", "partially_undone"}:
        return {"batchId": str(batch["id"]), "status": batch["status"], "alreadyUndone": True,
                "summary": batch["summary"], "undo": batch["report"].get("undo")}
    records = db.execute(
        """SELECT * FROM noc.import_record WHERE batch_id = %s AND deleted_at IS NULL
           ORDER BY CASE table_name
               WHEN 'cable' THEN 0
               WHEN 'asset' THEN CASE WHEN kind = 'cto' THEN 1 ELSE 2 END
               ELSE 3
             END, record_id""",
        (batch["id"],),
    ).fetchall()
    deleted: list[dict[str, Any]] = []
    skipped: list[dict[str, Any]] = []
    for record in records:
        table = record["table_name"]
        blocked = False
        if table == "cable":
            blocked = _cable_has_dependents(db, record["record_id"])
        elif table == "asset":
            blocked = _asset_has_dependents(db, record["record_id"])
        else:
            blocked = _site_has_dependents(db, record["record_id"])
        if blocked:
            skipped.append({"table": table, "id": record["record_id"], "code": record["code"]})
            continue
        db.execute(f"DELETE FROM noc.{table} WHERE id = %s", (record["record_id"],))
        db.execute("UPDATE noc.import_record SET deleted_at = now() WHERE batch_id = %s AND table_name = %s AND record_id = %s",
                   (batch["id"], table, record["record_id"]))
        deleted.append({"table": table, "id": record["record_id"], "code": record["code"]})
    status = "undone" if not skipped else "partially_undone"
    undo = {"deleted": deleted, "skipped": skipped,
            "warnings": [f"{item['code']} ({item['table']}) permaneceu por dependências ativas." for item in skipped]}
    db.execute(
        """UPDATE noc.import_batch SET status = %s, undone_at = now(),
                                          summary = summary || %s::jsonb
           WHERE id = %s""",
        (status, json.dumps({"undo": undo}), batch["id"]),
    )
    report = dict(batch["report"] or {})
    report["undo"] = undo
    db.execute("UPDATE noc.import_batch SET report = %s::jsonb WHERE id = %s", (json.dumps(report), batch["id"]))
    return {"batchId": str(batch["id"]), "status": status, "alreadyUndone": False,
            "summary": batch["summary"], "undo": undo}