import ExcelJS from 'exceljs';
import type { CellValue, Worksheet } from 'exceljs';
import type { GradingImport, ImportStudent, GradingStudent, GradingMeeting, GradingAssessment, GradeAttendance, Quarter } from '../types/grading';
import { ASSESSMENT_FIELDS, ASSESSMENT_LABELS } from '../types/grading';
import { nullableScore, normalizeStudentName, validDate, attendancePoints, gradingTotals } from './grading';

function scalar(value: CellValue): string | number | Date | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string' || typeof value === 'number' || value instanceof Date) return value;
  if (typeof value === 'object' && 'result' in value) return scalar(value.result as CellValue);
  if (typeof value === 'object' && 'richText' in value) return value.richText.map(item => item.text).join('');
  throw new Error('A workbook cell contains an unsupported value or Excel error.');
}
const text = (value: CellValue) => String(scalar(value) ?? '').trim();
function date(value: CellValue): string {
  const raw = scalar(value);
  const result = raw instanceof Date ? raw.toISOString().slice(0, 10) : String(raw ?? '').trim();
  if (!validDate(result)) throw new Error(`Invalid meeting date: ${result || '(blank)'}.`);
  return result;
}
function attendance(value: CellValue): GradeAttendance {
  const raw = text(value).toLowerCase();
  if (!raw) return '';
  if (raw === '10' || raw === 'present') return 'Present';
  if (raw === '0' || raw === 'absent') return 'Absent';
  if (raw === 'late') return 'Late';
  if (raw === 'excused') return 'Excused';
  throw new Error(`Unknown attendance value: ${raw}. Use 10, 0, Present, Late, Absent, or Excused.`);
}
function score(value: CellValue, maximum: number) { return nullableScore(text(value), maximum); }
function legacySheet(sheet: Worksheet, warnings: string[]): ImportStudent[] {
  if (!/names/i.test(text(sheet.getCell('B5').value)) || !/attendance/i.test(text(sheet.getCell('C5').value))) return [];
  const heading = text(sheet.getCell('A4').value);
  const match = /GRADE\s*(\d+)\s*(.*)/i.exec(heading);
  if (!match) throw new Error(`${sheet.name}: grade and section could not be read.`);
  const schoolGrade = match[1], section = match[2].trim() || `Grade ${schoolGrade}`;
  const dates = [3, 5, 7, 9, 11].map(column => date(sheet.getCell(4, column).value));
  if (new Set(dates).size !== dates.length) throw new Error(`${sheet.name}: duplicate meeting dates.`);
  // The original workbook gives the special meeting a uniform maximum of 80.
  const maxima = [4, 6, 8, 10, 12].map(column => {
    let maximum = 70;
    for (let row = 6; row <= sheet.rowCount; row++) if (sheet.getCell(row, 2).value && typeof scalar(sheet.getCell(row, column).value) === 'number' && Number(scalar(sheet.getCell(row, column).value)) > 70) maximum = 80;
    return maximum as 70 | 80;
  });
  const students: ImportStudent[] = [];
  for (let row = 6; row <= Math.min(sheet.rowCount, 5000); row++) {
    const displayName = text(sheet.getCell(row, 2).value);
    const secondName = text(sheet.getCell(row, 20).value);
    if (!displayName) {
      if (secondName) {
        warnings.push(`${sheet.name}!T${row}: name has no first-quarter roster row; included as a student with no meeting marks.`);
        students.push({ displayName: secondName, rosterNumber: text(sheet.getCell(row, 19).value), schoolGrade, section, meetings: [], assessments: { inductionScore: null, drillScore: null, marchingExamScore: null, pledgeLawScore: score(sheet.getCell(row, 21).value, 100) } });
      }
      continue;
    }
    if (secondName && normalizeStudentName(secondName) !== normalizeStudentName(displayName)) warnings.push(`${sheet.name}, row ${row}: the two roster names differ; the left roster name is used.`);
    const meetings = dates.map((meetingDate, index) => {
      const status = attendance(sheet.getCell(row, 3 + index * 2).value);
      const uniformScore = score(sheet.getCell(row, 4 + index * 2).value, maxima[index]);
      if ((status === 'Present' || status === 'Late') && uniformScore === null) warnings.push(`${sheet.name}, row ${row}: uniform mark missing on ${meetingDate}; kept blank.`);
      return { date: meetingDate, attendance: status, uniformScore, uniformMax: maxima[index] };
    });
    const assessments = { inductionScore: score(sheet.getCell(row, 15).value, 100), drillScore: score(sheet.getCell(row, 16).value, 100), marchingExamScore: score(sheet.getCell(row, 17).value, 100), pledgeLawScore: score(sheet.getCell(row, 21).value, 100) };
    if (assessments.marchingExamScore === null) warnings.push(`${sheet.name}!Q${row}: marching exam is blank.`);
    const sums = gradingTotals(meetings as GradingMeeting[]);
    for (const [column, expected] of [[13, sums.attendance], [14, sums.uniform]] as const) {
      const total = scalar(sheet.getCell(row, column).value);
      if (typeof total === 'number' && Math.abs(total - expected) > 0.001) warnings.push(`${sheet.name}, row ${row}: stored total differs from meeting marks; totals will be recalculated.`);
    }
    students.push({ displayName, rosterNumber: text(sheet.getCell(row, 1).value), schoolGrade, section, meetings, assessments });
  }
  return students;
}
function exportedSheet(sheet: Worksheet): ImportStudent[] {
  const students: ImportStudent[] = [];
  const dateColumns: { column: number; date: string; uniformMax: 70 | 80 }[] = [];
  let column = 5;
  while (/^\d{4}-\d{2}-\d{2} attendance$/.test(text(sheet.getCell(5, column).value))) {
    const meetingDate = text(sheet.getCell(5, column).value).slice(0, 10);
    if (!validDate(meetingDate)) throw new Error(`${sheet.name}: invalid meeting date.`);
    dateColumns.push({ column, date: meetingDate, uniformMax: 70 }); column += 3;
  }
  for (let row = 6; row <= Math.min(sheet.rowCount, 5000); row++) {
    const displayName = text(sheet.getCell(row, 2).value); if (!displayName) continue;
    const assessments = Object.fromEntries(ASSESSMENT_FIELDS.map((field, index) => [field, score(sheet.getCell(row, column + 2 + index).value, 100)])) as ImportStudent['assessments'];
    students.push({ displayName, rosterNumber: text(sheet.getCell(row, column + 6).value), schoolGrade: text(sheet.getCell(row, 3).value), section: text(sheet.getCell(row, 4).value),
      meetings: dateColumns.map(item => {
        const maximum = Number(text(sheet.getCell(row, item.column + 2).value));
        if (![70, 80].includes(maximum)) throw new Error(`${sheet.name}, row ${row}: invalid uniform maximum.`);
        return { date: item.date, attendance: attendance(sheet.getCell(row, item.column).value), uniformScore: score(sheet.getCell(row, item.column + 1).value, maximum), uniformMax: maximum as 70 | 80 };
      }), assessments });
  }
  return students;
}
export async function readGradingWorkbook(buffer: ArrayBuffer): Promise<GradingImport> {
  if (buffer.byteLength > 10 * 1024 * 1024) throw new Error('Choose an Excel workbook smaller than 10 MB.');
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);
  if (workbook.worksheets.length > 30) throw new Error('The workbook may contain at most 30 sheets.');
  const warnings: string[] = [], students: ImportStudent[] = [];
  const format = text(workbook.worksheets[0]?.getCell('A1').value) === 'Pathfinder Gradebook' ? 'gradebook' : 'legacy';
  for (const sheet of workbook.worksheets) {
    if (sheet.rowCount > 5000 || sheet.columnCount > 150) throw new Error(`${sheet.name}: sheet exceeds the supported size.`);
    const rows = format === 'legacy' ? legacySheet(sheet, warnings) : exportedSheet(sheet);
    if (!rows.length) warnings.push(`${sheet.name}: no recognized student rows.`);
    students.push(...rows);
  }
  if (!students.length) throw new Error('No gradebook records found. Use the supplied Falcon workbook layout or an export from Student Grades.');
  if (students.length > 1000) throw new Error('Import at most 1,000 students at a time.');
  const identities = new Set<string>();
  for (const student of students) {
    const key = `${student.schoolGrade}|${student.section}|${normalizeStudentName(student.displayName)}|${student.rosterNumber}`;
    if (identities.has(key)) throw new Error(`Duplicate student in grade ${student.schoolGrade}, section ${student.section}: ${student.displayName}. Give these rows distinct roster numbers before importing.`);
    identities.add(key);
  }
  const first = workbook.worksheets[0];
  if (format === 'legacy') warnings.push('Legacy uniform maxima are inferred per meeting from recorded marks (70 or 80). Review these after import. Blank marks remain unrecorded.');
  return { students, warnings, format, schoolYear: format === 'gradebook' ? text(first.getCell('B2').value) : undefined, quarter: format === 'gradebook' ? Number(first.getCell('E2').value) as Quarter : undefined };
}
export async function writeGradingWorkbook(students: GradingStudent[], meetings: GradingMeeting[], assessments: GradingAssessment[], schoolYear: string, quarter: Quarter, clubName: string): Promise<ArrayBuffer> {
  const workbook = new ExcelJS.Workbook();
  const groups = new Map<string, GradingStudent[]>();
  for (const student of students) { const key = `${student.schoolGrade} ${student.section}`; groups.set(key, [...groups.get(key) ?? [], student]); }
  if (!groups.size) groups.set('Students', []);
  let sheetIndex = 0;
  for (const [label, roster] of groups) {
    const sheet = workbook.addWorksheet(`${++sheetIndex} ${label}`.replace(/[\\/*?:\[\]]/g, '').slice(0, 31));
    sheet.getCell('A1').value = 'Pathfinder Gradebook';
    sheet.getCell('A2').value = 'School year'; sheet.getCell('B2').value = schoolYear;
    sheet.getCell('D2').value = 'Quarter'; sheet.getCell('E2').value = quarter;
    sheet.getCell('A3').value = clubName;
    const ids = new Set(roster.map(student => student.id));
    const scoped = meetings.filter(meeting => ids.has(meeting.studentId) && meeting.quarter === quarter);
    const dates = [...new Set(scoped.map(meeting => meeting.date))].sort();
    const headers = ['No.', 'Name', 'Grade', 'Section', ...dates.flatMap(date => [`${date} attendance`, `${date} uniform`, `${date} uniform maximum`]), 'Attendance total', 'Uniform total', ...ASSESSMENT_FIELDS.map(field => ASSESSMENT_LABELS[field]), 'Roster number'];
    sheet.getRow(5).values = headers;
    roster.forEach((student, index) => {
      const own = scoped.filter(meeting => meeting.studentId === student.id), totals = gradingTotals(own);
      const assessment = assessments.find(item => item.studentId === student.id && item.quarter === quarter);
      sheet.getRow(index + 6).values = [index + 1, student.displayName, student.schoolGrade, student.section, ...dates.flatMap(date => {
        const meeting = own.find(item => item.date === date);
        return [meeting?.attendance || null, meeting?.uniformScore ?? null, meeting?.uniformMax ?? scoped.find(item => item.date === date)?.uniformMax ?? 70];
      }), totals.attendanceRecorded ? totals.attendance : null, totals.uniformRecorded ? totals.uniform : null, ...ASSESSMENT_FIELDS.map(field => assessment?.[field] ?? null), student.rosterNumber];
    });
    sheet.views = [{ state: 'frozen', xSplit: 4, ySplit: 5 }];
    sheet.getRow(5).font = { bold: true, color: { argb: 'FFFFFFFF' } };
    sheet.getRow(5).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF172554' } };
    sheet.columns.forEach((column, index) => { column.width = index === 1 ? 26 : 20; });
    sheet.autoFilter = { from: { row: 5, column: 1 }, to: { row: roster.length + 5, column: headers.length } };
    sheet.pageSetup = { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 };
  }
  return await workbook.xlsx.writeBuffer();
}
