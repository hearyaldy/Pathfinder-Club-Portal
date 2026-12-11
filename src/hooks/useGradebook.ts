import { useEffect, useState } from 'react';
import { collection, doc, onSnapshot, query, where, runTransaction, writeBatch, getDoc } from 'firebase/firestore';
import { db } from '../firebase';
import { useClub } from '../context/ClubContext';
import type { GradingStudent, GradingMeeting, GradingAssessment, GradingImport, Quarter } from '../types/grading';
import { buildGradingImport } from '../utils/gradingImport';
import { validateStudent, validateMeeting, validateAssessment, meetingId, emptyAssessment, normalizeStudentName } from '../utils/grading';

export function useGradebook(clubId: string) {
  const { currentUser, currentOrgId, allClubs } = useClub();
  const [students, setStudents] = useState<GradingStudent[]>([]);
  const [meetings, setMeetings] = useState<GradingMeeting[]>([]);
  const [assessments, setAssessments] = useState<GradingAssessment[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const global = !!currentUser && ['Super Admin', 'Mission Youth Director', 'District Coordinator'].includes(currentUser.role);
  const canManage = !!currentUser && currentUser.role !== 'Parent / Member' && (global || (currentUser.orgId === currentOrgId && (!currentUser.clubId || currentUser.clubId === clubId))) && allClubs.some(club => club.id === clubId && club.orgId === currentOrgId);
  useEffect(() => {
    setStudents([]); setMeetings([]); setAssessments([]); setError(''); setLoading(canManage);
    if (!canManage) return;
    const loaded = new Set<string>();
    let cancelled = false;
    const subscribe = <T,>(name: string, setter: (values: T[]) => void) => onSnapshot(query(collection(db, name), where('orgId', '==', currentOrgId), where('clubId', '==', clubId)), snapshot => {
      if (cancelled) return;
      setter(snapshot.docs.map(item => ({ ...item.data(), id: item.id } as T)));
      loaded.add(name); if (loaded.size === 3) setLoading(false);
    }, () => { if (!cancelled) { setError('Student grades could not be loaded. Check your connection and grading permissions.'); setLoading(false); } });
    const subscriptions = [subscribe<GradingStudent>('gradingStudents', setStudents), subscribe<GradingMeeting>('gradingMeetings', setMeetings), subscribe<GradingAssessment>('gradingAssessments', setAssessments)];
    return () => { cancelled = true; subscriptions.forEach(unsubscribe => unsubscribe()); };
  }, [currentOrgId, clubId, currentUser?.id, currentUser?.role, currentUser?.clubId, canManage]);

  const assertPermission = () => { if (!canManage) throw new Error('You do not have permission to manage grades for this club.'); };
  async function saveStudent(student: GradingStudent, entries: GradingMeeting[], assessment: GradingAssessment) {
    assertPermission(); validateStudent(student); validateAssessment(assessment);
    if (student.orgId !== currentOrgId || student.clubId !== clubId) throw new Error('The student belongs to another club.');
    for (const meeting of entries) {
      validateMeeting(meeting);
      if (meeting.studentId !== student.id || meeting.orgId !== student.orgId || meeting.clubId !== student.clubId) throw new Error('Invalid meeting assignment.');
    }
    const batch = writeBatch(db);
    batch.set(doc(db, 'gradingStudents', student.id), student);
    for (const meeting of entries) batch.set(doc(db, 'gradingMeetings', meeting.id), meeting);
    batch.set(doc(db, 'gradingAssessments', assessment.id), assessment);
    await batch.commit();
  }
  async function importWorkbook(data: GradingImport, schoolYear: string, quarter: Quarter, pledgeQuarter: Quarter, progress: (done: number) => void) {
    assertPermission(); let created = 0, preserved = 0;
    for (const [index, imported] of data.students.entries()) {
      const writes = await buildGradingImport(imported, { orgId: currentOrgId, clubId, schoolYear, quarter, pledgeQuarter }, students);
      const counts = await runTransaction(db, async transaction => {
        const refs = writes.map(item => doc(db, item.collection, item.value.id));
        const snapshots = await Promise.all(refs.map(ref => transaction.get(ref)));
        let added = 0, skipped = 0;
        for (let i = 0; i < writes.length; i++) {
          if (snapshots[i].exists()) skipped++;
          else { transaction.set(refs[i], writes[i].value); added++; }
        }
        return { added, skipped };
      });
      created += counts.added; preserved += counts.skipped; progress(index + 1);
    }
    return { created, preserved };
  }
  return { students, meetings, assessments, loading, error, canManage, saveStudent, importWorkbook };
}
