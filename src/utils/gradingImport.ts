import type { GradingStudent, ImportStudent, Quarter } from '../types/grading';
import { emptyAssessment, meetingId, normalizeStudentName, validateAssessment, validateMeeting, validateStudent } from './grading';

export async function buildGradingImport(imported: ImportStudent, scope: { orgId: string; clubId: string; schoolYear: string; quarter: Quarter; pledgeQuarter: Quarter }, existing: GradingStudent[]) {
  const identity = `${scope.orgId}|${scope.clubId}|${scope.schoolYear}|${imported.schoolGrade}|${normalizeStudentName(imported.section)}|${normalizeStudentName(imported.displayName)}|${imported.rosterNumber}`;
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(identity));
  const stableId = `import_${Array.from(new Uint8Array(digest)).map(byte => byte.toString(16).padStart(2, '0')).join('')}`;
  const matches = existing.filter(student => student.orgId === scope.orgId && student.clubId === scope.clubId && student.schoolYear === scope.schoolYear && student.schoolGrade === imported.schoolGrade && normalizeStudentName(student.section) === normalizeStudentName(imported.section) && normalizeStudentName(student.displayName) === normalizeStudentName(imported.displayName) && student.rosterNumber === imported.rosterNumber);
  if (matches.length > 1) throw new Error(`More than one existing student matches roster ${imported.rosterNumber}; resolve the duplicate before importing.`);
  const student: GradingStudent = matches[0] ?? { id: stableId, orgId: scope.orgId, clubId: scope.clubId, schoolYear: scope.schoolYear, displayName: imported.displayName, rosterNumber: imported.rosterNumber, schoolGrade: imported.schoolGrade, section: imported.section, memberId: '' };
  validateStudent(student);
  const entries = imported.meetings.map(meeting => ({ ...meeting, id: meetingId(student.id, scope.quarter, meeting.date), orgId: scope.orgId, clubId: scope.clubId, studentId: student.id, quarter: scope.quarter }));
  entries.forEach(validateMeeting);
  const assessment = { ...emptyAssessment(student, scope.quarter), ...imported.assessments, pledgeLawScore: scope.quarter === scope.pledgeQuarter ? imported.assessments.pledgeLawScore : null };
  const secondary = scope.quarter !== scope.pledgeQuarter && imported.assessments.pledgeLawScore !== null ? { ...emptyAssessment(student, scope.pledgeQuarter), pledgeLawScore: imported.assessments.pledgeLawScore } : null;
  validateAssessment(assessment); if (secondary) validateAssessment(secondary);
  return [{ collection: 'gradingStudents', value: student }, ...entries.map(value => ({ collection: 'gradingMeetings', value })), { collection: 'gradingAssessments', value: assessment }, ...(secondary ? [{ collection: 'gradingAssessments', value: secondary }] : [])];
}
