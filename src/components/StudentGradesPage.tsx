import React, { useEffect, useRef, useState } from 'react';
import { collection, doc } from 'firebase/firestore';
import { BookOpenCheck, Plus, Upload, Download, Printer, X, Pencil, FileText, CalendarPlus } from 'lucide-react';
import { db } from '../firebase';
import { useClub } from '../context/ClubContext';
import { useGradebook } from '../hooks/useGradebook';
import type { GradingStudent, GradingMeeting, GradingAssessment, GradingImport, Quarter } from '../types/grading';
import type { GradingPdfRow } from '../utils/gradingPdf';
import { ASSESSMENT_FIELDS, ASSESSMENT_LABELS } from '../types/grading';
import { assessmentId, emptyAssessment, gradingTotals, meetingId, nameSimilarity, nullableScore, normalizeStudentName, validDate, validSchoolYear } from '../utils/grading';

const inputClass = 'mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:outline-hidden focus:ring-2 focus:ring-blue-900';
const buttonClass = 'inline-flex items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-blue-950 hover:bg-slate-50 disabled:opacity-50';
const quarters = [1, 2, 3, 4] as const;
const displayScore = (value: number | null | undefined) => value === null || value === undefined ? '—' : Number(value.toFixed(2));
function nextSchoolYear(year: string): string {
  const match = /^(\d{4})-(\d{2})$/.exec(year);
  if (!match) return '';
  const start = Number(match[1]) + 1;
  return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
}

