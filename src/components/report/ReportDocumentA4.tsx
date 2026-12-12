import React, { useState, useMemo, useEffect } from 'react';
import { SurveyReportRecord, Language, SurveyDrawing, PlotMeta } from '../../types';
import { formatNumberByLang, roundClean } from '../../lib/land-units';
import { findPlotRings } from '../../lib/plotRings';
import { reportDrawingFor } from '../../lib/bahuDraftStore';
import {
  FIGURE_SIZE_PCT,
  MEASURE_TYPES,
  MEASURE_TYPE_LABEL,
  REPORT_FOOTER_DISCLAIMER,
  decimalToKaniGonda,
  formatReportDateBn,
  ftInToFt,
  ftToFtIn,
  loadStep7,
  saveStep7,
  unitsFromDecimal,
  type MeasureType,
  type Step7Data,
} from '../../lib/reportStep7';

interface Props {
  report: SurveyReportRecord;
  lang: Language;
  /** ধাপ ৭-এর তথ্য — স্ক্রিন থেকে আসে; না দিলে নিজে লোড করে (standalone ব্যবহার/টেস্ট) */
  step7?: Step7Data;
  onStep7Change?: (patch: Partial<Step7Data>) => void;
  /** দেখুন-ধাপে কোন পাতা দেখাবে (প্রিন্ট/এক্সপোর্টে সব পাতাই আসে) — ডিফল্ট ১ */
  viewPage?: 1 | 2 | 3;
}

type SideDir = 'n' | 's' | 'e' | 'w';
const SIDE_DIRS: SideDir[] = ['n', 's', 'e', 'w'];
const SIDE_LABEL: Record<SideDir, string> = { n: 'উত্তর', s: 'দক্ষিণ', e: 'পূর্ব', w: 'পশ্চিম' };

/** বাহুর দিক — চিত্রে বাহুটা কোন দিকে (কেন্দ্রের সাপেক্ষে) */
const sideDir = (a: any, b: any, cx: number, cy: number): SideDir => {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const mx = (a.x + b.x) / 2;
  const my = (a.y + b.y) / 2;
  if (Math.abs(dx) >= Math.abs(dy)) return my < cy ? 'n' : 's';
  return mx > cx ? 'e' : 'w';
};

