import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import type { GradingStudent, GradingMeeting, GradingAssessment, Quarter } from '../types/grading';
import { ASSESSMENT_FIELDS, ASSESSMENT_LABELS } from '../types/grading';
import { attendancePoints, gradingTotals } from './grading';

export interface GradingPdfRow {
  student: GradingStudent;
  meetings: GradingMeeting[];
  assessment?: GradingAssessment;
}

const score = (value: number | null | undefined) => value === null || value === undefined ? '—' : String(Number(value.toFixed(2)));

export function buildGradingPdf(mode: 'detailed' | 'summary', context: { clubName: string; schoolYear: string; quarter: Quarter; dates: string[]; rows: GradingPdfRow[] }): Blob {
  const { clubName, schoolYear, quarter, dates, rows } = context;
  const doc = new jsPDF({ orientation: mode === 'detailed' ? 'landscape' : 'portrait', unit: 'pt', format: 'a4' });

  doc.setFontSize(14);
  doc.text(clubName, 28, 30);
  doc.setFontSize(10);
  doc.setTextColor(100);
  doc.text(`${schoolYear} · Quarter ${quarter} · ${mode === 'summary' ? 'Summary report' : 'Detailed gradebook'}`, 28, 46);
  doc.setTextColor(0);

  const head = [[
    'Student', 'Grade / section',
    ...(mode === 'detailed' ? dates.map(date => `${date}\nAttendance / uniform`) : []),
    'Attendance total', 'Uniform total',
    ...ASSESSMENT_FIELDS.map(field => ASSESSMENT_LABELS[field]),
  ]];

  const body = rows.map(row => {
    const totals = gradingTotals(row.meetings);
    return [
      `${row.student.displayName}${row.student.rosterNumber ? ` #${row.student.rosterNumber}` : ''}`,
      `${row.student.schoolGrade} · ${row.student.section}`,
      ...(mode === 'detailed' ? dates.map(date => {
        const meeting = row.meetings.find(item => item.date === date);
        if (!meeting) return '— / —';
        const flag = meeting.attendance === 'Absent' ? ' (Absent)' : meeting.attendance === 'Excused' ? ' (Excused)' : '';
        return `${score(attendancePoints(meeting.attendance))} / ${score(meeting.uniformScore)}${flag}`;
      }) : []),
      totals.attendanceRecorded ? score(totals.attendance) : '—',
      totals.uniformRecorded ? score(totals.uniform + totals.attendance) : '—',
      ...ASSESSMENT_FIELDS.map(field => score(row.assessment?.[field])),
    ];
  });

  autoTable(doc, {
    startY: 58,
    head, body,
    styles: { fontSize: mode === 'detailed' && dates.length > 6 ? 6 : 8, cellPadding: 3, valign: 'middle' },
    headStyles: { fillColor: [23, 37, 84], textColor: 255, fontStyle: 'bold' },
    margin: { left: 20, right: 20 },
    didDrawPage: () => {
      doc.setFontSize(8);
      doc.setTextColor(140);
      doc.text(`Page ${doc.getCurrentPageInfo().pageNumber}`, doc.internal.pageSize.getWidth() - 50, doc.internal.pageSize.getHeight() - 14);
      doc.setTextColor(0);
    },
  });

  return doc.output('blob');
}
