"""Normalized CSV/TSV contract, not a parser for arbitrary vendor CLI output."""
from __future__ import annotations

import csv
import io
import re
import unicodedata


MAX_BYTES = 1_000_000
MAX_ROWS = 10_000
MAX_COLUMNS = 64
COMMON = {
    "serial": {"serial", "serial number", "número de série", "sn"},
    "slot": {"slot", "placa", "card"},
    "pon": {"pon", "porta pon", "pon port"},
    "onu_id": {"onu id", "id onu", "ont id", "id ont"},
}
# Accepted column names of this application (not claims about firmware exports).
PROFILES = {
    "huawei": {"serial": {"ont sn"}, "pon": {"f/s/p", "frame/slot/port"}},
    "parks": {"serial": {"serial onu"}, "pon": {"interface pon"}},
    "zte": {"serial": {"onu sn"}, "pon": {"slot/pon"}},
    "intelbras": {"serial": {"série onu"}, "pon": {"porta gpon"}},
}
FIELDS = tuple(COMMON)


class ReportError(ValueError):
    pass


def clean_header(s: str) -> str:
    s = unicodedata.normalize("NFKD", s.casefold().strip())
    return "".join(ch for ch in s if ch.isascii() and ch.isalnum())


def position(s: str) -> tuple[int, ...] | None:
    if not re.fullmatch(r"[0-9]{1,5}(?:/[0-9]{1,5}){0,2}", s):
        return None
    return tuple(int(value) for value in s.split("/"))


def number(s: str) -> int | None:
    return int(s) if re.fullmatch(r"[0-9]{1,5}", s) and int(s) <= 65535 else None


def read_report(raw: str, manufacturer: str, delimiter: str, columns: dict[str, int]) -> list[dict]:
    if len(raw.encode("utf-8")) > MAX_BYTES or "\0" in raw:
        raise ReportError("Use CSV/TSV UTF-8 de até 1 MB.")
    stream = io.StringIO(raw.removeprefix("\ufeff"), newline="")
    try:
        reader = csv.reader(stream, delimiter={"comma": ",", "semicolon": ";", "tab": "\t"}[delimiter], strict=True)
        headers = next(reader, [])
        if not 1 <= len(headers) <= MAX_COLUMNS or len(set(columns.values())) != len(columns):
            raise ReportError("Cabeçalho inválido ou posições de coluna repetidas.")
        normalized = [clean_header(value) for value in headers]
        indexes = {}
        for key in FIELDS:
            if key in columns:
                if not 1 <= columns[key] <= len(headers):
                    raise ReportError("Posição de coluna fora do cabeçalho.")
                indexes[key] = columns[key] - 1
                continue
            names = {clean_header(value) for value in COMMON[key] | PROFILES[manufacturer].get(key, set())}
            matches = [i for i, name in enumerate(normalized) if name in names]
            if len(matches) == 1:
                indexes[key] = matches[0]
            elif matches or key != "slot":
                raise ReportError(f"Coluna {key} ausente ou ambígua; informe a posição no mapeamento.")
        if len(set(indexes.values())) != len(indexes):
            raise ReportError("As colunas mapeadas precisam ser distintas.")
        rows = []
        # The ordinal is the physical start line, including the header.
        while True:
            line = reader.line_num + 1
            cells = next(reader, None)
            if cells is None:
                break
            if not cells or not any(value.strip() for value in cells):
                continue
            if len(rows) >= MAX_ROWS:
                raise ReportError("Use até 10.000 registros por lote.")
            if len(cells) != len(headers):
                rows.append({"row": line, "invalid": "Quantidade de campos diferente do cabeçalho."})
                continue
            serial, pon, onu = (cells[indexes[key]].strip() for key in ("serial", "pon", "onu_id"))
            slot = number(cells[indexes["slot"]].strip()) if "slot" in indexes else None
            inferred = position(pon)
            onu_id = number(onu)
            message = None
            if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.-]{3,63}", serial):
                message = "Serial inválido; preserve o identificador exato do inventário."
            elif not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_./ :\-]{0,63}", pon):
                message = "Rótulo PON inválido."
            elif onu_id is None:
                message = "ONU ID deve ser um inteiro entre 0 e 65535."
            elif "slot" in indexes and slot is None:
                message = "Slot inválido."
            elif slot is None and inferred and len(inferred) >= 2:
                slot = inferred[-2]
            elif inferred and len(inferred) >= 2 and inferred[-2] != slot:
                message = "Slot não corresponde à posição da porta."
            if slot is None or slot > 65535:
                message = message or "Informe slot ou posição composta F/S/P ou S/P."
            rows.append({"row": line, "invalid": message} if message else
                        {"row": line, "serial": serial.upper(), "slot": slot, "pon": pon, "onu_id": onu_id})
    except csv.Error as error:
        raise ReportError("CSV/TSV inválido. Confira o delimitador e as aspas do arquivo.") from error
    if not rows:
        raise ReportError("O relatório não contém registros de ONUs.")
    return rows
