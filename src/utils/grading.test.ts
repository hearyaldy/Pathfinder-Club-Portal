import assert from 'node:assert/strict';
import test from 'node:test';
import ExcelJS from 'exceljs';
import { readGradingWorkbook, writeGradingWorkbook } from './gradingWorkbook.ts';
import { attendancePoints, gradingTotals, nullableScore, validDate, validSchoolYear, validateMeeting, validateAssessment, emptyAssessment, meetingId } from './grading.ts';
import { buildGradingImport } from './gradingImport.ts';
import type { GradingStudent, GradingMeeting } from '../types/grading';

const student: GradingStudent = { id: 'student', orgId: 'org', clubId: 'club', schoolYear: '2026-27', displayName: 'Student A', rosterNumber: '1', schoolGrade: '4', section: 'Amethyst', memberId: '' };
const meeting: GradingMeeting = { id: meetingId('student', 1, '2026-08-28'), orgId: 'org', clubId: 'club', studentId: 'student', quarter: 1, date: '2026-08-28', attendance: 'Present', uniformScore: 70, uniformMax: 70 };
function legacyWorkbook() {
  const workbook = new ExcelJS.Workbook(), sheet = workbook.addWorksheet('4AMETHYST');
  sheet.getCell('A1').value = 'FALCON PATHFINDER CLUB 2026-27'; sheet.getCell('A4').value = 'GRADE 4 AMETHYST';
  sheet.getCell('B5').value = 'NAMES'; sheet.getCell('C5').value = 'attendance';
  for (const [index, column] of [3, 5, 7, 9, 11].entries()) sheet.getCell(4, column).value = new Date(`2026-09-${String(index + 1).padStart(2, '0')}T00:00:00Z`);
  sheet.getCell('B6').value = 'Student A'; sheet.getCell('T6').value = 'Student A'; sheet.getCell('A6').value = 1;
  [3, 5, 7, 9, 11].forEach(column => { sheet.getCell(6, column).value = 10; sheet.getCell(6, column + 1).value = 70; });
  sheet.getCell('H6').value = 80; sheet.getCell('C6').value = 'Absent'; sheet.getCell('D6').value = null;
  sheet.getCell('L6').value = null; sheet.getCell('M6').value = 999; // Stale/manual total must not be imported.
  sheet.getCell('O6').value = 100; sheet.getCell('P6').value = 94; sheet.getCell('Q6').value = 89.3; sheet.getCell('U6').value = 92;
  sheet.getCell('T7').value = 'Orphan name';
  return workbook;
}
test('raw grading keeps blank marks distinct from zeros and attendance separate', () => {
  assert.equal(nullableScore('', 100), null); assert.equal(nullableScore('0', 100), 0); assert.equal(nullableScore('89.3', 100), 89.3);
  assert.equal(attendancePoints(''), null); assert.equal(attendancePoints('Present'), 10); assert.equal(attendancePoints('Absent'), 0);
  assert.deepEqual(gradingTotals([meeting, { ...meeting, attendance: 'Absent', uniformScore: null }]), { attendance: 10, attendanceRecorded: 2, uniform: 70, uniformRecorded: 1 });
  assert.throws(() => nullableScore('101', 100)); assert.throws(() => nullableScore('-1', 100)); assert.throws(() => nullableScore('NaN', 100));
  assert.equal(validDate('2026-02-30'), false); assert.equal(validDate('2028-02-29'), true);
  assert.equal(validSchoolYear('2026-27'), true); assert.equal(validSchoolYear('2026-26'), false);
});
test('grading rejects invalid maxima, quarters, scores, and dates', () => {
  assert.doesNotThrow(() => validateMeeting(meeting));
  for (const patch of [{ uniformScore: 71 }, { uniformScore: NaN }, { uniformMax: 90 }, { date: '2026-02-30' }, { quarter: 5 }]) assert.throws(() => validateMeeting({ ...meeting, ...patch } as GradingMeeting));
  assert.doesNotThrow(() => validateAssessment(emptyAssessment(student, 1)));
  assert.throws(() => validateAssessment({ ...emptyAssessment(student, 1), drillScore: 101 }));
});
test('legacy import reads roster and marks, recalculates totals, and flags incomplete rows', async () => {
  const result = await readGradingWorkbook(await legacyWorkbook().xlsx.writeBuffer());
  assert.equal(result.format, 'legacy'); assert.equal(result.students.length, 2);
  assert.equal(result.students[1].meetings.length, 0);
  assert.equal(result.students[1].displayName, 'Orphan name');
  const item = result.students[0];
  assert.equal(item.schoolGrade, '4'); assert.equal(item.section, 'AMETHYST'); assert.equal(item.meetings.length, 5);
  assert.equal(item.meetings[0].attendance, 'Absent'); assert.equal(item.meetings[0].uniformScore, null);
  assert.equal(item.meetings[2].uniformMax, 80); assert.equal(item.assessments.marchingExamScore, 89.3);
  assert.ok(result.warnings.some(warning => warning.includes('T7'))); assert.ok(result.warnings.some(warning => warning.includes('stored total'))); assert.ok(result.warnings.some(warning => warning.includes('uniform mark missing')));
});
test('Excel round trip preserves quarter, academic year, zeros, blanks, decimals, and per-student uniform maxima', async () => {
  const second = { ...student, id: 'second', displayName: 'Student B' };
  const entries = [meeting, { ...meeting, id: meetingId('second', 1, meeting.date), studentId: 'second', attendance: 'Late' as const, uniformScore: 80, uniformMax: 80 as const }];
  const assessments = [{ ...emptyAssessment(student, 1), inductionScore: 0, drillScore: 89.3 }];
  const result = await readGradingWorkbook(await writeGradingWorkbook([student, second], entries, assessments, '2026-27', 1, 'Club'));
  assert.equal(result.schoolYear, '2026-27'); assert.equal(result.quarter, 1); assert.equal(result.students.length, 2);
  assert.equal(result.students[0].meetings[0].uniformMax, 70); assert.equal(result.students[1].meetings[0].uniformMax, 80);
  assert.equal(result.students[1].meetings[0].attendance, 'Late'); assert.equal(result.students[0].assessments.inductionScore, 0);
  assert.equal(result.students[0].assessments.drillScore, 89.3); assert.equal(result.students[0].assessments.pledgeLawScore, null);
});
test('import refuses invalid scores and ambiguous duplicate identities', async () => {
  const bad = legacyWorkbook(); bad.worksheets[0].getCell('P6').value = 101;
  await assert.rejects(() => bad.xlsx.writeBuffer().then(readGradingWorkbook), /0 to 100/);
  const duplicate = legacyWorkbook(); duplicate.worksheets[0].getCell('B7').value = 'student a'; duplicate.worksheets[0].getCell('A7').value = 1;
  await assert.rejects(() => duplicate.xlsx.writeBuffer().then(readGradingWorkbook), /Duplicate student/);
});


