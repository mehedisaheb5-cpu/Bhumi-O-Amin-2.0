/**
 * ধাপ ৭ — রিপোর্টের তথ্য (তথ্য দিন → দেখুন → পাঠান)।
 *
 * তথ্যগুলো রিপোর্ট-রেকর্ড থেকে আলাদা — প্রতি রিপোর্টের জন্য ফোনের
 * localStorage-এ থাকে (`bhumi_report_step7_<reportId>`)। আলাদা রাখার কারণ:
 * রিপোর্ট-রেকর্ডের হিসাব (শতাংশ/ক্ষেত্রফল) জরিপের সাথে না মিললে
 * `ensureReportMatchesSurvey` নিজে থেকে নতুন করে বানায় — ফর্মে লেখা মান
 * রেকর্ডে বসালে ব্যবহারকারীর বদলানো তথ্য উল্টে যেত। এখানে লেখা তথ্য
 * যেমন লেখা হয় তেমনই থাকে; ডিফল্ট মান শুধু প্রথমবার রেকর্ড/প্রোফাইল
 * থেকে নেওয়া হয়।
 */
import { convertAreaToSqFt, convertSqFtToAreaUnit, roundClean } from './land-units';
import { EN_MONTHS_BN, toBnDigits } from './banglaDate';
import { getProfile } from './profileStore';
import type { SurveyReportRecord } from '../types';

/** পরিমাপের ধরন — পাতা ২-এর ৩ অপশন */
export type MeasureType = 'possession' | 'mouza-map' | 'division';
export const MEASURE_TYPES: { id: MeasureType; label: string; hint: string }[] = [
  { id: 'possession', label: 'দখল পরিমাপ', hint: 'মাঠে দখল মেপে রিপোর্ট' },
  { id: 'mouza-map', label: 'মৌজা ম্যাপ পরিমাপ', hint: 'নকশা থেকে মেপে রিপোর্ট' },
  { id: 'division', label: 'ভাগ-বন্টন', hint: 'অংশ ভাগ করে রিপোর্ট' },
];
export const MEASURE_TYPE_LABEL: Record<MeasureType, string> = {
  possession: 'দখল পরিমাপ',
  'mouza-map': 'মৌজা ম্যাপ পরিমাপ',
  division: 'ভাগ-বন্টন',
};

/** পাতা ৩-এর চিত্রের আকার (ডেমোর মতো: ছোট ৫৫% / মাঝারি ৭২% / বড় ৯০%) */
export type FigureSize = 'small' | 'medium' | 'large';
export const FIGURE_SIZE_PCT: Record<FigureSize, number> = { small: 55, medium: 72, large: 90 };
export const FIGURE_SIZES: { id: FigureSize; label: string }[] = [
  { id: 'small', label: 'ছোট' },
  { id: 'medium', label: 'মাঝারি' },
  { id: 'large', label: 'বড়' },
];

/** পাতা ১-এর ফুটারের পুরোনো ডিসক্লেইমার — Founder বদলাতে বলেননি, যেমন আছে তেমনই */
export const REPORT_FOOTER_DISCLAIMER =
  'এই রিপোর্ট মাঠ পর্যায়ের দখল পরিমাপের ভিত্তিতে তৈরি; সরকারি নকশার বিকল্প নয়।';

export interface Step7Data {
  /** হেডিং — সার্ভেয়ার (আমিন সাহেব / ব্যবহারকারী)-এর তথ্য (#১১২)। ডিফল্ট প্রোফাইল থেকে। */
  surveyor: { name: string; address: string; phone: string };
  /** গ্রাহকের তথ্য */
  client: { name: string; address: string; phone: string };
  /** জমির তথ্য */
  land: { mouza: string; khatianNo: string; dagNo: string; deedNo: string };
  /** জমির পরিমাণ — একটায় লিখলে বাকি দুটো হিসাব হয় */
  units: { decimal: number; katha: number; bigha: number };
  measureType: MeasureType;
  /** বাকি তথ্য — চৌহদ্দি + মন্তব্য */
  chouhoddi: { n: string; s: string; e: string; w: string };
  comments: string;
  /** বাহুর পরিমাপের ওভাররাইড (ফুটে) — না দিলে চিত্রের আসল মাপ দেখায় */
  sides: { n?: number; s?: number; e?: number; w?: number };
  figureSize: FigureSize;
}

