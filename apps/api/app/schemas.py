import base64
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, IPvAnyAddress, StringConstraints, model_validator

Code = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)
]
Name = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=180)
]
Notes = Annotated[str, StringConstraints(strip_whitespace=True, max_length=8000)]
Key = Annotated[int, Field(gt=0)]
Longitude = Annotated[float, Field(ge=-180, le=180, allow_inf_nan=False)]
Latitude = Annotated[float, Field(ge=-90, le=90, allow_inf_nan=False)]
Point = tuple[Longitude, Latitude]
Line = Annotated[list[Point], Field(min_length=2, max_length=5000)]
Capacity = Annotated[int, Field(ge=1, le=256)]
AssetKind = Literal[
    "olt",
    "pole",
    "splice",
    "cto",
    "splitter",
    "ont",
    "odf",
    "router",
    "switch",
    "rack",
    "dio",
    "server",
    "patch_cord",
    "optical_module",
    "equipment",
]
QUICK_ASSET_PREFIXES = {"pole": "POSTE", "cto": "CTO", "ont": "ONU", "olt": "OLT", "switch": "SW"}
CatalogKind = AssetKind | Literal["pop", "cable", "pon", "optical", "ethernet", "customer", "service", "backbone"]
CatalogCode = Annotated[str, StringConstraints(min_length=1, max_length=80, pattern=r"^[A-Za-z0-9][A-Za-z0-9._-]*$")]
Strands = Annotated[int, Field(ge=1, le=864)]
Reserve = Annotated[float, Field(ge=0, le=1_000_000, allow_inf_nan=False)]


