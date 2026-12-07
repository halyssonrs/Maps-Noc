from dataclasses import dataclass
from io import BytesIO
import math
from pathlib import PurePosixPath
import xml.etree.ElementTree as ET
from zipfile import BadZipFile, ZipFile
import zlib


MAX_UPLOAD = 2_500_000
MAX_XML = 10_000_000
MAX_ROWS = 3_000
MAX_VERTICES = 120_000


class NoDTD(ET.TreeBuilder):
    def __init__(self):
        super().__init__()
        self.depth = 0

    def start(self, name, attrs):
        self.depth += 1
        if self.depth > 128:
            raise ValueError("O KML contém elementos aninhados demais.")
        return super().start(name, attrs)

    def end(self, name):
        self.depth -= 1
        return super().end(name)

    def doctype(self, name, pubid, system):
        raise ValueError("O KML contém DTD. Exporte um arquivo sem essa declaração.")


@dataclass
class Placemark:
    number: int
    source_id: str
    name: str
    folders: tuple[str, ...]
    description: str
    style: str
    attributes: dict[str, list[str]]
    extended_xml: str
    geometry: dict | None
    coordinates_text: str
    error: str | None


def tag(node):
    return node.tag.rsplit("}", 1)[-1]


def child(node, name):
    return next((element for element in node if tag(element) == name), None)


def value(node):
    return "" if node is None else "".join(node.itertext()).strip()


def load_xml(payload, filename):
    suffix = PurePosixPath(filename).suffix.lower()
    if suffix == ".kml":
        return payload
    if suffix != ".kmz":
        raise ValueError("Selecione um arquivo KML ou KMZ.")
    try:
        with ZipFile(BytesIO(payload)) as archive:
            entries = archive.infolist()
            if len(entries) > 1000:
                raise ValueError("O KMZ contém entradas demais.")
            candidates = [entry for entry in entries if not entry.is_dir() and entry.filename.lower().endswith(".kml")]
            primary = [entry for entry in candidates if entry.filename.lower() == "doc.kml"]
            candidates = primary or candidates
            if len(candidates) != 1:
                raise ValueError("O KMZ precisa ter um KML principal inequívoco.")
            entry = candidates[0]
            if entry.file_size > MAX_XML:
                raise ValueError("O KML descompactado excede 10 MB.")
            with archive.open(entry) as stream:
                xml = stream.read(MAX_XML + 1)
    except (BadZipFile, RuntimeError, OSError, NotImplementedError, zlib.error) as error:
        raise ValueError("O KMZ é inválido, está criptografado ou usa compressão incompatível.") from error
    if len(xml) > MAX_XML:
        raise ValueError("O KML descompactado excede 10 MB.")
    return xml


def attributes_of(node):
    data = child(node, "ExtendedData")
    result = {}
    if data is not None:
        for field in data.iter():
            kind = tag(field)
            if kind in ("Data", "SimpleData"):
                key = field.get("name", "").strip()
                content = value(child(field, "value")) if kind == "Data" else value(field)
            elif kind == "SimpleArrayData" and field.get("name"):
                result.setdefault(field.get("name"), []).extend(value(item) for item in field if tag(item) == "value")
                continue
            elif kind not in ("ExtendedData", "displayName", "value", "SchemaData") and len(field) == 0:
                key, content = field.tag, value(field)
            else:
                continue
            if key:
                result.setdefault(key, []).append(content)
    return result


def read_geometry(node):
    supported = [item for item in node if tag(item) in ("Point", "LineString", "MultiGeometry", "Polygon", "Track", "Model", "MultiTrack")]
    if len(supported) != 1:
        raise ValueError("A feição precisa ter uma única geometria.")
    shape = supported[0]
    if tag(shape) == "MultiGeometry" and len(shape) == 1:
        shape = shape[0]
    kind = tag(shape)
    if kind not in ("Point", "LineString"):
        raise ValueError("A geometria precisa ser um ponto ou uma linha simples.")
    raw = value(child(shape, "coordinates"))
    coordinates = []
    for token in raw.split():
        parts = token.split(",")
        if len(parts) not in (2, 3):
            raise ValueError("Coordenadas inválidas.")
        try:
            numbers = tuple(float(component) for component in parts)
        except ValueError as error:
            raise ValueError("Coordenadas inválidas.") from error
        if not all(map(math.isfinite, numbers)) or abs(numbers[0]) > 180 or abs(numbers[1]) > 90:
            raise ValueError("Coordenadas fora dos limites de longitude e latitude.")
        coordinates.append(numbers[:2])
    if kind == "Point" and len(coordinates) == 1:
        return {"type": kind, "coordinates": coordinates[0]}, raw, 1
    if kind == "LineString" and 2 <= len(coordinates) <= 5000 and len(set(coordinates)) > 1:
        return {"type": kind, "coordinates": coordinates}, raw, len(coordinates)
    raise ValueError("Ponto inválido ou cabo sem traçado válido de até 5.000 vértices.")


def read_placemarks(payload, filename):
    if not payload or len(payload) > MAX_UPLOAD:
        raise ValueError("Envie um arquivo com até 2,5 MB.")
    try:
        root = ET.fromstring(load_xml(payload, filename), parser=ET.XMLParser(target=NoDTD()))
    except (ET.ParseError, LookupError, UnicodeError) as error:
        raise ValueError("O arquivo não contém KML válido.") from error
    if tag(root) != "kml":
        raise ValueError("O arquivo não contém KML válido.")
    stack = [(root, ())]
    rows = []
    vertices = 0
    while stack:
        node, folders = stack.pop()
        kind = tag(node)
        if kind in ("kml", "Document", "Folder"):
            name = value(child(node, "name")) if kind == "Folder" else ""
            if name and len(folders) >= 64:
                raise ValueError("O KML contém pastas aninhadas demais.")
            stack.extend((element, (*folders, name) if name else folders) for element in reversed(node))
            continue
        if kind != "Placemark":
            continue
        if len(rows) >= MAX_ROWS:
            raise ValueError("Divida o arquivo em lotes de até 3.000 feições.")
        try:
            geometry, coordinates, count = read_geometry(node)
            vertices += count
            error = None
        except ValueError as failure:
            geometry, coordinates, error = None, "", str(failure)
        if vertices > MAX_VERTICES:
            raise ValueError("Divida o arquivo em lotes de até 120.000 vértices.")
        extended = child(node, "ExtendedData")
        rows.append(Placemark(len(rows) + 1, node.get("id", ""), value(child(node, "name")), folders,
                              value(child(node, "description")), value(child(node, "styleUrl")),
                              attributes_of(node), ET.tostring(extended, encoding="unicode") if extended is not None else "",
                              geometry, coordinates, error))
    if not rows:
        raise ValueError("O KML não contém elementos Placemark locais para importar.")
    return rows
