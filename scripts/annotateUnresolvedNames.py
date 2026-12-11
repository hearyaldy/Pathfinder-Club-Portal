"""Add an explicit review note to the unresolved rows in the reconciled workbook.
Does not change any reconciliation result; only adds guidance for a human reviewer.
Never edits the source workbooks or writes to Firebase.
"""
from pathlib import Path
from openpyxl import load_workbook
from openpyxl.comments import Comment
from openpyxl.styles import Font, PatternFill

ROOT = Path(__file__).resolve().parents[1]
TARGET = ROOT / 'src/assets/documents/Division and Unit - Reconciled.xlsx'
NOTE = 'Not imported. Confirm the correct master-roster student (see Candidates / suggestions), then re-run the import.'


def main():
    workbook = load_workbook(TARGET)
    review = workbook['Student Review']
    header_column = review.max_column + 1
    header_cell = review.cell(1, header_column, 'Import note')
    header_cell.font = Font(bold=True, color='FFFFFF')
    header_cell.fill = PatternFill('solid', fgColor='172554')
    review.column_dimensions[header_cell.column_letter].width = 60

    annotated = 0
    for row in range(2, review.max_row + 1):
        status = review.cell(row, 6).value
        if status == 'Reconciled':
            continue
        review.cell(row, header_column, NOTE)
        source = str(review.cell(row, 1).value or '')
        sheet_name, _, coordinate = source.partition('!')
        if sheet_name in workbook.sheetnames and coordinate:
            cell = workbook[sheet_name][coordinate]
            cell.comment = Comment(NOTE, 'Reconciliation')
        annotated += 1

    review.auto_filter.ref = review.dimensions
    workbook.save(TARGET)
    print(f'Annotated {annotated} unresolved rows in {TARGET.name}.')


if __name__ == '__main__':
    main()
