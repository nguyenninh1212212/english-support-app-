import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  BookText,
  CheckCircle2,
  Clock,
  Eye,
  EyeOff,
  ListOrdered,
  Loader2,
  PanelLeft,
  PanelRight,
  PanelTop,
  Plus,
  RotateCcw,
  Save,
  Shuffle,
  Trash2,
  Upload,
  XCircle,
} from 'lucide-react';
import { api } from '../../lib/api';
import { cn, formatShortDate } from '../../lib/utils';
import { useStudioStore } from '../../store/useStudioStore';
import type { ReadingPassage, ReadingProgress, ReadingResult } from '../../types/app';
import { Button, ConfirmDialog, EmptyState, Input, Modal, SkeletonRows, Textarea } from '../ui/primitives';
import { ImportContentModal } from './ImportContentModal';

function formatElapsed(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

function formatTimeOfDay(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

const SHOW_ANSWERS_STORAGE_KEY = 'reading_show_answers_immediately';
const READING_LAYOUT_STORAGE_KEY = 'reading_passage_layout';

type ReadingLayout = 'left' | 'right' | 'top';

function readInitialShowAnswers(): boolean {
  try {
    return window.localStorage.getItem(SHOW_ANSWERS_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

function readInitialReadingLayout(): ReadingLayout {
  try {
    const saved = window.localStorage.getItem(READING_LAYOUT_STORAGE_KEY);
    if (saved === 'left' || saved === 'right' || saved === 'top') return saved;
  } catch {
    // ignore storage errors
  }
  return 'left';
}

function shuffleIds(ids: string[]): string[] {
  const arr = [...ids];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  // If >1 item and order stayed identical, swap first two so user clearly sees shuffling happened
  if (arr.length > 1 && arr.every((id, idx) => id === ids[idx])) {
    [arr[0], arr[1]] = [arr[1], arr[0]];
  }
  return arr;
}

interface RetryFilter {
  ids: string[];
  wrongCount: number;
  unansweredCount: number;
}

export function ReadingView() {
  const [passages, setPassages] = useState<ReadingPassage[]>([]);
  const [results, setResults] = useState<ReadingResult[]>([]);
  const [progressMap, setProgressMap] = useState<Record<string, ReadingProgress>>({});
  const [active, setActive] = useState<ReadingPassage | null>(null);
  const [loading, setLoading] = useState(true);

  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [submitted, setSubmitted] = useState<ReadingResult | null>(null);
  const [startedAt, setStartedAt] = useState<number>(Date.now());
  const [elapsedSeconds, setElapsedSeconds] = useState<number>(0);
  const [savingProgress, setSavingProgress] = useState(false);
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(null);
  const [confirmResetTarget, setConfirmResetTarget] = useState<ReadingPassage | null>(null);
  const [showAnswersAfterSelect, setShowAnswersAfterSelect] = useState<boolean>(readInitialShowAnswers);
  const [passageLayout, setPassageLayout] = useState<ReadingLayout>(readInitialReadingLayout);
  const [committedFillIds, setCommittedFillIds] = useState<Record<string, boolean>>({});
  const [retryFilter, setRetryFilter] = useState<RetryFilter | null>(null);
  const [shuffledQuestionIds, setShuffledQuestionIds] = useState<string[] | null>(null);

  const baseElapsedRef = useRef<number>(0);
  const dirtyRef = useRef<boolean>(false);
  const saveTimerRef = useRef<number | null>(null);
  const lastPeriodicSaveRef = useRef<number>(0);
  const latestRef = useRef<{
    active: ReadingPassage | null;
    answers: Record<string, string>;
    submitted: ReadingResult | null;
    startedAt: number;
    hasExistingProgress: boolean;
  }>({
    active: null,
    answers: {},
    submitted: null,
    startedAt: Date.now(),
    hasExistingProgress: false,
  });

  const [newOpen, setNewOpen] = useState(false);
  const [importQuizOpen, setImportQuizOpen] = useState(false);
  const [form, setForm] = useState({ title: '', source: '', level: 'B2', topic: 'Academic', content: '' });

  const openDictLookup = useStudioStore((s) => s.openDictLookup);
  const pushToast = useStudioStore((s) => s.pushToast);
  const selectedReadingId = useStudioStore((s) => s.selectedReadingId);
  const setSelectedReadingId = useStudioStore((s) => s.setSelectedReadingId);

  const loadAll = useCallback(async () => {
    try {
      const [p, r, prog] = await Promise.all([
        api.getPassages(),
        api.getReadingResults(),
        api.getReadingProgressMap(),
      ]);
      setPassages(p);
      setResults(r);
      setProgressMap(prog);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Lỗi tải bài đọc', 'error');
    } finally {
      setLoading(false);
    }
  }, [pushToast]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const openPassage = useCallback(
    (passage: ReadingPassage, mapOverride?: Record<string, ReadingProgress>) => {
      const map = mapOverride || progressMap;
      const saved = map[passage.id];
      setActive(passage);
      if (saved) {
        const savedAnswers = saved.answers || {};
        setAnswers(savedAnswers);
        setSubmitted(saved.completed && saved.lastResult ? saved.lastResult : null);
        const committed: Record<string, boolean> = {};
        for (const q of passage.questions) {
          if (q.type === 'fill' && (savedAnswers[q.id] || '').trim().length > 0) {
            committed[q.id] = true;
          }
        }
        setCommittedFillIds(committed);
        baseElapsedRef.current = saved.elapsedSeconds || 0;
        setElapsedSeconds(saved.elapsedSeconds || 0);
        setLastSavedAt(saved.updatedAt || null);
      } else {
        setAnswers({});
        setSubmitted(null);
        setCommittedFillIds({});
        baseElapsedRef.current = 0;
        setElapsedSeconds(0);
        setLastSavedAt(null);
      }
      setStartedAt(Date.now());
      setRetryFilter(null);
      setShuffledQuestionIds(null);
      dirtyRef.current = false;
      lastPeriodicSaveRef.current = saved?.elapsedSeconds || 0;
      if (saveTimerRef.current) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
    },
    [progressMap]
  );

  useEffect(() => {
    if (!selectedReadingId || loading) return;
    const match = passages.find((p) => p.id === selectedReadingId);
    if (match) {
      openPassage(match);
    }
    setSelectedReadingId(null);
  }, [selectedReadingId, passages, loading, setSelectedReadingId, openPassage]);

  // Live timer while reading/answering an unsubmitted passage
  useEffect(() => {
    if (!active || submitted || active.questions.length === 0) return;
    const timer = window.setInterval(() => {
      setElapsedSeconds(baseElapsedRef.current + Math.round((Date.now() - startedAt) / 1000));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [active, submitted, startedAt]);

  const clearPendingAutoSave = useCallback(() => {
    if (saveTimerRef.current) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
  }, []);

  const toggleShowAnswersAfterSelect = () => {
    setShowAnswersAfterSelect((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(SHOW_ANSWERS_STORAGE_KEY, String(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  // Keep latest mutable snapshot for unmount / pagehide flush
  useEffect(() => {
    latestRef.current = {
      active,
      answers,
      submitted,
      startedAt,
      hasExistingProgress: Boolean(active && progressMap[active.id]),
    };
  }, [active, answers, submitted, startedAt, progressMap]);

  const flushProgressKeepalive = useCallback(() => {
    const snap = latestRef.current;
    if (!snap.active || snap.submitted || snap.active.questions.length === 0) return;
    const hasAnswered = snap.active.questions.some((q) => (snap.answers[q.id] || '').trim().length > 0);
    if (!dirtyRef.current && !hasAnswered && !snap.hasExistingProgress) return;
    const totalElapsed = baseElapsedRef.current + Math.round((Date.now() - snap.startedAt) / 1000);
    dirtyRef.current = false;
    void fetch(`/api/reading/progress/${encodeURIComponent(snap.active.id)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        answers: snap.answers,
        totalQuestions: snap.active.questions.length,
        elapsedSeconds: totalElapsed,
      }),
      keepalive: true,
    }).catch(() => {});
  }, []);

  // Flush unsaved progress when closing window/tab or switching away from Reading view
  useEffect(() => {
    const onPageHide = () => {
      clearPendingAutoSave();
      flushProgressKeepalive();
    };
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('beforeunload', onPageHide);
    return () => {
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('beforeunload', onPageHide);
      clearPendingAutoSave();
      if (dirtyRef.current) {
        flushProgressKeepalive();
      }
    };
  }, [clearPendingAutoSave, flushProgressKeepalive]);

  const persistProgress = useCallback(
    async (passage: ReadingPassage, nextAnswers: Record<string, string>, showToast = false) => {
      clearPendingAutoSave();
      const totalElapsed = baseElapsedRef.current + Math.round((Date.now() - startedAt) / 1000);
      lastPeriodicSaveRef.current = totalElapsed;
      setSavingProgress(true);
      try {
        const saved = await api.saveReadingProgress(passage.id, {
          answers: nextAnswers,
          totalQuestions: passage.questions.length,
          elapsedSeconds: totalElapsed,
        });
        // Ignore late response if user already switched passage or submitted
        if (latestRef.current.active?.id === passage.id && !latestRef.current.submitted) {
          setProgressMap((prev) => ({ ...prev, [passage.id]: saved }));
          setLastSavedAt(saved.updatedAt);
          dirtyRef.current = false;
        }
        if (showToast) {
          pushToast(`Đã lưu tiến trình (${saved.answeredCount}/${saved.totalQuestions} câu).`, 'success');
        }
      } catch (err) {
        if (showToast) {
          pushToast(err instanceof Error ? err.message : 'Không lưu được tiến trình', 'error');
        }
      } finally {
        setSavingProgress(false);
      }
    },
    [clearPendingAutoSave, startedAt, pushToast]
  );

  // Fast debounced auto-save whenever user updates an answer
  useEffect(() => {
    if (!active || submitted || active.questions.length === 0 || !dirtyRef.current) return;
    clearPendingAutoSave();
    saveTimerRef.current = window.setTimeout(() => {
      saveTimerRef.current = null;
      void persistProgress(active, answers, false);
    }, 250);
    return () => clearPendingAutoSave();
  }, [active, submitted, answers, persistProgress, clearPendingAutoSave]);

  // Periodic background save every 15s so elapsed time is saved automatically once work has started
  useEffect(() => {
    if (!active || submitted || active.questions.length === 0) return;
    const hasAnswered = active.questions.some((q) => (answers[q.id] || '').trim().length > 0);
    if (!hasAnswered && !progressMap[active.id]) return;
    if (elapsedSeconds - lastPeriodicSaveRef.current < 15) return;
    void persistProgress(active, answers, false);
  }, [active, submitted, answers, elapsedSeconds, progressMap, persistProgress]);

  const updateAnswer = (questionId: string, value: string, isFill = false) => {
    dirtyRef.current = true;
    setAnswers((prev) => ({ ...prev, [questionId]: value }));
    if (isFill && value.trim().length === 0) {
      setCommittedFillIds((prev) => {
        if (!prev[questionId]) return prev;
        const next = { ...prev };
        delete next[questionId];
        return next;
      });
    }
  };

  const commitFillAnswer = (questionId: string) => {
    if ((answers[questionId] || '').trim().length === 0) return;
    setCommittedFillIds((prev) => (prev[questionId] ? prev : { ...prev, [questionId]: true }));
  };

  const answeredCount = useMemo(() => {
    if (!active) return 0;
    return active.questions.filter((q) => (answers[q.id] || '').trim().length > 0).length;
  }, [active, answers]);

  const startRetryQuestions = useCallback(
    async (
      passage: ReadingPassage,
      currentAnswers: Record<string, string>,
      targetIds: string[],
      wrongIds: string[],
      unansweredCount: number
    ) => {
      if (targetIds.length === 0) return;
      clearPendingAutoSave();
      const wrongSet = new Set(wrongIds);
      const nextAnswers: Record<string, string> = {};
      for (const [key, value] of Object.entries(currentAnswers)) {
        if (!wrongSet.has(key)) nextAnswers[key] = value;
      }
      setCommittedFillIds((prev) => {
        const next = { ...prev };
        for (const id of wrongIds) delete next[id];
        return next;
      });
      setAnswers(nextAnswers);
      setSubmitted(null);
      setRetryFilter({
        ids: targetIds,
        wrongCount: wrongIds.length,
        unansweredCount,
      });
      setStartedAt(Date.now());
      dirtyRef.current = false;
      try {
        const saved = await api.saveReadingProgress(passage.id, {
          answers: nextAnswers,
          totalQuestions: passage.questions.length,
          elapsedSeconds: baseElapsedRef.current,
        });
        setProgressMap((prev) => ({ ...prev, [passage.id]: saved }));
        setLastSavedAt(saved.updatedAt);
      } catch {
        // local state already updated; auto-save will retry on next change
      }
      const parts: string[] = [];
      if (wrongIds.length > 0) parts.push(`${wrongIds.length} câu sai`);
      if (unansweredCount > 0) parts.push(`${unansweredCount} câu chưa làm`);
      pushToast(`Đang lọc ${parts.join(' + ')} (các câu đúng đã được giữ nguyên).`, 'info');
    },
    [clearPendingAutoSave, pushToast]
  );

  const openRetryFromList = useCallback(
    (passage: ReadingPassage) => {
      const saved = progressMap[passage.id];
      const savedAnswers = saved?.answers || {};
      const wrongIds: string[] = [];
      const unansweredIds: string[] = [];
      for (const q of passage.questions) {
        const given = (savedAnswers[q.id] || '').trim();
        if (!given) {
          unansweredIds.push(q.id);
        } else if (given.toLowerCase() !== q.answer.trim().toLowerCase()) {
          wrongIds.push(q.id);
        }
      }
      const targetIds = [...wrongIds, ...unansweredIds];
      openPassage(passage);
      if (targetIds.length > 0) {
        baseElapsedRef.current = saved?.elapsedSeconds || 0;
        setElapsedSeconds(saved?.elapsedSeconds || 0);
        void startRetryQuestions(passage, savedAnswers, targetIds, wrongIds, unansweredIds.length);
      }
    },
    [progressMap, openPassage, startRetryQuestions]
  );

  const handleBackToList = async () => {
    clearPendingAutoSave();
    if (active && !submitted && active.questions.length > 0 && dirtyRef.current) {
      await persistProgress(active, answers, false);
    }
    setActive(null);
    setAnswers({});
    setSubmitted(null);
    setRetryFilter(null);
    setShuffledQuestionIds(null);
    dirtyRef.current = false;
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.title.trim() || !form.content.trim()) return;
    try {
      const saved = await api.savePassage({ ...form, questions: [] });
      setPassages((prev) => [saved, ...prev]);
      openPassage(saved);
      setNewOpen(false);
      setForm({ title: '', source: '', level: 'B2', topic: 'Academic', content: '' });
      pushToast('Đã lưu bài đọc vào data/reading/passages/.', 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Không lưu được bài đọc', 'error');
    }
  };

  const handleDelete = async (id: string) => {
    try {
      if (active?.id === id) {
        clearPendingAutoSave();
        dirtyRef.current = false;
      }
      await api.deletePassage(id);
      setPassages((prev) => prev.filter((p) => p.id !== id));
      setProgressMap((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
      if (active?.id === id) setActive(null);
      pushToast('Đã xóa bài đọc.', 'info');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Lỗi xóa bài đọc', 'error');
    }
  };

  const handleSubmitQuiz = async () => {
    if (!active || active.questions.length === 0) return;
    clearPendingAutoSave();
    let score = 0;
    for (const q of active.questions) {
      const given = (answers[q.id] || '').trim().toLowerCase();
      if (given === q.answer.trim().toLowerCase()) score++;
    }
    const total = active.questions.length;
    const percentage = Math.round((score / total) * 100);
    const durationSeconds = Math.max(1, baseElapsedRef.current + Math.round((Date.now() - startedAt) / 1000));
    try {
      const saved = await api.saveReadingResult({
        passageId: active.id,
        passageTitle: active.title,
        score,
        total,
        percentage,
        answers,
        durationSeconds,
      });
      dirtyRef.current = false;
      setSubmitted(saved);
      setRetryFilter(null);
      setElapsedSeconds(durationSeconds);
      setResults((prev) => [saved, ...prev]);
      setProgressMap((prev) => ({
        ...prev,
        [active.id]: {
          passageId: active.id,
          answers,
          answeredCount: active.questions.filter((q) => (answers[q.id] || '').trim().length > 0).length,
          totalQuestions: total,
          elapsedSeconds: durationSeconds,
          completed: true,
          lastResult: saved,
          updatedAt: saved.completedAt,
        },
      }));
      setLastSavedAt(saved.completedAt);
      pushToast(`Hoàn thành bài đọc: ${score}/${total} (${percentage}%)`, 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Không lưu được kết quả', 'error');
    }
  };

  const handleConfirmReset = async () => {
    if (!confirmResetTarget) return;
    const targetId = confirmResetTarget.id;
    clearPendingAutoSave();
    try {
      await api.resetReadingProgress(targetId);
      setProgressMap((prev) => {
        const next = { ...prev };
        delete next[targetId];
        return next;
      });
      if (active?.id === targetId) {
        setAnswers({});
        setSubmitted(null);
        setCommittedFillIds({});
        setRetryFilter(null);
        setShuffledQuestionIds(null);
        baseElapsedRef.current = 0;
        lastPeriodicSaveRef.current = 0;
        setElapsedSeconds(0);
        setStartedAt(Date.now());
        setLastSavedAt(null);
        dirtyRef.current = false;
      }
      pushToast(`Đã reset tiến trình bài “${confirmResetTarget.title}”.`, 'info');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Không thể reset tiến trình', 'error');
    } finally {
      setConfirmResetTarget(null);
    }
  };

  const handleSelectionLookup = () => {
    const sel = window.getSelection()?.toString().trim();
    if (sel && sel.split(/\s+/).length <= 3) {
      openDictLookup(sel, 'Reading', true);
    }
  };

  const changePassageLayout = (next: ReadingLayout) => {
    setPassageLayout(next);
    try {
      window.localStorage.setItem(READING_LAYOUT_STORAGE_KEY, next);
    } catch {
      // ignore storage errors
    }
  };

  const renderAnswerModeToggle = (compact = false) => {
    const layoutOptions: Array<{ value: ReadingLayout; label: string; title: string; icon: React.ReactNode }> = [
      { value: 'left', label: 'Trái', title: 'Bài đọc bên trái, câu hỏi bên phải', icon: <PanelLeft className="h-3.5 w-3.5" /> },
      { value: 'right', label: 'Phải', title: 'Bài đọc bên phải, câu hỏi bên trái', icon: <PanelRight className="h-3.5 w-3.5" /> },
      { value: 'top', label: 'Trên', title: 'Bài đọc ở trên, câu hỏi ở dưới', icon: <PanelTop className="h-3.5 w-3.5" /> },
    ];

    return (
      <div className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] dark:border-[#262D38] dark:bg-[#0D1117]">
        <div
          className={cn(
            'flex items-center justify-between gap-3',
            compact ? 'px-3 py-2' : 'px-4 py-2.5'
          )}
        >
          <div className="flex items-center gap-2 min-w-0">
            {showAnswersAfterSelect ? (
              <Eye className="h-3.5 w-3.5 shrink-0 text-[#1D4ED8] dark:text-[#60A5FA]" />
            ) : (
              <EyeOff className="h-3.5 w-3.5 shrink-0 text-[#64748B] dark:text-[#8B949E]" />
            )}
            <div className="min-w-0">
              <div className="text-xs font-medium text-[#0F172A] dark:text-[#F8FAFC]">
                Hiện đáp án sau khi chọn
              </div>
              <div className="text-[11px] text-[#64748B] dark:text-[#8B949E]">
                {compact
                  ? 'Áp dụng chung: chọn câu nào hiện đúng/sai câu đó ngay'
                  : 'Cài đặt chung trước khi làm bài: chọn đáp án câu nào sẽ hiện đúng/sai và giải thích câu đó ngay'}
              </div>
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={showAnswersAfterSelect}
            aria-label="Hiện đáp án sau khi chọn"
            onClick={toggleShowAnswersAfterSelect}
            className={cn(
              'relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors cursor-pointer',
              showAnswersAfterSelect ? 'bg-[#1D4ED8] dark:bg-[#3B82F6]' : 'bg-[#CBD5E1] dark:bg-[#30363D]'
            )}
          >
            <span
              className={cn(
                'inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform',
                showAnswersAfterSelect ? 'translate-x-5' : 'translate-x-0.5'
              )}
            />
          </button>
        </div>

        <div
          className={cn(
            'flex flex-wrap items-center justify-between gap-2.5 border-t border-[#E2E8F0] dark:border-[#21262D]',
            compact ? 'px-3 py-2' : 'px-4 py-2.5'
          )}
        >
          <div className="min-w-0">
            <div className="text-xs font-medium text-[#0F172A] dark:text-[#F8FAFC]">
              Vị trí phần bài đọc
            </div>
            {!compact && (
              <div className="text-[11px] text-[#64748B] dark:text-[#8B949E]">
                Chọn hiển thị bài đọc ở trên, bên trái hoặc bên phải phần câu hỏi
              </div>
            )}
          </div>
          <div
            role="radiogroup"
            aria-label="Vị trí phần bài đọc"
            className="inline-flex items-center rounded-lg border border-[#E2E8F0] bg-white p-0.5 dark:border-[#30363D] dark:bg-[#161B22]"
          >
            {layoutOptions.map((opt) => {
              const selected = passageLayout === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  title={opt.title}
                  onClick={() => changePassageLayout(opt.value)}
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer',
                    selected
                      ? 'bg-[#EFF6FF] text-[#1D4ED8] dark:bg-[#1D4ED8]/20 dark:text-[#93C5FD]'
                      : 'text-[#64748B] hover:text-[#0F172A] dark:text-[#8B949E] dark:hover:text-[#F8FAFC]'
                  )}
                >
                  {opt.icon}
                  <span>{opt.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    );
  };

  if (loading) {
    return (
      <div className="mx-auto max-w-6xl p-6">
        <SkeletonRows count={4} />
      </div>
    );
  }

  if (active) {
    const hasProgress = answeredCount > 0 || Boolean(submitted) || Boolean(progressMap[active.id]);
    const pctDone = active.questions.length > 0 ? Math.round((answeredCount / active.questions.length) * 100) : 0;

    return (
      <div className="mx-auto max-w-6xl p-6 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <button
            onClick={() => void handleBackToList()}
            className="inline-flex items-center gap-1.5 text-sm font-medium text-[#475569] hover:text-[#0F172A] dark:text-[#94A3B8] dark:hover:text-[#F8FAFC] cursor-pointer"
          >
            <ArrowLeft className="h-4 w-4" />
            Quay lại danh sách bài đọc
          </button>
          <div className="flex flex-wrap items-center gap-2">
            {active.questions.length > 0 && !submitted && (
              <Button
                variant="outline"
                size="sm"
                disabled={savingProgress}
                onClick={() => void persistProgress(active, answers, true)}
              >
                {savingProgress ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                Lưu tiến trình
              </Button>
            )}
            {active.questions.length > 0 && hasProgress && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => setConfirmResetTarget(active)}
                className="text-[#DC2626] hover:bg-[#FEF2F2] hover:text-[#B91C1C] dark:text-[#F87171] dark:hover:bg-[#450A0A]/40"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Reset tiến trình
              </Button>
            )}
            <Button variant="outline" size="sm" onClick={handleSelectionLookup}>
              <BookOpen className="h-3.5 w-3.5" />
              Tra từ đang bôi đen
            </Button>
          </div>
        </div>

        <div
          className={cn(
            'grid grid-cols-1 gap-6 items-start',
            passageLayout !== 'top' && 'lg:grid-cols-12'
          )}
        >
          {/* Passage */}
          <article
            className={cn(
              'rounded-xl border border-[#E2E8F0] bg-white p-7 dark:border-[#262D38] dark:bg-[#161B22]',
              passageLayout === 'left' && 'lg:col-span-7 lg:order-1',
              passageLayout === 'right' && 'lg:col-span-7 lg:order-2'
            )}
          >
            <div className="text-xs text-[#64748B] dark:text-[#8B949E]">
              {active.level} · {active.topic} · {active.wordCount} từ · ~{active.estimatedMinutes} phút đọc
            </div>
            <h2 className="mt-2 font-display text-2xl font-bold text-[#0F172A] dark:text-[#F8FAFC]">
              {active.title}
            </h2>
            <p className="mt-1 text-xs text-[#94A3B8]">
              Bôi đen một từ bất kỳ rồi nhấn “Tra từ đang bôi đen” để mở Cambridge Dictionary chia đôi màn hình.
            </p>
            <div className="mt-6 space-y-4 text-[15px] leading-[1.78] text-[#1E293B] dark:text-[#D1D5DB]">
              {active.content.split(/\n{2,}/).map((para, idx) => (
                <p key={idx}>{para}</p>
              ))}
            </div>
          </article>

          {/* Comprehension Exercise */}
          <aside
            className={cn(
              'rounded-xl border border-[#E2E8F0] bg-white p-6 space-y-5 dark:border-[#262D38] dark:bg-[#161B22]',
              passageLayout === 'left' && 'lg:col-span-5 lg:order-2',
              passageLayout === 'right' && 'lg:col-span-5 lg:order-1'
            )}
          >
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-display text-base font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                  Bài tập đọc hiểu ({active.questions.length} câu)
                </h3>
                {active.questions.length > 0 && (
                  <div className="inline-flex items-center gap-1.5 font-mono text-xs tabular-nums text-[#64748B] dark:text-[#8B949E]">
                    <Clock className="h-3.5 w-3.5" />
                    {formatElapsed(elapsedSeconds)}
                  </div>
                )}
              </div>

              {active.questions.length > 0 && (
                <div className="space-y-3">
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#64748B] dark:text-[#8B949E] tabular-nums">
                      <span>
                        Đã trả lời <strong>{answeredCount}</strong>/{active.questions.length} câu ({pctDone}%)
                      </span>
                      <span>
                        {savingProgress
                          ? 'Đang tự động lưu...'
                          : lastSavedAt
                            ? `Tự động lưu · ${formatTimeOfDay(lastSavedAt)}`
                            : 'Tự động lưu đã bật'}
                      </span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#E2E8F0] dark:bg-[#21262D]">
                      <div
                        className={cn(
                          'h-full transition-all duration-200',
                          submitted ? 'bg-[#16A34A] dark:bg-[#4ADE80]' : 'bg-[#1D4ED8] dark:bg-[#60A5FA]'
                        )}
                        style={{ width: `${pctDone}%` }}
                      />
                    </div>
                  </div>

                  {renderAnswerModeToggle(true)}

                  {active.questions.length > 1 && (
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                      <span className="text-[11px] text-[#64748B] dark:text-[#8B949E]">
                        {shuffledQuestionIds ? 'Đang hiển thị thứ tự ngẫu nhiên' : 'Đang hiển thị thứ tự gốc'}
                      </span>
                      <div className="flex items-center gap-1.5">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => setShuffledQuestionIds(shuffleIds(active.questions.map((q) => q.id)))}
                        >
                          <Shuffle className="h-3.5 w-3.5" />
                          {shuffledQuestionIds ? 'Đảo lại' : 'Đảo câu'}
                        </Button>
                        {shuffledQuestionIds && (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => setShuffledQuestionIds(null)}
                          >
                            <ListOrdered className="h-3.5 w-3.5" />
                            Xếp lại như cũ
                          </Button>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>

            {active.questions.length === 0 ? (
              <p className="text-xs text-[#64748B] dark:text-[#8B949E]">
                Bài đọc này chưa kèm câu hỏi trắc nghiệm. Bạn có thể đọc ngoại tuyến và tra từ trực tiếp.
              </p>
            ) : (() => {
              const wrongIds: string[] = [];
              const unansweredIds: string[] = [];
              for (const q of active.questions) {
                const given = (answers[q.id] || '').trim();
                if (!given) {
                  unansweredIds.push(q.id);
                } else if (submitted) {
                  if (given.toLowerCase() !== q.answer.trim().toLowerCase()) {
                    wrongIds.push(q.id);
                  }
                } else if (showAnswersAfterSelect) {
                  if ((q.type !== 'fill' || Boolean(committedFillIds[q.id])) && given.toLowerCase() !== q.answer.trim().toLowerCase()) {
                    wrongIds.push(q.id);
                  }
                }
              }
              const wrongAndUnansweredIds = [...wrongIds, ...unansweredIds];

              const indexedById = new Map(active.questions.map((q, idx) => [q.id, { q, idx }]));
              const orderedQuestions = shuffledQuestionIds
                ? shuffledQuestionIds
                    .map((id) => indexedById.get(id))
                    .filter((item): item is { q: ReadingPassage['questions'][number]; idx: number } => Boolean(item))
                : active.questions.map((q, idx) => ({ q, idx }));

              const retrySet = retryFilter ? new Set(retryFilter.ids) : null;
              const displayedQuestions = retrySet
                ? orderedQuestions.filter(({ q }) => retrySet.has(q.id))
                : orderedQuestions;

              const keptCorrectCount = retrySet ? Math.max(0, active.questions.length - retrySet.size) : 0;

              return (
                <div className="space-y-5">
                  {retryFilter && retrySet && (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#F59E0B]/40 bg-[#FFFBEB] px-3 py-2 text-xs text-[#92400E] dark:border-[#F59E0B]/30 dark:bg-[#451A03]/30 dark:text-[#FCD34D]">
                      <span className="tabular-nums">
                        Đang lọc <strong>{retrySet.size}</strong> câu
                        {retryFilter.wrongCount > 0 && retryFilter.unansweredCount > 0
                          ? ` (${retryFilter.wrongCount} sai · ${retryFilter.unansweredCount} chưa làm)`
                          : retryFilter.wrongCount > 0
                            ? ' sai'
                            : ' chưa làm'}
                        {keptCorrectCount > 0 ? ` — giữ nguyên ${keptCorrectCount} câu đúng` : ''}
                      </span>
                      <button
                        type="button"
                        onClick={() => setRetryFilter(null)}
                        className="font-medium underline underline-offset-2 hover:opacity-80 cursor-pointer"
                      >
                        Hiện tất cả
                      </button>
                    </div>
                  )}

                  {displayedQuestions.map(({ q, idx }, displayPos) => {
                    const userAnswer = (answers[q.id] || '').trim();
                    const hasAnswered = userAnswer.length > 0;
                    const normalizedCorrect = q.answer.trim().toLowerCase();
                    const isCorrect = hasAnswered && userAnswer.toLowerCase() === normalizedCorrect;
                    const revealAnswer =
                      Boolean(submitted) ||
                      (showAnswersAfterSelect && hasAnswered && (q.type !== 'fill' || Boolean(committedFillIds[q.id])));

                    return (
                      <div key={q.id} className="space-y-2 border-b border-[#E2E8F0] pb-4 last:border-b-0 dark:border-[#21262D]">
                        <div className="text-sm font-medium text-[#0F172A] dark:text-[#F8FAFC]">
                          {shuffledQuestionIds ? (
                            <>
                              {displayPos + 1}. {q.prompt}{' '}
                              <span className="text-[11px] font-normal text-[#64748B] dark:text-[#8B949E] tabular-nums">
                                (gốc #{idx + 1})
                              </span>
                            </>
                          ) : (
                            <>
                              {idx + 1}. {q.prompt}
                            </>
                          )}
                        </div>
                      {q.type === 'fill' ? (
                        <div className="space-y-1">
                          <Input
                            value={answers[q.id] || ''}
                            disabled={Boolean(submitted)}
                            onChange={(e) => updateAnswer(q.id, e.target.value, true)}
                            onBlur={() => commitFillAnswer(q.id)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                commitFillAnswer(q.id);
                              }
                            }}
                            placeholder="Nhập từ còn thiếu..."
                          />
                          {showAnswersAfterSelect && !submitted && hasAnswered && !committedFillIds[q.id] && (
                            <p className="text-[11px] text-[#64748B] dark:text-[#8B949E]">
                              Nhấn Enter hoặc rời ô nhập để xem đáp án.
                            </p>
                          )}
                        </div>
                      ) : (
                        <div className="space-y-1.5">
                          {(q.options || []).map((opt) => {
                            const isSelected = answers[q.id] === opt;
                            const isOptionCorrect = opt.trim().toLowerCase() === normalizedCorrect;
                            const showAsCorrect = revealAnswer && isOptionCorrect;
                            const showAsWrong = revealAnswer && isSelected && !isOptionCorrect;

                            return (
                              <label
                                key={opt}
                                className={cn(
                                  'flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs transition-colors',
                                  submitted ? 'cursor-default' : 'cursor-pointer',
                                  showAsCorrect
                                    ? 'border-[#16A34A] bg-[#F0FDF4] text-[#15803D] dark:border-[#4ADE80]/70 dark:bg-[#14532D]/30 dark:text-[#4ADE80]'
                                    : showAsWrong
                                      ? 'border-[#DC2626] bg-[#FEF2F2] text-[#DC2626] dark:border-[#F87171]/70 dark:bg-[#450A0A]/30 dark:text-[#F87171]'
                                      : isSelected
                                        ? 'border-[#1D4ED8] bg-[#EFF6FF] text-[#1D4ED8] dark:border-[#60A5FA] dark:bg-[#1D4ED8]/15 dark:text-[#93C5FD]'
                                        : 'border-[#E2E8F0] text-[#334155] hover:bg-[#F8FAFC] dark:border-[#30363D] dark:text-[#C9D1D9] dark:hover:bg-[#1C2128]'
                                )}
                              >
                                <span className="flex items-center gap-2 min-w-0">
                                  <input
                                    type="radio"
                                    name={q.id}
                                    disabled={Boolean(submitted)}
                                    checked={isSelected}
                                    onChange={() => updateAnswer(q.id, opt)}
                                    className="accent-[#1D4ED8]"
                                  />
                                  <span>{opt}</span>
                                </span>
                                {showAsCorrect && <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />}
                                {showAsWrong && <XCircle className="h-3.5 w-3.5 shrink-0" />}
                              </label>
                            );
                          })}
                        </div>
                      )}
                      {revealAnswer && (
                        <div
                          className={cn(
                            'mt-2 flex items-start gap-2 text-xs',
                            isCorrect ? 'text-[#15803D] dark:text-[#4ADE80]' : 'text-[#DC2626] dark:text-[#F87171]'
                          )}
                        >
                          {isCorrect ? (
                            <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                          ) : (
                            <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                          )}
                          <div>
                            <div>
                              Đáp án đúng: <strong>{q.answer}</strong>
                            </div>
                            {q.explanation && (
                              <div className="text-[#64748B] dark:text-[#8B949E]">{q.explanation}</div>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}

                  {!submitted ? (
                    <div className="space-y-2">
                      {!retrySet && wrongIds.length > 0 && unansweredIds.length > 0 && (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() =>
                              void startRetryQuestions(active, answers, wrongAndUnansweredIds, wrongIds, unansweredIds.length)
                            }
                          >
                            <RotateCcw className="h-3.5 w-3.5" />
                            Sai + chưa làm ({wrongAndUnansweredIds.length})
                          </Button>
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => void startRetryQuestions(active, answers, wrongIds, wrongIds, 0)}
                          >
                            <RotateCcw className="h-3.5 w-3.5" />
                            Chỉ câu sai ({wrongIds.length})
                          </Button>
                        </div>
                      )}
                      {!retrySet && wrongIds.length > 0 && unansweredIds.length === 0 && (
                        <Button
                          variant="outline"
                          className="w-full"
                          onClick={() => void startRetryQuestions(active, answers, wrongIds, wrongIds, 0)}
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                          Làm lại câu sai ({wrongIds.length})
                        </Button>
                      )}
                      {!retrySet && wrongIds.length === 0 && unansweredIds.length > 0 && answeredCount > 0 && (
                        <Button
                          variant="outline"
                          className="w-full"
                          onClick={() =>
                            void startRetryQuestions(active, answers, unansweredIds, [], unansweredIds.length)
                          }
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                          Chỉ hiện câu chưa làm ({unansweredIds.length})
                        </Button>
                      )}
                      <Button variant="primary" className="w-full" onClick={() => void handleSubmitQuiz()}>
                        {retrySet ? 'Nộp & Chấm lại toàn bài' : 'Nộp bài & Chấm điểm'}
                      </Button>
                    </div>
                  ) : (
                    <div className="rounded-lg bg-[#F8FAFC] p-4 text-center dark:bg-[#0D1117]">
                      <div className="font-display text-2xl font-bold tabular-nums text-[#1D4ED8] dark:text-[#60A5FA]">
                        {submitted.score}/{submitted.total} ({submitted.percentage}%)
                      </div>
                      <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
                        {wrongIds.length > 0 && unansweredIds.length > 0 && (
                          <>
                            <Button
                              variant="primary"
                              size="sm"
                              onClick={() =>
                                void startRetryQuestions(active, answers, wrongAndUnansweredIds, wrongIds, unansweredIds.length)
                              }
                            >
                              <RotateCcw className="h-3.5 w-3.5" />
                              Làm lại sai + chưa làm ({wrongAndUnansweredIds.length})
                            </Button>
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => void startRetryQuestions(active, answers, wrongIds, wrongIds, 0)}
                            >
                              Chỉ câu sai ({wrongIds.length})
                            </Button>
                          </>
                        )}
                        {wrongIds.length > 0 && unansweredIds.length === 0 && (
                          <Button
                            variant="primary"
                            size="sm"
                            onClick={() => void startRetryQuestions(active, answers, wrongIds, wrongIds, 0)}
                          >
                            <RotateCcw className="h-3.5 w-3.5" />
                            Làm lại câu sai ({wrongIds.length})
                          </Button>
                        )}
                        {wrongIds.length === 0 && unansweredIds.length > 0 && (
                          <Button
                            variant="primary"
                            size="sm"
                            onClick={() =>
                              void startRetryQuestions(active, answers, unansweredIds, [], unansweredIds.length)
                            }
                          >
                            <RotateCcw className="h-3.5 w-3.5" />
                            Làm câu chưa làm ({unansweredIds.length})
                          </Button>
                        )}
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => setConfirmResetTarget(active)}
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                          Làm lại từ đầu
                        </Button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })()}
          </aside>
        </div>

        <ConfirmDialog
          open={Boolean(confirmResetTarget)}
          title="Reset tiến trình làm bài?"
          message={`Toàn bộ đáp án đang lưu và đồng hồ làm bài của “${confirmResetTarget?.title}” sẽ được xóa về 0. Lịch sử điểm đã nộp trước đó vẫn được giữ nguyên.`}
          confirmLabel="Reset ngay"
          danger
          onConfirm={() => void handleConfirmReset()}
          onCancel={() => setConfirmResetTarget(null)}
        />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-6xl p-6 space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <p className="text-sm text-[#64748B] dark:text-[#8B949E]">
          Bài đọc, tiến trình đang làm và kết quả luyện tập được lưu cục bộ tại{' '}
          <code className="font-mono text-xs">data/reading/</code> (hoạt động ngoại tuyến).
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" onClick={() => setImportQuizOpen(true)}>
            <Upload className="h-4 w-4" />
            Import đề trắc nghiệm
          </Button>
          <Button variant="primary" onClick={() => setNewOpen(true)}>
            <Plus className="h-4 w-4" />
            Thêm bài đọc
          </Button>
        </div>
      </div>

      {renderAnswerModeToggle(false)}

      {passages.length === 0 ? (
        <EmptyState
          icon={<BookText className="h-5 w-5" />}
          title="Chưa có bài đọc nào"
          description="Thêm bài đọc tiếng Anh để luyện đọc hiểu ngoại tuyến và tra nhanh từ vựng."
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {passages.map((p) => {
            const prog = progressMap[p.id];
            const inProgress = Boolean(prog && !prog.completed && prog.answeredCount > 0);
            const completed = Boolean(prog?.completed && prog.lastResult);
            const pct =
              p.questions.length > 0 && prog
                ? Math.min(100, Math.round((prog.answeredCount / p.questions.length) * 100))
                : 0;

            return (
              <div
                key={p.id}
                onClick={() => openPassage(p)}
                className="group rounded-xl border border-[#E2E8F0] bg-white p-5 transition-colors hover:border-[#94A3B8] dark:border-[#262D38] dark:bg-[#161B22] cursor-pointer"
              >
                <div className="flex items-start justify-between gap-2">
                  <h3 className="font-display text-base font-semibold text-[#0F172A] group-hover:text-[#1D4ED8] dark:text-[#F8FAFC] dark:group-hover:text-[#60A5FA]">
                    {p.title}
                  </h3>
                  <div className="flex items-center gap-1 shrink-0">
                    {prog && (
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          setConfirmResetTarget(p);
                        }}
                        className="rounded p-1 text-[#94A3B8] hover:text-[#1D4ED8] dark:hover:text-[#60A5FA] cursor-pointer"
                        title="Reset tiến trình bài đọc này"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                      </button>
                    )}
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleDelete(p.id);
                      }}
                      className="rounded p-1 text-[#94A3B8] hover:text-[#DC2626] cursor-pointer"
                      title="Xóa bài đọc"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-[#64748B] dark:text-[#8B949E] tabular-nums">
                  <span>{p.level}</span>
                  <span aria-hidden="true">·</span>
                  <span>{p.topic}</span>
                  <span aria-hidden="true">·</span>
                  <span>{p.wordCount} từ</span>
                  <span aria-hidden="true">·</span>
                  <span>{p.questions.length} câu hỏi</span>
                  {inProgress && prog && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-medium text-[#1D4ED8] dark:text-[#60A5FA]">
                        Đang làm {prog.answeredCount}/{p.questions.length} ({formatElapsed(prog.elapsedSeconds)})
                      </span>
                    </>
                  )}
                  {completed && prog?.lastResult && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-medium text-[#15803D] dark:text-[#4ADE80]">
                        Đã nộp {prog.lastResult.score}/{prog.lastResult.total} ({prog.lastResult.percentage}%)
                      </span>
                    </>
                  )}
                </div>

                <p className="mt-3 line-clamp-3 text-xs leading-relaxed text-[#475569] dark:text-[#94A3B8]">
                  {p.content}
                </p>

                {p.questions.length > 0 && prog && (
                  <div className="mt-4 space-y-2.5">
                    <div className="h-1 w-full overflow-hidden rounded-full bg-[#E2E8F0] dark:bg-[#21262D]">
                      <div
                        className={cn(
                          'h-full transition-all',
                          completed ? 'bg-[#16A34A] dark:bg-[#4ADE80]' : 'bg-[#1D4ED8] dark:bg-[#60A5FA]'
                        )}
                        style={{ width: `${completed ? 100 : pct}%` }}
                      />
                    </div>
                    {completed && prog.lastResult && prog.lastResult.score < prog.lastResult.total && (() => {
                      const savedAns = prog.answers || {};
                      let wCount = 0;
                      let uCount = 0;
                      for (const q of p.questions) {
                        const given = (savedAns[q.id] || '').trim();
                        if (!given) uCount++;
                        else if (given.toLowerCase() !== q.answer.trim().toLowerCase()) wCount++;
                      }
                      const totalLeft = wCount + uCount;
                      const label =
                        wCount > 0 && uCount > 0
                          ? `Làm lại ${totalLeft} câu (${wCount} sai + ${uCount} chưa làm)`
                          : wCount > 0
                            ? `Làm lại ${wCount} câu sai`
                            : `Làm ${uCount} câu chưa làm`;
                      return (
                        <div className="flex justify-end">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              openRetryFromList(p);
                            }}
                            className="inline-flex items-center gap-1 text-xs font-medium text-[#1D4ED8] hover:underline dark:text-[#60A5FA] cursor-pointer"
                          >
                            <RotateCcw className="h-3 w-3" />
                            {label}
                          </button>
                        </div>
                      );
                    })()}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {results.length > 0 && (
        <section className="space-y-3">
          <h3 className="font-display text-sm font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
            Lịch sử kết quả đã lưu
          </h3>
          <div className="overflow-hidden rounded-xl border border-[#E2E8F0] bg-white dark:border-[#262D38] dark:bg-[#161B22]">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-[#64748B] dark:border-[#21262D] dark:bg-[#11161D] dark:text-[#8B949E]">
                <tr>
                  <th className="px-4 py-2.5">Bài đọc</th>
                  <th className="px-4 py-2.5 text-right">Điểm</th>
                  <th className="px-4 py-2.5 text-right">Thời gian</th>
                  <th className="px-4 py-2.5 text-right">Ngày làm</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0] dark:divide-[#21262D]">
                {results.slice(0, 10).map((r) => (
                  <tr key={r.id}>
                    <td className="px-4 py-2.5 font-medium text-[#0F172A] dark:text-[#F8FAFC]">{r.passageTitle}</td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                      {r.score}/{r.total} ({r.percentage}%)
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums">{r.durationSeconds}s</td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums text-[#64748B]">
                      {formatShortDate(r.completedAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <Modal open={newOpen} onClose={() => setNewOpen(false)} title="Thêm bài đọc mới" maxWidth="max-w-2xl">
        <form onSubmit={handleCreate} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-medium text-[#334155] dark:text-[#C9D1D9]">Tiêu đề</label>
              <Input
                value={form.title}
                onChange={(e) => setForm((s) => ({ ...s, title: e.target.value }))}
                required
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-[#334155] dark:text-[#C9D1D9]">Trình độ</label>
              <Input
                value={form.level}
                onChange={(e) => setForm((s) => ({ ...s, level: e.target.value }))}
              />
            </div>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-[#334155] dark:text-[#C9D1D9]">Nội dung bài đọc</label>
            <Textarea
              rows={8}
              value={form.content}
              onChange={(e) => setForm((s) => ({ ...s, content: e.target.value }))}
              required
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setNewOpen(false)}>Hủy</Button>
            <Button type="submit" variant="primary">Lưu bài đọc</Button>
          </div>
        </form>
      </Modal>

      <ImportContentModal
        open={importQuizOpen}
        onClose={() => setImportQuizOpen(false)}
        defaultTab="quiz"
        allowFlashcard={false}
        onQuizSaved={(saved, openNow) => {
          setPassages((prev) => [saved, ...prev.filter((p) => p.id !== saved.id)]);
          if (openNow) {
            openPassage(saved);
          }
        }}
      />

      <ConfirmDialog
        open={Boolean(confirmResetTarget)}
        title="Reset tiến trình làm bài?"
        message={`Toàn bộ đáp án đang lưu và đồng hồ làm bài của “${confirmResetTarget?.title}” sẽ được xóa về 0. Lịch sử điểm đã nộp trước đó vẫn được giữ nguyên.`}
        confirmLabel="Reset ngay"
        danger
        onConfirm={() => void handleConfirmReset()}
        onCancel={() => setConfirmResetTarget(null)}
      />
    </div>
  );
}
