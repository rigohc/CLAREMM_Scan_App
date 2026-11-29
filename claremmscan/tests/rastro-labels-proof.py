"""Independent round-trip checks using PyMuPDF and openpyxl (test dependencies)."""
import csv
import json
import sys
from pathlib import Path

from fitz import open as open_pdf, Matrix
from openpyxl import load_workbook

directory = Path(sys.argv[1])
dimensions = [(40, 25), (50, 30), (60, 40)]
for index, (width, height) in enumerate(dimensions, start=1):
    with open_pdf(directory / f"formato-{index}.pdf") as document:
        assert len(document) == 1
        page = document[0]
        assert abs(page.rect.width * 25.4 / 72 - width) < 0.01
        assert abs(page.rect.height * 25.4 / 72 - height) < 0.01

with open_pdf(directory / "rastro-etiquetas-prueba.pdf") as document:
    assert len(document) == 4
    assert "CAFÉ" in document[0].get_text()
    assert "000034" in document[0].get_text()
    document[0].get_pixmap(matrix=Matrix(8, 8), alpha=False).save(directory / "rastro-decoder-prueba.png")

workbook = load_workbook(directory / "rastro-recorrido-prueba.xlsx")
sheet = workbook["Recorrido"]
assert sheet.max_row == 5 and sheet.max_column == 18
assert sheet["I2"].value == "000034" and sheet["I2"].data_type == "s"
assert sheet["N2"].value == 499 and sheet["N2"].data_type == "n"
assert sheet["O2"].value == 1 and sheet["Q2"].value == "a/1"
with (directory / "rastro-recorrido-prueba.csv").open(encoding="utf-8-sig", newline="") as stream:
    control = list(csv.reader(stream))
assert len(control) == 5 and control[1][8] == "000034" and control[1][16] == "a/1"
print(json.dumps({"mediaBoxMm": dimensions, "pdfPages": 4, "xlsxRows": 5, "csvRows": 5}))