class InventoryModel(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class CatalogTypeCodeUpdate(InventoryModel):
    code: CatalogCode | None

    @model_validator(mode="after")
    def validate_code(self):
        if self.code and self.code.upper().startswith("AUTO-"):
            raise ValueError("O prefixo AUTO- é reservado aos códigos gerados.")
        return self


class SiteCreate(InventoryModel):
    code: Code
    name: Name
    point: Point
    notes: Notes = ""


class PopCreate(SiteCreate):
    code: Code | None = None
    city: Annotated[str, StringConstraints(min_length=1, max_length=120)] | None = None


MarkerColor = Literal["graphite", "white", "gray", "yellow", "orange", "green", "blue", "red", "purple"]
MarkerStyle = Literal["compact", "rack", "modular"]


def supports_marker_style(kind: str, style: MarkerStyle | None) -> bool:
    return style is None or kind == "olt" or (kind in ("router", "switch") and style != "modular")


class InstalledPonBoard(InventoryModel):
    slot: Annotated[int, Field(ge=0, le=63)]
    ports: Literal[4, 8, 16]
    technology: Literal["gpon", "xgs-pon", "pon"] = "gpon"


class AutomaticPortPlan(InventoryModel):
    boards: Annotated[list[InstalledPonBoard], Field(max_length=17)] = Field(default_factory=list)
    variant_pon_count: Literal[8, 16] | None = None
    uplinks: Annotated[dict[Literal["RJ45", "SFP", "SFP+", "SFP28", "QSFP+", "QSFP28", "XFP"], Annotated[int, Field(ge=0, le=32)]], Field(max_length=7)] = Field(default_factory=dict)
    combo_copper: Annotated[list[Code], Field(max_length=8)] = Field(default_factory=list)

    @model_validator(mode="after")
    def unique_positions(self):
        if len({board.slot for board in self.boards}) != len(self.boards):
            raise ValueError("Cada slot de placa deve ser informado uma única vez.")
        if len(set(self.combo_copper)) != len(self.combo_copper):
            raise ValueError("Escolha cada porta combo somente uma vez.")
        return self


class AssetCreate(InventoryModel):
    port_plan: AutomaticPortPlan | None = None
    marker_color: MarkerColor | None = None
    marker_style: MarkerStyle | None = None
    project_id: Key | None = None
    code: Code | None = None
    kind: AssetKind
    name: Name
    point: Point
    site_id: Key | None = None
    mount_id: Key | None = None
    vendor: Name | None = None
    model: Name | None = None
    cto_capacity: Capacity | None = None
    capacity: Capacity | None = None
    slot_count: Annotated[int, Field(ge=1, le=60)] | None = None
    slot: Annotated[int, Field(ge=1, le=60)] | None = None
    rack_height_u: Annotated[int, Field(ge=1, le=60)] | None = None
    template_id: Key | None = None
    ip_address: IPvAnyAddress | None = None
    serial_number: Code | None = None
    notes: Notes = ""

    @model_validator(mode="after")
    def require_code_for_manual_asset(self):
        if self.code is None and self.kind not in QUICK_ASSET_PREFIXES:
            raise ValueError("Informe o código do equipamento.")
        return self

    @model_validator(mode="after")
    def check_cto(self):
        if self.kind != "cto" and self.cto_capacity is not None:
            raise ValueError("Informe capacidade de saídas somente para CTOs.")
        return self

    @model_validator(mode="after")
    def check_marker_style(self):
        if not supports_marker_style(self.kind, self.marker_style):
            raise ValueError("O formato do ícone não é aplicável a este equipamento.")
        return self

    @model_validator(mode="after")
    def check_layout(self):
        if self.kind == "rack" and self.rack_height_u is not None:
            raise ValueError("Informe o número de posições do rack, não a altura de um chassi.")
        if self.kind == "rack" and self.template_id is None and self.slot_count is None:
            raise ValueError("Um rack deve informar o número de posições (U).")
        if (
            self.kind == "rack"
            and self.capacity is not None
            and self.slot_count is not None
            and self.capacity != self.slot_count
        ):
            raise ValueError("A capacidade do rack é igual ao número de posições.")
        if self.kind == "rack" and self.mount_id is not None:
            raise ValueError("Um rack não pode ser montado em outro equipamento.")
        if self.slot is not None and self.mount_id is None:
            raise ValueError("Informe o rack ao definir o slot.")
        if (
            self.slot_count is not None
            and self.capacity is not None
            and self.slot_count > self.capacity
        ):
            raise ValueError("O número de posições não pode exceder a capacidade.")
        if (
            self.template_id is None
            and self.kind in ("dio", "server", "patch_cord", "optical_module")
            and self.capacity is None
        ):
            raise ValueError("Informe a capacidade deste equipamento.")
        return self


class PortTemplate(InventoryModel):
    label: Code
    kind: Literal["pon", "optical", "ethernet"]
    direction: Literal["in", "out"]


class PortCreate(PortTemplate):
    asset_id: Key
    notes: Notes = ""


Millimeters = Annotated[float, Field(gt=0, le=100_000, allow_inf_nan=False)]


class CatalogDimensions(InventoryModel):
    width: Millimeters | None = None
    height: Millimeters | None = None
    depth: Millimeters | None = None


class CatalogMetadata(InventoryModel):
    code: CatalogCode | None = None
    dimensions_mm: CatalogDimensions | None = None
    image_data: Annotated[str, Field(min_length=1, max_length=700_000)] | None = None
    allow_auto_code: bool = False

    @model_validator(mode="after")
    def check_metadata(self):
        if self.code and self.code.upper().startswith("AUTO-") and not self.allow_auto_code:
            raise ValueError("O prefixo AUTO- é reservado aos códigos gerados.")
        if self.image_data:
            decode_catalog_image(self.image_data)
        return self


def decode_catalog_image(data):
    prefix, _, encoded = data.partition(",")
    headers = {
        "data:image/png;base64": ("image/png", b"\x89PNG\r\n\x1a\n"),
        "data:image/jpeg;base64": ("image/jpeg", b"\xff\xd8\xff"),
        "data:image/webp;base64": ("image/webp", b"RIFF"),
    }
    if prefix not in headers:
        raise ValueError("Envie imagem PNG, JPEG ou WebP.")
    mime, signature = headers[prefix]
    raw = base64.b64decode(encoded, validate=True)
    if len(raw) > 512 * 1024 or not raw.startswith(signature) or (mime == "image/webp" and raw[8:12] != b"WEBP"):
        raise ValueError("Envie uma imagem válida de até 512 KiB.")
    return mime, raw


class EquipmentTemplateCreate(CatalogMetadata):
    name: Name
    kind: AssetKind
    vendor: Name | None = None
    model: Name | None = None
    cto_capacity: Capacity | None = None
    capacity: Capacity | None = None
    slot_count: Annotated[int, Field(ge=1, le=60)] | None = None
    rack_height_u: Annotated[int, Field(ge=1, le=60)] | None = None
    ports: Annotated[list[PortTemplate], Field(max_length=256)]

    @model_validator(mode="after")
    def validate_capacity_and_names(self):
        if self.kind == "rack" and self.rack_height_u is not None:
            raise ValueError("Informe o número de posições do rack, não a altura de um chassi.")
        if self.kind == "pole":
            raise ValueError(
                "Selecione uma categoria de equipamento óptico ou de rede."
            )
        if (self.kind == "cto") != (self.cto_capacity is not None):
            raise ValueError("A capacidade é obrigatória somente no modelo de CTO.")
        if self.kind == "rack":
            if self.slot_count is None or self.capacity != self.slot_count:
                raise ValueError(
                    "O modelo de rack precisa de capacidade igual ao número de posições."
                )
            if self.ports:
                raise ValueError("Um modelo de rack não deve definir portas.")
        if (
            self.cto_capacity is not None
            and sum(port.direction == "out" for port in self.ports) > self.cto_capacity
        ):
            raise ValueError("A lista de saídas excede a capacidade do modelo de CTO.")
        if (
            self.slot_count is not None
            and self.capacity is not None
            and self.slot_count > self.capacity
        ):
            raise ValueError("O número de posições não pode exceder a capacidade.")
        if len({port.label.casefold() for port in self.ports}) != len(self.ports):
            raise ValueError("Use rótulos de portas distintos no modelo.")
        return self


class EquipmentTemplateUpdate(EquipmentTemplateCreate):
    allow_auto_code: bool = True


Construction = Literal["asu", "as", "duct", "drop", "other"]
Color = Annotated[str, StringConstraints(pattern=r"^#[0-9a-fA-F]{6}$")]
TubeCount = Annotated[int, Field(ge=1, le=864)]
MeasuredLength = Annotated[float, Field(ge=0.01, le=1_000_000, allow_inf_nan=False)]


class CableColors(InventoryModel):
    fiber_colors: Annotated[list[Color], Field(max_length=864)] = Field(default_factory=list)
    tube_colors: Annotated[list[Color], Field(max_length=864)] = Field(default_factory=list)


Marker = Annotated[str, StringConstraints(strip_whitespace=True, max_length=80)]
Wavelength = Annotated[int, Field(ge=800, le=2000)]
Attenuation = Annotated[float, Field(gt=0, le=100, allow_inf_nan=False)]


class CableSpecification(CableColors):
    color_standard: Literal["legacy", "abnt", "tia598", "custom"] = "legacy"
    fiber_type: Literal["G.652D", "G.657A1", "G.657A2"] | None = None
    attenuation_db_km: Annotated[dict[Wavelength, Attenuation], Field(max_length=32)] = Field(default_factory=dict)
    fiber_marks: Annotated[list[Marker], Field(max_length=144)] = Field(default_factory=list)
    tube_marks: Annotated[list[Marker], Field(max_length=144)] = Field(default_factory=list)


class CableTemplateCreate(CatalogMetadata, CableSpecification):
    tube_count: Annotated[int, Field(ge=1, le=144)] | None = None
    name: Name
    construction: Construction
    vendor: Name | None = None
    model: Name | None = None
    strand_count: Annotated[int, Field(ge=1, le=144)]
    fibers_per_tube: Annotated[int, Field(ge=1, le=144)] | None = None

    @model_validator(mode="after")
    def validate_tubes(self):
        if self.tube_count is not None and self.fibers_per_tube is None:
            self.fibers_per_tube = (self.strand_count + self.tube_count - 1) // self.tube_count
        if self.fibers_per_tube is not None:
            per_tube = self.fibers_per_tube
            tubes = (self.strand_count + per_tube - 1) // per_tube
            if per_tube > self.strand_count or self.tube_count not in (None, tubes):
                raise ValueError("Confira a quantidade de tubos e de fibras por tubo. O último tubo pode ficar incompleto.")
        return self


class CableTemplateUpdate(CableTemplateCreate):
    allow_auto_code: bool = True


class FiberInitialization(InventoryModel):
    strand_count: Strands
    tube_count: TubeCount | None = None


class FiberStateChange(InventoryModel):
    inventory_state: Literal["free", "reserved", "maintenance"]


class FiberSpliceCreate(InventoryModel):
    upstream_fiber_id: Key
    downstream_fiber_id: Key
    notes: Notes = ""


CableMapColor = Annotated[str, StringConstraints(pattern=r"^#[0-9a-fA-F]{6}$")]


class CableDetails(InventoryModel):
    map_color: CableMapColor | None = None
    vendor: Name | None = None
    model: Name | None = None
    construction: Construction | None = None
    tube_count: TubeCount | None = None
    measured_m: MeasuredLength | None = None
    origin_asset_id: Key | None = None
    destination_asset_id: Key | None = None
    origin_site_id: Key | None = None
    destination_site_id: Key | None = None


class CableCreate(CableDetails):
    project_id: Key | None = None
    code: Code
    name: Name
    line: Line
    strand_count: Strands | None = None
    template_id: Key | None = None
    reserve_m: Reserve = 0
    pole_ids: Annotated[list[Key], Field(max_length=500)] = Field(default_factory=list)
    notes: Notes = ""

    @model_validator(mode="after")
    def validate_strand_count(self):
        if self.template_id is None and self.strand_count is None:
            raise ValueError(
                "Escolha um modelo de cabo ou informe a quantidade de fibras."
            )
        return self


class ServiceCreate(InventoryModel):
    code: Code
    pppoe_login: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=180)
    ]
    ont_port_id: Key


