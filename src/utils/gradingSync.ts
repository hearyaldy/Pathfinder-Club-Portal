// One-way sync: Live Attendance scoring -> Student Grades. Keyed off the
// event's own date, so scoring a past-dated event backfills the matching
// historical quarter exactly as if it had been scored live that day.
// A member/unit with no linked gradingStudent (memberId) is silently
// skipped — not every member is on the academic grading roster.
import { collection, doc, getDoc, getDocs, query, setDoc, where } from 'firebase/firestore';
import { db } from '../firebase';
import type { GradingAssessment, GradingMeeting, GradingStudent, Quarter } from '../types/grading';
import { assessmentId, emptyAssessment, meetingId } from './grading';

// The school year starts in August (matches the "YYYY-YY" schoolYear format
// already used elsewhere); each quarter is an even 3-month span from there.
export function schoolYearAndQuarterFor(date: string): { schoolYear: string; quarter: Quarter } {
  const [yearPart, monthPart] = date.split('-');
  const year = Number(yearPart), month = Number(monthPart);
  const startYear = month >= 8 ? year : year - 1;
  const schoolYear = `${startYear}-${String((startYear + 1) % 100).padStart(2, '0')}`;
  const quarter: Quarter = month >= 8 && month <= 10 ? 1 : month >= 11 || month === 1 ? 2 : month >= 2 && month <= 4 ? 3 : 4;
  return { schoolYear, quarter };
}

async function findGradingStudent(orgId: string, clubId: string | undefined, memberId: string | undefined, schoolYear: string): Promise<GradingStudent | undefined> {
  if (!memberId || !clubId) return undefined;
  const snapshot = await getDocs(query(collection(db, 'gradingStudents'),
    where('orgId', '==', orgId), where('clubId', '==', clubId), where('memberId', '==', memberId), where('schoolYear', '==', schoolYear)));
  const found = snapshot.docs[0];
  return found ? ({ ...found.data(), id: found.id } as GradingStudent) : undefined;
}

export async function syncMemberMeeting(
  orgId: string, clubId: string | undefined, memberId: string | undefined, date: string,
  updates: Partial<Pick<GradingMeeting, 'attendance' | 'uniformScore' | 'uniformMax'>>
): Promise<void> {
  const { schoolYear, quarter } = schoolYearAndQuarterFor(date);
  const student = await findGradingStudent(orgId, clubId, memberId, schoolYear);
  if (!student) return;
  const id = meetingId(student.id, quarter, date);
  const ref = doc(db, 'gradingMeetings', id);
  const existing = await getDoc(ref);
  const base: GradingMeeting = existing.exists()
    ? (existing.data() as GradingMeeting)
    : { id, orgId, clubId: student.clubId, studentId: student.id, quarter, date, attendance: '', uniformScore: null, uniformMax: 70 };
  await setDoc(ref, { ...base, ...updates });
}

export async function syncUnitDrillAssessment(
  orgId: string, clubId: string | undefined, memberIds: string[], date: string, drillPercentage: number
): Promise<void> {
  if (!clubId) return;
  const { schoolYear, quarter } = schoolYearAndQuarterFor(date);
  for (const memberId of memberIds) {
    const student = await findGradingStudent(orgId, clubId, memberId, schoolYear);
    if (!student) continue;
    const ref = doc(db, 'gradingAssessments', assessmentId(student.id, quarter));
    const existing = await getDoc(ref);
    const base: GradingAssessment = existing.exists() ? (existing.data() as GradingAssessment) : emptyAssessment(student, quarter);
    await setDoc(ref, { ...base, drillScore: drillPercentage });
  }
}
