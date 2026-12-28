import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  BookText,
  CheckCircle2,
  Clock,
  Loader2,
  Plus,
  RotateCcw,
  Save,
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

  const baseElapsedRef = useRef<number>(0);
  const dirtyRef = useRef<boolean>(false);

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
        setAnswers(saved.answers || {});
        setSubmitted(saved.completed && saved.lastResult ? saved.lastResult : null);
        baseElapsedRef.current = saved.elapsedSeconds || 0;
        setElapsedSeconds(saved.elapsedSeconds || 0);
        setLastSavedAt(saved.updatedAt || null);
      } else {
        setAnswers({});
        setSubmitted(null);
        baseElapsedRef.current = 0;
        setElapsedSeconds(0);
        setLastSavedAt(null);
      }
      setStartedAt(Date.now());
      dirtyRef.current = false;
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

  const persistProgress = useCallback(
    async (passage: ReadingPassage, nextAnswers: Record<string, string>, showToast = false) => {
      const totalElapsed = baseElapsedRef.current + Math.round((Date.now() - startedAt) / 1000);
      setSavingProgress(true);
      try {
        const saved = await api.saveReadingProgress(passage.id, {
          answers: nextAnswers,
          totalQuestions: passage.questions.length,
          elapsedSeconds: totalElapsed,
        });
        setProgressMap((prev) => ({ ...prev, [passage.id]: saved }));
        setLastSavedAt(saved.updatedAt);
        dirtyRef.current = false;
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
    [startedAt, pushToast]
  );

  // Debounced auto-save whenever user updates an answer
  useEffect(() => {
    if (!active || submitted || active.questions.length === 0 || !dirtyRef.current) return;
    const timer = window.setTimeout(() => {
      void persistProgress(active, answers, false);
    }, 600);
    return () => window.clearTimeout(timer);
  }, [active, submitted, answers, persistProgress]);

  const updateAnswer = (questionId: string, value: string) => {
    dirtyRef.current = true;
    setAnswers((prev) => ({ ...prev, [questionId]: value }));
  };

  const answeredCount = useMemo(() => {
    if (!active) return 0;
    return active.questions.filter((q) => (answers[q.id] || '').trim().length > 0).length;
  }, [active, answers]);

  const handleBackToList = async () => {
    if (active && !submitted && active.questions.length > 0 && dirtyRef.current) {
      await persistProgress(active, answers, false);
    }
    setActive(null);
    setAnswers({});
    setSubmitted(null);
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
        baseElapsedRef.current = 0;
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

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Passage */}
          <article className="lg:col-span-7 rounded-xl border border-[#E2E8F0] bg-white p-7 dark:border-[#262D38] dark:bg-[#161B22]">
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
          <aside className="lg:col-span-5 rounded-xl border border-[#E2E8F0] bg-white p-6 space-y-5 dark:border-[#262D38] dark:bg-[#161B22]">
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
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#64748B] dark:text-[#8B949E] tabular-nums">
                    <span>
                      Đã trả lời <strong>{answeredCount}</strong>/{active.questions.length} câu ({pctDone}%)
                    </span>
                    <span>
                      {savingProgress
                        ? 'Đang lưu...'
                        : lastSavedAt
                          ? `Đã lưu lúc ${formatTimeOfDay(lastSavedAt)}`
                          : 'Tự động lưu khi làm bài'}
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
              )}
            </div>

            {active.questions.length === 0 ? (
              <p className="text-xs text-[#64748B] dark:text-[#8B949E]">
                Bài đọc này chưa kèm câu hỏi trắc nghiệm. Bạn có thể đọc ngoại tuyến và tra từ trực tiếp.
              </p>
            ) : (
              <div className="space-y-5">
                {active.questions.map((q, idx) => {
                  const isCorrect =
                    submitted &&
                    (answers[q.id] || '').trim().toLowerCase() === q.answer.trim().toLowerCase();
                  return (
                    <div key={q.id} className="space-y-2 border-b border-[#E2E8F0] pb-4 last:border-b-0 dark:border-[#21262D]">
                      <div className="text-sm font-medium text-[#0F172A] dark:text-[#F8FAFC]">
                        {idx + 1}. {q.prompt}
                      </div>
                      {q.type === 'fill' ? (
                        <Input
                          value={answers[q.id] || ''}
                          disabled={Boolean(submitted)}
                          onChange={(e) => updateAnswer(q.id, e.target.value)}
                          placeholder="Nhập từ còn thiếu..."
                        />
                      ) : (
                        <div className="space-y-1.5">
                          {(q.options || []).map((opt) => (
                            <label
                              key={opt}
                              className={cn(
                                'flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-xs transition-colors',
                                answers[q.id] === opt
                                  ? 'border-[#1D4ED8] bg-[#EFF6FF] text-[#1D4ED8] dark:border-[#60A5FA] dark:bg-[#1D4ED8]/15 dark:text-[#93C5FD]'
                                  : 'border-[#E2E8F0] text-[#334155] hover:bg-[#F8FAFC] dark:border-[#30363D] dark:text-[#C9D1D9] dark:hover:bg-[#1C2128]'
                              )}
                            >
                              <input
                                type="radio"
                                name={q.id}
                                disabled={Boolean(submitted)}
                                checked={answers[q.id] === opt}
                                onChange={() => updateAnswer(q.id, opt)}
                                className="accent-[#1D4ED8]"
                              />
                              <span>{opt}</span>
                            </label>
                          ))}
                        </div>
                      )}
                      {submitted && (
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
                  <Button variant="primary" className="w-full" onClick={() => void handleSubmitQuiz()}>
                    Nộp bài &amp; Chấm điểm
                  </Button>
                ) : (
                  <div className="rounded-lg bg-[#F8FAFC] p-4 text-center dark:bg-[#0D1117]">
                    <div className="font-display text-2xl font-bold tabular-nums text-[#1D4ED8] dark:text-[#60A5FA]">
                      {submitted.score}/{submitted.total} ({submitted.percentage}%)
                    </div>
                    <Button
                      variant="outline"
                      size="sm"
                      className="mt-3"
                      onClick={() => setConfirmResetTarget(active)}
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      Làm lại (Reset tiến trình)
                    </Button>
                  </div>
                )}
              </div>
            )}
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
                  <div className="mt-4 h-1 w-full overflow-hidden rounded-full bg-[#E2E8F0] dark:bg-[#21262D]">
                    <div
                      className={cn(
                        'h-full transition-all',
                        completed ? 'bg-[#16A34A] dark:bg-[#4ADE80]' : 'bg-[#1D4ED8] dark:bg-[#60A5FA]'
                      )}
                      style={{ width: `${completed ? 100 : pct}%` }}
                    />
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
