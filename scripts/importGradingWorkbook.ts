// Explicit administrative import for an approved workbook and target club.
// Read-only by default. --apply creates missing records; existing records stay intact.
import { createHash } from 'node:crypto';
import { readFileSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { initializeApp, cert } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { readGradingWorkbook } from '../src/utils/gradingWorkbook';
import { buildGradingImport } from '../src/utils/gradingImport';
import { validSchoolYear } from '../src/utils/grading';
import type { GradingStudent, Quarter } from '../src/types/grading';

const args = new Map(process.argv.slice(2).filter(arg => arg.startsWith('--')).map(arg => { const index = arg.indexOf('='); return index < 0 ? [arg.slice(2), 'true'] : [arg.slice(2, index), arg.slice(index + 1)]; }));
const file = args.get('file'), clubId = args.get('club'), schoolYear = args.get('year');
const quarter = Number(args.get('quarter')), pledgeQuarter = Number(args.get('pledge-quarter'));
if (!file || !clubId || !schoolYear || !validSchoolYear(schoolYear) || ![1, 2, 3, 4].includes(quarter) || ![1, 2, 3, 4].includes(pledgeQuarter)) throw new Error('Usage: node --import tsx scripts/importGradingWorkbook.ts --file="workbook.xlsx" --club=ID --year=2026-27 --quarter=1 --pledge-quarter=2 [--apply]');
const credentials = JSON.parse(readFileSync('serviceAccountKey.json', 'utf8'));
if (credentials.project_id !== 'pathfinder-portal') throw new Error('Unexpected Firebase project; import stopped.');
initializeApp({ credential: cert(credentials) });
const db = getFirestore(), club = await db.collection('clubs').doc(clubId).get();
if (!club.exists || club.get('clubType') !== 'Pathfinder') throw new Error('Choose an existing Pathfinder club.');
const orgId = club.get('orgId') as string;
const source = readFileSync(file), parsed = await readGradingWorkbook(Uint8Array.from(source).buffer);
if (parsed.format === 'gradebook' && (parsed.schoolYear !== schoolYear || parsed.quarter !== quarter || pledgeQuarter !== quarter)) throw new Error('The selected school year and quarter must match the exported gradebook.');
const existing = (await db.collection('gradingStudents').where('clubId', '==', clubId).get()).docs.map(document => ({ ...document.data(), id: document.id } as GradingStudent));
const plan = await Promise.all(parsed.students.map(student => buildGradingImport(student, { orgId, clubId, schoolYear, quarter: quarter as Quarter, pledgeQuarter: pledgeQuarter as Quarter }, existing)));
const counts: Record<string, number> = {};
for (const student of plan) for (const item of student) counts[item.collection] = (counts[item.collection] ?? 0) + 1;
console.log(JSON.stringify({ mode: args.has('apply') ? 'apply' : 'dry-run', project: credentials.project_id, clubName: club.get('name'), clubId, schoolYear, quarter, pledgeQuarter, students: parsed.students.length, records: counts, warnings: parsed.warnings }, null, 2));
if (args.has('apply')) {
  const manifestPath = join(mkdtempSync(join(tmpdir(), 'pathfinder-grading-import-')), 'manifest.json');
  const created: string[] = [];
  let preserved = 0;
  const saveManifest = () => writeFileSync(manifestPath, JSON.stringify({ project: credentials.project_id, clubId, orgId, schoolYear, quarter, pledgeQuarter, sourceSHA256: createHash('sha256').update(source).digest('hex'), created, preserved }, null, 2), { mode: 0o600 });
  saveManifest();
  for (const [index, writes] of plan.entries()) {
    const result = await db.runTransaction(async transaction => {
      const refs = writes.map(item => db.collection(item.collection).doc(item.value.id));
      const snapshots = await transaction.getAll(...refs);
      const paths = []; let skipped = 0;
      for (let i = 0; i < refs.length; i++) {
        if (snapshots[i].exists) skipped++;
        else { transaction.create(refs[i], writes[i].value); paths.push(refs[i].path); }
      }
      return { paths, skipped };
    });
    created.push(...result.paths); preserved += result.skipped; saveManifest();
    if ((index + 1) % 20 === 0 || index === plan.length - 1) console.log(`Processed ${index + 1}/${plan.length} students.`);
  }
  const verify = await Promise.all(plan.flat().map(async item => {
    const record = await db.collection(item.collection).doc(item.value.id).get();
    if (!record.exists || record.get('orgId') !== orgId || record.get('clubId') !== clubId) throw new Error('Import verification failed.');
    if (created.includes(record.ref.path) && JSON.stringify(record.data(), Object.keys(item.value).sort()) !== JSON.stringify(item.value, Object.keys(item.value).sort())) throw new Error('Imported marks differ from the source plan.');
    return record;
  }));
  console.log(JSON.stringify({ verifiedRecords: verify.length, created: created.length, preserved, manifestPath }, null, 2));
}
