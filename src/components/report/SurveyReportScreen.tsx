import React, { useState, useEffect, useLayoutEffect, useMemo } from 'react';
import {
  ArrowLeft,
  Printer,
  Save,
  Edit3,
  CheckCircle,
  FileText,
  FolderOpen,
  Share2,
  ZoomIn,
  ZoomOut,
  Maximize2,
  Check,
  AlertTriangle,
  Compass,
  PlusCircle,
  Download,
  Info,
  Link2,
  Copy,
} from 'lucide-react';
import { SurveyRecord, SurveyReportRecord, Language, ReportStatus } from '../../types';
import {
  getStoredReports,
  saveStoredReports,
  saveReportRecord,
  deleteReportRecord,
  createReportFromSurvey,
  ensureReportMatchesSurvey,
  validateSurveyForReport,
  generateReportNumber,
} from '../../lib/survey-report-utils';
import { ReportDocumentA4 } from './ReportDocumentA4';
import { ReportEditorModal } from './ReportEditorModal';
import { ReportListView } from './ReportListView';
import {
  FIGURE_SIZES,
  loadStep7,
  saveStep7,
  unitsFromBigha,
  unitsFromDecimal,
  unitsFromKatha,
  type Step7Data,
} from '../../lib/reportStep7';
import { formatNumberByLang } from '../../lib/land-units';
import { printWithNoto } from '../../lib/print-utils';
import { useAuth } from '../../contexts/AuthContext';
import {
  isFirebaseConfigured,
  db,
  doc,
  setDoc,
  updateDoc,
  collection,
  query,
  where,
  onSnapshot,
  cleanForFirestore,
} from '../../lib/firebase';

interface SurveyReportScreenProps {
  surveys: SurveyRecord[];
  initialSurveyId?: string | null;
  initialReportId?: string | null;
  initialBookingId?: string | null;
  lang: Language;
  onBack: () => void;
  onGoToSurvey: () => void;
}

