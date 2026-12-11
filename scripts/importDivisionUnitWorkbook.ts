// Imports division/unit placement from the reconciled review workbook's Student Review sheet.
// Only rows marked "Reconciled" become members; every other row is skipped and reported, never guessed.
// Dry run by default. Existing division, unit, and member records are never overwritten.
// ExcelJS cannot load the workbook itself (its openpyxl cell comments crash exceljs's reader),
// so run `python3 scripts/exportStudentReview.py > <json>` first and pass that JSON as --file.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { initializeApp, cert } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { validSchoolYear } from '../src/utils/grading';

const args = new Map(process.argv.slice(2).filter(arg => arg.startsWith('--')).map(arg => { const index = arg.indexOf('='); return index < 0 ? [arg.slice(2), 'true'] : [arg.slice(2, index), arg.slice(index + 1)]; }));
const file = args.get('file'), clubId = args.get('club'), schoolYear = args.get('year');
if (!file || !clubId || !schoolYear || !validSchoolYear(schoolYear)) throw new Error('Usage: tsx scripts/importDivisionUnitWorkbook.ts --file="student-review.json" --club=ID --year=2026-27 [--apply]');
const credentials = JSON.parse(readFileSync('serviceAccountKey.json', 'utf8'));
if (credentials.project_id !== 'pathfinder-portal') throw new Error('Unexpected Firebase project; import stopped.');
initializeApp({ credential: cert(credentials) });
const db = getFirestore();

const club = await db.collection('clubs').doc(clubId).get();
if (!club.exists || club.get('clubType') !== 'Pathfinder') throw new Error('Choose an existing Pathfinder club.');
const orgId = club.get('orgId') as string, clubName = club.get('name') as string;
const org = await db.collection('organizations').doc(orgId).get();
const churchCode = (String(org.get('churchName') ?? '').split(' ')[0].slice(0, 3).toUpperCase() || 'CLB');

interface Row { division: string; unit: string; originalName: string; status: string; masterName: string; masterGrade: string; masterSection: string; masterReference: string }
const rows: Row[] = JSON.parse(readFileSync(file, 'utf8'));
if (!Array.isArray(rows) || !rows.length) throw new Error('No roster rows found in the exported Student Review JSON.');

const stableId = (parts: string[]) => `import_${createHash('sha256').update(parts.join('|')).digest('hex')}`;
const divisionLetter = (label: string) => /Division\s+([A-Za-z0-9]+)/i.exec(label)?.[1]?.toUpperCase() ?? label;
const unitLetter = (label: string) => /Unit\s+([A-Za-z0-9]+)/i.exec(label)?.[1]?.toUpperCase() ?? label;
const unitLeader = (label: string) => /\(([^)]*)\)/.exec(label)?.[1]?.trim() || '';

const divisions = new Map<string, { id: string; name: string; divisionNumber: string }>();
const units = new Map<string, { id: string; name: string; unitNumber: string; divisionKey: string; counselorName: string }>();
for (const row of rows) {
  if (!divisions.has(row.division)) divisions.set(row.division, { id: stableId([orgId, clubId, 'division', row.division]), name: row.division, divisionNumber: divisionLetter(row.division) });
  if (!units.has(row.unit)) units.set(row.unit, { id: stableId([orgId, clubId, 'unit', row.unit]), name: `Unit ${unitLetter(row.unit)}`, unitNumber: unitLetter(row.unit), divisionKey: row.division, counselorName: unitLeader(row.unit) || 'To be confirmed' });
}

const reconciled = rows.filter(row => row.status === 'Reconciled');
const needsReview = rows.filter(row => row.status !== 'Reconciled');
const usedRegistrationNumbers = new Set<string>((await db.collection('members').where('clubId', '==', clubId).get()).docs.map(member => member.get('registrationNumber') as string));
function registrationNumberFor(reference: string): string {
  let suffix = 100 + (parseInt(createHash('sha256').update(reference).digest('hex').slice(0, 4), 16) % 900);
  let candidate = `PF-${churchCode}-${suffix}`;
  while (usedRegistrationNumbers.has(candidate)) { suffix = suffix >= 999 ? 100 : suffix + 1; candidate = `PF-${churchCode}-${suffix}`; }
  usedRegistrationNumbers.add(candidate);
  return candidate;
}

