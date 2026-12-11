// Run against a local Firestore emulator only; never connects to the live project.
import assert from 'node:assert/strict';
import test from 'node:test';
import { initializeApp, deleteApp } from 'firebase/app';
import { getFirestore, connectFirestoreEmulator, doc, setDoc, updateDoc, getDoc, getDocs, collection, deleteDoc, setLogLevel, writeBatch, query, where, runTransaction } from 'firebase/firestore';

setLogLevel('silent');
const emulatorHost = process.env.FIRESTORE_EMULATOR_HOST;
if (!emulatorHost || !/^127\.0\.0\.1:\d+$/.test(emulatorHost)) {
  throw new Error('Set FIRESTORE_EMULATOR_HOST=127.0.0.1:8088 to run these tests safely.');
}
const projectId = 'demo-pathfinder-approval';
const apps = [];
const prefix = `approval-${Date.now()}`;
function client(uid) {
  const app = initializeApp({ projectId, apiKey: 'emulator-only' }, `${prefix}-${uid ?? 'guest'}`);
  apps.push(app);
  const db = getFirestore(app);
  const [host, port] = emulatorHost.split(':');
  connectFirestoreEmulator(db, host, Number(port), uid ? { mockUserToken: { sub: uid, email: `${uid}@example.com` } } : {});
  return db;
}
async function seed(path, data) {
  const fields = Object.fromEntries(Object.entries(data).map(([key, value]) => [key, { stringValue: value }]));
  const response = await fetch(`http://${emulatorHost}/v1/projects/${projectId}/databases/(default)/documents/${path}`, {
    method: 'PATCH', headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' }, body: JSON.stringify({ fields }),
  });
  assert.equal(response.ok, true, await response.text());
}
const denied = action => assert.rejects(action, error => error.code === 'permission-denied');