export const SurveyReportScreen: React.FC<SurveyReportScreenProps> = ({
  surveys,
  initialSurveyId,
  initialReportId,
  initialBookingId,
  lang,
  onBack,
  onGoToSurvey,
}) => {
  const { currentUser } = useAuth();
  const isBn = lang === 'bn';

  // Saved reports list in state
  const [savedReports, setSavedReports] = useState<SurveyReportRecord[]>(() => getStoredReports());

  // Realtime Cloud Listener for Survey Reports (Multi-device synchronization)
  useEffect(() => {
    if (!isFirebaseConfigured || !db || !currentUser?.id) return;

    let q;
    if (currentUser.role === 'admin') {
      q = query(collection(db, 'reports'));
    } else {
      q = query(
        collection(db, 'reports'),
        where('ownerId', '==', currentUser.id)
      );
    }

    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        if (!snapshot.empty) {
          const cloudReports: SurveyReportRecord[] = [];
          snapshot.forEach((d) => {
            cloudReports.push(d.data() as SurveyReportRecord);
          });
          setSavedReports((prev) => {
            const map = new Map(cloudReports.map((r) => [r.id, r]));
            const merged = prev.map((localR) => {
              if (map.has(localR.id)) {
                const updated = map.get(localR.id)!;
                map.delete(localR.id);
                return updated;
              }
              return localR;
            });
            map.forEach((newR) => merged.unshift(newR));
            saveStoredReports(merged);
            return merged;
          });
        }
      },
      (err) => console.warn('Firestore reports listener notice:', err)
    );

    return () => unsubscribe();
  }, [currentUser?.id, currentUser?.role]);

  // Active view tab: 'preview' | 'list'
  const [activeTab, setActiveTab] = useState<'preview' | 'list'>(
    initialReportId ? 'preview' : savedReports.length > 0 && !initialSurveyId ? 'list' : 'preview'
  );

  // Selected Survey ID for generating a report
  const [selectedSurveyId, setSelectedSurveyId] = useState<string>(() => {
    if (initialSurveyId && surveys.some((s) => s.id === initialSurveyId)) {
      return initialSurveyId;
    }
    if (surveys.length > 0) {
      return surveys[0].id;
    }
    return '';
  });

  // Current active report being previewed / edited
  const [currentReport, setCurrentReport] = useState<SurveyReportRecord | null>(() => {
    // 1. If an initialReportId is provided
    if (initialReportId) {
      const found = getStoredReports().find((r) => r.id === initialReportId);
      if (found) return found;
    }
    // 2. If initialSurveyId or first survey exists
    const surveyToUse = initialSurveyId
      ? surveys.find((s) => s.id === initialSurveyId)
      : surveys[0];

    if (surveyToUse) {
      // Check if a saved report already exists for this survey
      const existing = getStoredReports().find((r) => r.surveyId === surveyToUse.id);
      if (existing) return existing;
      return createReportFromSurvey(surveyToUse);
    }

    return null;
  });

  // অটো-রিজেনারেট (Founder সিদ্ধান্ত ২৪ নভেম্বর ২০২৬ ২২:১৩ — "নিজে থেকে ঠিক করো"):
  // খোলা রিপোর্টের সংখ্যা তার জরিপের বর্তমান সংখ্যার সাথে না মিললে (যেমন পুরোনো
  // রিপোর্টে ০.০০ শতাংশ, জরিপে ১৫ শতাংশ) রিপোর্টটি জরিপ থেকে নতুন করে বানিয়ে
  // দেখানো হয় ও সেভ করা হয় — কিছু চাপতে হয় না। জরিপ না পাওয়া গেলে সেভ করা
  // রিপোর্ট যেমন আছে তেমনই থাকে। useLayoutEffect যাতে পেইন্টের আগেই ঠিক হয়ে
  // যায় (পুরোনো ০.০০ এক ঝলকও না দেখায়)। রিজেনারেট করা রিপোর্টের id একই
  // থাকে, আর দ্বিতীয়বার যাচাইয়ে মিলে যায় বলে লুপ হয় না।
  useLayoutEffect(() => {
    if (!currentReport) return;
    const survey = surveys.find((s) => s.id === currentReport.surveyId);
    const { report, regenerated } = ensureReportMatchesSurvey(currentReport, survey);
    if (regenerated) {
      setCurrentReport(report);
      setSavedReports(getStoredReports());
    }
  }, [currentReport, surveys]);

  // Editor Modal state
  const [isEditorOpen, setIsEditorOpen] = useState(false);

  // Save feedback state
  const [saveSuccessMsg, setSaveSuccessMsg] = useState<string | null>(null);

  // Screen preview zoom factor for responsive inspection
  // ডিফল্ট '100%' — ফোনে A4 ছোট করে (fit) দেখালে লেখা ~৭-৯px হয়ে পড়া যায় না;
  // ১০০%-এ পাশে স্ক্রল করে পড়া যায়। 'স্ক্রিন ফিট'-এ গেলে আগের মতো ছোট দেখাবে।
  const [zoomLevel, setZoomLevel] = useState<'fit' | '100%'>('100%');

  // Share toast
  const [shareMsg, setShareMsg] = useState<string | null>(null);

  // ধাপ ৭ — ৩ ধাপের ফ্লো: তথ্য দিন → দেখুন → পাঠান।
  // ডিফল্ট 'দেখুন' — রিপোর্ট খুললেই রিপোর্ট দেখায় (আগের আচরণ); তথ্যের ফর্ম এক ট্যাপ দূরে।
  const [step, setStep] = useState<'form' | 'view' | 'send'>('view');
  const [viewPage, setViewPage] = useState<1 | 2 | 3>(1);
  const [step7, setStep7] = useState<Step7Data | null>(() => (currentReport ? loadStep7(currentReport) : null));
  const [exportMsg, setExportMsg] = useState<string | null>(null);
  const [exportBusy, setExportBusy] = useState(false);

  // রিপোর্ট বদলালে ধাপ ৭-এর তথ্য আবার লোড; বদলালে অটো-সেভ (ফোনের localStorage-এ)
  useEffect(() => {
    if (currentReport) setStep7(loadStep7(currentReport));
    else setStep7(null);
  }, [currentReport?.id]);
  useEffect(() => {
    if (step7 && currentReport) saveStep7(currentReport.id, step7);
  }, [step7, currentReport?.id]);

  const updateStep7 = (patch: Partial<Step7Data>) => {
    setStep7((prev) => (prev ? { ...prev, ...patch } : prev));
  };

  // Currently selected survey object
  const activeSurvey = useMemo(() => {
    return surveys.find((s) => s.id === selectedSurveyId) || null;
  }, [surveys, selectedSurveyId]);

  // Validation result of the survey
  const validation = useMemo(() => {
    return validateSurveyForReport(activeSurvey);
  }, [activeSurvey]);

  // When selectedSurveyId changes, create or load matching report
  const handleSelectSurveyChange = (surveyId: string) => {
    setSelectedSurveyId(surveyId);
    const survey = surveys.find((s) => s.id === surveyId);
    if (!survey) return;

    // Check if there is already a saved report for this survey
    const existing = savedReports.find((r) => r.surveyId === survey.id);
    if (existing) {
      setCurrentReport(existing);
    } else {
      const generated = createReportFromSurvey(survey);
      setCurrentReport(generated);
    }
  };

  // Save report action
  const handleSaveReport = async () => {
    if (!currentReport) return;
    const reportBookingId = currentReport.bookingId || initialBookingId || undefined;
    const reportToStore: SurveyReportRecord = {
      ...currentReport,
      bookingId: reportBookingId,
      ownerId: currentReport.ownerId || currentUser?.id,
      aminId: currentUser?.role === 'amin' ? currentUser.id : currentReport.aminId,
      updatedAt: Date.now(),
    };
    const updatedList = saveReportRecord(reportToStore);
    setSavedReports(updatedList);
    setSaveSuccessMsg(
      isBn
        ? `প্রতিবেদন '${currentReport.reportNumber}' সফলভাবে সংরক্ষিত হয়েছে!`
        : `Report '${currentReport.reportNumber}' saved successfully!`
    );
    setTimeout(() => {
      setSaveSuccessMsg(null);
    }, 3500);

    if (isFirebaseConfigured && db) {
      try {
        await setDoc(doc(db, 'reports', reportToStore.id), cleanForFirestore(reportToStore));
        if (reportBookingId) {
          await updateDoc(doc(db, 'bookings', reportBookingId), cleanForFirestore({
            linkedReportId: reportToStore.id,
            updatedAt: new Date().toISOString(),
          })).catch((err) => console.warn('Booking linkedReportId update notice:', err));
        }
      } catch (err) {
        console.warn('Firestore report sync note:', err);
      }
    }
  };

  // Toggle Draft / Final Status
  const handleToggleStatus = () => {
    if (!currentReport) return;
    const nextStatus: ReportStatus = currentReport.status === 'draft' ? 'final' : 'draft';
    const updated: SurveyReportRecord = {
      ...currentReport,
      status: nextStatus,
      finalizedDate: nextStatus === 'final' ? new Date().toISOString().split('T')[0] : undefined,
      updatedAt: Date.now(),
    };
    setCurrentReport(updated);
    saveReportRecord(updated);
    setSavedReports(getStoredReports());
  };

  // Handle updates from Editor modal
  const handleEditorSave = (overrides: Partial<SurveyReportRecord>) => {
    if (!currentReport) return;
    const updated: SurveyReportRecord = {
      ...currentReport,
      ...overrides,
      updatedAt: Date.now(),
    };
    setCurrentReport(updated);
    saveReportRecord(updated);
    setSavedReports(getStoredReports());
    setSaveSuccessMsg(
      isBn ? 'প্রতিবেদনের তথ্য হালনাগাদ করা হয়েছে।' : 'Report details updated.'
    );
    setTimeout(() => setSaveSuccessMsg(null), 3000);
  };

  // Delete report
  const handleDeleteReport = (reportId: string) => {
    const updated = deleteReportRecord(reportId);
    setSavedReports(updated);
    if (currentReport?.id === reportId) {
      if (updated.length > 0) {
        setCurrentReport(updated[0]);
      } else if (surveys.length > 0) {
        setCurrentReport(createReportFromSurvey(surveys[0]));
      } else {
        setCurrentReport(null);
      }
    }
  };

  // Trigger Browser Print / Save to PDF
  const handlePrint = async () => {
    // Auto-save before printing to ensure state is persisted, then wait for the
    // locally bundled Noto Sans Bengali font so the PDF never falls back.
    if (currentReport) {
      saveReportRecord(currentReport);
      setSavedReports(getStoredReports());
    }
    await printWithNoto();
  };

  // Professional Share — Web Share API + clipboard fallback + offline safe
  const handleShare = async () => {
    if (!currentReport) return;
    // Ensure saved
    saveReportRecord(currentReport);
    setSavedReports(getStoredReports());
    const shareUrl = `${window.location.origin}${window.location.pathname}#report/${currentReport.id}`;
    const title = currentReport.reportNumber || (isBn ? 'ভূমি সার্ভে রিপোর্ট' : 'Land Survey Report');
    const text = isBn
      ? `${title} — ${currentReport.mouza || ''} মৌজা, ${currentReport.title || ''} | ভূমি ও আমিন`
      : `${title} — ${currentReport.mouza || ''} Mouza | Bhumi O Amin`;
    // Try native share (with file support check, but we share link)
    if (navigator.share) {
      try {
        await navigator.share({ title, text, url: shareUrl });
        setShareMsg(isBn ? 'শেয়ার সম্পন্ন ✓' : 'Shared ✓');
        setTimeout(()=> setShareMsg(null), 2500);
        return;
      } catch (e: any) {
        if (e?.name === 'AbortError') return; // user cancelled
        // fall through to clipboard
      }
    }
    // Fallback: clipboard
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(shareUrl);
        setShareMsg(isBn ? 'লিংক কপি হয়েছে — যেকোনো অ্যাপে পেস্ট করুন' : 'Link copied — paste anywhere');
      } else {
        // legacy
        const ta = document.createElement('textarea');
        ta.value = shareUrl;
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
        setShareMsg(isBn ? 'লিংক কপি হয়েছে' : 'Link copied');
      }
    } catch {
      prompt(isBn ? 'লিংক কপি করুন:' : 'Copy link:', shareUrl);
      setShareMsg(null);
      return;
    }
    setTimeout(()=> setShareMsg(null), 3000);
  };

  // Handle selecting a report from the list
  const handleSelectFromList = (report: SurveyReportRecord) => {
    setCurrentReport(report);
    setSelectedSurveyId(report.surveyId);
    setActiveTab('preview');
  };

  // ধাপ ৭ — পাঠান: PNG / PDF ডাউনলোড / শেয়ার।
  // report-export dynamic import-এ আসে (শুধু পাঠান চাপলেই লোড হয়) — চালুর
  // চাঙ্কে আসে না, তাই সার্কুলার-চাঙ্কের ঝুঁকি নেই।
  const handleExportPng = async () => {
    if (!currentReport || exportBusy) return;
    setExportBusy(true);
    setExportMsg(isBn ? 'PNG তৈরি হচ্ছে…' : 'Preparing PNG…');
    try {
      const mod = await import('../../lib/report-export');
      const pngs = await mod.reportPagesToPngs(2);
      pngs.forEach((b, i) => mod.downloadBlob(b, mod.reportFileName(currentReport.reportNumber, 'png', i + 1)));
      setExportMsg(
        isBn ? `PNG ডাউনলোড হয়েছে ✓ (${pngs.length} পাতা)` : `PNG downloaded ✓ (${pngs.length} pages)`
      );
    } catch {
      setExportMsg(isBn ? 'PNG হয়নি — আবার চেষ্টা করুন' : 'PNG failed — try again');
    } finally {
      setExportBusy(false);
      setTimeout(() => setExportMsg(null), 4000);
    }
  };

  const handleExportPdf = async () => {
    if (!currentReport || exportBusy) return;
    setExportBusy(true);
    setExportMsg(isBn ? 'PDF তৈরি হচ্ছে…' : 'Preparing PDF…');
    try {
      const mod = await import('../../lib/report-export');
      const blob = await mod.reportToPdfBlob(2);
      mod.downloadBlob(blob, mod.reportFileName(currentReport.reportNumber, 'pdf'));
      setExportMsg(isBn ? 'PDF ডাউনলোড হয়েছে ✓' : 'PDF downloaded ✓');
    } catch {
      setExportMsg(isBn ? 'PDF হয়নি — আবার চেষ্টা করুন' : 'PDF failed — try again');
    } finally {
      setExportBusy(false);
      setTimeout(() => setExportMsg(null), 4000);
    }
  };

  const handleSharePdf = async () => {
    if (!currentReport || exportBusy) return;
    setExportBusy(true);
    setExportMsg(isBn ? 'শেয়ার তৈরি হচ্ছে…' : 'Preparing share…');
    try {
      const mod = await import('../../lib/report-export');
      const blob = await mod.reportToPdfBlob(2);
      const file = new File([blob], mod.reportFileName(currentReport.reportNumber, 'pdf'), {
        type: 'application/pdf',
      });
      const text = isBn
        ? `${currentReport.reportNumber} — ${currentReport.mouza || ''} মৌজা, দাগ ${currentReport.dagNo || ''} | ভূমি ও আমিন`
        : `${currentReport.reportNumber} | Bhumi O Amin`;
      const outcome = await mod.shareFiles([file], 'ভূমি সার্ভে রিপোর্ট', text);
      setExportMsg(
        outcome === 'shared'
          ? isBn
            ? 'শেয়ার সম্পন্ন ✓'
            : 'Shared ✓'
          : outcome === 'cancelled'
            ? null
            : isBn
              ? 'শেয়ার শিট খোলা যায়নি — PDF ডাউনলোড হয়েছে'
              : 'Share sheet unavailable — PDF downloaded'
      );
    } catch {
      setExportMsg(isBn ? 'শেয়ার হয়নি — আবার চেষ্টা করুন' : 'Share failed — try again');
    } finally {
      setExportBusy(false);
      setTimeout(() => setExportMsg(null), 4000);
    }
  };

  // ধাপ ১ ফর্মের ঘর (ছোট হেল্পার)
  const fin =
    'w-full py-2.5 px-3 bg-white rounded-xl border border-slate-300 text-[15px] font-semibold text-slate-800 focus:outline-hidden focus:ring-1 focus:ring-[#065f46]';
  const field = (
    label: string,
    value: string,
    onChange: (v: string) => void,
    opts?: { dataS7?: string; inputMode?: 'decimal' | 'tel' | 'text'; type?: string }
  ) => (
    <label className="block min-w-0">
      <span className="block text-xs font-bold text-slate-600 mb-1">{label}</span>
      <input
        value={value}
        data-s7={opts?.dataS7}
        inputMode={opts?.inputMode || 'text'}
        type={opts?.type || 'text'}
        onChange={(e) => onChange(e.target.value)}
        className={fin}
      />
    </label>
  );
  const onUnit = (which: 'decimal' | 'katha' | 'bigha', v: string) => {
    const n = parseFloat(v);
    if (isNaN(n)) {
      updateStep7({ units: { decimal: 0, katha: 0, bigha: 0 } });
      return;
    }
    updateStep7({
      units: which === 'decimal' ? unitsFromDecimal(n) : which === 'katha' ? unitsFromKatha(n) : unitsFromBigha(n),
    });
  };

  // Handle edit from list
  const handleEditFromList = (report: SurveyReportRecord) => {
    setCurrentReport(report);
    setSelectedSurveyId(report.surveyId);
    setActiveTab('preview');
    setIsEditorOpen(true);
  };

  return (
    <div className="min-h-screen bg-slate-100/90 text-slate-800 pb-16 font-sans print:bg-white print:p-0 print:pb-0">
      {/* ================================================================== */}
      {/* 1. TOP APPLICATION NAVIGATION & TOOLBAR (HIDDEN IN PRINT)          */}
      {/* ================================================================== */}
      <header className="sticky top-0 z-40 bg-white/95 backdrop-blur-md border-b border-slate-200 shadow-xs print:hidden">
        <div className="max-w-6xl mx-auto px-3 sm:px-4 py-2.5 flex items-center justify-between gap-2">
          {/* Left: Back button & Title */}
          <div className="flex items-center gap-2">
            <button
              onClick={onBack}
              className="p-2 rounded-xl text-slate-600 hover:text-emerald-900 hover:bg-slate-100 transition active:scale-95 flex items-center gap-1 font-bold text-xs"
              title={isBn ? 'ফিরে যান' : 'Back'}
            >
              <ArrowLeft className="w-4 h-4 text-slate-700" />
              <span className="hidden sm:inline">{isBn ? 'ফিরে যান' : 'Back'}</span>
            </button>

            <div className="h-4 w-px bg-slate-200 hidden sm:block" />

            <div>
              <h1 className="text-sm sm:text-base font-black text-slate-900 leading-tight flex items-center gap-1.5">
                <FileText className="w-4 h-4 text-[#065f46]" />
                <span>{isBn ? 'সার্ভে রিপোর্ট ও পিডিএফ' : 'Survey Report & PDF'}</span>
              </h1>
              <p className="text-[10px] text-slate-500 hidden sm:block">
                {isBn
                  ? 'A4 প্রিন্ট উপযোগী সরকারি মানসম্মত ডিজিটাল সার্ভে প্রতিবেদন'
                  : 'A4 Printable Digital Cadastral Land Survey Report'}
              </p>
            </div>
          </div>

          {/* Center / Right: Tab Toggle */}
          <div className="flex items-center gap-1.5 bg-slate-100 p-1 rounded-xl border border-slate-200/80 text-xs">
            <button
              onClick={() => setActiveTab('preview')}
              className={`px-3 py-1.5 rounded-lg font-bold transition flex items-center gap-1.5 ${
                activeTab === 'preview'
                  ? 'bg-white text-[#065f46] shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <FileText className="w-3.5 h-3.5 text-[#065f46]" />
              <span>{isBn ? 'রিপোর্ট প্রিভিউ' : 'Preview'}</span>
            </button>

            <button
              onClick={() => setActiveTab('list')}
              className={`px-3 py-1.5 rounded-lg font-bold transition flex items-center gap-1.5 ${
                activeTab === 'list'
                  ? 'bg-white text-[#065f46] shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <FolderOpen className="w-3.5 h-3.5 text-[#065f46]" />
              <span>{isBn ? 'সংরক্ষিত' : 'Saved'}</span>
              {savedReports.length > 0 && (
                <span className="px-1.5 py-0.2 rounded-full bg-amber-100 text-amber-900 text-[10px] font-mono font-bold">
                  {savedReports.length}
                </span>
              )}
            </button>
          </div>
        </div>

        {/* Action Controls Bar (When in Preview Mode) */}
        {activeTab === 'preview' && (
          <div className="bg-slate-50 border-t border-slate-200/90 px-3 sm:px-4 py-2">
            <div className="max-w-6xl mx-auto flex flex-wrap items-center justify-between gap-2.5">
              {/* Survey Selector — পুরো চওড়া, যাতে লম্বা নাম কাটা না যায় */}
              {surveys.length > 0 ? (
                <div className="flex items-center gap-2 flex-1 min-w-[200px]">
                  <label className="text-xs font-bold text-slate-600 hidden md:inline shrink-0">
                    {isBn ? 'সার্ভে নির্বাচন:' : 'Select Survey:'}
                  </label>
                  <select
                    value={selectedSurveyId}
                    onChange={(e) => handleSelectSurveyChange(e.target.value)}
                    className="py-2 px-2.5 bg-white rounded-xl border border-slate-300 text-[15px] font-semibold text-slate-800 focus:outline-hidden focus:ring-1 focus:ring-[#065f46] w-full min-w-0"
                  >
                    {surveys.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.title || (isBn ? 'সার্ভে' : 'Survey')} {s.mouza ? `(${s.mouza})` : ''} -{' '}
                        {s.date || 'তারিখ নেই'}
                      </option>
                    ))}
                  </select>
                </div>
              ) : (
                <div className="text-xs text-amber-800 font-medium flex items-center gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />
                  <span>{isBn ? 'কোনো সংরক্ষিত সার্ভে পাওয়া যায়নি।' : 'No saved surveys found.'}</span>
                </div>
              )}

              {/* Action Buttons */}
              <div className="flex items-center gap-1.5 flex-wrap">
                {currentReport && (
                  <>
                    {/* Edit Metadata */}
                    <button
                      onClick={() => setIsEditorOpen(true)}
                      className="px-2.5 py-1.5 rounded-xl bg-white border border-slate-300 text-slate-700 hover:bg-slate-100 text-xs font-bold transition flex items-center gap-1.5 shadow-2xs active:scale-95"
                    >
                      <Edit3 className="w-3.5 h-3.5 text-slate-600" />
                      <span>{isBn ? 'তথ্য পরিবর্তন' : 'Edit Info'}</span>
                    </button>

                    {/* Status Toggle (Draft <-> Final) */}
                    <button
                      onClick={handleToggleStatus}
                      className={`px-2.5 py-1.5 rounded-xl border text-xs font-bold transition flex items-center gap-1.5 shadow-2xs active:scale-95 ${
                        currentReport.status === 'final'
                          ? 'bg-emerald-50 border-emerald-300 text-emerald-900 hover:bg-emerald-100'
                          : 'bg-amber-50 border-amber-300 text-amber-900 hover:bg-amber-100'
                      }`}
                      title={isBn ? 'স্ট্যাটাস পরিবর্তন করুন' : 'Toggle Status'}
                    >
                      {currentReport.status === 'final' ? (
                        <>
                          <CheckCircle className="w-3.5 h-3.5 text-[#065f46]" />
                          <span>{isBn ? 'চূড়ান্ত অনুমোদন' : 'Final Report'}</span>
                        </>
                      ) : (
                        <>
                          <AlertTriangle className="w-3.5 h-3.5 text-amber-700" />
                          <span>{isBn ? 'খসড়া (Draft)' : 'Draft'}</span>
                        </>
                      )}
                    </button>

                    {/* Save Report to localStorage — সবুজ থিম */}
                    <button
                      onClick={handleSaveReport}
                      className="px-3 py-1.5 rounded-xl bg-[#065f46] text-white hover:bg-[#054a37] text-xs font-bold transition flex items-center gap-1.5 shadow-xs active:scale-95"
                    >
                      <Save className="w-3.5 h-3.5 text-[#fde68a]" />
                      <span>{isBn ? 'সংরক্ষণ' : 'Save'}</span>
                    </button>

                    {/* Share — Web Share API + clipboard */}
                    <button
                      onClick={handleShare}
                      className="px-3 py-1.5 rounded-xl bg-emerald-700 text-white hover:bg-emerald-800 text-xs font-bold transition flex items-center gap-1.5 shadow-xs active:scale-95"
                      title={isBn ? 'রিপোর্ট শেয়ার করুন' : 'Share report'}
                    >
                      <Share2 className="w-3.5 h-3.5 text-amber-200" />
                      <span>{isBn ? 'শেয়ার' : 'Share'}</span>
                    </button>

                    {/* Print / Save to PDF — সোনালি থিম (একটাই বোতাম; ডকুমেন্টের ভেতরের
                        ডুপ্লিকেট বোতামটি নিচের <style> দিয়ে লুকানো — ReportDocumentA4 ছোঁয়া হয়নি) */}
                    <button
                      onClick={handlePrint}
                      className="px-3.5 py-1.5 rounded-xl bg-gradient-to-br from-amber-200 to-amber-500 text-amber-950 hover:from-amber-300 hover:to-amber-600 text-xs font-bold transition flex items-center gap-1.5 shadow-sm active:scale-95"
                    >
                      <Printer className="w-3.5 h-3.5 text-amber-900" />
                      <span>{isBn ? 'প্রিন্ট / PDF' : 'Print / PDF'}</span>
                    </button>
                  </>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Save Toast Notification */}
        {saveSuccessMsg && (
          <div className="bg-[#065f46] text-white text-[15px] font-semibold py-2 px-4 text-center flex items-center justify-center gap-2 animate-fadeIn shadow-inner">
            <Check className="w-4 h-4 text-[#fde68a]" />
            <span>{saveSuccessMsg}</span>
          </div>
        )}
        {/* Share Toast */}
        {shareMsg && (
          <div className="bg-emerald-900 text-white text-xs font-semibold py-2 px-4 text-center flex items-center justify-center gap-2 animate-fadeIn shadow-inner">
            <Share2 className="w-4 h-4 text-amber-300" />
            <span>{shareMsg}</span>
          </div>
        )}
      </header>

      {/* ================================================================== */}
      {/* 2. MAIN BODY CONTENT                                               */}
      {/* ================================================================== */}
      <main className="max-w-6xl mx-auto px-3 sm:px-4 pt-4 print:max-w-none print:mx-0 print:px-0 print:pt-0">
        {/* TAB 1: SAVED REPORTS LIST */}
        {activeTab === 'list' && (
          <ReportListView
            reports={savedReports}
            lang={lang}
            onSelectReport={handleSelectFromList}
            onEditReport={handleEditFromList}
            onDeleteReport={handleDeleteReport}
            onCreateNewReport={() => {
              if (surveys.length > 0) {
                const s = surveys[0];
                const fresh = createReportFromSurvey(s);
                setCurrentReport(fresh);
                setSelectedSurveyId(s.id);
                setActiveTab('preview');
              } else {
                onGoToSurvey();
              }
            }}
          />
        )}

        {/* TAB 2: A4 REPORT PREVIEW */}
        {activeTab === 'preview' && (
          <div className="space-y-4">
            {/* Case 1: No surveys available */}
            {surveys.length === 0 ? (
              <div className="p-8 sm:p-12 rounded-2xl bg-white border border-slate-200 text-center space-y-4 shadow-xs">
                <div className="w-14 h-14 rounded-2xl bg-emerald-50 text-emerald-800 mx-auto flex items-center justify-center border border-emerald-100">
                  <Compass className="w-7 h-7 text-emerald-700" />
                </div>
                <div className="max-w-md mx-auto space-y-2">
                  <h3 className="text-base font-bold text-slate-900">
                    {isBn ? 'রিপোর্ট তৈরির জন্য কোনো সার্ভে নেই' : 'No Surveys Available for Report'}
                  </h3>
                  <p className="text-xs text-slate-500 leading-relaxed">
                    {isBn
                      ? 'একটি পূর্ণাঙ্গ এ৪ সাইজ ডিজিটাল রিপোর্ট তৈরি করতে আগে মাঠের জিপিএস পয়েন্ট সংগ্রহ ও সংরক্ষণ করুন।'
                      : 'To generate a printable A4 land survey report, first record and save GPS boundary points.'}
                  </p>
                </div>
                <button
                  onClick={onGoToSurvey}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-emerald-800 text-white font-bold text-xs hover:bg-emerald-900 transition shadow-sm active:scale-95"
                >
                  <PlusCircle className="w-4 h-4 text-amber-300" />
                  <span>{isBn ? 'নতুন জিপিএস সার্ভে শুরু করুন' : 'Start New GPS Survey'}</span>
                </button>
              </div>
            ) : !validation.isValid ? (
              /* Case 2: Selected survey has fewer than 3 points */
              <div className="p-6 rounded-2xl bg-amber-50/90 border border-amber-300 text-amber-950 space-y-3 shadow-xs">
                <div className="flex items-center gap-2 font-bold text-sm text-amber-900">
                  <AlertTriangle className="w-5 h-5 text-amber-700 shrink-0" />
                  <span>{isBn ? 'পর্যাপ্ত পয়েন্ট নেই' : 'Insufficient Survey Points'}</span>
                </div>
                <p className="text-xs text-amber-900/90 leading-relaxed">
                  {isBn ? validation.reasonBn : validation.reasonEn}
                </p>
                <div className="pt-1 flex items-center gap-2">
                  <button
                    onClick={onGoToSurvey}
                    className="px-4 py-2 rounded-xl bg-amber-800 text-white text-xs font-bold hover:bg-amber-900 transition active:scale-95"
                  >
                    {isBn ? 'সার্ভেতে গিয়ে পয়েন্ট যোগ করুন' : 'Go to Survey to Add Points'}
                  </button>
                </div>
              </div>
            ) : currentReport ? (
              /* Case 3: Valid Survey & Report Ready — ধাপ ৭: তথ্য দিন → দেখুন → পাঠান */
              <div className="space-y-4">
                {/* ধাপ ৭ টগল */}
                <div className="flex items-center gap-1.5 bg-white p-1.5 rounded-xl border border-slate-200 shadow-xs print:hidden">
                  {(
                    [
                      ['form', '১. তথ্য দিন'],
                      ['view', '২. দেখুন'],
                      ['send', '৩. পাঠান'],
                    ] as const
                  ).map(([k, label]) => (
                    <button
                      key={k}
                      data-step={k}
                      onClick={() => setStep(k)}
                      className={`flex-1 min-h-[48px] px-2 rounded-lg font-bold text-[15px] transition active:scale-95 ${
                        step === k ? 'bg-[#065f46] text-white shadow-xs' : 'text-slate-600 hover:bg-slate-100'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                {step === 'form' && step7 ? (
                  /* ধাপ ১ — তথ্য দিন ও যাচাই করুন */
                  <div className="p-4 sm:p-5 rounded-2xl bg-white border border-slate-200 shadow-xs space-y-5 print:hidden">
                    <div>
                      <h3 className="text-base font-black text-slate-900">তথ্য দিন ও যাচাই করুন</h3>
                      <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                        পরিমাপ শুরু করার আগে এই তথ্যগুলো আগে দিতে হবে — পরে যেকোনো তথ্য বদলানো যাবে।
                      </p>
                    </div>

                    {/* সার্ভেয়ার — হেডিং (#১১২): আমিন সাহেব / ব্যবহারকারীর নাম, ঠিকানা, ফোন */}
                    <section className="space-y-3 rounded-xl border border-emerald-200 bg-emerald-50/60 p-3">
                      <h4 className="text-sm font-black text-[#065f46]">সার্ভেয়ারের তথ্য — হেডিং-এ দেখাবে</h4>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        {field('নাম', step7.surveyor.name, (v) =>
                          updateStep7({ surveyor: { ...step7.surveyor, name: v } }), { dataS7: 'surveyor-name' })}
                        {field('ফোন নাম্বার', step7.surveyor.phone, (v) =>
                          updateStep7({ surveyor: { ...step7.surveyor, phone: v } }), { dataS7: 'surveyor-phone', inputMode: 'tel' })}
                      </div>
                      {field('ঠিকানা', step7.surveyor.address, (v) =>
                        updateStep7({ surveyor: { ...step7.surveyor, address: v } }), { dataS7: 'surveyor-address' })}
                    </section>

                    {/* ১ · গ্রাহকের তথ্য */}
                    <section className="space-y-3">
                      <h4 className="text-sm font-black text-slate-900">১ · গ্রাহকের তথ্য</h4>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        {field('গ্রাহকের নাম', step7.client.name, (v) =>
                          updateStep7({ client: { ...step7.client, name: v } }), { dataS7: 'client-name' })}
                        {field('ফোন নাম্বার', step7.client.phone, (v) =>
                          updateStep7({ client: { ...step7.client, phone: v } }), { dataS7: 'client-phone', inputMode: 'tel' })}
                      </div>
                      {field('ঠিকানা', step7.client.address, (v) =>
                        updateStep7({ client: { ...step7.client, address: v } }), { dataS7: 'client-address' })}
                    </section>

                    {/* ২ · জমির তথ্য */}
                    <section className="space-y-3">
                      <h4 className="text-sm font-black text-slate-900">২ · জমির তথ্য</h4>
                      <div className="grid grid-cols-2 gap-3">
                        {field('মৌজা', step7.land.mouza, (v) =>
                          updateStep7({ land: { ...step7.land, mouza: v } }), { dataS7: 'land-mouza' })}
                        {field('খতিয়ান নং', step7.land.khatianNo, (v) =>
                          updateStep7({ land: { ...step7.land, khatianNo: v } }), { dataS7: 'land-khatian' })}
                        {field('দাগ নং', step7.land.dagNo, (v) =>
                          updateStep7({ land: { ...step7.land, dagNo: v } }), { dataS7: 'land-dag' })}
                        {field('দলিল নং', step7.land.deedNo, (v) =>
                          updateStep7({ land: { ...step7.land, deedNo: v } }), { dataS7: 'land-deed' })}
                      </div>
                    </section>

                    {/* ৩ · জমির পরিমাণ — একটায় লিখলে বাকি দুটো হিসাব হয় */}
                    <section className="space-y-3">
                      <h4 className="text-sm font-black text-slate-900">৩ · জমির পরিমাণ</h4>
                      <div className="grid grid-cols-3 gap-3">
                        {field('শতাংশ', step7.units.decimal ? String(step7.units.decimal) : '', (v) =>
                          onUnit('decimal', v), { dataS7: 'units-decimal', inputMode: 'decimal' })}
                        {field('কাঠা', step7.units.katha ? String(step7.units.katha) : '', (v) =>
                          onUnit('katha', v), { dataS7: 'units-katha', inputMode: 'decimal' })}
                        {field('বিঘা', step7.units.bigha ? String(step7.units.bigha) : '', (v) =>
                          onUnit('bigha', v), { dataS7: 'units-bigha', inputMode: 'decimal' })}
                      </div>
                      <p className="text-xs text-slate-500">
                        {formatNumberByLang(step7.units.decimal || 0, lang)} শতাংশ ={' '}
                        {formatNumberByLang(step7.units.katha || 0, lang)} কাঠা ={' '}
                        {formatNumberByLang(step7.units.bigha || 0, lang)} বিঘা — একটায় লিখলে বাকি দুটো হিসাব হয়ে
                        ভরে যায়
                      </p>
                    </section>

                    <button
                      onClick={() => setStep('view')}
                      className="w-full min-h-[52px] rounded-xl bg-[#065f46] text-white font-bold text-[15px] hover:bg-[#054a37] transition active:scale-95"
                    >
                      ঠিক আছে, দেখুন →
                    </button>
                  </div>
                ) : step === 'send' ? (
                  /* ধাপ ৩ — পাঠান */
                  <div className="p-4 sm:p-5 rounded-2xl bg-white border border-slate-200 shadow-xs space-y-4 print:hidden">
                    <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                      <CheckCircle className="w-5 h-5 text-[#065f46]" />
                      <span>✓ রিপোর্ট তৈরি — {currentReport.reportNumber}</span>
                    </div>
                    <div className="grid grid-cols-1 gap-3">
                      <button
                        data-send="png"
                        onClick={handleExportPng}
                        disabled={exportBusy}
                        className="min-h-[56px] rounded-xl bg-white border-2 border-[#065f46] text-[#065f46] font-bold text-[15px] hover:bg-emerald-50 transition active:scale-95 disabled:opacity-50"
                      >
                        PNG ডাউনলোড — ছবি হিসেবে গ্যালারিতে
                      </button>
                      <button
                        data-send="pdf"
                        onClick={handleExportPdf}
                        disabled={exportBusy}
                        className="min-h-[56px] rounded-xl bg-white border-2 border-[#065f46] text-[#065f46] font-bold text-[15px] hover:bg-emerald-50 transition active:scale-95 disabled:opacity-50"
                      >
                        PDF ডাউনলোড — A4, প্রিন্টের জন্য
                      </button>
                      <button
                        data-send="share"
                        onClick={handleSharePdf}
                        disabled={exportBusy}
                        className="min-h-[56px] rounded-xl bg-emerald-700 text-white font-bold text-[15px] hover:bg-emerald-800 transition active:scale-95 disabled:opacity-50"
                      >
                        শেয়ার করুন — WhatsApp, Messenger, ইমেইল
                      </button>
                    </div>
                    {exportMsg && (
                      <div className="bg-emerald-50 border border-emerald-200 text-emerald-900 text-sm font-semibold py-2.5 px-4 rounded-xl text-center">
                        {exportMsg}
                      </div>
                    )}
                    <p className="text-xs text-slate-500 leading-relaxed">
                      প্রিন্ট / Save as PDF করতে উপরের টুলবারের &quot;প্রিন্ট / PDF&quot; বাটনও ব্যবহার করতে পারেন।
                    </p>
                  </div>
                ) : (
                  <>
                {/* Print Guidance Note Bar */}
                <div className="flex flex-wrap items-center justify-between gap-3 p-3 bg-white rounded-xl border border-slate-200 shadow-xs print:hidden">
                  <div className="flex items-center gap-2 text-slate-600 min-w-0 flex-1">
                    <Info className="w-5 h-5 text-emerald-800 shrink-0" />
                    <span className="text-[15px] font-semibold leading-snug">
                      {isBn
                        ? 'পিডিএফ ডাউনলোড করতে উপরের "প্রিন্ট / PDF" বাটনে চাপ দিন এবং ডেস্টিনেশন "Save as PDF" নির্বাচন করুন।'
                        : 'To download as PDF, click "Print / PDF" and select "Save as PDF" as the destination.'}
                    </span>
                  </div>

                  <div className="flex items-center gap-1 shrink-0 text-slate-500">
                    <button
                      onClick={() => setZoomLevel(zoomLevel === 'fit' ? '100%' : 'fit')}
                      className="min-h-[48px] px-4 rounded-xl border-[1.5px] border-[#065f46] text-[15px] font-bold text-[#065f46] hover:bg-emerald-50 transition active:scale-95"
                      title={isBn ? 'জুম পরিবর্তন' : 'Toggle Zoom'}
                    >
                      {zoomLevel === 'fit' ? (isBn ? '১০০% সাইজ' : '100% Size') : (isBn ? 'স্ক্রিন ফিট' : 'Fit Screen')}
                    </button>
                  </div>
                </div>

                {/* ভিউয়ার-স্তরের CSS — ReportDocumentA4.tsx ফাইলে হাত না দিয়ে:
                    ১০০% মোডে A4-কে আসল সাইজে দেখানো (ডকুমেন্ট নিজে ফোনে ছোট করে
                    zoom করে; !important দিয়ে ওভাররাইড), আর ডকুমেন্টের ভেতরের
                    ডুপ্লিকেট "প্রিন্ট / PDF" বোতাম লুকানো (টুলবারেরটাই থাকবে)।
                    সতর্কতা: ১০০% মোডে পাতার নকশার কোণা টেনে ছোট-বড় করলে হিসাব
                    একটু বেশি সরে — নকশা এডিট করতে "স্ক্রিন ফিট"-এ যান। */}
                <style>{`
                  .report-zoom-100 #report-printable-area { zoom: 1 !important; }
                  .report-zoom-100 .report-a4-wrap { overflow-x: auto !important; justify-content: flex-start !important; }
                  #report-printable-area .print-hidden > span > button:first-of-type { display: none !important; }
                `}</style>

                {/* পাতা ট্যাব + চিত্রের আকার (পাতা ৩-এ) */}
                <div className="flex flex-wrap items-center gap-2 print:hidden">
                  <div className="flex items-center gap-1 bg-white p-1 rounded-xl border border-slate-200 shadow-xs">
                    {(
                      [
                        [1, 'পাতা ১ · তথ্য'],
                        [2, 'পাতা ২ · পরিমাপ'],
                        [3, 'পাতা ৩ · চিত্র'],
                      ] as const
                    ).map(([p, label]) => (
                      <button
                        key={p}
                        data-page-tab={p}
                        onClick={() => setViewPage(p)}
                        className={`min-h-[44px] px-3 rounded-lg font-bold text-sm transition active:scale-95 ${
                          viewPage === p ? 'bg-[#065f46] text-white' : 'text-slate-600 hover:bg-slate-100'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  {viewPage === 3 && step7 && (
                    <div className="flex items-center gap-1 bg-white p-1 rounded-xl border border-slate-200 shadow-xs">
                      <span className="text-xs font-bold text-slate-600 px-2">চিত্রের আকার:</span>
                      {FIGURE_SIZES.map((s) => (
                        <button
                          key={s.id}
                          data-fig-size={s.id}
                          onClick={() => updateStep7({ figureSize: s.id })}
                          className={`min-h-[44px] px-3 rounded-lg font-bold text-sm transition active:scale-95 ${
                            step7.figureSize === s.id
                              ? 'bg-[#065f46] text-white'
                              : 'text-slate-600 hover:bg-slate-100'
                          }`}
                        >
                          {s.label}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {/* A4 Paper Document Container */}
                <div
                  className={`w-full overflow-x-auto pb-8 print:p-0 print:overflow-visible ${
                    zoomLevel === 'fit' ? 'flex justify-center' : 'report-zoom-100 block'
                  }`}
                >
                  {step7 ? (
                    <ReportDocumentA4
                      report={currentReport}
                      lang={lang}
                      step7={step7}
                      onStep7Change={updateStep7}
                      viewPage={viewPage}
                    />
                  ) : null}
                </div>
                  </>
                )}
              </div>
            ) : null}
          </div>
        )}
      </main>

      {/* Metadata Editor Modal */}
      {currentReport && (
        <ReportEditorModal
          report={currentReport}
          lang={lang}
          isOpen={isEditorOpen}
          onClose={() => setIsEditorOpen(false)}
          onSave={handleEditorSave}
        />
      )}
    </div>
  );
};
