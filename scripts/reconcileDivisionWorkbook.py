"""Create a reviewable workbook using the academic record as authority.
Never edits either source workbook or writes to Firebase.
"""
from collections import Counter, defaultdict
from difflib import SequenceMatcher
from pathlib import Path
import re
import unicodedata
from openpyxl import load_workbook
from openpyxl.comments import Comment
from openpyxl.styles import Font, PatternFill, Alignment

ROOT = Path(__file__).resolve().parents[1]
MASTER = ROOT / 'src/assets/documents/Pathfinder 2026-27 Record.xlsx'
DIVISIONS = ROOT / 'src/assets/documents/Division and Unit.xlsx'
OUTPUT = ROOT / 'src/assets/documents/Division and Unit - Reconciled.xlsx'


def normalize(value):
    return re.sub(r'\s+', ' ', unicodedata.normalize('NFKC', str(value or '')).strip()).casefold()


def compact(value):
    return re.sub(r'[^\w]', '', normalize(value))


def candidates(name, placement, roster):
    """Exact identity first; punctuation/explicit nickname aliases only next.
    A section from the secondary workbook never decides between two identities.
    """
    matches = [student for student in roster if normalize(student['name']) == normalize(name)]
    method = 'Exact name'
    if not matches:
        matches = [student for student in roster if compact(student['name']) == compact(name)]
        method = 'Name punctuation normalized'
    if not matches:
        matches = [student for student in roster if normalize(re.sub(r'\s*\([^)]*\)\s*', '', student['name'])) == normalize(name)]
        method = 'Explicit nickname in master'
    grade = re.match(r'\s*(\d+)', str(placement or ''))
    if len(matches) > 1 and grade:
        narrowed = [student for student in matches if student['grade'] == grade[1]]
        if narrowed:
            matches = narrowed
            method += ' + grade'
    return matches, method


def label(student):
    return f"{student['name']} · Grade {student['grade']} {student['section']} · #{student['number']} · {student['reference']}"


def style_table(sheet, widths=None):
    sheet.freeze_panes = 'A2'
    sheet.auto_filter.ref = sheet.dimensions
    for cell in sheet[1]:
        cell.font = Font(bold=True, color='FFFFFF')
        cell.fill = PatternFill('solid', fgColor='172554')
    for row in sheet.iter_rows(min_row=2):
        for cell in row:
            cell.alignment = Alignment(vertical='top', wrap_text=True)
    for column in sheet.columns:
        column[0].parent.column_dimensions[column[0].column_letter].width = 23
    if widths:
        for column, width in widths.items():
            sheet.column_dimensions[column].width = width