test('import identities keep matching nicknames separate and route pledge marks to the chosen quarter', async () => {
  const imported = (await readGradingWorkbook(await legacyWorkbook().xlsx.writeBuffer())).students[0];
  const scope = { orgId: 'org', clubId: 'club', schoolYear: '2026-27', quarter: 1 as const, pledgeQuarter: 2 as const };
  const first = await buildGradingImport(imported, scope, []);
  const second = await buildGradingImport({ ...imported, rosterNumber: '2' }, scope, []);
  assert.notEqual(first[0].value.id, second[0].value.id);
  const again = await buildGradingImport(imported, scope, []);
  assert.equal(first[0].value.id, again[0].value.id);
  const assessments = first.filter(item => item.collection === 'gradingAssessments').map(item => item.value as import('../types/grading').GradingAssessment);
  assert.equal(assessments.find(item => item.quarter === 1)?.pledgeLawScore, null);
  assert.equal(assessments.find(item => item.quarter === 2)?.pledgeLawScore, 92);
  const sameQuarter = await buildGradingImport(imported, { ...scope, pledgeQuarter: 1 }, []);
  assert.equal(sameQuarter.filter(item => item.collection === 'gradingAssessments').length, 1);
  const enrollment = { ...student, displayName: imported.displayName, schoolGrade: imported.schoolGrade, section: imported.section, rosterNumber: imported.rosterNumber };
  assert.equal((await buildGradingImport(imported, scope, [enrollment]))[0].value.id, enrollment.id);
});
