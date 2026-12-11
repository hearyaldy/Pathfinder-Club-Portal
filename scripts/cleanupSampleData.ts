// Removes only known seed records and records linked exclusively to them.
// Dry run by default. Run with --apply to back up and delete matched samples.
import { readFileSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { initializeApp, cert } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, DocumentSnapshot } from 'firebase-admin/firestore';
import * as seed from '../src/data/seedData';

const projectId = 'pathfinder-portal';
const key = JSON.parse(readFileSync('serviceAccountKey.json', 'utf8'));
if (key.project_id !== projectId) throw new Error('Unexpected Firebase project; cleanup stopped.');
initializeApp({ credential: cert(key) });
const db = getFirestore();
const auth = getAuth();
const apply = process.argv.includes('--apply');
const seeds: Record<string, { id: string }[]> = {
  organizations: seed.INITIAL_ORGANIZATIONS, clubs: seed.INITIAL_CLUBS,
  divisions: seed.INITIAL_DIVISIONS, units: seed.INITIAL_UNITS,
  members: seed.INITIAL_MEMBERS, events: seed.INITIAL_EVENTS,
  attendance: seed.INITIAL_ATTENDANCE.map(item => ({ ...item, id: `${item.eventId}_${item.memberId}` })),
};
// Identity fields must still match, even when a demo's fees or score were edited.
const identity: Record<string, string[]> = {
  organizations: ['churchName', 'location'], clubs: ['orgId', 'name'],
  divisions: ['orgId', 'clubId', 'name'], units: ['orgId', 'clubId', 'name'],
  members: ['orgId', 'firstName', 'lastName', 'registrationNumber'],
  events: ['orgId', 'title', 'date'], attendance: ['orgId', 'memberId', 'eventId'],
};
const referenceCollections: Record<string, string> = { orgId: 'organizations', clubId: 'clubs', divisionId: 'divisions', unitId: 'units', memberId: 'members', eventId: 'events' };
const snapshots = await Promise.all((await db.listCollections()).map(col => col.get()));
const records = snapshots.flatMap(snap => snap.docs);
const deletions = new Map<string, DocumentSnapshot>();
for (const record of records) {
  const col = record.ref.parent.id;
  const original = seeds[col]?.find(item => item.id === record.id) as ({ id: string } & Record<string, unknown>) | undefined;
  if (!original) continue;
  if (!identity[col].every(field => isDeepStrictEqual(record.get(field), original[field]))) {
    throw new Error(`Seed identity changed at ${record.ref.path}; review required.`);
  }
  deletions.set(record.ref.path, record);
}
const authCandidates: { uid: string; email: string }[] = [];
for (const record of records.filter(item => item.ref.parent.id === 'users')) {
  const original = seed.INITIAL_STAFF_USERS.find(user => user.email === record.get('email'));
  if (!original) continue;
  if (record.get('role') === 'Super Admin' || record.get('name') !== original.name || record.get('role') !== original.role) {
    throw new Error(`Seed user was repurposed at ${record.ref.path}; review required.`);
  }
  try {
    const user = await auth.getUser(record.id);
    if (user.email !== original.email || user.providerData.some(provider => provider.providerId !== 'password')) throw new Error(`Seed login identity changed at ${record.id}`);
    authCandidates.push({ uid: user.uid, email: original.email });
  } catch (error) {
    if ((error as { code?: string }).code !== 'auth/user-not-found') throw error;
  }
  deletions.set(record.ref.path, record);
}
// Remove dependent activity only when its member/event/unit is a known sample.
for (const record of records) {
  if (!['attendance', 'evaluations', 'unitDrillScores', 'memberHonors'].includes(record.ref.parent.id)) continue;
  const refs = ['memberId', 'eventId', 'unitId'].filter(field => record.get(field)).map(field => `${referenceCollections[field]}/${record.get(field)}`);
  if (refs.length && refs.every(path => deletions.has(path))) deletions.set(record.ref.path, record);
}
// Never orphan preserved records by removing their church, club, event, or member.
for (const record of records.filter(record => !deletions.has(record.ref.path))) {
  for (const [field, collection] of Object.entries(referenceCollections)) {
    if (record.get(field) && deletions.has(`${collection}/${record.get(field)}`)) throw new Error(`Preserved record ${record.ref.path} references sample data; review required.`);
  }
}
const preserved = records.filter(record => !deletions.has(record.ref.path));
if (!preserved.some(record => record.ref.parent.id === 'users' && record.get('role') === 'Super Admin' && [undefined, 'Approved'].includes(record.get('accountStatus')))) throw new Error('No preserved approved Super Admin; cleanup stopped.');
const counts = (items: DocumentSnapshot[]) => items.reduce((result, record) => ({ ...result, [record.ref.parent.id]: (result[record.ref.parent.id] ?? 0) + 1 }), {} as Record<string, number>);
console.log(JSON.stringify({ projectId, mode: apply ? 'apply' : 'dry-run', delete: counts([...deletions.values()]), preserve: counts(preserved), demoLogins: authCandidates.length }, null, 2));
if (apply) {
  // Back up only sample Auth records; do not copy real account credentials.
  const authBackup = [];
  let pageToken: string | undefined;
  do {
    const page = await auth.listUsers(1000, pageToken);
    authBackup.push(...page.users.filter(user => authCandidates.some(candidate => candidate.uid === user.uid)).map(user => user.toJSON()));
    pageToken = page.pageToken;
  } while (pageToken);
  if (authBackup.length !== authCandidates.length) throw new Error('Could not back up every demo login; cleanup stopped.');
  const childCollections = await Promise.all([...deletions.values()].map(record => record.ref.listCollections()));
  if (childCollections.some(collections => collections.length)) throw new Error('Samples contain nested collections; review required before deletion.');
  const backupDir = mkdtempSync(join(tmpdir(), 'pathfinder-sample-backup-'));
  const backupPath = join(backupDir, 'samples.json');
  writeFileSync(backupPath, JSON.stringify({ projectId, createdAt: new Date().toISOString(), firestore: [...deletions.values()].map(record => ({ path: record.ref.path, data: record.data() })), auth: authBackup }, null, 2), { mode: 0o600 });
  console.log(`Private backup: ${backupPath}`);
  // Atomic batch with version checks: stop if a record changed since the audit.
  if (deletions.size > 450) throw new Error('Unexpected sample count; review required.');
  const batch = db.batch();
  for (const record of deletions.values()) batch.delete(record.ref, { lastUpdateTime: record.updateTime! });
  await batch.commit();
  for (const candidate of authCandidates) await auth.deleteUser(candidate.uid);
  const remainingSamples = await Promise.all([...deletions.values()].map(record => record.ref.get()));
  if (remainingSamples.some(record => record.exists)) throw new Error('Some samples remain.');
  const remainingReal = await Promise.all(preserved.map(record => record.ref.get()));
  if (remainingReal.some((record, index) => !record.exists || !isDeepStrictEqual(record.data(), preserved[index].data()))) throw new Error('Preserved data changed during cleanup; check backup and live data.');
  console.log(`Verified: removed ${deletions.size} sample documents and ${authCandidates.length} demo logins. All ${preserved.length} preserved documents are unchanged.`);
}