def main():
    master = load_workbook(MASTER, data_only=True)
    workbook = load_workbook(DIVISIONS)
    roster = []
    for sheet in master:
        heading = re.match(r'GRADE\s*(\d+)\s*(.*)', str(sheet['A4'].value), re.I)
        if not heading:
            raise ValueError(f'Unrecognized master sheet: {sheet.title}')
        for row in range(6, sheet.max_row + 1):
            name_cell = sheet.cell(row, 2) if sheet.cell(row, 2).value else sheet.cell(row, 20)
            if not name_cell.value:
                continue
            roster.append(dict(name=str(name_cell.value).strip(), grade=heading[1], section=heading[2].strip() or f'Grade {heading[1]}', number=sheet.cell(row, 1).value or sheet.cell(row, 19).value, reference=f'{sheet.title}!{name_cell.coordinate}', sheet=sheet, row=row))

    notes = workbook.create_sheet('Read Me', 0)
    notes.append(['Reconciliation rule', 'Policy'])
    for row in [
        ['Authoritative document', MASTER.name],
        ['Secondary document', DIVISIONS.name],
        ['Names, grades, sections, roster numbers', 'Use the academic record. Only unique exact or normalized-name matches are reconciled automatically.'],
        ['Division and unit assignments', 'Taken from the division workbook. Assignments remain proposed until imported into the app.'],
        ['Duplicate names', 'Keep separate identities. Review unresolved matches using master roster numbers.'],
        ['Spelling suggestions', 'Suggestions only. No fuzzy name match is applied automatically.'],
        ['Absence spelling', 'absent, Absent, trailing spaces and the user-confirmed abent are normalized to Absent.'],
        ['Grades and scores', 'Authoritative master values appear in Master Grades. Legacy division points are retained for reference and must not replace existing app grades.'],
        ['Date discrepancy', 'Division workbook: 2026-08-20. Master workbook: 2026-08-28. No date substitution is assumed; master dates remain authoritative for grades.'],
        ['Leader roles', 'Names in unit headings and the Leaders sheet do not establish counselor, captain, or authentication roles. No accounts or permissions are created.'],
        ['Blank values', 'Kept blank. Missing scores are not converted to zero.'],
        ['Output scope', 'Review copy only. Both original files and all live app data remain unchanged.'],
    ]:
        notes.append(row)

    review = workbook.create_sheet('Student Review', 1)
    review.append(['Source', 'Division', 'Unit', 'Original name', 'Original grade / section', 'Status', 'Match basis', 'Master name', 'Master grade', 'Master section', 'Master roster number', 'Master reference', 'Candidates / suggestions'])
    records = []
    assignments = defaultdict(list)
    for sheet in list(workbook):
        if not sheet.title.startswith('Division '):
            continue
        unit = ''
        sheet.cell(2, 8, 'Reconciliation status')
        sheet.cell(2, 9, 'Master roster number')
        sheet.cell(2, 10, 'Master reference')
        for column in range(4, 8):
            sheet.cell(2, column, 'Legacy points (reference)')
            sheet.cell(1, column).comment = Comment('Original division-workbook date. See Master Grades for authoritative meeting dates and scores. Do not overwrite app grades from this column.', 'Reconciliation')
        for row in range(3, sheet.max_row + 1):
            if sheet.cell(row, 1).value:
                unit = str(sheet.cell(row, 1).value).strip()
            name = sheet.cell(row, 2).value
            if not name:
                continue
            placement = sheet.cell(row, 3).value
            matches, method = candidates(name, placement, roster)
            record = dict(sheet=sheet, row=row, name=str(name), placement=placement, matches=matches, method=method, unit=unit)
            records.append(record)
            if len(matches) == 1:
                assignments[matches[0]['reference']].append(record)

    statuses = Counter()
    corrected_placements = 0
    for record in records:
        sheet, row, matches = record['sheet'], record['row'], record['matches']
        chosen = matches[0] if len(matches) == 1 else None
        if chosen and len(assignments[chosen['reference']]) > 1:
            status = 'Review: repeated unit assignment'
            chosen = None
        elif chosen:
            status = 'Reconciled'
        elif matches:
            status = 'Review: ambiguous identity'
        else:
            status = 'Review: spelling / missing match'
        statuses[status] += 1
        suggestions = matches
        if not suggestions:
            grade = re.match(r'\s*(\d+)', str(record['placement'] or ''))
            pool = [student for student in roster if not grade or student['grade'] == grade[1]]
            suggestions = sorted(pool, key=lambda student: SequenceMatcher(None, compact(record['name']), compact(student['name'])).ratio(), reverse=True)[:3]
        if chosen:
            placement = f"{chosen['grade']} {chosen['section']}" if chosen['section'] != f"Grade {chosen['grade']}" else chosen['grade']
            if normalize(record['placement']) != normalize(placement):
                corrected_placements += 1
            for column, value in [(2, chosen['name']), (3, placement), (9, chosen['number']), (10, chosen['reference'])]:
                cell = sheet.cell(row, column)
                cell.value = value
                cell.fill = PatternFill('solid', fgColor='DCFCE7')
            sheet.cell(row, 3).comment = Comment(f"Original placement: {record['placement'] or '(blank)'}. Authoritative source: {chosen['reference']}.", 'Reconciliation')
        sheet.cell(row, 8, status)
        if not chosen:
            for column in [2, 3, 8]:
                sheet.cell(row, column).fill = PatternFill('solid', fgColor='FEF3C7')
        review.append([f'{sheet.title}!B{row}', sheet.title, record['unit'], record['name'], record['placement'], status, record['method'] if matches else 'Suggestions require confirmation', chosen['name'] if chosen else None, chosen['grade'] if chosen else None, chosen['section'] if chosen else None, chosen['number'] if chosen else None, chosen['reference'] if chosen else None, '\n'.join(label(student) for student in suggestions)])

    normalized_absences = 0
    for sheet in workbook:
        if sheet.title.startswith('Division '):
            ranges = [(row, column) for row in range(3, sheet.max_row + 1) for column in range(4, 8)]
        elif sheet.title == 'Leaders':
            ranges = [(row, column) for row in range(3, sheet.max_row + 1) for column in [2, 3]]
        else:
            continue
        for row, column in ranges:
            cell = sheet.cell(row, column)
            if normalize(cell.value) in ['absent', 'abent']:
                if cell.value != 'Absent':
                    normalized_absences += 1
                cell.value = 'Absent'

    # Staff identities are reported separately; their role and score semantics
    # are not inferred from a school nickname or position in the sheet.
    leaders = workbook['Leaders']
    leaders_review = workbook.create_sheet('Leader Review')
    leaders_review.append(['Source', 'Grouping', 'Original name', 'Status', 'Master candidate(s)', 'Role policy'])
    group = 'Staff'
    for row in range(3, leaders.max_row + 1):
        name = leaders.cell(row, 1).value
        if not name:
            continue
        if str(name).startswith('Division '):
            group = name
            continue
        grade = re.search(r'\((\d+)\)', str(name))
        lookup_name = re.sub(r'\s*\(\d+\)', '', str(name))
        matches, method = candidates(lookup_name, grade[1] if grade else '', roster)
        leaders_review.append([f'Leaders!A{row}', group, name, 'Unique candidate; role confirmation needed' if len(matches) == 1 else 'Identity review needed', '\n'.join(label(student) for student in matches), 'Keep original role unspecified; do not create an app account or assign permissions.'])

    grades = workbook.create_sheet('Master Grades')
    dates = [master.worksheets[0].cell(4, column).value.strftime('%Y-%m-%d') for column in [3, 5, 7, 9, 11]]
    grades.append(['Master reference', 'Name', 'School grade', 'Section', 'Roster number', *[label for date in dates for label in [f'{date} attendance (Q1)', f'{date} uniform (Q1)']], 'Induction (Q1)', 'Marching & drill (Q1)', 'Marching exam (Q1)', 'Pledge & Law (Q2)'])
    for student in roster:
        sheet, row = student['sheet'], student['row']
        has_left_roster = bool(sheet.cell(row, 2).value)
        grades.append([student['reference'], student['name'], student['grade'], student['section'], student['number'], *[sheet.cell(row, column).value if has_left_roster else None for column in range(3, 13)], *[sheet.cell(row, column).value if has_left_roster else None for column in [15, 16, 17]], sheet.cell(row, 21).value])

    notes.append(['Result: unit roster entries', len(records)])
    for status, count in statuses.items():
        notes.append([status, count])
    notes.append(['Placement corrections / filled placements', corrected_placements])
    notes.append(['Absence spellings normalized', normalized_absences])
    style_table(notes, {'A': 42, 'B': 110})
    style_table(review, {'D': 23, 'E': 25, 'F': 35, 'M': 90})
    style_table(leaders_review, {'D': 44, 'E': 100, 'F': 85})
    style_table(grades, {'A': 28, 'B': 26})
    for sheet in workbook:
        if sheet.title.startswith('Division '):
            sheet.freeze_panes = 'D3'
            for column in ['B', 'C']:
                sheet.column_dimensions[column].width = 25
            sheet.column_dimensions['H'].width = 39
            sheet.column_dimensions['I'].width = 22
            sheet.column_dimensions['J'].width = 28
    workbook.save(OUTPUT)
    verify = load_workbook(OUTPUT, data_only=False)
    assert verify['Student Review'].max_row == len(records) + 1
    assert verify['Master Grades'].max_row == len(roster) + 1
    for record in records:
        source = record['sheet']
        copied = verify[source.title]
        row = record['row']
        # Numeric scores must never change in a reconciliation copy.
        for column in range(4, 8):
            original = source.cell(row, column).value
            assert copied.cell(row, column).value == original
    print(f'Created: {OUTPUT}')
    print(f'Unit roster entries: {len(records)}; authoritative student records: {len(roster)}')
    print(dict(statuses))
    print(f'Placement corrections/fills: {corrected_placements}; absence spellings normalized: {normalized_absences}')


if __name__ == '__main__':
    main()