test('approval rules enforce club membership, admin assignment, and pending/rejected access', async () => {
  const adminId = `${prefix}-admin`, userId = `${prefix}-user`, otherId = `${prefix}-other`;
  const orgId = `${prefix}-church`, clubId = `${prefix}-club`, foreignClub = `${prefix}-foreign`;
  const admin = client(adminId), user = client(userId), guest = client(), other = client(otherId);
  const profile = { name: 'New leader', email: `${userId}@example.com`, role: 'Parent / Member', orgId, clubId, accountStatus: 'Pending' };
  try {
    await seed(`organizations/${orgId}`, { churchName: 'Test Church' });
    await seed(`clubs/${clubId}`, { orgId, name: 'Test Club' });
    await seed(`clubs/${foreignClub}`, { orgId: 'other-church', name: 'Other Club' });
    // Legacy Super Admin retains access, without an explicit status field.
    await seed(`users/${adminId}`, { name: 'Admin', email: `${adminId}@example.com`, role: 'Super Admin', orgId });
    await denied(() => setDoc(doc(guest, 'users', userId), profile));
    for (const override of [{ role: 'Super Admin' }, { accountStatus: 'Approved' }, { accountStatus: 'Rejected' }, { clubId: foreignClub }, { clubId: 'missing' }, { email: 'spoof@example.com' }, { investedMasterGuide: true }]) {
      await denied(() => setDoc(doc(user, 'users', userId), { ...profile, ...override }));
    }
    await setDoc(doc(user, 'users', userId), profile);
    assert.equal((await getDoc(doc(user, 'users', userId))).data().accountStatus, 'Pending');
    await denied(() => getDoc(doc(other, 'users', userId)));
    await denied(() => getDocs(collection(user, 'users')));
    await denied(() => updateDoc(doc(user, 'users', userId), { role: 'Super Admin', accountStatus: 'Approved' }));
    await denied(() => updateDoc(doc(user, 'users', userId), { clubId: foreignClub }));
    await denied(() => setDoc(doc(user, 'events', `${prefix}-event`), { orgId }));
    await updateDoc(doc(user, 'users', userId), { name: 'Updated name', phone: '123' });
    await updateDoc(doc(admin, 'users', userId), { role: 'Club Secretary', accountStatus: 'Approved' });
    await setDoc(doc(user, 'events', `${prefix}-event`), { orgId });
    await denied(() => updateDoc(doc(user, 'users', userId), { accountStatus: 'Pending' }));
    await denied(() => updateDoc(doc(admin, 'users', userId), { clubId: foreignClub }));
    await updateDoc(doc(admin, 'users', userId), { role: 'Parent / Member' });
    await denied(() => updateDoc(doc(user, 'events', `${prefix}-event`), { orgId, name: 'Blocked member' }));
    await updateDoc(doc(admin, 'users', userId), { role: 'Club Secretary', accountStatus: 'Rejected' });
    await denied(() => updateDoc(doc(user, 'events', `${prefix}-event`), { orgId, name: 'Blocked' }));
    await updateDoc(doc(admin, 'users', userId), { accountStatus: 'Pending' });
    await denied(() => setDoc(doc(user, 'evaluations', `${prefix}-evaluation`), { orgId }));
    await denied(() => updateDoc(doc(admin, 'users', adminId), { role: 'Club Secretary' }));
    await denied(() => deleteDoc(doc(admin, 'users', adminId)));
    await seed(`users/${otherId}`, { ...profile, email: `${otherId}@example.com`, role: 'Super Admin', accountStatus: 'Pending' });
    await denied(() => updateDoc(doc(other, 'users', userId), { accountStatus: 'Approved' }));
    assert.ok((await getDocs(collection(admin, 'users'))).size >= 3);
    // Academic grades are private, scoped to the student's club, and validated.
    const studentId = `${prefix}-student`;
    const student = { id: studentId, orgId, clubId, schoolYear: '2026-27', displayName: 'Student A', rosterNumber: '1', schoolGrade: '4', section: 'Amethyst', memberId: '' };
    const meetingId = `${studentId}_Q1_2026-08-28`;
    const meeting = { id: meetingId, orgId, clubId, studentId, quarter: 1, date: '2026-08-28', attendance: 'Present', uniformScore: 70, uniformMax: 70 };
    const assessmentId = `${studentId}_Q1`;
    const assessment = { id: assessmentId, orgId, clubId, studentId, quarter: 1, inductionScore: 100, drillScore: 94, marchingExamScore: null, pledgeLawScore: null };
    await denied(() => setDoc(doc(user, 'gradingStudents', studentId), student));
    await denied(() => setDoc(doc(other, 'gradingStudents', studentId), student));
    await denied(() => setDoc(doc(guest, 'gradingStudents', studentId), student));
    await updateDoc(doc(admin, 'users', userId), { accountStatus: 'Approved', clubId });
    // Transaction reads of new, missing documents must be allowed for import.
    await runTransaction(user, async transaction => {
      assert.equal((await transaction.get(doc(user, 'gradingStudents', studentId))).exists(), false);
      assert.equal((await transaction.get(doc(user, 'gradingMeetings', meetingId))).exists(), false);
      transaction.set(doc(user, 'gradingStudents', studentId), student);
      transaction.set(doc(user, 'gradingMeetings', meetingId), meeting);
      transaction.set(doc(user, 'gradingAssessments', assessmentId), assessment);
    });
    assert.equal((await getDoc(doc(user, 'gradingMeetings', meetingId))).data().uniformScore, 70);
    await getDocs(query(collection(user, 'gradingStudents'), where('orgId', '==', orgId), where('clubId', '==', clubId)));
    await denied(() => getDocs(collection(user, 'gradingStudents')));
    await denied(() => getDoc(doc(guest, 'gradingStudents', studentId)));
    await denied(() => getDoc(doc(other, 'gradingAssessments', assessmentId)));
    for (const override of [{ uniformScore: 71 }, { uniformScore: -1 }, { uniformMax: 100 }, { quarter: 5 }, { attendance: 'Approved' }, { studentId: 'missing' }, { clubId: foreignClub }, { unexpectedField: true }]) {
      await denied(() => setDoc(doc(user, 'gradingMeetings', meetingId), { ...meeting, ...override }));
    }
    await updateDoc(doc(user, 'gradingMeetings', meetingId), { attendance: 'Absent', uniformScore: null });
    await denied(() => updateDoc(doc(user, 'gradingStudents', studentId), { schoolYear: '2027-28' }));
    await denied(() => updateDoc(doc(user, 'gradingAssessments', assessmentId), { drillScore: 101 }));
    await denied(() => updateDoc(doc(user, 'gradingStudents', studentId), { memberId: 'missing-member' }));
    const anotherClub = `${prefix}-another-club`;
    await seed(`clubs/${anotherClub}`, { orgId, name: 'Second Club' });
    await denied(() => setDoc(doc(user, 'gradingStudents', `${studentId}-other-club`), { ...student, id: `${studentId}-other-club`, clubId: anotherClub }));
    await setDoc(doc(admin, 'gradingStudents', `${studentId}-other-club`), { ...student, id: `${studentId}-other-club`, clubId: anotherClub });
    await denied(() => getDoc(doc(user, 'gradingStudents', `${studentId}-other-club`)));
    await getDoc(doc(admin, 'gradingStudents', `${studentId}-other-club`));
    await denied(() => deleteDoc(doc(user, 'gradingStudents', studentId)));
    await updateDoc(doc(admin, 'users', userId), { accountStatus: 'Rejected' });
    await denied(() => updateDoc(doc(user, 'gradingAssessments', assessmentId), { drillScore: 90 }));
    await denied(() => getDoc(doc(user, 'gradingStudents', studentId)));
    // Public guest features still work.
    await getDocs(collection(guest, 'clubs'));
    await setDoc(doc(guest, 'members', `${prefix}-member`), { orgId, registrationStatus: 'Pending Review' });
    await denied(() => setDoc(doc(guest, 'members', `${prefix}-approved-member`), { orgId, registrationStatus: 'Approved' }));
    await setDoc(doc(guest, 'attendance', `${prefix}-attendance`), { status: 'Present' });
  } finally {
    await Promise.all(apps.map(app => deleteApp(app)));
  }
});
