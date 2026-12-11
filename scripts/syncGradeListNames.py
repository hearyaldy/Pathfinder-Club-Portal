"""Match student names between the two source workbooks and produce a
standalone name-sync report. Reads only; never edits either source file.

Sources:
  - Pathfinder 2026-27 Record.xlsx  (authoritative grade list / roster)
  - Division and Unit.xlsx          (division & unit placement list)

Output:
  - Name Sync - Grade List and Division Unit.xlsx
"""
from collections import Counter, defaultdict
from difflib import SequenceMatcher
from pathlib import Path
import re
import unicodedata
from openpyxl import Workbook, load_workbook
from openpyxl.styles import Font, PatternFill, Alignment

ROOT = Path(__file__).resolve().parents[1]
MASTER = ROOT / 'src/assets/documents/Pathfinder 2026-27 Record.xlsx'
DIVISIONS = ROOT / 'src/assets/documents/Division and Unit.xlsx'
OUTPUT = ROOT / 'src/assets/documents/Name Sync - Grade List and Division Unit.xlsx'

FUZZY_THRESHOLD = 0.72


def normalize(value):
    return re.sub(r'\s+', ' ', unicodedata.normalize('NFKC', str(value or '')).strip()).casefold()


def compact(value):
    return re.sub(r'[^\w]', '', normalize(value))


def candidates(name, placement, roster):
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
    return f"{student['name']} - Grade {student['grade']} {student['section']} #{student['number']} ({student['reference']})"


def style_table(sheet, widths=None):
    sheet.freeze_panes = 'A2'
    sheet.auto_filter.ref = sheet.dimensions
    for cell in sheet[1]:
        cell.font = Font(name='Arial', bold=True, color='FFFFFF')
        cell.fill = PatternFill('solid', fgColor='172554')
    for row in sheet.iter_rows(min_row=2):
        for cell in row:
            cell.font = Font(name='Arial', size=10)
            cell.alignment = Alignment(vertical='top', wrap_text=True)
    for column in sheet.columns:
        column[0].parent.column_dimensions[column[0].column_letter].width = 22
    if widths:
        for column, width in widths.items():
            sheet.column_dimensions[column].width = width


