"""Generate real PDF and OOXML workbooks; never make inventory text executable."""
from datetime import datetime, timezone
from io import BytesIO
from typing import Iterator
import re

from openpyxl import Workbook
from openpyxl.cell import WriteOnlyCell
from reportlab.lib.pagesizes import A4, landscape
from reportlab.pdfgen.canvas import Canvas

ILLEGAL = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]")
HEAD = ["POP", "OLT", "PON", "Disponibilidade observada (%)", "Cobertura (%)",
        "Horas sem evidência", "Horas offline observadas", "Ocorrências abertas",
        "Resolvidas", "Não resolvidas", "Reincidências", "Abertas em manutenção", "MTTR (horas)",
        "ONUs cadastradas", "PONs", "CTOs", "Saídas cadastradas (capacidade)",
        "Saídas ligadas", "CTOs sem capacidade", "Saídas ligadas em CTOs com capacidade"]


def hours(value):
    return round(value / 3600, 3) if value is not None else None


def period(report):
    stamp = lambda t: datetime.fromtimestamp(t, timezone.utc).strftime("%d/%m/%Y %H:%M UTC")
    return f'{stamp(report["from"])} a {stamp(report["until"])}'


def rows(report, group) -> Iterator[list]:
    for r in report[group]:
        cap = r.get("capacity") or {}
        yield [
            r["site"], r.get("olt"), r.get("pon"), r["availability_percent"], r["coverage_percent"],
            hours(r["unknown_seconds"]), hours(r["offline_seconds"]), r["opened"], r["recovered"],
            r["unresolved"], r["recurrences"], r["planned_opened"], hours(r["mttr_seconds"]),
            r["registered_onus"], r.get("pons"), cap.get("ctos"), cap.get("cto_capacity"),
            cap.get("occupied"), cap.get("ctos_without_capacity"), cap.get("occupied_with_capacity"),
        ]


def workbook_report(report):
    out = BytesIO()
    book = Workbook(write_only=True)
    readme = book.create_sheet("Metodologia")
    for row in (
        ("Maps NOC – Relatório gerencial",),
        ("Período", period(report)),
        ("Disponibilidade observada", "Online / (online + offline); em branco quando não há cobertura."),
        ("Cobertura", "(Online + offline) / duração esperada; POP pondera pelo tempo das PONs."),
        ("Horas offline", "Somente observação validada. Sem evidência não equivale a uptime."),
        ("MTTR", "Abertura até recuperação, apenas incidentes resolvidos no período."),
        ("Reincidências", "Aberturas após a primeira por PON no período; não presume causa igual."),
        ("Capacidade", "Inventário atual; saídas CTO do POP, não distribuídas por PON."),
        ("Manutenção", "Ocorrências com marcação de manutenção no início; não removidas das métricas."),
    ):
        readme.append(row)
    for key, name in (("sites", "POPs"), ("pons", "PONs")):
        sheet = book.create_sheet(name)
        sheet.freeze_panes = "D2"
        sheet.append(HEAD)
        for row in rows(report, key):
            cells = []
            for v in row:
                if isinstance(v, str):
                    cell = WriteOnlyCell(sheet, value=ILLEGAL.sub("", v[:200]))
                    cell.data_type = "s"  # Explicitly string, including strings starting with '='.
                    cells.append(cell)
                else:
                    cells.append(v)
            sheet.append(cells)
    book.save(out)
    return out.getvalue()


def pdf_report(report):
    out = BytesIO()
    canvas = Canvas(out, pagesize=landscape(A4))
    canvas.setTitle("Maps NOC - Relatório gerencial")
    width, height = landscape(A4)
    period_text = period(report)
    page_number = 0
    y = 0
    columns = [32, 121, 239, 321, 375, 422, 474, 525, 564, 600, 642, 690, 750]
    labels = ["POP", "OLT / PON", "Disp. obs.", "Cobert.", "h sem leitura", "h offline", "Abertas",
              "Resol.", "Pend.", "Reinc./man.", "MTTR (h)", "ONUs", "CTO lig./cap."]

    def line(text, x, baseline, font="Helvetica", size=8, max_width=None):
        clean = " ".join(str(text).split()).encode("cp1252", "replace").decode("cp1252")
        if max_width is not None:
            while clean and canvas.stringWidth(clean, font, size) > max_width:
                clean = clean[:-2] + "…" if len(clean) > 2 else ""
        canvas.setFont(font, size)
        canvas.drawString(x, baseline, clean)

    def header(group):
        nonlocal page_number, y
        page_number += 1
        line("Maps NOC | Relatório gerencial", 32, height - 35, "Helvetica-Bold", 19)
        line(f"{group}  •  {period_text}", 32, height - 57, size=10)
        line("Disponibilidade = tempo online / tempo observado; sem leitura não significa online.", 32, height - 77)
        line("POP ponderado por PON-tempo. MTTR: abertura a recuperação de incidentes resolvidos no período.", 32, height - 89)
        line("Manutenção não é retirada do cálculo. CTO: razão só onde a capacidade consta. Inventário atual, sem assinantes.", 32, height - 101)
        line(f"Página {page_number}", width - 80, 22)
        y = height - 130
        canvas.setFillColorRGB(0.10, 0.20, 0.31)
        canvas.rect(28, y-5, width-56, 17, stroke=0, fill=1)
        canvas.setFillColorRGB(1, 1, 1)
        for index, (x, label) in enumerate(zip(columns, labels)):
            limit = (columns[index + 1] if index < len(columns)-1 else width - 30) - x - 3
            line(label, x, y, "Helvetica-Bold", 7, max_width=limit)
        canvas.setFillColorRGB(0.09, 0.13, 0.19)
        y -= 17

    def fmt(v, suffix=""):
        return "—" if v is None else (str(v).replace(".", ",") + suffix)

    for key, name in (("sites", "POPs"), ("pons", "PONs")):
        header(name)
        if not report[key]:
            line("Sem registros no recorte.", 32, y, size=10)
        for row_index, row in enumerate(rows(report, key)):
            if y < 48:
                canvas.showPage()
                header(name)
            if row_index % 2 == 0:
                canvas.setFillColorRGB(0.93, 0.95, 0.97)
                canvas.rect(28, y-4, width-56, 14, stroke=0, fill=1)
                canvas.setFillColorRGB(0.09, 0.13, 0.19)
            capacity = "—" if row[16] is None else f"{row[19]}/{row[16]}"
            values = [row[0], " / ".join(v for v in row[1:3] if v) or "—", fmt(row[3], "%"),
                      fmt(row[4], "%"), fmt(row[5]), fmt(row[6]), row[7], row[8], row[9], f"{row[10]}/{row[11]}",
                      fmt(row[12]), row[13], capacity]
            for index, (x, value) in enumerate(zip(columns, values)):
                limit = (columns[index + 1] if index < len(columns)-1 else width - 30) - x - 3
                line(value, x, y, max_width=limit)
            y -= 14
        canvas.showPage()
    canvas.save()
    return out.getvalue()
