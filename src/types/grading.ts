export type Quarter = 1 | 2 | 3 | 4;
export type GradeAttendance = '' | 'Present' | 'Late' | 'Absent' | 'Excused';
export interface GradingStudent {
  id: string;
  orgId: string;
  clubId: string;
  schoolYear: string;
  displayName: string;
  rosterNumber: string;
  schoolGrade: string;
  section: string;
  memberId: string; // Optional link; workbook nicknames need not create incomplete member profiles.
}
export interface GradingMeeting {
  id: string;
  orgId: string;
  clubId: string;
  studentId: string;
  quarter: Quarter;
  date: string;
  attendance: GradeAttendance;
  uniformScore: number | null;
  uniformMax: 70 | 80;
}
export const ASSESSMENT_FIELDS = ['inductionScore', 'drillScore', 'marchingExamScore', 'pledgeLawScore'] as const;
export type AssessmentField = typeof ASSESSMENT_FIELDS[number];
export const ASSESSMENT_LABELS: Record<AssessmentField, string> = {
  inductionScore: 'Induction ceremony', drillScore: 'Marching & drill',
  marchingExamScore: 'Marching exam', pledgeLawScore: 'Pledge & Law',
};
export interface GradingAssessment {
  id: string;
  orgId: string;
  clubId: string;
  studentId: string;
  quarter: Quarter;
  inductionScore: number | null;
  drillScore: number | null;
  marchingExamScore: number | null;
  pledgeLawScore: number | null;
}
export interface ImportStudent {
  displayName: string;
  rosterNumber: string;
  schoolGrade: string;
  section: string;
  meetings: Omit<GradingMeeting, 'id' | 'orgId' | 'clubId' | 'studentId' | 'quarter'>[];
  assessments: Record<AssessmentField, number | null>;
}
export interface GradingImport {
  students: ImportStudent[];
  warnings: string[];
  format: 'legacy' | 'gradebook';
  schoolYear?: string;
  quarter?: Quarter;
}