export const ReportDocumentA4: React.FC<Props> = ({ report, lang, step7: step7Prop, onStep7Change, viewPage }) => {
  const dateBn = formatReportDateBn(report.reportDate);
  // স্ক্রিন step7 না দিলে (standalone/টেস্ট) নিজে লোড করে নিজেই সেভ করে
  const [internalStep7, setInternalStep7] = useState<Step7Data>(() => loadStep7(report));
  const step7 = step7Prop ?? internalStep7;
  const changeStep7 = (patch: Partial<Step7Data>) => {
    if (onStep7Change) {
      onStep7Change(patch);
    } else {
      setInternalStep7((prev) => {
        const next = { ...prev, ...patch };
        saveStep7(report.id, next);
        return next;
      });
    }
  };
  const viewPageEff = viewPage ?? 1;

  const [drawing, setDrawing] = useState<SurveyDrawing | null>(null);
  const [plotMetas, setPlotMetas] = useState<PlotMeta[]>([]);
  useEffect(() => {
    // এই জরিপের সঠিক নকশা (বাহু/চিত্র ভিত্তিক); না পেলে পুরনো নিয়মে ক্যানভাস
    try {
      const own = reportDrawingFor(report.surveyId);
      if (own) {
        setDrawing({ segments: own.segments, plots: own.plots, updatedAt: Date.now() } as SurveyDrawing);
        setPlotMetas(own.plots || []);
      } else {
        const raw = localStorage.getItem('bhumi_possession_drawing_v1');
        if (raw) {
          const d = JSON.parse(raw);
          if (d.segments) {
            setDrawing(d);
            if (Array.isArray(d.plots)) setPlotMetas(d.plots);
          }
        }
      }
    } catch {}
  }, [report.id, report.surveyId]);

  const plots = useMemo(() => {
    const segs = (drawing?.segments || []) as any[];
    if (!segs.length) return [];
    // ক্যানভাসের মতোই রিং খোঁজা — বাহু ভাগ হলে (বন্টন) নিচের প্লটও ধরা পড়ে
    return findPlotRings(segs).map((r) => ({ id: r.id, pts: r.pts, sides: r.sidesFt, cx: r.cx, cy: r.cy }));
  }, [drawing]);

  // লেখার মাপ নকশার আকারের অনুপাতে — বড়/ছোট নকশায় একই রকম পড়া যায়
  const rawBox = useMemo(() => {
    const segs = drawing?.segments || [];
    if (!segs.length) return { minX: 0, maxX: 400, minY: 0, maxY: 400 };
    let minX = Infinity,
      maxX = -Infinity,
      minY = Infinity,
      maxY = -Infinity;
    for (const sg of segs as any[]) {
      minX = Math.min(minX, sg.x1, sg.x2);
      maxX = Math.max(maxX, sg.x1, sg.x2);
      minY = Math.min(minY, sg.y1, sg.y2);
      maxY = Math.max(maxY, sg.y1, sg.y2);
    }
    return { minX, maxX, minY, maxY };
  }, [drawing]);
  const fs = useMemo(() => {
    const span = Math.max(40, rawBox.maxX - rawBox.minX, rawBox.maxY - rawBox.minY);
    return { side: span * 0.042, dag: span * 0.06, dec: span * 0.05, gap: span * 0.03, stroke: span * 0.006 };
  }, [rawBox]);
  /** দৃশ্যমান প্লটগুলোর বাউন্ডিং বক্স — মুছে যাওয়া প্লটের দাগ চিত্রে না থাকলেও
   *  সব সেগমেন্টের বাউন্ডিং বক্স (rawBox) পুরনো জায়গা ধরে রাখে, তাই চিত্র
   *  নিচে সরে যায়; দৃশ্যমান প্লটেই ফিট করলে চিত্র ফ্রেমের সেন্টারে আসে।
   *  সব দাগই কোনো না কোনো প্লটে থাকলে (৩-প্লটের ক্ষেত্রে) rawBox-এর সমান — আগের মতোই দেখায়।
   *  প্লট না থাকলে (শুধু দাগ) আগের rawBox-ই থাকে। */
  const visibleBox = useMemo(() => {
    if (!plots.length) return rawBox;
    let minX = Infinity,
      maxX = -Infinity,
      minY = Infinity,
      maxY = -Infinity;
    for (const pl of plots as any[]) {
      for (const pt of pl.pts as any[]) {
        minX = Math.min(minX, pt.x);
        maxX = Math.max(maxX, pt.x);
        minY = Math.min(minY, pt.y);
        maxY = Math.max(maxY, pt.y);
      }
    }
    if (!isFinite(minX) || !isFinite(minY)) return rawBox;
    return { minX, maxX, minY, maxY };
  }, [plots, rawBox]);
  const bounds = useMemo(() => {
    // বাহুর মাপের লেখা দাগের বাইরে বসে — তার জায়গা রাখি
    const pad = fs.gap + fs.side * 1.6;
    return { minX: visibleBox.minX - pad, maxX: visibleBox.maxX + pad, minY: visibleBox.minY - pad, maxY: visibleBox.maxY + pad };
  }, [visibleBox, fs]);
  /** বাহুর মাপের লেখা: দাগের মাঝ থেকে প্লটের বাইরের দিকে সরিয়ে, একই দাগ একবার।
   *  ধাপ ৭-এর বাহুর টেবিলে লেখা মান (step7.sides) থাকলে প্রথম প্লটের লেবেলে সেটাই দেখায়। */
  const sideLabels = useMemo(() => {
    const out: { key: string; x: number; y: number; ang: number; txt: string; onLine: boolean }[] = [];
    const seen = new Set<string>();
    const midKey = (a: any, b: any) => [Math.round((a.x + b.x) / 2), Math.round((a.y + b.y) / 2)].join(',');
    // দুই প্লটের মাঝের (যৌথ) দাগ — লেখা দাগের ঠিক উপরে বসে (সাদা আভায়), কোনো প্লটের ভেতরে ঢোকে না;
    // তবে মাঝখানে বসলে সরু প্লটের লেখা ঢেকে যায় বলে প্রান্তের দিকে সরানো হয় (নিচে put-এ)
    const useCount = new Map<string, number>();
    for (const pl of plots as any[])
      pl.pts.forEach((pt: any, i: number) => {
        const k = midKey(pt, pl.pts[(i + 1) % pl.pts.length]);
        useCount.set(k, (useCount.get(k) || 0) + 1);
      });
    const ftInTxt = (ft: number) => {
      const t = Math.round(ft * 12);
      const f = Math.floor(t / 12),
        i = t % 12;
      return i ? `${f}′ ${i}″` : `${f}′`;
    };
    const put = (a: any, b: any, len: number, cx: number, cy: number, dir: SideDir | null) => {
      if (!(len > 0) && !(dir && step7.sides[dir] != null)) return;
      const k = midKey(a, b);
      if (seen.has(k)) return;
      seen.add(k);
      // বাহুর টেবিলের ওভাররাইড (প্রথম প্লটের বাহুতেই)
      const shownLen = dir && step7.sides[dir] != null ? step7.sides[dir]! : len;
      if (!(shownLen > 0)) return;
      const labelTxt = ftInTxt(shownLen);
      const mx = (a.x + b.x) / 2,
        my = (a.y + b.y) / 2;
      const dx = b.x - a.x,
        dy = b.y - a.y,
        L = Math.hypot(dx, dy) || 1;
      let nx = -dy / L,
        ny = dx / L;
      if ((mx - cx) * nx + (my - cy) * ny < 0) {
        nx = -nx;
        ny = -ny;
      } // বাইরের দিকে
      const shared = (useCount.get(k) || 0) > 1;
      const off = shared ? 0 : fs.gap + fs.side * 0.55;
      // যৌথ দাগ (দুই প্লটের মাঝের): লেখা দাগের মাঝখানে বসলে সরু প্লটের
      // দাগ-নম্বর/শতাংশ লেখার সঙ্গে মিশে যায় — তাই দাগের উপরের/বামের
      // প্রান্তের দিকে সরিয়ে বসাই (দাগের উপরেই থাকে, শুধু জায়গা বদলায়)
      let lx = mx,
        ly = my;
      if (shared) {
        const labelHalf = labelTxt.length * fs.side * 0.25;
        const shift = Math.min(L * 0.3, Math.max(0, L / 2 - labelHalf - 2));
        if (shift > 0) {
          const ux = dx / L,
            uy = dy / L;
          const s = Math.abs(dy) >= Math.abs(dx) ? (dy >= 0 ? -1 : 1) : dx >= 0 ? -1 : 1;
          lx = mx + ux * s * shift;
          ly = my + uy * s * shift;
        }
      }
      let ang = (Math.atan2(dy, dx) * 180) / Math.PI;
      if (ang > 90) ang -= 180;
      if (ang < -90) ang += 180;
      if (Math.abs(Math.abs(ang) - 90) < 45) ang = -90; // খাড়া বাহু সব এক দিকে (−90°, নিচ থেকে ওপরে)
      out.push({ key: k, x: lx + nx * off, y: ly + ny * off, ang, txt: labelTxt, onLine: off === 0 });
    };
    if (plots.length) {
      for (let pi = 0; pi < plots.length; pi++) {
        const pl = plots[pi] as any;
        pl.pts.forEach((pt: any, i: number) => {
          const nxt = pl.pts[(i + 1) % pl.pts.length];
          const dir = pi === 0 ? sideDir(pt, nxt, pl.cx, pl.cy) : null;
          put(pt, nxt, pl.sides[i], pl.cx, pl.cy, dir);
        });
      }
    } else {
      const cx = (rawBox.minX + rawBox.maxX) / 2,
        cy = (rawBox.minY + rawBox.maxY) / 2;
      for (const sg of (drawing?.segments || []) as any[])
        put({ x: sg.x1, y: sg.y1 }, { x: sg.x2, y: sg.y2 }, sg.lengthFt, cx, cy, null);
    }
    return out;
  }, [plots, drawing, rawBox, fs, step7.sides]);

  const tafsils = useMemo(() => {
    if (plots.length) {
      return plots.map((pl: any, idx: number) => {
        const meta = plotMetas.find((m) => m.id === pl.id);
        const sides = pl.sides.filter((v: any) => typeof v === 'number' && v > 0);
        let dec = '—';
        let decNum = 0;
        if (sides.length >= 4) {
          const a = pl.sides[0] || 0,
            b = pl.sides[1] || 0,
            c = pl.sides[2] || 0,
            d = pl.sides[3] || 0;
          const sq = ((a + c) / 2) * ((b + d) / 2);
          dec = (sq / 435.6).toFixed(2);
          decNum = sq / 435.6;
        }
        return { dag: meta?.dagNo || `${342 + idx}`, dec, decNum, name: meta?.title || `প্লট ${idx + 1}` };
      });
    }
    // D: fallback to occupation 4-sides plots if no drawing segments
    if (report.plots && report.plots.length > 0) {
      return report.plots.map((p, idx) => ({
        dag: p.dagNo || `${342 + idx}`,
        dec: p.decimal !== null ? p.decimal.toFixed(2) : '—',
        decNum: p.decimal !== null ? p.decimal : 0,
        name: p.plotName || `প্লট ${idx + 1}`,
      }));
    }
    return [
      {
        dag: report.dagNo || '—',
        dec: formatNumberByLang(roundClean(report.decimal, 2), lang),
        decNum: report.decimal || 0,
        name: report.title,
      },
    ];
  }, [plots, plotMetas, report, lang]);
  // মোট = প্রতিটি প্লটের আসল (গোল না করা) শতাংশের যোগফল — গোল করা মান যোগ করলে ৬.৮৮/৬.৮৯ গরমিল হয়
  const totalDec = useMemo(() => tafsils.reduce((s, t) => s + (t.decNum || 0), 0).toFixed(2), [tafsils]);

  /** বাহুর টেবিলের ডিফল্ট মান — চিত্রের প্রথম প্লটের বাহু (দিক অনুযায়ী),
   *  না থাকলে রিপোর্টের প্লটের উত্তর/দক্ষিণ/পূর্ব/পশ্চিম বাহু */
  const sideDefaults = useMemo(() => {
    const out: Record<SideDir, number> = { n: 0, s: 0, e: 0, w: 0 };
    const p0 = (plots as any[])[0];
    if (p0) {
      const seenDir = new Set<string>();
      p0.pts.forEach((pt: any, i: number) => {
        const nxt = p0.pts[(i + 1) % p0.pts.length];
        const d = sideDir(pt, nxt, p0.cx, p0.cy);
        if (!seenDir.has(d)) {
          seenDir.add(d);
          out[d] = p0.sides[i] || 0;
        }
      });
    } else {
      const rp = report.plots && report.plots[0];
      if (rp) {
        out.n = rp.northSide || 0;
        out.s = rp.southSide || 0;
        out.e = rp.eastSide || 0;
        out.w = rp.westSide || 0;
      }
    }
    return out;
  }, [plots, report.plots]);

  const inputStyle: React.CSSProperties = {
    width: '100%',
    border: '1px solid #a7f3d0',
    borderRadius: 4,
    padding: '2px 4px',
    fontSize: 11,
    background: 'rgba(255,255,255,0.9)',
    MozAppearance: 'none' as any,
    WebkitAppearance: 'none' as any,
    appearance: 'none' as any,
  };

  // mobile: auto-zoom to fit viewport so no horizontal scroll (A4 210mm = ~794px) - measured, not guessed
  const [scale, setScale] = useState(1);
  useEffect(() => {
    const calc = () => {
      const vw = window.innerWidth;
      // main has px-3.5 (14px*2=28) + report border 2px*2 + safe 8px → 36px total gutter
      // and leave 2% breathing room so right edge never clips
      const available = Math.max(0, vw - 36);
      const a4px = 794;
      const raw = available / a4px;
      const fitted = raw * 0.97; // 3% safety margin
      if (available < a4px) setScale(Math.max(0.3, Math.min(1, fitted)));
      else setScale(1);
    };
    calc();
    window.addEventListener('resize', calc);
    window.addEventListener('orientationchange', calc);
    return () => {
      window.removeEventListener('resize', calc);
      window.removeEventListener('orientationchange', calc);
    };
  }, []);

  const u = step7.units;
  // ফর্মের মোট ০/খালি হলে চিত্রের হিসাব (totalDec) ব্যবহার করি — পাতা ১ ও পাতা ৩-এর মোট মিলবে;
  // ফর্মে সংখ্যা লেখা থাকলে ফর্মেরটাই থাকবে (বদলাবে না)
  const formUnitsEmpty = !(u.decimal > 0) && !(u.katha > 0) && !(u.bigha > 0);
  const totalDecNum = parseFloat(totalDec) || 0;
  const effUnits = formUnitsEmpty && totalDecNum > 0 ? unitsFromDecimal(totalDecNum) : u;
  const sqftTotal =
    formUnitsEmpty && totalDecNum > 0
      ? roundClean(totalDecNum * 435.6, 0)
      : report.areaSqFt > 0
        ? report.areaSqFt
        : roundClean(u.decimal * 435.6, 0);
  const kg = decimalToKaniGonda(effUnits.decimal);
  /** শতাংশের মান সব জায়গায় একইভাবে — ঠিক ২ ঘর (বাংলায় "১.৫০", ইংরেজিতে "1.50");
   *  '—' যেমন আছে তেমনই থাকে। মান বদলায় না, শুধু দেখানোর ধরন একরকম হয়। */
  const dec2 = (v: number | string): string => {
    const n = typeof v === 'number' ? v : parseFloat(v);
    if (isNaN(n)) return String(v);
    return formatNumberByLang(n.toFixed(2), lang);
  };
  const figPct = FIGURE_SIZE_PCT[step7.figureSize];
  const figAspect = (bounds.maxX - bounds.minX) / Math.max(1, bounds.maxY - bounds.minY);
  const pageTopBar = (pageNo: string) => (
    <div
      style={{
        display: 'flex',
        justifyContent: 'space-between',
        fontSize: 10,
        color: '#475569',
        borderBottom: '1px solid #e2e8f0',
        paddingBottom: 4,
        position: 'relative',
        zIndex: 1,
      }}
    >
      <span>
        রিপোর্ট নং: <b style={{ color: '#052e16' }}>{report.reportNumber}</b>
      </span>
      <span>
        তারিখ: <b style={{ color: '#052e16' }}>{dateBn}</b>
      </span>
      <span>{pageNo}</span>
    </div>
  );

  const setSide = (dir: SideDir, ft: number, inch: number) => {
    changeStep7({ sides: { ...step7.sides, [dir]: ftInToFt(ft, inch) } });
  };
  const sideInput = (dir: SideDir) => {
    const shown = step7.sides[dir] ?? sideDefaults[dir];
    const { ft, inch } = ftToFtIn(shown || 0);
    return (
      <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
        <input
          data-side={`${dir}-ft`}
          type="number"
          inputMode="decimal"
          value={ft || ''}
          placeholder="০"
          aria-label={`${SIDE_LABEL[dir]} বাহু ফুট`}
          onChange={(e) => setSide(dir, parseInt(e.target.value) || 0, inch)}
          style={{ ...inputStyle, width: 64, textAlign: 'center' }}
        />
        <span style={{ fontSize: 10, color: '#64748b' }}>ফুট</span>
        <input
          data-side={`${dir}-in`}
          type="number"
          inputMode="decimal"
          value={inch || ''}
          placeholder="০"
          aria-label={`${SIDE_LABEL[dir]} বাহু ইঞ্চি`}
          onChange={(e) => setSide(dir, ft, parseInt(e.target.value) || 0)}
          style={{ ...inputStyle, width: 52, textAlign: 'center' }}
        />
        <span style={{ fontSize: 10, color: '#64748b' }}>ইঞ্চি</span>
      </div>
    );
  };

  return (
    <div
      className="report-a4-wrap"
      style={{ width: '100%', maxWidth: '100vw', overflowX: 'hidden', display: 'flex', justifyContent: 'center' }}
    >
      <div
        id="report-printable-area"
        style={{
          width: '210mm',
          maxWidth: '210mm',
          margin: '0 auto',
          background: 'white',
          fontFamily: 'Noto Sans Bengali, sans-serif',
          fontSynthesis: 'none',
          zoom: scale as any,
        }}
      >
        {/* ================= PAGE 1 — তথ্য ================= */}
        <div
          className="a4-page"
          data-page="1"
          style={{
            width: '210mm',
            height: '297mm',
            minHeight: '297mm',
            maxHeight: '297mm',
            padding: '4mm',
            boxSizing: 'border-box',
            border: '2px solid #14532d',
            background: 'white',
            position: 'relative',
            overflow: 'hidden',
            pageBreakAfter: 'always',
            breakAfter: 'page',
            pageBreakInside: 'avoid',
            breakInside: 'avoid',
            display: viewPageEff === 1 ? 'flex' : 'none',
            flexDirection: 'column',
            justifyContent: 'space-between',
          }}
        >
          <span
            style={{
              position: 'absolute',
              top: 3,
              left: 3,
              width: 10,
              height: 10,
              background: '#14532d',
              transform: 'rotate(45deg)',
              border: '1px solid white',
            }}
          ></span>
          <span
            style={{
              position: 'absolute',
              top: 3,
              right: 3,
              width: 10,
              height: 10,
              background: '#14532d',
              transform: 'rotate(45deg)',
              border: '1px solid white',
            }}
          ></span>
          <span
            style={{
              position: 'absolute',
              bottom: 3,
              left: 3,
              width: 10,
              height: 10,
              background: '#14532d',
              transform: 'rotate(45deg)',
              border: '1px solid white',
            }}
          ></span>
          <span
            style={{
              position: 'absolute',
              bottom: 3,
              right: 3,
              width: 10,
              height: 10,
              background: '#14532d',
              transform: 'rotate(45deg)',
              border: '1px solid white',
            }}
          ></span>

          {pageTopBar('পৃষ্ঠা ১ / ৩')}

          {/* হেডিং — সার্ভেয়ার (আমিন সাহেব / ব্যবহারকারী)-এর নাম, ঠিকানা, ফোন */}
          <div
            style={{
              display: 'flex',
              gap: 10,
              alignItems: 'center',
              marginTop: 8,
              borderBottom: '2px solid #14532d',
              paddingBottom: 8,
              position: 'relative',
              zIndex: 1,
            }}
          >
            <div
              style={{
                width: 52,
                height: 52,
                borderRadius: '50%',
                background: '#14532d',
                color: 'white',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontSize: 24,
                fontWeight: 900,
                flexShrink: 0,
              }}
            >
              {(step7.surveyor.name || 'আ').trim().charAt(0) || 'আ'}
            </div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 20, fontWeight: 900, color: '#052e16', lineHeight: 1.2 }}>
                {step7.surveyor.name || '—'}
              </div>
              <div style={{ fontSize: 11, color: '#475569', marginTop: 2 }}>
                আমিন · {step7.surveyor.address || '—'}
              </div>
              <div style={{ fontSize: 11, color: '#475569' }}>মোবাইল: {step7.surveyor.phone || '—'}</div>
            </div>
            <div style={{ textAlign: 'right', flexShrink: 0 }}>
              <div style={{ fontSize: 22, fontWeight: 900, lineHeight: 1 }}>
                <span style={{ color: '#14532d' }}>ভূমি ও</span> <span style={{ color: '#c75a0a' }}>আমিন</span>
              </div>
              <div style={{ fontSize: 9, color: '#64748b', marginTop: 3 }}>সঠিক মাপ • নির্ভুল তথ্য</div>
            </div>
          </div>

          <div
            style={{
              textAlign: 'center',
              fontSize: 16,
              fontWeight: 900,
              color: '#052e16',
              marginTop: 10,
              position: 'relative',
              zIndex: 1,
            }}
          >
            {MEASURE_TYPE_LABEL[step7.measureType]} রিপোর্ট
          </div>

          {/* গ্রাহকের তথ্য */}
          <div
            style={{
              marginTop: 10,
              border: '1px solid #14532d',
              borderRadius: 8,
              overflow: 'hidden',
              position: 'relative',
              zIndex: 1,
            }}
          >
            <div style={{ background: '#14532d', color: 'white', fontSize: 12, fontWeight: 700, padding: '6px 10px' }}>
              গ্রাহকের তথ্য
            </div>
            <div style={{ padding: '8px 10px', fontSize: 12, lineHeight: 2, background: '#f0fdf4' }}>
              <div style={{ display: 'flex', gap: 6 }}>
                <span style={{ width: 64, flexShrink: 0, color: '#334155' }}>নাম</span>
                <span>:</span>
                <b>{step7.client.name || '—'}</b>
              </div>
              <div style={{ display: 'flex', gap: 6 }}>
                <span style={{ width: 64, flexShrink: 0, color: '#334155' }}>ঠিকানা</span>
                <span>:</span>
                <span>{step7.client.address || '—'}</span>
              </div>
              <div style={{ display: 'flex', gap: 6 }}>
                <span style={{ width: 64, flexShrink: 0, color: '#334155' }}>ফোন</span>
                <span>:</span>
                <span>{step7.client.phone || '—'}</span>
              </div>
            </div>
          </div>

          {/* জমির তথ্য */}
          <div
            style={{
              marginTop: 10,
              border: '1px solid #14532d',
              borderRadius: 8,
              overflow: 'hidden',
              position: 'relative',
              zIndex: 1,
            }}
          >
            <div style={{ background: '#14532d', color: 'white', fontSize: 12, fontWeight: 700, padding: '6px 10px' }}>
              জমির তথ্য
            </div>
            <div
              style={{
                padding: '8px 10px',
                fontSize: 12,
                lineHeight: 2,
                background: '#f0fdf4',
                display: 'grid',
                gridTemplateColumns: '1fr 1fr',
                gap: '0 16px',
              }}
            >
              <div style={{ display: 'flex', gap: 6 }}>
                <span style={{ width: 64, flexShrink: 0, color: '#334155' }}>মৌজা</span>
                <span>:</span>
                <b>{step7.land.mouza || '—'}</b>
              </div>
              <div style={{ display: 'flex', gap: 6 }}>
                <span style={{ width: 64, flexShrink: 0, color: '#334155' }}>খতিয়ান নং</span>
                <span>:</span>
                <b>{step7.land.khatianNo || '—'}</b>
              </div>
              <div style={{ display: 'flex', gap: 6 }}>
                <span style={{ width: 64, flexShrink: 0, color: '#334155' }}>দাগ নং</span>
                <span>:</span>
                <b>{step7.land.dagNo || '—'}</b>
              </div>
              <div style={{ display: 'flex', gap: 6 }}>
                <span style={{ width: 64, flexShrink: 0, color: '#334155' }}>দলিল নং</span>
                <span>:</span>
                <b>{step7.land.deedNo || '—'}</b>
              </div>
            </div>
          </div>

          {/* পরিমাপের ধরন + মোট পরিমাণ */}
          <div style={{ marginTop: 10, display: 'flex', gap: 10, position: 'relative', zIndex: 1 }}>
            <div
              style={{
                flex: 1,
                border: '1px solid #14532d',
                borderRadius: 8,
                padding: '8px 10px',
                background: '#f0fdf4',
              }}
            >
              <div style={{ fontSize: 11, color: '#475569' }}>পরিমাপের ধরন</div>
              <div style={{ fontSize: 14, fontWeight: 900, color: '#052e16', marginTop: 2 }}>
                {MEASURE_TYPE_LABEL[step7.measureType]}
              </div>
            </div>
            <div
              style={{
                flex: 1,
                border: '1px solid #14532d',
                borderRadius: 8,
                padding: '8px 10px',
                background: '#fffbeb',
                textAlign: 'center',
              }}
            >
              <div style={{ fontSize: 11, color: '#475569' }}>মোট পরিমাণ</div>
              <div style={{ fontSize: 18, fontWeight: 900, color: '#b91c1c', marginTop: 2 }}>
                {dec2(effUnits.decimal)} শতাংশ
              </div>
              <div style={{ fontSize: 11, color: '#334155', marginTop: 2 }}>
                {formatNumberByLang(roundClean(effUnits.katha, 2), lang)} কাঠা ·{' '}
                {formatNumberByLang(roundClean(effUnits.bigha, 2), lang)} বিঘা
              </div>
              <div style={{ fontSize: 11, color: '#334155' }}>
                {formatNumberByLang(Math.round(sqftTotal), lang)} বর্গফুট · {formatNumberByLang(kg.kani, lang)} কানি{' '}
                {formatNumberByLang(kg.gonda, lang)} গন্ডা
              </div>
            </div>
          </div>

          {/* স্বাক্ষর */}
          <div
            style={{
              marginTop: 0,
              paddingTop: 16,
              display: 'flex',
              gap: 24,
              position: 'relative',
              zIndex: 1,
            }}
          >
            <div style={{ flex: 1, textAlign: 'center', fontSize: 11 }}>
              <div style={{ height: 36, borderBottom: '1px solid #334155', marginBottom: 4 }}></div>
              <div style={{ fontWeight: 700, color: '#14532d' }}>দখলদারের স্বাক্ষর</div>
              <div style={{ fontSize: 10, color: '#64748b' }}>{step7.client.name || ''}</div>
            </div>
            <div style={{ flex: 1, textAlign: 'center', fontSize: 11 }}>
              <div style={{ height: 36, borderBottom: '1px solid #334155', marginBottom: 4 }}></div>
              <div style={{ fontWeight: 700, color: '#14532d' }}>আমিনের স্বাক্ষর</div>
              <div style={{ fontSize: 10, color: '#64748b' }}>{step7.surveyor.name || ''}</div>
            </div>
          </div>
          <div
            style={{
              marginTop: 12,
              fontSize: 9,
              color: '#334155',
              border: '1px solid #14532d',
              padding: 8,
              background: '#f0fdf4',
              borderRadius: 6,
              textAlign: 'center',
              position: 'relative',
              zIndex: 1,
            }}
          >
            {REPORT_FOOTER_DISCLAIMER}
          </div>
        </div>

        {/* ================= PAGE 2 — পরিমাপ ================= */}
        <div
          className="a4-page"
          data-page="2"
          style={{
            width: '210mm',
            height: '297mm',
            minHeight: '297mm',
            maxHeight: '297mm',
            padding: '4mm',
            boxSizing: 'border-box',
            border: '2px solid #14532d',
            background: 'white',
            position: 'relative',
            overflow: 'hidden',
            pageBreakAfter: 'always',
            breakAfter: 'page',
            pageBreakInside: 'avoid',
            breakInside: 'avoid',
            display: viewPageEff === 2 ? undefined : 'none',
            flexDirection: 'column',
          }}
        >
          <span
            style={{
              position: 'absolute',
              top: 3,
              left: 3,
              width: 10,
              height: 10,
              background: '#14532d',
              transform: 'rotate(45deg)',
              border: '1px solid white',
            }}
          ></span>
          <span
            style={{
              position: 'absolute',
              top: 3,
              right: 3,
              width: 10,
              height: 10,
              background: '#14532d',
              transform: 'rotate(45deg)',
              border: '1px solid white',
            }}
          ></span>
          <span
            style={{
              position: 'absolute',
              bottom: 3,
              left: 3,
              width: 10,
              height: 10,
              background: '#14532d',
              transform: 'rotate(45deg)',
              border: '1px solid white',
            }}
          ></span>
          <span
            style={{
              position: 'absolute',
              bottom: 3,
              right: 3,
              width: 10,
              height: 10,
              background: '#14532d',
              transform: 'rotate(45deg)',
              border: '1px solid white',
            }}
          ></span>

          {pageTopBar('পৃষ্ঠা ২ / ৩')}

          <div
            style={{
              textAlign: 'center',
              fontSize: 14,
              fontWeight: 900,
              color: '#052e16',
              marginTop: 10,
              position: 'relative',
              zIndex: 1,
            }}
          >
            পরিমাপের বিবরণ — দাগ {step7.land.dagNo || report.dagNo || '—'}
          </div>

          {/* পরিমাপের ধরন — ৩ অপশন */}
          <div style={{ marginTop: 10, position: 'relative', zIndex: 1 }}>
            <div style={{ fontSize: 12, fontWeight: 700, color: '#14532d', marginBottom: 6 }}>পরিমাপের ধরন</div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 8 }}>
              {MEASURE_TYPES.map((t) => {
                const active = step7.measureType === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    data-measure-type={t.id}
                    onClick={() => changeStep7({ measureType: t.id as MeasureType })}
                    style={{
                      border: active ? '2px solid #14532d' : '1px solid #cbd5e1',
                      background: active ? '#14532d' : 'white',
                      color: active ? 'white' : '#052e16',
                      borderRadius: 8,
                      padding: '10px 6px',
                      cursor: 'pointer',
                      fontFamily: 'Noto Sans Bengali, sans-serif',
                    }}
                  >
                    <div style={{ fontSize: 13, fontWeight: 900 }}>{t.label}</div>
                    <div style={{ fontSize: 10, opacity: 0.85, marginTop: 2 }}>{t.hint}</div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* বাকি তথ্য — চৌহদ্দি + মন্তব্য */}
          <div
            style={{
              marginTop: 12,
              border: '1px solid #14532d',
              borderRadius: 8,
              overflow: 'hidden',
              position: 'relative',
              zIndex: 1,
            }}
          >
            <div style={{ background: '#14532d', color: 'white', fontSize: 12, fontWeight: 700, padding: '6px 10px' }}>
              বাকি তথ্য
            </div>
            <div style={{ padding: '8px 10px', background: '#f0fdf4', display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
              {(
                [
                  ['n', 'উত্তরে'],
                  ['s', 'দক্ষিণে'],
                  ['e', 'পূর্বে'],
                  ['w', 'পশ্চিমে'],
                ] as const
              ).map(([k, label]) => (
                <div key={k} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <span style={{ width: 44, flexShrink: 0, fontSize: 11, color: '#334155' }}>{label}</span>
                  <span style={{ color: '#94a3b8' }}>:</span>
                  <input
                    value={step7.chouhoddi[k]}
                    onChange={(e) => changeStep7({ chouhoddi: { ...step7.chouhoddi, [k]: e.target.value } })}
                    placeholder="—"
                    style={inputStyle}
                  />
                </div>
              ))}
            </div>
            <div style={{ padding: '0 10px 10px', background: '#f0fdf4' }}>
              <div style={{ fontSize: 11, color: '#334155', marginBottom: 4 }}>মন্তব্য</div>
              <textarea
                value={step7.comments}
                onChange={(e) => changeStep7({ comments: e.target.value })}
                placeholder="মন্তব্য লিখুন..."
                rows={2}
                style={{ ...inputStyle, resize: 'none', lineHeight: 1.6 }}
              />
            </div>
          </div>

          {/* প্লট অনুযায়ী বাহুর পরিমাপ */}
          <div
            style={{
              marginTop: 12,
              border: '1px solid #14532d',
              borderRadius: 8,
              overflow: 'hidden',
              position: 'relative',
              zIndex: 1,
            }}
          >
            <div style={{ background: '#14532d', color: 'white', fontSize: 12, fontWeight: 700, padding: '6px 10px' }}>
              প্লট অনুযায়ী বাহুর পরিমাপ
            </div>
            <table style={{ width: '100%', fontSize: 12, borderCollapse: 'collapse' }}>
              <thead>
                <tr style={{ background: '#f0fdf4' }}>
                  <th style={{ border: '1px solid #bbf7d0', padding: '6px 8px', textAlign: 'left' }}>বাহু</th>
                  <th style={{ border: '1px solid #bbf7d0', padding: '6px 8px', textAlign: 'left' }}>পরিমাপ</th>
                </tr>
              </thead>
              <tbody>
                {SIDE_DIRS.map((dir) => (
                  <tr key={dir} style={{ background: 'white' }}>
                    <td style={{ border: '1px solid #e2e8f0', padding: '6px 8px', fontWeight: 700 }}>
                      {SIDE_LABEL[dir]} বাহু
                    </td>
                    <td style={{ border: '1px solid #e2e8f0', padding: '6px 8px' }}>{sideInput(dir)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div
            style={{
              marginTop: 'auto',
              fontSize: 9,
              color: '#334155',
              border: '1px solid #14532d',
              padding: 8,
              background: '#f0fdf4',
              borderRadius: 6,
              textAlign: 'center',
              position: 'relative',
              zIndex: 1,
            }}
          >
            {REPORT_FOOTER_DISCLAIMER}
          </div>
        </div>

        {/* ================= PAGE 3 — চিত্র ================= */}
        <div
          className="a4-page"
          data-page="3"
          style={{
            width: '210mm',
            height: '297mm',
            minHeight: '297mm',
            maxHeight: '297mm',
            padding: '4mm',
            boxSizing: 'border-box',
            border: '2px solid #14532d',
            background: 'white',
            position: 'relative',
            overflow: 'hidden',
            pageBreakAfter: 'auto',
            breakAfter: 'auto',
            pageBreakInside: 'avoid',
            breakInside: 'avoid',
            display: viewPageEff === 3 ? undefined : 'none',
            flexDirection: 'column',
          }}
        >
          <span
            style={{
              position: 'absolute',
              top: 3,
              left: 3,
              width: 10,
              height: 10,
              background: '#14532d',
              transform: 'rotate(45deg)',
              border: '1px solid white',
            }}
          ></span>
          <span
            style={{
              position: 'absolute',
              top: 3,
              right: 3,
              width: 10,
              height: 10,
              background: '#14532d',
              transform: 'rotate(45deg)',
              border: '1px solid white',
            }}
          ></span>
          <span
            style={{
              position: 'absolute',
              bottom: 3,
              left: 3,
              width: 10,
              height: 10,
              background: '#14532d',
              transform: 'rotate(45deg)',
              border: '1px solid white',
            }}
          ></span>
          <span
            style={{
              position: 'absolute',
              bottom: 3,
              right: 3,
              width: 10,
              height: 10,
              background: '#14532d',
              transform: 'rotate(45deg)',
              border: '1px solid white',
            }}
          ></span>

          {pageTopBar('পৃষ্ঠা ৩ / ৩')}

          <div
            style={{
              textAlign: 'center',
              fontSize: 14,
              fontWeight: 900,
              color: '#052e16',
              marginTop: 10,
              position: 'relative',
              zIndex: 1,
            }}
          >
            চিত্রভিত্তিক পরিমাপ — দাগ {step7.land.dagNo || report.dagNo || '—'}
          </div>
          <div style={{ textAlign: 'center', fontSize: 11, color: '#475569', marginTop: 2, position: 'relative', zIndex: 1 }}>
            মৌজা: {step7.land.mouza || '—'} · দাগ: {step7.land.dagNo || report.dagNo || '—'}
          </div>

          <div
            style={{
              marginTop: 10,
              flex: 1,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              position: 'relative',
              zIndex: 1,
              minHeight: 0,
            }}
          >
            <div
              data-figure-box
              style={{
                width: `${figPct}%`,
                aspectRatio: `${figAspect}`,
                maxHeight: '100%',
                border: '1px solid #334155',
                background: 'white',
                position: 'relative',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                overflow: 'hidden',
              }}
            >
              <div
                style={{
                  position: 'absolute',
                  top: 6,
                  left: '50%',
                  transform: 'translateX(-50%)',
                  zIndex: 2,
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                }}
              >
                <span style={{ fontSize: 14, fontWeight: 900, lineHeight: 1 }}>N</span>
                <div
                  style={{
                    width: 0,
                    height: 0,
                    borderLeft: '6px solid transparent',
                    borderRight: '6px solid transparent',
                    borderBottom: '13px solid black',
                    marginTop: -2,
                  }}
                ></div>
                <div style={{ width: 2, height: 22, background: 'black', marginTop: -1 }}></div>
              </div>
              <svg
                viewBox={`${bounds.minX} ${bounds.minY} ${bounds.maxX - bounds.minX} ${bounds.maxY - bounds.minY}`}
                preserveAspectRatio="xMidYMid meet"
                style={{ width: '100%', height: '100%', display: 'block', overflow: 'visible' }}
              >
                {plots.length
                  ? plots.map((pl: any, idx: number) => {
                      const ptsStr = pl.pts.map((q: any) => `${q.x},${q.y}`).join(' ');
                      const meta = plotMetas.find((m) => m.id === pl.id);
                      return (
                        <g key={pl.id}>
                          <polygon
                            points={ptsStr}
                            fill="#f6fef7"
                            stroke="black"
                            strokeWidth={fs.stroke}
                            strokeLinejoin="round"
                          />
                          <text
                            x={pl.cx}
                            y={pl.cy - fs.dag * 0.15}
                            fontSize={fs.dag}
                            fontWeight={900}
                            fill="#991b1b"
                            textAnchor="middle"
                            stroke="white"
                            strokeWidth={fs.dag * 0.12}
                            paintOrder="stroke"
                          >
                            {meta?.dagNo || report.dagNo || `${idx + 1}`}
                          </text>
                          <text
                            x={pl.cx}
                            y={pl.cy + fs.dec * 1.05}
                            fontSize={fs.dec}
                            fontWeight={800}
                            fill="#b91c1c"
                            textAnchor="middle"
                            stroke="white"
                            strokeWidth={fs.dec * 0.12}
                            paintOrder="stroke"
                          >
                            {dec2(tafsils[idx]?.dec || '—')} শতাংশ
                          </text>
                        </g>
                      );
                    })
                  : (drawing?.segments || []).map((sg: any) => (
                      <line
                        key={sg.id}
                        x1={sg.x1}
                        y1={sg.y1}
                        x2={sg.x2}
                        y2={sg.y2}
                        stroke="black"
                        strokeWidth={fs.stroke}
                        strokeLinecap="round"
                      />
                    ))}
                {sideLabels.map((l) => (
                  <text
                    key={l.key}
                    x={l.x}
                    y={l.y}
                    fontSize={fs.side}
                    fontWeight={800}
                    fill="#1e3a8a"
                    textAnchor="middle"
                    dominantBaseline="central"
                    stroke="white"
                    strokeWidth={fs.side * (l.onLine ? 0.5 : 0.18)}
                    strokeLinejoin="round"
                    paintOrder="stroke"
                    transform={`rotate(${l.ang},${l.x},${l.y})`}
                  >
                    {l.txt}
                  </text>
                ))}
              </svg>
              <div
                style={{
                  position: 'absolute',
                  left: 6,
                  bottom: 6,
                  background: '#f0fdf4',
                  border: '1px solid #14532d',
                  borderRadius: 8,
                  padding: '6px 8px',
                  fontSize: 9,
                  lineHeight: 1.3,
                  minWidth: 92,
                }}
              >
                <div style={{ fontWeight: 900, textAlign: 'center', color: '#14532d' }}>লেজেন্ড</div>
                <div style={{ marginTop: 4, display: 'flex', alignItems: 'center', gap: 6 }}>
                  <span style={{ width: 28, height: 2, background: 'black', display: 'block' }}></span>
                  <span>দাগ সীমানা</span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <span style={{ width: 28, textAlign: 'center', fontWeight: 700, color: '#b91c1c' }}>৪৫৬</span>
                  <span>দাগ নম্বর</span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <span style={{ width: 28, textAlign: 'center', color: '#1e40af', fontWeight: 800 }}>40′ 6″</span>
                  <span>দৈর্ঘ্য (ফুট-ইঞ্চি)</span>
                </div>
              </div>
              <div
                style={{
                  position: 'absolute',
                  right: 6,
                  bottom: 6,
                  background: '#f0fdf4',
                  border: '1px solid #14532d',
                  borderRadius: 8,
                  padding: '6px 10px',
                  textAlign: 'center',
                  minWidth: 110,
                }}
              >
                <div style={{ fontSize: 10, fontWeight: 700, color: '#14532d' }}>মোট জমির পরিমাণ</div>
                <div style={{ fontSize: 13, fontWeight: 900, color: '#b91c1c' }}>{dec2(totalDec)} শতাংশ</div>
              </div>
            </div>
          </div>

          <div
            style={{
              marginTop: 10,
              textAlign: 'center',
              fontSize: 11,
              color: '#475569',
              position: 'relative',
              zIndex: 1,
            }}
          >
            আমিন: {step7.surveyor.name || '—'} · স্কেল ছাড়া হাতে আঁকা নকশা
          </div>
          <div
            style={{
              marginTop: 8,
              fontSize: 9,
              color: '#334155',
              border: '1px solid #14532d',
              padding: 8,
              background: '#f0fdf4',
              borderRadius: 6,
              textAlign: 'center',
              position: 'relative',
              zIndex: 1,
            }}
          >
            {REPORT_FOOTER_DISCLAIMER}
          </div>
        </div>

        <style>{`
        @page { size: A4 portrait; margin: 0; }
        html, body { margin:0; padding:0; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
        #report-printable-area { width: 210mm; font-family: 'Noto Sans Bengali', sans-serif !important; font-synthesis: none; }
        #report-printable-area * { font-family: 'Noto Sans Bengali', sans-serif !important; font-synthesis: none; }
        @media screen and (max-width: 820px) {
          #report-printable-area { max-width: 100vw; }
        }
        @media print {
          .report-a4-wrap { width: 210mm !important; max-width: 210mm !important; margin: 0 auto !important; overflow: visible !important; display: block !important; }
          #report-printable-area { width: 210mm !important; max-width: 210mm !important; margin: 0 auto !important; zoom: 1 !important; transform: none !important; }
          .a4-page { display: flex !important; width: 210mm !important; max-width: 210mm !important; box-shadow:none !important; border: 2px solid #14532d !important; }
          input, textarea { -webkit-appearance: none; appearance: none; border: 1px solid transparent !important; background: transparent !important; box-shadow: none !important; }
          body { background: white !important; }
        }
      `}</style>
      </div>
    </div>
  );
};
