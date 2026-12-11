import type { GradingStudent, GradingMeeting, GradingAssessment, Quarter } from '../types/grading';
import { ASSESSMENT_FIELDS } from '../types/grading';
export const normalizeStudentName = (value: string) => value.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
// Dice's coefficient over character bigrams — a nickname/spelling-variant
// aware similarity, used only to suggest a registered-member link (never to
// apply one without a person confirming it).
export function nameSimilarity(a: string, b: string): number {
  const bigrams = (value: string) => {
    const chars = normalizeStudentName(value).replace(/[^a-z0-9]/g, '');
    const grams: string[] = [];
    for (let i = 0; i < chars.length - 1; i++) grams.push(chars.slice(i, i + 2));
    return grams;
  };
  const left = bigrams(a), right = bigrams(b);
  if (left.length === 0 || right.length === 0) return left.length === right.length ? 1 : 0;
  const remaining = new Map<string, number>();
  right.forEach(gram => remaining.set(gram, (remaining.get(gram) ?? 0) + 1));
  let matches = 0;
  left.forEach(gram => {
    const count = remaining.get(gram) ?? 0;
    if (count > 0) { matches++; remaining.set(gram, count - 1); }
  });
  return (2 * matches) / (left.length + right.length);
}
export function validSchoolYear(value: string): boolean {
  const match = /^(\d{4})-(\d{2})$/.exec(value);
  return !!match && Number(match[2]) === (Number(match[1]) + 1) % 100;
}
export function validDate(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
}
export function nullableScore(value: string, maximum: number): number | null {
  if (!value.trim()) return null;
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0 || number > maximum) throw new Error(`Enter a score from 0 to ${maximum}, or leave it blank.`);
  return number;
}
export function attendancePoints(status: GradingMeeting['attendance']): number | null {
  return status === '' ? null : status === 'Present' || status === 'Late' ? 10 : 0;
}
export function gradingTotals(meetings: GradingMeeting[]) {
  return {
    attendance: meetings.reduce((sum, meeting) => sum + (attendancePoints(meeting.attendance) ?? 0), 0),
    attendanceRecorded: meetings.filter(meeting => meeting.attendance !== '').length,
    uniform: meetings.reduce((sum, meeting) => sum + (meeting.uniformScore ?? 0), 0),
    uniformRecorded: meetings.filter(meeting => meeting.uniformScore !== null).length,
  };
}
export const meetingId = (studentId: string, quarter: Quarter, date: string) => `${studentId}_Q${quarter}_${date}`;
export const assessmentId = (studentId: string, quarter: Quarter) => `${studentId}_Q${quarter}`;
export function emptyAssessment(student: GradingStudent, quarter: Quarter): GradingAssessment {
  return { id: assessmentId(student.id, quarter), orgId: student.orgId, clubId: student.clubId, studentId: student.id, quarter, inductionScore: null, drillScore: null, marchingExamScore: null, pledgeLawScore: null };
}
export function validateStudent(student: GradingStudent) {
  if (!student.displayName.trim() || !student.schoolGrade.trim() || !student.section.trim() || !validSchoolYear(student.schoolYear)) throw new Error('Enter a student name, grade, section, and school year such as 2026-27.');
  if ([student.displayName, student.schoolGrade, student.section, student.rosterNumber].some(value => value.length > 120)) throw new Error('Student details must be 120 characters or fewer.');
}
export function validateMeeting(meeting: GradingMeeting) {
  if (!validDate(meeting.date) || ![1, 2, 3, 4].includes(meeting.quarter) || !['', 'Present', 'Late', 'Absent', 'Excused'].includes(meeting.attendance) || ![70, 80].includes(meeting.uniformMax)) throw new Error('Choose a valid meeting date, quarter, attendance status, and uniform maximum.');
  if (meeting.uniformScore !== null && (typeof meeting.uniformScore !== 'number' || !Number.isFinite(meeting.uniformScore) || meeting.uniformScore < 0 || meeting.uniformScore > meeting.uniformMax)) throw new Error(`Uniform score must be from 0 to ${meeting.uniformMax}, or blank.`);
}
export function validateAssessment(assessment: GradingAssessment) {
  if (![1, 2, 3, 4].includes(assessment.quarter)) throw new Error('Choose a quarter from 1 to 4.');
  for (const key of ASSESSMENT_FIELDS) {
    const value = assessment[key];
    if (value !== null && (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 100)) throw new Error('Assessment scores must be from 0 to 100, or blank.');
  }
}