function PdfPreviewDialog({ mode, clubName, schoolYear, quarter, dates, rows, onClose }: {
  mode: 'detailed' | 'summary'; clubName: string; schoolYear: string; quarter: Quarter;
  dates: string[]; rows: GradingPdfRow[];
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    dialog.current?.showModal();
    let objectUrl: string | null = null;
    let cancelled = false;
    (async () => {
      try {
        const { buildGradingPdf } = await import('../utils/gradingPdf');
        const blob = buildGradingPdf(mode, { clubName, schoolYear, quarter, dates, rows });
        if (cancelled) return;
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
      } catch { if (!cancelled) setError('The PDF could not be generated. Please try again.'); }
    })();
    return () => { cancelled = true; if (objectUrl) URL.revokeObjectURL(objectUrl); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const fileName = `student-grades-${mode}-${schoolYear}-Q${quarter}.pdf`;
  return <dialog ref={dialog} onCancel={event => { event.preventDefault(); onClose(); }} className="m-auto flex h-[94vh] w-[calc(100%_-_2rem)] max-w-5xl flex-col overflow-hidden rounded-2xl border-0 p-0 shadow-2xl backdrop:bg-slate-950/70">
    <div className="flex items-center justify-between bg-blue-950 px-6 py-4 text-white">
      <div><h2 className="font-bold">{mode === 'summary' ? 'Summary report' : 'Print preview'} · PDF</h2><p className="mt-1 text-xs text-blue-200">{clubName} · {schoolYear} · Quarter {quarter}</p></div>
      <div className="flex items-center gap-3">
        {url && <a href={url} download={fileName} className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3 py-1.5 text-xs font-bold text-blue-950"><Download className="h-3.5 w-3.5" />Download PDF</a>}
        <button type="button" aria-label="Close preview" onClick={onClose}><X className="h-5 w-5" /></button>
      </div>
    </div>
    <div className="flex-1 bg-slate-100">
      {error ? <p role="alert" className="p-6 text-sm text-rose-800">{error}</p>
        : url ? <iframe src={url} title={`${mode === 'summary' ? 'Summary report' : 'Print preview'} PDF`} className="h-full w-full" />
        : <p role="status" className="p-6 text-center text-sm text-slate-500">Generating PDF…</p>}
    </div>
  </dialog>;
}

function StudentEditor({ student, quarter, savedMeetings, savedAssessment, knownDates, linkedMemberIds, onClose, onSave }: {
  student: GradingStudent; quarter: Quarter; savedMeetings: GradingMeeting[]; savedAssessment?: GradingAssessment;
  knownDates: { date: string; uniformMax: 70 | 80 }[]; linkedMemberIds: Set<string>; onClose: () => void;
  onSave: (student: GradingStudent, entries: GradingMeeting[], assessment: GradingAssessment) => Promise<void>;
}) {
  const { members, registerMember } = useClub();
  const [dismissedSuggestion, setDismissedSuggestion] = useState(false);
  const [creatingMember, setCreatingMember] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const [profile, setProfile] = useState(student);
  const suggestedMember = React.useMemo(() => {
    if (profile.memberId) return null;
    const candidates = members.filter(member => (!member.clubId || member.clubId === student.clubId) && !linkedMemberIds.has(member.id));
    const target = normalizeStudentName(profile.displayName || student.displayName);
    if (!target) return null;
    const exact = candidates.find(member => normalizeStudentName(`${member.firstName} ${member.lastName}`) === target);
    if (exact) return exact;
    let best: typeof candidates[number] | null = null;
    let bestScore = 0;
    for (const member of candidates) {
      const score = nameSimilarity(`${member.firstName} ${member.lastName}`, profile.displayName || student.displayName);
      if (score > bestScore) { bestScore = score; best = member; }
    }
    return bestScore >= 0.72 ? best : null;
  }, [members, profile.memberId, profile.displayName, student.clubId, student.displayName, linkedMemberIds]);
  const applySuggestion = (member: typeof members[number]) => {
    setProfile(previous => ({ ...previous, memberId: member.id, ...(!previous.schoolGrade ? { schoolGrade: member.schoolGrade ?? '' } : {}), ...(!previous.section ? { section: member.schoolSection ?? '' } : {}) }));
    setDismissedSuggestion(true);
  };
  const addAsNewMember = () => {
    const name = (profile.displayName || student.displayName).trim();
    if (!name || creatingMember) return;
    setCreatingMember(true);
    try {
      const [firstName, ...rest] = name.split(/\s+/);
      const newMember = registerMember({
        firstName,
        lastName: rest.join(' ') || firstName,
        branch: 'Pathfinders',
        clubId: student.clubId,
        schoolGrade: profile.schoolGrade,
        schoolSection: profile.section,
        schoolYear: profile.schoolYear,
      });
      setProfile(previous => ({ ...previous, memberId: newMember.id }));
      setDismissedSuggestion(true);
    } finally { setCreatingMember(false); }
  };
  const [entries, setEntries] = useState<GradingMeeting[]>(() => knownDates.map(item => savedMeetings.find(meeting => meeting.date === item.date) ?? { id: meetingId(student.id, quarter, item.date), orgId: student.orgId, clubId: student.clubId, studentId: student.id, quarter, date: item.date, attendance: '', uniformScore: null, uniformMax: item.uniformMax }));
  const [assessment, setAssessment] = useState(savedAssessment ?? emptyAssessment(student, quarter));
  const [newDate, setNewDate] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { dialog.current?.showModal(); }, []);
  const totals = gradingTotals(entries);
  const addMeeting = () => {
    if (!validDate(newDate)) { setError('Choose a valid meeting date.'); return; }
    if (entries.some(item => item.date === newDate)) { setError('That meeting date is already listed.'); return; }
    if (entries.length >= 60) { setError('A quarter can contain up to 60 meetings.'); return; }
    setEntries(previous => [...previous, { id: meetingId(student.id, quarter, newDate), orgId: student.orgId, clubId: student.clubId, studentId: student.id, quarter, date: newDate, attendance: '' as const, uniformScore: null, uniformMax: 70 as const }].sort((a, b) => a.date.localeCompare(b.date)));
    setNewDate(''); setError('');
  };
  const save = async (event: React.FormEvent) => {
    event.preventDefault(); if (busy) return; setBusy(true); setError('');
    try { await onSave(profile, entries, assessment); onClose(); }
    catch (error) { setError(error instanceof Error ? error.message : 'Grades could not be saved.'); }
    finally { setBusy(false); }
  };
  return <dialog ref={dialog} onCancel={event => { event.preventDefault(); if (!busy) onClose(); }} className="m-auto max-h-[92vh] w-[calc(100%_-_2rem)] max-w-4xl overflow-y-auto rounded-2xl border-0 p-0 shadow-2xl backdrop:bg-slate-950/70">
    <div className="flex items-center justify-between bg-blue-950 px-6 py-4 text-white"><div><h2 className="font-bold">Student record · Quarter {quarter}</h2><p className="mt-1 text-xs text-blue-200">{student.schoolYear} · Blank marks mean unrecorded</p></div><button type="button" aria-label="Close student record" disabled={busy} onClick={onClose}><X className="h-5 w-5" /></button></div>
    <form onSubmit={save} className="space-y-6 p-6">
      {error && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-800">{error}</p>}
      <fieldset disabled={busy} className="space-y-6 disabled:opacity-60">
        <div className="grid gap-4 sm:grid-cols-4">
          <label className="text-xs font-semibold text-slate-700">Student name *<input required maxLength={120} className={inputClass} value={profile.displayName} onChange={event => setProfile({ ...profile, displayName: event.target.value })} /></label>
          <label className="text-xs font-semibold text-slate-700">Roster number<input maxLength={120} className={inputClass} value={profile.rosterNumber} onChange={event => setProfile({ ...profile, rosterNumber: event.target.value })} /></label>
          <label className="text-xs font-semibold text-slate-700">School grade *<input required maxLength={120} placeholder="e.g. 4" className={inputClass} value={profile.schoolGrade} onChange={event => setProfile({ ...profile, schoolGrade: event.target.value })} /></label>
          <label className="text-xs font-semibold text-slate-700">Section / group *<input required maxLength={120} placeholder="e.g. Amethyst" className={inputClass} value={profile.section} onChange={event => setProfile({ ...profile, section: event.target.value })} /></label>
        </div>
        <label className="block text-xs font-semibold text-slate-700">Link registered member (optional)<select className={inputClass} value={profile.memberId} onChange={event => {
          const member = members.find(item => item.id === event.target.value);
          setProfile(previous => ({ ...previous, memberId: event.target.value, ...(!previous.displayName && member ? { displayName: `${member.firstName} ${member.lastName}`, schoolGrade: member.schoolGrade ?? '', section: member.schoolSection ?? '' } : {}) }));
        }}><option value="">Standalone student grading record</option>{members.filter(member => !member.clubId || member.clubId === student.clubId).sort((a, b) => `${a.firstName} ${a.lastName}`.localeCompare(`${b.firstName} ${b.lastName}`)).map(member => <option key={member.id} value={member.id}>{member.firstName} {member.lastName} · {member.registrationNumber}</option>)}</select><span className="mt-1 block font-normal text-slate-500">A school grade is separate from Pathfinder classes such as Friend or Explorer.</span></label>
        {suggestedMember && !dismissedSuggestion && <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          <span>Suggested match: <strong>{suggestedMember.firstName} {suggestedMember.lastName}</strong> · {suggestedMember.registrationNumber}</span>
          <span className="flex gap-2"><button type="button" className="rounded-md bg-amber-600 px-2 py-1 font-bold text-white" onClick={() => applySuggestion(suggestedMember)}>Use this match</button><button type="button" className="rounded-md border border-amber-300 px-2 py-1 font-semibold text-amber-900" onClick={() => setDismissedSuggestion(true)}>Dismiss</button></span>
        </div>}
        {!profile.memberId && <p className="text-xs text-slate-500">Not in the list?{' '}<button type="button" disabled={creatingMember} className="font-semibold text-blue-900 underline disabled:opacity-50" onClick={addAsNewMember}>{creatingMember ? 'Adding…' : `Add "${profile.displayName || student.displayName}" as a new member`}</button></p>}
        <section className="space-y-3"><h3 className="text-sm font-bold text-slate-900">Meeting attendance & uniform</h3><p className="text-xs text-slate-500">Present or Late earns 10 attendance points. Uniform is scored separately out of 70 or 80.</p>
          <div className="overflow-x-auto"><table className="w-full text-left text-xs"><thead><tr className="text-slate-500"><th className="p-2">Date</th><th className="p-2">Attendance</th><th className="p-2">Uniform</th><th className="p-2">Uniform maximum</th></tr></thead><tbody>{entries.map((entry, index) => <tr key={entry.id} className="border-t border-slate-100">
            <td className="whitespace-nowrap p-2">{entry.date}</td><td className="p-2"><select aria-label={`Attendance ${entry.date}`} className={inputClass} value={entry.attendance} onChange={event => setEntries(previous => previous.map((item, i) => i === index ? { ...item, attendance: event.target.value as GradingMeeting['attendance'] } : item))}>{['', 'Present', 'Late', 'Absent', 'Excused'].map(status => <option key={status} value={status}>{status || 'Not recorded'}</option>)}</select></td>
            <td className="p-2"><input type="number" step="any" min={0} max={entry.uniformMax} aria-label={`Uniform score ${entry.date}`} className={`${inputClass} min-w-24`} value={entry.uniformScore ?? ''} onChange={event => setEntries(previous => previous.map((item, i) => i === index ? { ...item, uniformScore: event.target.value === '' ? null : Number(event.target.value) } : item))} /></td>
            <td className="p-2"><select aria-label={`Uniform maximum ${entry.date}`} className={inputClass} value={entry.uniformMax} onChange={event => setEntries(previous => previous.map((item, i) => i === index ? { ...item, uniformMax: Number(event.target.value) as 70 | 80 } : item))}><option>70</option><option>80</option></select></td>
          </tr>)}</tbody></table></div>
          {!entries.length && <p className="text-xs text-slate-500">No meetings recorded for this quarter.</p>}
          <div className="flex flex-wrap items-end gap-2"><label className="text-xs font-semibold text-slate-700">New meeting date<input type="date" className={inputClass} value={newDate} onChange={event => setNewDate(event.target.value)} /></label><button type="button" className={buttonClass} onClick={addMeeting}><Plus className="h-4 w-4" />Add meeting</button></div>
          <p className="text-xs font-semibold text-blue-900">Attendance total: {totals.attendance} · Uniform total: {totals.uniform + totals.attendance}</p>
        </section>
        <section className="space-y-3"><h3 className="text-sm font-bold text-slate-900">Individual assessments · out of 100</h3><div className="grid gap-3 sm:grid-cols-2">{ASSESSMENT_FIELDS.map(field => <label key={field} className="text-xs font-semibold text-slate-700">{ASSESSMENT_LABELS[field]}<input type="number" step="any" min={0} max={100} className={inputClass} value={assessment[field] ?? ''} onChange={event => setAssessment({ ...assessment, [field]: event.target.value === '' ? null : Number(event.target.value) })} /></label>)}</div></section>
      </fieldset>
      <div className="flex justify-end gap-2 border-t border-slate-200 pt-4"><button type="button" disabled={busy} className={buttonClass} onClick={onClose}>Cancel</button><button type="submit" disabled={busy} className="rounded-lg bg-blue-900 px-5 py-2 text-sm font-bold text-white disabled:opacity-50">{busy ? 'Saving…' : 'Save student & grades'}</button></div>
    </form>
  </dialog>;
}

export const StudentGradesPage: React.FC = () => {
  const { currentOrgId, currentOrg, clubs, currentClubId } = useClub();
  const [clubId, setClubId] = useState(currentClubId || clubs[0]?.id || '');
  const [schoolYear, setSchoolYear] = useState('2026-27');
  const [quarter, setQuarter] = useState<Quarter>(1);
  const [filter, setFilter] = useState('');
  const [search, setSearch] = useState('');
  const [editor, setEditor] = useState<GradingStudent | null>(null);
  const [preview, setPreview] = useState<GradingImport | null>(null);
  const [previewMode, setPreviewMode] = useState<'detailed' | 'summary' | null>(null);
  const [pledgeQuarter, setPledgeQuarter] = useState<Quarter>(2);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const fileInput = useRef<HTMLInputElement>(null);
  const gradebook = useGradebook(clubId);
  useEffect(() => { setEditor(null); setPreview(null); setPreviewMode(null); setFilter(''); setError(''); setMessage(''); }, [clubId, schoolYear, quarter]);
  useEffect(() => { if (!clubs.some(club => club.id === clubId)) setClubId(clubs[0]?.id ?? ''); }, [clubs, clubId]);
  const roster = gradebook.students.filter(student => student.schoolYear === schoolYear);
  const groups = [...new Set(roster.map(student => `${student.schoolGrade} · ${student.section}`))].sort();
  const visible = roster.filter(student => (!filter || `${student.schoolGrade} · ${student.section}` === filter) && student.displayName.toLowerCase().includes(search.trim().toLowerCase())).sort((a, b) => a.schoolGrade.localeCompare(b.schoolGrade, undefined, { numeric: true }) || a.section.localeCompare(b.section) || a.displayName.localeCompare(b.displayName));
  const ids = new Set(roster.map(student => student.id));
  const quarterMeetings = gradebook.meetings.filter(meeting => ids.has(meeting.studentId) && meeting.quarter === quarter);
  const dates = [...new Set(quarterMeetings.map(meeting => meeting.date))].sort();
  const club = clubs.find(item => item.id === clubId);
  const quarterAssessments = gradebook.assessments.filter(assessment => ids.has(assessment.studentId) && assessment.quarter === quarter);
  const canWork = gradebook.canManage && !gradebook.loading && !gradebook.error && validSchoolYear(schoolYear) && !busy;
  async function save(student: GradingStudent, entries: GradingMeeting[], assessment: GradingAssessment) {
    const trimmed = { ...student, displayName: student.displayName.trim(), schoolGrade: student.schoolGrade.trim(), section: student.section.trim() };
    if (roster.some(item => item.id !== student.id && item.schoolGrade === trimmed.schoolGrade && normalizeStudentName(item.section) === normalizeStudentName(trimmed.section) && normalizeStudentName(item.displayName) === normalizeStudentName(trimmed.displayName) && item.rosterNumber === trimmed.rosterNumber)) throw new Error('A student with that name, grade, and section already exists.');
    await gradebook.saveStudent(trimmed, entries, assessment); setMessage('Student grades saved.');
  }
  async function readFile(file?: File) {
    if (!file) return; setBusy(true); setError(''); setMessage('');
    try {
      const { readGradingWorkbook } = await import('../utils/gradingWorkbook');
      const data = await readGradingWorkbook(await file.arrayBuffer());
      if (data.format === 'gradebook' && (data.schoolYear !== schoolYear || data.quarter !== quarter)) throw new Error(`This export belongs to ${data.schoolYear}, quarter ${data.quarter}. Select that school year and quarter before importing.`);
      setPreview(data); setPledgeQuarter(data.format === 'gradebook' ? quarter : 2);
    } catch (error) { setError(error instanceof Error ? error.message : 'The workbook could not be read.'); }
    finally { setBusy(false); if (fileInput.current) fileInput.current.value = ''; }
  }
  async function confirmImport() {
    if (!preview || !canWork) return; setBusy(true); setProgress(0); setError(''); setMessage('');
    try {
      const result = await gradebook.importWorkbook(preview, schoolYear, quarter, pledgeQuarter, setProgress);
      setMessage(`Import complete: ${result.created} new records added; ${result.preserved} existing records preserved. Review incomplete marks before final reporting.`); setPreview(null);
    } catch (error) { setError(`Import stopped. Some students may already be saved; retrying preserves existing records. ${error instanceof Error ? error.message : ''}`); }
    finally { setBusy(false); }
  }
  async function exportWorkbook() {
    setBusy(true); setError('');
    try {
      const { writeGradingWorkbook } = await import('../utils/gradingWorkbook');
      const buffer = await writeGradingWorkbook(visible, quarterMeetings, quarterAssessments, schoolYear, quarter, club?.name ?? 'Club');
      const url = URL.createObjectURL(new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
      const anchor = document.createElement('a'); anchor.href = url; anchor.download = `student-grades-${schoolYear}-Q${quarter}.xlsx`; anchor.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch { setError('The Excel export could not be generated. Please try again.'); }
    finally { setBusy(false); }
  }
  async function rollToNewYear(newYear: string) {
    if (!canWork || !roster.length) return;
    if (!validSchoolYear(newYear)) { setError('Enter a valid school year such as 2027-28.'); return; }
    if (newYear === schoolYear) { setError('Choose a different school year to copy into.'); return; }
    setBusy(true); setError(''); setMessage('');
    try {
      const targetRoster = gradebook.students.filter(student => student.schoolYear === newYear);
      let created = 0, skipped = 0;
      for (const student of roster) {
        const exists = targetRoster.some(item => item.schoolGrade === student.schoolGrade && normalizeStudentName(item.section) === normalizeStudentName(student.section) && normalizeStudentName(item.displayName) === normalizeStudentName(student.displayName) && item.rosterNumber === student.rosterNumber);
        if (exists) { skipped++; continue; }
        const newStudent: GradingStudent = { ...student, id: doc(collection(db, 'gradingStudents')).id, schoolYear: newYear };
        await gradebook.saveStudent(newStudent, [], emptyAssessment(newStudent, 1));
        created++;
      }
      setMessage(`New school year ${newYear}: ${created} student${created === 1 ? '' : 's'} copied; ${skipped} already existed. New students start with no grades recorded.`);
      setSchoolYear(newYear);
    } catch (error) { setError(error instanceof Error ? error.message : 'The school year could not be created.'); }
    finally { setBusy(false); }
  }
  const handleRollToNewYear = () => {
    const suggested = nextSchoolYear(schoolYear);
    const input = window.prompt(`Copy all ${roster.length} student${roster.length === 1 ? '' : 's'} from ${schoolYear} into a new school year. New students start with no grades recorded.\n\nEnter the new school year:`, suggested);
    if (input && input.trim()) void rollToNewYear(input.trim());
  };
  const previewRows: GradingPdfRow[] = visible.map(student => ({
    student,
    meetings: quarterMeetings.filter(meeting => meeting.studentId === student.id),
    assessment: quarterAssessments.find(item => item.studentId === student.id),
  }));
  return <>
  <div className={`student-gradebook-report mx-auto max-w-[1600px] space-y-5 px-4 py-8 sm:px-6 lg:px-8 print:max-w-none print:px-0 ${previewMode ? 'print:hidden' : ''}`}>
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-5"><div><h1 className="flex items-center gap-2 text-2xl font-extrabold text-slate-900"><BookOpenCheck className="h-6 w-6 text-blue-900" />Student Grades</h1><p className="mt-1 text-xs text-slate-500">{currentOrg.churchName} · {club?.name} · {schoolYear} · Quarter {quarter}</p></div><div className="flex flex-wrap gap-2 print:hidden">
      <button disabled={!canWork} className={buttonClass} onClick={() => setEditor({ id: doc(collection(db, 'gradingStudents')).id, orgId: currentOrgId, clubId, schoolYear, displayName: '', rosterNumber: '', schoolGrade: '', section: '', memberId: '' })}><Plus className="h-4 w-4" />Add student</button>
      <button disabled={!canWork} className={buttonClass} onClick={() => fileInput.current?.click()}><Upload className="h-4 w-4" />Import Excel</button><input ref={fileInput} type="file" accept=".xlsx" className="hidden" onChange={event => void readFile(event.target.files?.[0])} />
      <button disabled={!canWork || !visible.length} className={buttonClass} onClick={() => void exportWorkbook()}><Download className="h-4 w-4" />Export Excel</button>
      <button disabled={!canWork || !visible.length} className={buttonClass} onClick={() => setPreviewMode('detailed')}><Printer className="h-4 w-4" />Print Preview</button>
      <button disabled={!canWork || !visible.length} className={buttonClass} onClick={() => setPreviewMode('summary')}><FileText className="h-4 w-4" />Summary Report</button>
      <button disabled={!canWork || !roster.length} className={buttonClass} onClick={handleRollToNewYear}><CalendarPlus className="h-4 w-4" />New School Year</button>
    </div></div>
    <fieldset disabled={busy} className="grid gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:grid-cols-5 print:hidden">
      <label className="text-xs font-semibold text-slate-700">Club<select aria-label="Grading club" className={inputClass} value={clubId} onChange={event => setClubId(event.target.value)}>{clubs.map(club => <option key={club.id} value={club.id}>{club.name}</option>)}</select></label>
      <label className="text-xs font-semibold text-slate-700">School year<input className={inputClass} pattern="[0-9]{4}-[0-9]{2}" placeholder="2026-27" value={schoolYear} onChange={event => setSchoolYear(event.target.value)} /></label>
      <label className="text-xs font-semibold text-slate-700">Quarter<select aria-label="Quarter" className={inputClass} value={quarter} onChange={event => setQuarter(Number(event.target.value) as Quarter)}>{quarters.map(value => <option key={value} value={value}>Quarter {value}</option>)}</select></label>
      <label className="text-xs font-semibold text-slate-700">Grade / section<select aria-label="Grade and section" className={inputClass} value={filter} onChange={event => setFilter(event.target.value)}><option value="">All grades & sections</option>{groups.map(group => <option key={group}>{group}</option>)}</select></label>
      <label className="text-xs font-semibold text-slate-700">Search student<input type="search" className={inputClass} value={search} onChange={event => setSearch(event.target.value)} /></label>
    </fieldset>
    {!validSchoolYear(schoolYear) && <p role="alert" className="text-sm text-amber-800">Use a consecutive school year such as 2026-27.</p>}
    {(error || gradebook.error) && <p role="alert" className="rounded-xl bg-rose-50 p-4 text-sm text-rose-800">{error || gradebook.error}</p>}
    {message && <p role="status" className="rounded-xl bg-emerald-50 p-4 text-sm text-emerald-900 print:hidden">{message}</p>}
    {busy && <p role="status" className="text-sm text-blue-900">{preview ? `Importing: ${progress} of ${preview.students.length} students processed…` : 'Working…'}</p>}
    {preview && <section className="space-y-4 rounded-xl border border-blue-200 bg-blue-50 p-5 print:hidden"><h2 className="font-bold text-blue-950">Review Excel import</h2><p className="text-sm text-blue-950">{preview.students.length} students from {new Set(preview.students.map(student => `${student.schoolGrade} ${student.section}`)).size} groups → {club?.name}, {schoolYear}, Quarter {quarter}.</p><p className="text-xs text-slate-600">New grading records will be added. Existing records will be preserved. Importing does not create membership registrations or change event scores.</p>
      <label className="block max-w-xs text-xs font-semibold text-slate-700">Quarter for Pledge & Law scores<select disabled={busy || preview.format === 'gradebook'} className={inputClass} value={pledgeQuarter} onChange={event => setPledgeQuarter(Number(event.target.value) as Quarter)}>{quarters.map(value => <option key={value} value={value}>Quarter {value}</option>)}</select></label>
      <details className="text-xs text-slate-700"><summary className="cursor-pointer font-semibold">{preview.warnings.length} import warnings</summary><ul className="mt-2 max-h-48 list-disc space-y-1 overflow-y-auto pl-5">{preview.warnings.map((warning, index) => <li key={index}>{warning}</li>)}</ul></details>
      <div className="max-h-48 overflow-auto"><table className="w-full text-left text-xs"><thead><tr><th className="p-2">Student</th><th className="p-2">Grade / section</th><th className="p-2">Meetings</th></tr></thead><tbody>{preview.students.map((student, index) => <tr key={index} className="border-t border-blue-100"><td className="p-2">{student.displayName}{student.rosterNumber && <span className="ml-2 text-[10px] font-normal text-slate-400">#{student.rosterNumber}</span>}</td><td className="p-2">{student.schoolGrade} · {student.section}</td><td className="p-2">{student.meetings.length}</td></tr>)}</tbody></table></div>
      <div className="flex gap-2"><button disabled={!canWork} onClick={() => void confirmImport()} className="rounded-lg bg-blue-900 px-4 py-2 text-xs font-bold text-white disabled:opacity-50">Confirm import</button><button disabled={busy} className={buttonClass} onClick={() => setPreview(null)}>Cancel</button></div>
    </section>}
    <p className="text-xs text-slate-500">Attendance and uniform marks are separate. “—” means unrecorded. Assessments are out of 100. Final weighted grades await an agreed grading policy.</p>
    {gradebook.loading ? <p role="status" className="p-8 text-center text-sm text-slate-500">Loading student grades…</p> : !gradebook.canManage ? <p className="rounded-xl border border-slate-200 bg-white p-8 text-sm text-slate-500">Choose a club you are assigned to, or contact a Super Admin for grading access.</p> : <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white"><table className="w-full whitespace-nowrap text-left text-xs"><caption className="p-4 text-left font-semibold text-slate-600">{visible.length} students · {dates.length} meeting dates this quarter — open Edit for the date-by-date breakdown</caption><thead className="bg-slate-50 text-[10px] uppercase text-slate-500"><tr><th className="sticky left-0 bg-slate-50 p-3">#</th><th className="p-3">Student</th><th className="p-3">Grade / section</th><th className="p-3">Meetings recorded</th><th className="p-3">Attendance total</th><th className="p-3">Uniform total</th>{ASSESSMENT_FIELDS.map(field => <th key={field} className="p-3">{ASSESSMENT_LABELS[field]}</th>)}<th className="p-3 print:hidden">Edit</th></tr></thead><tbody className="divide-y divide-slate-100">{visible.map((student, index) => {
      const own = quarterMeetings.filter(meeting => meeting.studentId === student.id), totals = gradingTotals(own), assessment = quarterAssessments.find(item => item.studentId === student.id);
      return <tr key={student.id}><td className="sticky left-0 bg-white p-3 font-semibold text-slate-500">{index + 1}</td><td className="p-3 font-bold text-slate-900"><a href={`#student-${student.id}`} className="text-blue-900 hover:underline" onClick={event => { event.preventDefault(); if (canWork) setEditor(student); }}>{student.displayName}</a>{student.rosterNumber && <span className="ml-2 text-[10px] font-normal text-slate-400">#{student.rosterNumber}</span>}</td><td className="p-3">{student.schoolGrade} · {student.section}</td><td className="p-3">{Math.max(totals.attendanceRecorded, totals.uniformRecorded)} / {dates.length}</td><td className="p-3 font-semibold">{totals.attendanceRecorded ? displayScore(totals.attendance) : '—'}</td><td className="p-3 font-semibold">{totals.uniformRecorded ? displayScore(totals.uniform + totals.attendance) : '—'}</td>{ASSESSMENT_FIELDS.map(field => <td key={field} className="p-3">{displayScore(assessment?.[field])}</td>)}<td className="p-3 print:hidden"><button disabled={!canWork} className={buttonClass} aria-label={`Edit grades for ${student.displayName}`} onClick={() => setEditor(student)}><Pencil className="h-3.5 w-3.5" />Edit</button></td></tr>;
    })}</tbody></table>{!visible.length && <p className="p-10 text-center text-sm text-slate-500">No student grading records for this selection. Add a student or import your Excel workbook.</p>}</div>}
    {editor && <StudentEditor key={`${editor.id}-${quarter}`} student={editor} quarter={quarter} savedMeetings={quarterMeetings.filter(meeting => meeting.studentId === editor.id)} savedAssessment={quarterAssessments.find(item => item.studentId === editor.id)} knownDates={dates.map(date => ({ date, uniformMax: quarterMeetings.find(meeting => meeting.date === date)?.uniformMax ?? 70 }))} linkedMemberIds={new Set(roster.filter(s => s.memberId && s.id !== editor.id).map(s => s.memberId as string))} onClose={() => setEditor(null)} onSave={save} />}
  </div>
  {previewMode && <PdfPreviewDialog mode={previewMode} clubName={club?.name ?? 'Club'} schoolYear={schoolYear} quarter={quarter} dates={dates} rows={previewRows} onClose={() => setPreviewMode(null)} />}
  </>;
};