export function defaultStep7(report: SurveyReportRecord): Step7Data {
  const p = getProfile();
  return {
    surveyor: { name: p.name || '', address: p.address || '', phone: p.phone || '' },
    client: { name: report.clientName || '', address: '', phone: report.clientPhone || '' },
    land: {
      mouza: report.mouza || '',
      khatianNo: report.khatianNo || '',
      dagNo: report.dagNo || '',
      deedNo: '',
    },
    units: {
      decimal: roundClean(report.decimal || 0, 2),
      katha: roundClean(report.katha || 0, 2),
      bigha: roundClean(report.bigha || 0, 2),
    },
    measureType: 'possession',
    chouhoddi: { n: '', s: '', e: '', w: '' },
    comments: report.notes || '',
    sides: {},
    figureSize: 'medium',
  };
}

const key = (reportId: string) => `bhumi_report_step7_${reportId}`;

export function loadStep7(report: SurveyReportRecord): Step7Data {
  const d = defaultStep7(report);
  try {
    const raw = localStorage.getItem(key(report.id));
    if (!raw) return d;
    const saved = JSON.parse(raw) as Partial<Step7Data>;
    return {
      ...d,
      ...saved,
      surveyor: { ...d.surveyor, ...(saved.surveyor || {}) },
      client: { ...d.client, ...(saved.client || {}) },
      land: { ...d.land, ...(saved.land || {}) },
      units: { ...d.units, ...(saved.units || {}) },
      chouhoddi: { ...d.chouhoddi, ...(saved.chouhoddi || {}) },
      sides: { ...(saved.sides || {}) },
    };
  } catch {
    return d;
  }
}

export function saveStep7(reportId: string, data: Step7Data): void {
  try {
    localStorage.setItem(key(reportId), JSON.stringify(data));
  } catch {
    /* ভরা থাকলে চুপচাপ — ফর্মের মান স্ক্রিনেই থাকে */
  }
}

/** একক রূপান্তর — ১ কাঠা = ৭২০ বর্গফুট, ১ বিঘা = ১৪,৪০০ বর্গফুট, ১ শতাংশ = ৪৩৫.৬ বর্গফুট */
export function unitsFromDecimal(decimal: number): Step7Data['units'] {
  const sqft = convertAreaToSqFt(decimal || 0, 'decimal');
  return {
    decimal: roundClean(decimal || 0, 2),
    katha: roundClean(convertSqFtToAreaUnit(sqft, 'katha'), 2),
    bigha: roundClean(convertSqFtToAreaUnit(sqft, 'bigha'), 2),
  };
}
export function unitsFromKatha(katha: number): Step7Data['units'] {
  const sqft = convertAreaToSqFt(katha || 0, 'katha');
  return {
    decimal: roundClean(convertSqFtToAreaUnit(sqft, 'decimal'), 2),
    katha: roundClean(katha || 0, 2),
    bigha: roundClean(convertSqFtToAreaUnit(sqft, 'bigha'), 2),
  };
}
export function unitsFromBigha(bigha: number): Step7Data['units'] {
  const sqft = convertAreaToSqFt(bigha || 0, 'bigha');
  return {
    decimal: roundClean(convertSqFtToAreaUnit(sqft, 'decimal'), 2),
    katha: roundClean(convertSqFtToAreaUnit(sqft, 'katha'), 2),
    bigha: roundClean(bigha || 0, 2),
  };
}

/** ফুট (দশমিক) → ফুট + ইঞ্চি */
export function ftToFtIn(ft: number): { ft: number; inch: number } {
  const totalIn = Math.round((ft || 0) * 12);
  return { ft: Math.floor(totalIn / 12), inch: totalIn % 12 };
}
/** ফুট + ইঞ্চি → ফুট (দশমিক) */
export function ftInToFt(ft: number, inch: number): number {
  return roundClean((ft || 0) + (inch || 0) / 12, 2);
}

/** YYYY-MM-DD → "৮ ডিসেম্বর ২০২৬" */
export function formatReportDateBn(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || '');
  if (!m) return iso || '';
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (!mo || mo < 1 || mo > 12) return iso;
  return `${toBnDigits(d)} ${EN_MONTHS_BN[mo - 1]} ${toBnDigits(y)}`;
}

/** শতাংশ → কানি + গন্ডা (ফেনী: ১ কানি = ২০ গন্ডা = ৩৯.৬৭ শতাংশ) */
export function decimalToKaniGonda(decimal: number): { kani: number; gonda: number } {
  const d = decimal || 0;
  const kani = Math.floor(d / 39.67);
  const gonda = roundClean((d - kani * 39.67) / 1.9835, 1);
  return { kani, gonda };
}
