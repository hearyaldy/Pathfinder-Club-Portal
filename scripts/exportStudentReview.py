"""Export the reconciled workbook's Student Review sheet as JSON.
ExcelJS cannot load this workbook (its cell comments crash exceljs's reader),
so the Node import script consumes this JSON export instead of the .xlsx directly.
"""
import json
import sys
from pathlib import Path
from openpyxl import load_workbook

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / 'src/assets/documents/Division and Unit - Reconciled.xlsx'


def main():
    workbook = load_workbook(SOURCE, data_only=True)
    sheet = workbook['Student Review']
    rows = []
    for row in sheet.iter_rows(min_row=2, values_only=True):
        division = row[1]
        if not division:
            continue
        rows.append(dict(
            division=str(division), unit=str(row[2] or ''), originalName=str(row[3] or ''),
            status=str(row[5] or ''), masterName=str(row[7] or ''),
            masterGrade=str(row[8] or ''), masterSection=str(row[9] or ''), masterReference=str(row[11] or ''),
        ))
    json.dump(rows, sys.stdout)


if __name__ == '__main__':
    main()
