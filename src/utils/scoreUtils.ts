import { AttendanceStatus, ClubEvent } from '../types/club';

export const ATTENDANCE_SCORE = 10;

export const MEMBER_UNIFORM_ITEMS = [
  { key: 'topsPass', label: 'Tops (Polo)' },
  { key: 'pantsPass', label: 'Pants' },
  { key: 'beltPass', label: 'Belt' },
  { key: 'socksPass', label: 'Socks' },
  { key: 'shoesPass', label: 'Shoes' },
  { key: 'neckerchiefPass', label: 'Neckerchief' },
  { key: 'sliderPass', label: 'Slider' },
  { key: 'capCordSashPatchesPass', label: 'Cap/Cord/Sash/Patches' },
] as const;

export type UniformItemKey = (typeof MEMBER_UNIFORM_ITEMS)[number]['key'];
export type UniformTicks = Record<UniformItemKey, boolean>;

export const CAP_CORD_SASH_PATCHES_KEY: UniformItemKey = 'capCordSashPatchesPass';

// Every uniform item, including Cap/Cord/Sash/Patches, is a flat 10 marks —
// attendance is tracked and scored separately, never divided into these.
export const UNIFORM_ITEM_SCORE = 10;

export const MEMBER_REGULAR_UNIFORM_ITEMS = MEMBER_UNIFORM_ITEMS.filter(item => item.key !== CAP_CORD_SASH_PATCHES_KEY);

export function isInvestitureEvent(eventType: ClubEvent['type']): boolean {
  return eventType === 'Investiture';
}

// Returns only the items that count for this event type: Cap/Cord/Sash/Patches
// is part of the formal Investiture uniform and does not apply otherwise.
export function memberUniformItemsFor(eventType: ClubEvent['type']) {
  return isInvestitureEvent(eventType) ? MEMBER_UNIFORM_ITEMS : MEMBER_REGULAR_UNIFORM_ITEMS;
}

// The uniform checklist's full mark: 70 for the 7 regular items, 80 at
// Investiture with Cap/Cord/Sash/Patches added — attendance is not part of
// this mark; it's scored and shown separately.
export function getMemberMaxScore(eventType: ClubEvent['type']): number {
  return memberUniformItemsFor(eventType).length * UNIFORM_ITEM_SCORE;
}

export interface MemberScoreResult {
  attendanceScore: number;
  totalScore: number;
  maxScore: number;
}

// totalScore is the uniform checklist only (each ticked item worth a flat
// 10), out of 70/80. attendanceScore is reported alongside it but kept out
// of totalScore and maxScore entirely, per the club's rubric.
export function calculateMemberScore(
  eventType: ClubEvent['type'],
  attendanceStatus: AttendanceStatus | undefined,
  ticks: UniformTicks
): MemberScoreResult {
  for (const { key } of MEMBER_UNIFORM_ITEMS) {
    if (typeof ticks[key] !== 'boolean') {
      throw new Error(`"${key}" must be ticked or unticked.`);
    }
  }
  const items = memberUniformItemsFor(eventType);
  const maxScore = items.length * UNIFORM_ITEM_SCORE;
  const attendanceScore = attendanceStatus === 'Present' || attendanceStatus === 'Late' ? ATTENDANCE_SCORE : 0;
  const totalScore = items.reduce((sum, item) => sum + (ticks[item.key] ? UNIFORM_ITEM_SCORE : 0), 0);
  return { attendanceScore, totalScore, maxScore };
}

export const DRILL_COMMANDS = [
  { key: 'fallIn', label: 'Fall In' },
  { key: 'coverDressRightDress', label: 'Cover / Dress Right Dress' },
  { key: 'recoverReadyFront', label: 'Recover / Ready Front' },
  { key: 'paradeRest', label: 'Parade Rest' },
  { key: 'countOff', label: 'Count Off' },
  { key: 'attention', label: 'Attention' },
  { key: 'leftRightFace', label: 'Left Face / Right Face' },
  { key: 'aboutFace', label: 'About Face' },
  { key: 'markTimeMarch', label: 'Mark Time March' },
  { key: 'forwardMarch', label: 'Forward March' },
  { key: 'readyHalt', label: 'Ready Halt' },
  { key: 'presentArms', label: 'Present Arms' },
  { key: 'orderArms', label: 'Order Arms' },
  { key: 'dismiss', label: 'Dismiss' },
] as const;

export type DrillCommandKey = (typeof DRILL_COMMANDS)[number]['key'];
export type DrillCommandScores = Record<DrillCommandKey, number>;

export const MAX_COMMAND_SCORE = 10;
export const DRILL_MAX_SCORE = DRILL_COMMANDS.length * MAX_COMMAND_SCORE; // 140

export interface DrillScoreResult {
  commandSubtotal: number;
  totalScore: number;
  maxScore: number;
}

// Each command is the evaluator's own 0-10 judgment call (not a tick). The two
// demerit fields are raw points the evaluator deducts directly — no cap on
// how many points a demerit can cost, the total just floors at 0.
export function calculateDrillScore(
  commandScores: DrillCommandScores,
  demeritUnitCaptain: number,
  demeritMembers: number
): DrillScoreResult {
  for (const { key, label } of DRILL_COMMANDS) {
    const value = commandScores[key];
    if (!Number.isInteger(value) || value < 0 || value > MAX_COMMAND_SCORE) {
      throw new Error(`"${label}" must be a whole number between 0 and ${MAX_COMMAND_SCORE}.`);
    }
  }
  for (const [label, value] of [['Demerit (Unit Captain)', demeritUnitCaptain], ['Demerit (Members)', demeritMembers]] as const) {
    if (!Number.isFinite(value) || value < 0) {
      throw new Error(`"${label}" must be a number of 0 or more.`);
    }
  }
  const commandSubtotal = DRILL_COMMANDS.reduce((sum, cmd) => sum + commandScores[cmd.key], 0);
  const totalScore = Math.max(0, commandSubtotal - demeritUnitCaptain - demeritMembers);
  return { commandSubtotal, totalScore, maxScore: DRILL_MAX_SCORE };
}