def main():
    master = load_workbook(MASTER, data_only=True)
    divisions = load_workbook(DIVISIONS, data_only=True)

    roster = []
    for sheet in master:
        heading = re.match(r'GRADE\s*(\d+)\s*(.*)', str(sheet['A4'].value), re.I)
        if not heading:
            raise ValueError(f'Unrecognized master sheet: {sheet.title}')
        for row in range(6, sheet.max_row + 1):
            name_cell = sheet.cell(row, 2) if sheet.cell(row, 2).value else sheet.cell(row, 20)
            if not name_cell.value:
                continue
            roster.append(dict(name=str(name_cell.value).strip(), grade=heading[1], section=heading[2].strip() or f'Grade {heading[1]}', number=sheet.cell(row, 1).value or sheet.cell(row, 19).value, reference=f'{sheet.title}!{name_cell.coordinate}', claimed_by=None))

    records = []
    assignments = defaultdict(list)
    for sheet in divisions:
        if not sheet.title.startswith('Division '):
            continue
        unit = ''
        for row in range(3, sheet.max_row + 1):
            if sheet.cell(row, 1).value:
                unit = str(sheet.cell(row, 1).value).strip()
            name = sheet.cell(row, 2).value
            if not name:
                continue
            placement = sheet.cell(row, 3).value
            matches, method = candidates(name, placement, roster)
            record = dict(division=sheet.title, unit=unit, name=str(name), placement=placement, matches=matches, method=method)
            records.append(record)
            if len(matches) == 1:
                assignments[matches[0]['reference']].append(record)

    # First pass: accept unique, unambiguous matches and mark the roster entry claimed.
    for record in records:
        matches = record['matches']
        chosen = matches[0] if len(matches) == 1 and len(assignments[matches[0]['reference']]) == 1 else None
        record['chosen'] = chosen
        record['status'] = 'Review: repeated unit assignment' if matches and len(matches) == 1 and len(assignments[matches[0]['reference']]) > 1 else None
        if chosen:
            record['status'] = 'Matched'
            chosen['claimed_by'] = record

    # Second pass: fuzzy-match remaining rows against unclaimed roster entries,
    # narrowed to the same grade when the division sheet states one.
    for record in records:
        if record['chosen']:
            continue
        if record['status']:
            continue
        grade = re.match(r'\s*(\d+)', str(record['placement'] or ''))
        pool = [student for student in roster if student['claimed_by'] is None and (not grade or student['grade'] == grade[1])]
        ranked = sorted(pool, key=lambda student: SequenceMatcher(None, compact(record['name']), compact(student['name'])).ratio(), reverse=True)
        best = ranked[0] if ranked else None
        best_ratio = SequenceMatcher(None, compact(record['name']), compact(best['name'])).ratio() if best else 0
        if best and best_ratio >= FUZZY_THRESHOLD:
            record['chosen'] = best
            record['status'] = 'Suggested match (spelling) - confirm'
            record['method'] = f'Fuzzy name similarity {best_ratio:.0%}'
            best['claimed_by'] = record
        else:
            record['status'] = 'Review: ambiguous identity' if record['matches'] else 'Review: no name match'
            record['suggestions'] = ranked[:3]

    # Third pass: elimination. Where a grade/section bucket has exactly one
    # still-unresolved division row and exactly one still-unclaimed roster
    # entry, pair them even though the names do not textually resemble each
    # other (this is how most nickname-vs-formal-name cases get resolved).
    unresolved = [r for r in records if r['status'] != 'Matched' and r['status'] != 'Suggested match (spelling) - confirm']
    by_bucket = defaultdict(list)
    for record in unresolved:
        grade = re.match(r'\s*(\d+)', str(record['placement'] or ''))
        key = grade[1] if grade else '?'
        by_bucket[key].append(record)
    unclaimed_by_grade = defaultdict(list)
    for student in roster:
        if student['claimed_by'] is None:
            unclaimed_by_grade[student['grade']].append(student)

    for grade, bucket_records in by_bucket.items():
        pool = unclaimed_by_grade.get(grade, [])
        if grade != '?' and len(bucket_records) == 1 and len(pool) == 1:
            record = bucket_records[0]
            student = pool[0]
            record['chosen'] = student
            record['status'] = 'Suggested match (elimination - only one unclaimed) - confirm'
            record['method'] = 'Only remaining unclaimed roster entry in this grade'
            student['claimed_by'] = record

    statuses = Counter(record['status'] for record in records)

    workbook = Workbook()
    notes = workbook.active
    notes.title = 'Read Me'
    notes.append(['Name sync rule', 'Policy'])
    for row in [
        ['Grade list (authoritative)', MASTER.name],
        ['Division & unit list', DIVISIONS.name],
        ['Matching order', '1) Exact name  2) Punctuation-normalized name  3) Explicit nickname written in the grade list  4) Spelling-similarity suggestion (>= 72% match)  5) Elimination (only one name left unclaimed in that grade)'],
        ['Confirm before use', 'Every row below "Matched" is a suggestion only. Nothing was written back to either source file or to the app database.'],
        ['Duplicate claims', 'If two division/unit rows pointed at the same grade-list student, both are flagged "Review: repeated unit assignment" instead of guessed.'],
        ['Output scope', 'This file is a new, separate report. Both source workbooks are unchanged.'],
    ]:
        notes.append(row)
    notes.append([])
    notes.append(['Result', 'Count'])
    for status, count in statuses.items():
        notes.append([status, count])
    notes.append(['Total division/unit rows', len(records)])
    notes.append(['Total grade-list students', len(roster)])
    notes.append(['Grade-list students with no division/unit match', len([s for s in roster if s['claimed_by'] is None])])

    sync = workbook.create_sheet('Name Sync')
    sync.append(['Division', 'Unit', 'Name (Division & Unit list)', 'Grade/section (Division & Unit list)', 'Status', 'Match basis', 'Name (Grade list)', 'Grade', 'Section', 'Roster #', 'Grade list reference', 'Other candidates (unresolved only)'])
    for record in records:
        chosen = record['chosen']
        sync.append([
            record['division'], record['unit'], record['name'], record['placement'], record['status'],
            record.get('method', record['method'] if isinstance(record.get('method'), str) else ''),
            chosen['name'] if chosen else None,
            chosen['grade'] if chosen else None,
            chosen['section'] if chosen else None,
            chosen['number'] if chosen else None,
            chosen['reference'] if chosen else None,
            '\n'.join(label(s) for s in record.get('suggestions', [])) if not chosen else '',
        ])

    unclaimed = workbook.create_sheet('Unclaimed in Grade List')
    unclaimed.append(['Name (Grade list)', 'Grade', 'Section', 'Roster #', 'Grade list reference', 'Note'])
    for student in roster:
        if student['claimed_by'] is None:
            unclaimed.append([student['name'], student['grade'], student['section'], student['number'], student['reference'], 'No division/unit row was matched to this grade-list student.'])

    style_table(notes, {'A': 46, 'B': 95})
    style_table(sync, {'C': 24, 'D': 22, 'E': 34, 'F': 30, 'G': 24, 'L': 70})
    style_table(unclaimed, {'A': 24, 'F': 55})

    workbook.save(OUTPUT)
    print(f'Created: {OUTPUT}')
    print(f'Division/unit rows: {len(records)}; grade-list students: {len(roster)}')
    print(dict(statuses))
    print(f'Grade-list students with no division/unit match: {len([s for s in roster if s["claimed_by"] is None])}')


if __name__ == '__main__':
    main()