class CustomerCreate(SiteCreate):
    project_id: Key | None = None
    service: ServiceCreate | None = None


class LinkCreate(InventoryModel):
    upstream_port_id: Key
    downstream_port_id: Key
    kind: Literal["fiber", "split", "patch"]
    fiber_id: Key | None = None
    cord_template_id: Key | None = None
    secondary_dio_port_id: Key | None = None
    notes: Notes = ""

    @model_validator(mode="after")
    def check_fiber(self):
        if self.secondary_dio_port_id is not None and (
            self.kind != "patch" or self.cord_template_id is None
            or self.secondary_dio_port_id in (self.upstream_port_id, self.downstream_port_id)
        ):
            raise ValueError("Selecione uma segunda posição distinta para o RX do cordão duplex.")
        if self.cord_template_id is not None and self.kind != "patch":
            raise ValueError("O modelo de cabo só pode ser usado em uma ligação física.")
        if (self.kind == "fiber") != (self.fiber_id is not None):
            raise ValueError("Escolha uma fibra para a conexão por cabo.")
        if self.upstream_port_id == self.downstream_port_id:
            raise ValueError("Escolha duas portas diferentes.")
        return self


class RecordEdit(CableDetails):
    port_plan: AutomaticPortPlan | None = None
    marker_color: MarkerColor | None = None
    marker_style: MarkerStyle | None = None
    city: Annotated[str, StringConstraints(min_length=1, max_length=120)] | None = None
    name: Name | None = None
    notes: Notes | None = None
    point: Point | None = None
    line: Line | None = None
    cto_capacity: Capacity | None = None
    capacity: Capacity | None = None
    slot_count: Annotated[int, Field(ge=1, le=60)] | None = None
    slot: Annotated[int, Field(ge=1, le=60)] | None = None
    rack_height_u: Annotated[int, Field(ge=1, le=60)] | None = None
    mount_id: Key | None = None
    site_id: Key | None = None
    ip_address: IPvAnyAddress | None = None
    serial_number: Code | None = None
    vendor: Name | None = None
    model: Name | None = None
    reserve_m: Reserve | None = None