const today = new Date().toISOString().slice(0, 10);
const members = reconciled.map(row => {
  const unit = units.get(row.unit)!, division = divisions.get(row.division)!;
  return {
    id: stableId([orgId, clubId, 'member', row.masterReference]),
    orgId, clubId, clubName, divisionId: division.id, divisionName: division.name, unitId: unit.id, unitName: unit.name,
    registrationNumber: registrationNumberFor(row.masterReference),
    schoolGrade: row.masterGrade || undefined, schoolSection: row.masterSection || undefined, schoolYear,
    branch: 'Pathfinders', className: 'Unassigned',
    firstName: row.masterName, lastName: '',
    dateOfBirth: '2015-01-01', gender: 'Male',
    parentName: 'Parent / Guardian', parentPhone: '(555) 000-0000', parentEmail: '', homeAddress: '',
    emergencyContact: 'Emergency Contact', emergencyPhone: '(555) 000-0000', emergencyRelation: 'Parent',
    medicalConditions: 'None reported', allergies: 'None', dietaryRestrictions: 'None', swimmingAbility: 'Beginner', uniformSize: 'Youth M',
    registrationStatus: 'Pending Review',
    statusNotes: `Imported from the Division and Unit workbook (master reference ${row.masterReference}) on ${today}. Personal, contact, and consent details are placeholders pending completion by the club director; registration is not yet approved.`,
    duesPaid: false, registrationDate: today, parentConsentSigned: false, photoReleaseConsent: false,
  };
});

console.log(JSON.stringify({
  mode: args.has('apply') ? 'apply' : 'dry-run', project: credentials.project_id, clubName, clubId, schoolYear,
  divisions: divisions.size, units: units.size, membersToImport: members.length, needsReview: needsReview.length,
  needsReviewRows: needsReview.map(row => `${row.division} / ${row.unit}: ${row.originalName} (${row.status})`),
}, null, 2));

if (args.has('apply')) {
  const divisionEntries = [...divisions.values()], unitEntries = [...units.values()];
  const divisionRefs = divisionEntries.map(division => db.collection('divisions').doc(division.id));
  const unitRefs = unitEntries.map(unit => db.collection('units').doc(unit.id));
  const memberRefs = members.map(member => db.collection('members').doc(member.id));
  const [divisionSnaps, unitSnaps, memberSnaps] = await Promise.all([db.getAll(...divisionRefs), db.getAll(...unitRefs), db.getAll(...memberRefs)]);
  const batch = db.batch();
  const created = { divisions: 0, units: 0, members: 0 }, preserved = { divisions: 0, units: 0, members: 0 };
  divisionEntries.forEach((division, index) => {
    if (divisionSnaps[index].exists) { preserved.divisions++; return; }
    batch.set(divisionRefs[index], { id: division.id, orgId, clubId, name: division.name, divisionNumber: division.divisionNumber, description: `Imported from "Division and Unit - Reconciled.xlsx" on ${today}.` });
    created.divisions++;
  });
  unitEntries.forEach((unit, index) => {
    if (unitSnaps[index].exists) { preserved.units++; return; }
    const division = divisions.get(unit.divisionKey)!;
    batch.set(unitRefs[index], { id: unit.id, orgId, clubId, divisionId: division.id, unitNumber: unit.unitNumber, name: unit.name, branch: 'Pathfinders', counselorName: unit.counselorName });
    created.units++;
  });
  members.forEach((member, index) => {
    if (memberSnaps[index].exists) { preserved.members++; return; }
    batch.set(memberRefs[index], member);
    created.members++;
  });
  await batch.commit();
  console.log(JSON.stringify({ created, preserved }, null, 2));
}
