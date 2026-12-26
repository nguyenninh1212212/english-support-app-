import React, { useEffect, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  ClipboardPaste,
  Download,
  FileSpreadsheet,
  HelpCircle,
  Layers,
  Loader2,
  Play,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import { api } from '../../lib/api';
import {
  downloadFlashcardTemplate,
  downloadQuizTemplate,
  FLASHCARD_FORMAT_PREVIEWS,
  FLASHCARD_SAMPLE_ROWS,
  QUIZ_FORMAT_PREVIEWS,
  QUIZ_SAMPLE_ROWS,
  type TemplateFormat,
} from '../../lib/templates';
import { cn } from '../../lib/utils';
import { useStudioStore } from '../../store/useStudioStore';
import type { Flashcard, FlashcardDeckFull, ReadingPassage, ReadingQuestion } from '../../types/app';
import { Button, Input, Modal, Textarea } from '../ui/primitives';

type ImportTab = 'flashcard' | 'quiz';
type ParseMode = 'auto' | 'ai';

type PreviewCardDraft = Omit<Flashcard, 'id' | 'createdAt' | 'updatedAt'> & { selected: boolean };

type PreviewQuizDraft = {
  id: string;
  selected: boolean;
  type: 'mcq' | 'tfng' | 'fill';
  prompt: string;
  options: string[];
  correctIndex: number;
  answer: string;
  explanation: string;
};

interface ImportContentModalProps {
  open: boolean;
  onClose: () => void;
  defaultTab?: ImportTab;
  allowFlashcard?: boolean;
  deckId?: string;
  deckTitle?: string;
  onFlashcardsSaved?: (updated: FlashcardDeckFull) => void;
  onQuizSaved?: (passage: ReadingPassage, openNow: boolean) => void;
}

const FORMAT_TABS: Array<{ id: TemplateFormat; label: string }> = [
  { id: 'csv', label: 'CSV' },
  { id: 'xlsx', label: 'Excel (XLSX)' },
  { id: 'json', label: 'JSON' },
  { id: 'txt', label: 'TXT' },
];

const OPTION_LETTERS = ['A', 'B', 'C', 'D'];

function buildPasteableSample(tab: ImportTab, format: TemplateFormat): string | null {
  if (format === 'xlsx') return null;
  if (tab === 'flashcard') {
    if (format === 'csv') return FLASHCARD_FORMAT_PREVIEWS.csv;
    if (format === 'json') {
      const data = FLASHCARD_SAMPLE_ROWS.map((r) => ({
        ...r,
        synonyms: r.synonyms.split(',').map((s) => s.trim()),
        antonyms: r.antonyms.split(',').map((s) => s.trim()),
      }));
      return JSON.stringify(data, null, 2);
    }
    return FLASHCARD_SAMPLE_ROWS.map((r) => `${r.word} | ${r.ipa} | ${r.meaningVi} | ${r.example}`).join('\n');
  }
  if (format === 'csv') return QUIZ_FORMAT_PREVIEWS.csv;
  if (format === 'json') {
    const data = QUIZ_SAMPLE_ROWS.map((r) => {
      const options = [r.optionA, r.optionB, r.optionC, r.optionD];
      const idx = OPTION_LETTERS.indexOf(r.answer);
      return {
        prompt: r.question,
        options,
        answer: options[idx] || r.optionA,
        explanation: r.explanation,
      };
    });
    return JSON.stringify(data, null, 2);
  }
  return QUIZ_SAMPLE_ROWS.map(
    (r) =>
      `Q: ${r.question}\nA. ${r.optionA}\nB. ${r.optionB}\nC. ${r.optionC}\nD. ${r.optionD}\nANSWER: ${r.answer}\nEXPLAIN: ${r.explanation}`
  ).join('\n\n');
}

function normalizeQuizDrafts(
  questions: Array<{
    id: string;
    type: 'mcq' | 'tfng' | 'fill';
    prompt: string;
    options: string[];
    answer: string;
    explanation: string;
  }>
): PreviewQuizDraft[] {
  return questions.map((q, i) => {
    const rawOpts = Array.isArray(q.options) ? [...q.options] : [];
    const options =
      q.type === 'mcq'
        ? [...rawOpts, '', '', '', ''].slice(0, 4)
        : rawOpts;
    let correctIndex = -1;
    if (q.type === 'mcq') {
      const ansLower = (q.answer || '').trim().toLowerCase();
      correctIndex = options.findIndex((o) => o.trim().toLowerCase() === ansLower);
      if (correctIndex === -1 && OPTION_LETTERS.includes(q.answer.trim().toUpperCase())) {
        correctIndex = OPTION_LETTERS.indexOf(q.answer.trim().toUpperCase());
      }
      if (correctIndex === -1) correctIndex = 0;
    }
    return {
      id: q.id || `q_${Date.now()}_${i}`,
      selected: true,
      type: q.type || 'mcq',
      prompt: q.prompt || '',
      options,
      correctIndex,
      answer: q.type === 'mcq' ? options[correctIndex] || q.answer || '' : q.answer || '',
      explanation: q.explanation || '',
    };
  });
}

export function ImportContentModal({
  open,
  onClose,
  defaultTab = 'flashcard',
  allowFlashcard = true,
  deckId,
  deckTitle,
  onFlashcardsSaved,
  onQuizSaved,
}: ImportContentModalProps) {
  const canShowFlashcard = Boolean(allowFlashcard && deckId);
  const [activeTab, setActiveTab] = useState<ImportTab>(canShowFlashcard ? defaultTab : 'quiz');

  // Sample template guide state
  const [showSample, setShowSample] = useState(true);
  const [sampleFormat, setSampleFormat] = useState<TemplateFormat>('csv');

  // Shared import inputs
  const [importFile, setImportFile] = useState<File | null>(null);
  const [sourceText, setSourceText] = useState('');
  const [count, setCount] = useState(8);
  const [topic, setTopic] = useState('');
  const [parseMode, setParseMode] = useState<ParseMode>('auto');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);

  // Preview states
  const [previewCards, setPreviewCards] = useState<PreviewCardDraft[]>([]);
  const [previewQuiz, setPreviewQuiz] = useState<PreviewQuizDraft[]>([]);
  const [quizTitle, setQuizTitle] = useState('');
  const [quizLevel, setQuizLevel] = useState('B2');
  const [quizPassage, setQuizPassage] = useState('');

  const pushToast = useStudioStore((s) => s.pushToast);
  const setSelectedReadingId = useStudioStore((s) => s.setSelectedReadingId);
  const setActiveModule = useStudioStore((s) => s.setActiveModule);

  useEffect(() => {
    if (open) {
      setActiveTab(canShowFlashcard ? defaultTab : 'quiz');
      setShowSample(true);
    }
  }, [open, canShowFlashcard, defaultTab]);

  const handleSwitchTab = (tab: ImportTab) => {
    setActiveTab(tab);
    setCount(tab === 'quiz' ? 10 : 8);
  };

  const handleDownloadSample = () => {
    if (activeTab === 'flashcard') {
      downloadFlashcardTemplate(sampleFormat);
      pushToast(`Đã tải tệp mẫu mau-flashcards.${sampleFormat}.`, 'success');
    } else {
      downloadQuizTemplate(sampleFormat);
      pushToast(`Đã tải tệp mẫu mau-trac-nghiem.${sampleFormat}.`, 'success');
    }
  };

  const handlePasteSample = () => {
    const sample = buildPasteableSample(activeTab, sampleFormat);
    if (!sample) return;
    setImportFile(null);
    setSourceText(sample);
    setParseMode('auto');
    pushToast('Đã dán dữ liệu mẫu vào ô nhập. Nhấn “Phân tích & Xem trước” để thử ngay.', 'info');
  };

  const handleAnalyze = async () => {
    if (!sourceText.trim() && !importFile) {
      pushToast('Vui lòng chọn tệp nguồn hoặc dán nội dung trước khi phân tích.', 'error');
      return;
    }
    setLoading(true);
    try {
      if (activeTab === 'flashcard') {
        const res = await api.generateFlashcards({
          sourceText,
          file: importFile,
          count,
          topic,
          mode: parseMode,
        });
        setPreviewCards(res.cards.map((c) => ({ ...c, selected: true })));
        pushToast(
          res.mode.startsWith('direct')
            ? `Đã đọc trực tiếp ${res.cards.length} thẻ từ dữ liệu mẫu.`
            : `AI đã trích xuất ${res.cards.length} thẻ${res.model ? ` (${res.model})` : ''}.`,
          'success'
        );
      } else {
        const res = await api.importQuiz({
          sourceText,
          file: importFile,
          count,
          topic,
          mode: parseMode,
        });
        const drafts = normalizeQuizDrafts(res.questions);
        setPreviewQuiz(drafts);
        if (!quizTitle.trim()) {
          const baseName = importFile
            ? importFile.name.replace(/\.[^.]+$/, '')
            : topic.trim() || `Đề trắc nghiệm ${new Date().toLocaleDateString('vi-VN')}`;
          setQuizTitle(baseName);
        }
        pushToast(
          res.mode.startsWith('direct')
            ? `Đã đọc trực tiếp ${drafts.length} câu hỏi trắc nghiệm.`
            : `AI đã tạo ${drafts.length} câu trắc nghiệm${res.model ? ` (${res.model})` : ''}.`,
          'success'
        );
      }
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Không thể phân tích nội dung đã nhập.', 'error');
    } finally {
      setLoading(false);
    }
  };

  const handleSaveFlashcards = async () => {
    if (!deckId) return;
    const chosen = previewCards.filter((c) => c.selected && c.word.trim());
    if (chosen.length === 0) {
      pushToast('Hãy chọn ít nhất 1 thẻ hợp lệ để lưu.', 'error');
      return;
    }
    setSaving(true);
    try {
      const updated = await api.saveCardsBatch(
        deckId,
        chosen.map(({ selected: _s, ...card }) => card)
      );
      onFlashcardsSaved?.(updated);
      setPreviewCards([]);
      setSourceText('');
      setImportFile(null);
      onClose();
      pushToast(`Đã lưu ${chosen.length} thẻ mới vào "${deckTitle || updated.meta.title}".`, 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Lỗi lưu thẻ flashcard.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveQuiz = async (openNow: boolean) => {
    const chosen = previewQuiz.filter((q) => q.selected && q.prompt.trim());
    if (chosen.length === 0) {
      pushToast('Hãy chọn ít nhất 1 câu hỏi hợp lệ để lưu.', 'error');
      return;
    }
    const finalTitle = quizTitle.trim() || topic.trim() || `Đề trắc nghiệm ${new Date().toLocaleDateString('vi-VN')}`;
    const questions: ReadingQuestion[] = chosen.map((q) => {
      if (q.type === 'mcq') {
        const cleanedOpts = q.options.map((o) => o.trim()).filter(Boolean);
        const picked = (q.options[q.correctIndex] || q.answer || '').trim();
        const answer = cleanedOpts.includes(picked) ? picked : cleanedOpts[0] || picked;
        return {
          id: q.id,
          type: 'mcq',
          prompt: q.prompt.trim(),
          options: cleanedOpts,
          answer,
          explanation: q.explanation.trim(),
        };
      }
      return {
        id: q.id,
        type: q.type,
        prompt: q.prompt.trim(),
        options: q.type === 'tfng' ? q.options : undefined,
        answer: q.answer.trim(),
        explanation: q.explanation.trim(),
      };
    });

    const content =
      quizPassage.trim() ||
      `Bộ đề trắc nghiệm gồm ${questions.length} câu hỏi được import cục bộ. Hãy chọn đáp án đúng ở khung bên phải rồi nhấn "Nộp bài & Chấm điểm".`;

    setSaving(true);
    try {
      const saved = await api.savePassage({
        title: finalTitle,
        level: quizLevel.trim() || 'B2',
        topic: topic.trim() || 'Quiz',
        source: importFile ? importFile.name : 'Import thủ công',
        content,
        questions,
      });
      setPreviewQuiz([]);
      setSourceText('');
      setImportFile(null);
      setQuizPassage('');
      setQuizTitle('');
      onClose();
      if (onQuizSaved) {
        onQuizSaved(saved, openNow);
      } else if (openNow) {
        setSelectedReadingId(saved.id);
        setActiveModule('reading');
      }
      pushToast(
        openNow
          ? `Đã lưu "${saved.title}" (${questions.length} câu) và mở bài làm.`
          : `Đã lưu đề "${saved.title}" (${questions.length} câu) vào data/reading/passages/.`,
        'success'
      );
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Không lưu được đề trắc nghiệm.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const selectedFlashcardCount = previewCards.filter((c) => c.selected).length;
  const selectedQuizCount = previewQuiz.filter((q) => q.selected).length;

  const modalTitle =
    canShowFlashcard
      ? 'Import tài liệu, Flashcard & Đề trắc nghiệm'
      : 'Import đề trắc nghiệm (Quiz)';

  const modalDesc =
    activeTab === 'flashcard'
      ? 'Hỗ trợ CSV, XLSX, JSON, TXT (đọc trực tiếp) hoặc PDF, DOCX, ảnh (trích xuất bằng AI).'
      : 'Nhập câu hỏi từ CSV, XLSX, JSON, TXT hoặc tạo tự động bằng AI từ PDF, DOCX, ảnh, văn bản.';

  return (
    <Modal open={open} onClose={onClose} title={modalTitle} description={modalDesc} maxWidth="max-w-4xl">
      <div className="space-y-4">
        {/* Segmented mode switcher */}
        {canShowFlashcard && (
          <div className="grid grid-cols-2 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-1 dark:border-[#262D38] dark:bg-[#0D1117]">
            <button
              type="button"
              onClick={() => handleSwitchTab('flashcard')}
              className={cn(
                'flex items-center justify-center gap-2 rounded-md py-2 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer',
                activeTab === 'flashcard'
                  ? 'bg-white text-[#1D4ED8] shadow-xs dark:bg-[#161B22] dark:text-[#60A5FA]'
                  : 'text-[#64748B] hover:text-[#0F172A] dark:text-[#8B949E] dark:hover:text-[#F8FAFC]'
              )}
            >
              <Layers className="h-3.5 w-3.5 shrink-0" />
              Thẻ từ vựng (Flashcard)
            </button>
            <button
              type="button"
              onClick={() => handleSwitchTab('quiz')}
              className={cn(
                'flex items-center justify-center gap-2 rounded-md py-2 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer',
                activeTab === 'quiz'
                  ? 'bg-white text-[#1D4ED8] shadow-xs dark:bg-[#161B22] dark:text-[#60A5FA]'
                  : 'text-[#64748B] hover:text-[#0F172A] dark:text-[#8B949E] dark:hover:text-[#F8FAFC]'
              )}
            >
              <HelpCircle className="h-3.5 w-3.5 shrink-0" />
              Đề trắc nghiệm (Quiz)
            </button>
          </div>
        )}

        {/* Sample format guide */}
        <section className="rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] dark:border-[#262D38] dark:bg-[#0D1117]">
          <button
            type="button"
            onClick={() => setShowSample((s) => !s)}
            className="flex w-full items-center justify-between gap-2 px-4 py-2.5 text-left cursor-pointer"
          >
            <div className="flex items-center gap-2 text-xs font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
              <FileSpreadsheet className="h-3.5 w-3.5 text-[#1D4ED8] dark:text-[#60A5FA]" />
              Định dạng file mẫu ({activeTab === 'flashcard' ? 'Flashcard' : 'Trắc nghiệm'})
            </div>
            {showSample ? (
              <ChevronUp className="h-4 w-4 text-[#64748B]" />
            ) : (
              <ChevronDown className="h-4 w-4 text-[#64748B]" />
            )}
          </button>

          {showSample && (
            <div className="border-t border-[#E2E8F0] px-4 py-3 space-y-2.5 dark:border-[#21262D]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1">
                  {FORMAT_TABS.map((ft) => (
                    <button
                      key={ft.id}
                      type="button"
                      onClick={() => setSampleFormat(ft.id)}
                      className={cn(
                        'rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer',
                        sampleFormat === ft.id
                          ? 'border-[#1D4ED8] bg-[#EFF6FF] text-[#1D4ED8] dark:border-[#60A5FA] dark:bg-[#1D4ED8]/15 dark:text-[#93C5FD]'
                          : 'border-[#E2E8F0] bg-white text-[#475569] hover:bg-[#F1F5F9] dark:border-[#30363D] dark:bg-[#161B22] dark:text-[#94A3B8]'
                      )}
                    >
                      {ft.label}
                    </button>
                  ))}
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {sampleFormat !== 'xlsx' && (
                    <Button variant="outline" size="sm" onClick={handlePasteSample}>
                      <ClipboardPaste className="h-3.5 w-3.5" />
                      Dán mẫu vào ô nhập
                    </Button>
                  )}
                  <Button variant="outline" size="sm" onClick={handleDownloadSample}>
                    <Download className="h-3.5 w-3.5" />
                    Tải mẫu .{sampleFormat.toUpperCase()}
                  </Button>
                </div>
              </div>

              <pre className="max-h-40 overflow-auto rounded-lg border border-[#E2E8F0] bg-white p-3 font-mono text-[11px] leading-relaxed text-[#334155] dark:border-[#262D38] dark:bg-[#161B22] dark:text-[#C9D1D9]">
                {activeTab === 'flashcard'
                  ? FLASHCARD_FORMAT_PREVIEWS[sampleFormat]
                  : QUIZ_FORMAT_PREVIEWS[sampleFormat]}
              </pre>
            </div>
          )}
        </section>

        {/* Source Input Controls */}
        <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
          <div className="sm:col-span-6">
            <label className="mb-1 block text-xs font-medium text-[#334155] dark:text-[#C9D1D9]">
              Chọn tệp nguồn (tùy chọn)
            </label>
            <div className="flex h-9 items-center gap-2 rounded-lg border border-dashed border-[#CBD5E1] px-3 text-xs text-[#475569] hover:bg-[#F8FAFC] dark:border-[#30363D] dark:text-[#94A3B8] dark:hover:bg-[#1C2128]">
              <label className="flex flex-1 min-w-0 cursor-pointer items-center gap-2">
                <Upload className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">
                  {importFile ? importFile.name : 'CSV, XLSX, JSON, TXT, PDF, DOCX, PNG, JPG...'}
                </span>
                <input
                  type="file"
                  accept=".pdf,.docx,.txt,.md,.csv,.xlsx,.xls,.json,.png,.jpg,.jpeg,.webp"
                  className="hidden"
                  onChange={(e) => setImportFile(e.target.files?.[0] || null)}
                />
              </label>
              {importFile && (
                <button
                  type="button"
                  onClick={() => setImportFile(null)}
                  className="rounded p-0.5 text-[#94A3B8] hover:text-[#DC2626] cursor-pointer"
                  title="Gỡ tệp"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>

          <div className="sm:col-span-3">
            <label className="mb-1 block text-xs font-medium text-[#334155] dark:text-[#C9D1D9]">
              {activeTab === 'flashcard' ? 'Số thẻ tối đa (AI)' : 'Số câu tối đa (AI)'}
            </label>
            <Input
              type="number"
              min={1}
              max={activeTab === 'flashcard' ? 30 : 40}
              value={count}
              onChange={(e) =>
                setCount(
                  Math.max(1, Math.min(activeTab === 'flashcard' ? 30 : 40, Number(e.target.value) || 8))
                )
              }
            />
          </div>

          <div className="sm:col-span-3">
            <label className="mb-1 block text-xs font-medium text-[#334155] dark:text-[#C9D1D9]">
              Chế độ đọc dữ liệu
            </label>
            <select
              value={parseMode}
              onChange={(e) => setParseMode(e.target.value as ParseMode)}
              className="h-9 w-full rounded-lg border border-[#CBD5E1] bg-white px-2.5 text-xs text-[#0F172A] focus:border-[#1D4ED8] focus:outline-none dark:border-[#30363D] dark:bg-[#0D1117] dark:text-[#E6EDF3]"
            >
              <option value="auto">Tự động (file mẫu trước)</option>
              <option value="ai">Bắt buộc dùng AI</option>
            </select>
          </div>
        </div>

        <div>
          <label className="mb-1 block text-xs font-medium text-[#334155] dark:text-[#C9D1D9]">
            {activeTab === 'flashcard' ? 'Chủ đề (tùy chọn)' : 'Chủ đề / Tiêu đề đề trắc nghiệm'}
          </label>
          <Input
            value={topic}
            onChange={(e) => setTopic(e.target.value)}
            placeholder={
              activeTab === 'flashcard'
                ? 'Ví dụ: IELTS Environment, Business English...'
                : 'Ví dụ: Đề ôn từ vựng Unit 5...'
            }
          />
        </div>

        <div>
          <label className="mb-1 block text-xs font-medium text-[#334155] dark:text-[#C9D1D9]">
            {activeTab === 'flashcard'
              ? 'Hoặc dán đoạn văn / CSV / JSON / TXT theo mẫu'
              : 'Hoặc dán câu hỏi theo mẫu (TXT / CSV / JSON) hoặc đoạn văn để AI tạo đề'}
          </label>
          <Textarea
            rows={5}
            value={sourceText}
            onChange={(e) => setSourceText(e.target.value)}
            className="font-mono text-xs"
            placeholder={
              activeTab === 'flashcard'
                ? 'resilient | /rɪˈzɪl.jənt/ | kiên cường | Ecosystems are resilient.'
                : 'Q: What does mitigate mean?\nA. Make worse\nB. Reduce severity\nC. Ignore\nD. Discover\nANSWER: B\nEXPLAIN: Giảm thiểu mức độ nghiêm trọng.'
            }
          />
        </div>

        <div className="flex justify-end">
          <Button variant="primary" onClick={() => void handleAnalyze()} disabled={loading}>
            {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
            {loading ? 'Đang phân tích...' : 'Phân tích & Xem trước'}
          </Button>
        </div>

        {/* Flashcard Preview & Edit */}
        {activeTab === 'flashcard' && previewCards.length > 0 && (
          <div className="space-y-3 border-t border-[#E2E8F0] pt-4 dark:border-[#21262D]">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-[#0F172A] dark:text-[#F8FAFC] tabular-nums">
                Xem trước thẻ ({selectedFlashcardCount}/{previewCards.length} đã chọn)
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setPreviewCards((prev) => prev.map((c) => ({ ...c, selected: true })))}
                  className="text-[#1D4ED8] hover:underline dark:text-[#60A5FA] cursor-pointer"
                >
                  Chọn tất cả
                </button>
                <span className="text-[#CBD5E1]">·</span>
                <button
                  type="button"
                  onClick={() => setPreviewCards((prev) => prev.map((c) => ({ ...c, selected: false })))}
                  className="text-[#64748B] hover:underline dark:text-[#94A3B8] cursor-pointer"
                >
                  Bỏ chọn
                </button>
              </div>
            </div>

            <div className="max-h-72 overflow-y-auto space-y-2 pr-1">
              {previewCards.map((c, idx) => (
                <div
                  key={idx}
                  className="flex items-start gap-3 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-3 dark:border-[#30363D] dark:bg-[#0D1117]"
                >
                  <input
                    type="checkbox"
                    checked={c.selected}
                    onChange={(e) =>
                      setPreviewCards((prev) =>
                        prev.map((item, i) => (i === idx ? { ...item, selected: e.target.checked } : item))
                      )
                    }
                    className="mt-2 accent-[#1D4ED8]"
                  />
                  <div className="flex-1 grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <Input
                      value={c.word}
                      placeholder="Từ vựng"
                      onChange={(e) =>
                        setPreviewCards((prev) =>
                          prev.map((item, i) => (i === idx ? { ...item, word: e.target.value } : item))
                        )
                      }
                      className="h-8 text-xs font-semibold"
                    />
                    <Input
                      value={c.ipa || ''}
                      placeholder="/IPA/"
                      onChange={(e) =>
                        setPreviewCards((prev) =>
                          prev.map((item, i) => (i === idx ? { ...item, ipa: e.target.value } : item))
                        )
                      }
                      className="h-8 font-mono text-xs"
                    />
                    <Input
                      value={c.meaningVi}
                      placeholder="Nghĩa tiếng Việt"
                      onChange={(e) =>
                        setPreviewCards((prev) =>
                          prev.map((item, i) => (i === idx ? { ...item, meaningVi: e.target.value } : item))
                        )
                      }
                      className="h-8 text-xs"
                    />
                  </div>
                </div>
              ))}
            </div>

            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="ghost" onClick={() => setPreviewCards([])}>
                Xóa bản xem trước
              </Button>
              <Button variant="primary" disabled={saving} onClick={() => void handleSaveFlashcards()}>
                {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                Lưu {selectedFlashcardCount} thẻ đã chọn
              </Button>
            </div>
          </div>
        )}

        {/* Quiz Preview & Edit */}
        {activeTab === 'quiz' && previewQuiz.length > 0 && (
          <div className="space-y-4 border-t border-[#E2E8F0] pt-4 dark:border-[#21262D]">
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
              <div className="sm:col-span-3">
                <label className="mb-1 block text-xs font-medium text-[#334155] dark:text-[#C9D1D9]">
                  Tiêu đề đề trắc nghiệm
                </label>
                <Input
                  value={quizTitle}
                  onChange={(e) => setQuizTitle(e.target.value)}
                  placeholder="Ví dụ: Quiz từ vựng học thuật #1"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#334155] dark:text-[#C9D1D9]">
                  Trình độ
                </label>
                <Input value={quizLevel} onChange={(e) => setQuizLevel(e.target.value)} placeholder="B2" />
              </div>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-[#334155] dark:text-[#C9D1D9]">
                Đoạn văn / Ghi chú đề bài (tùy chọn)
              </label>
              <Textarea
                rows={2}
                value={quizPassage}
                onChange={(e) => setQuizPassage(e.target.value)}
                placeholder="Để trống nếu đây chỉ là đề trắc nghiệm độc lập."
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-[#0F172A] dark:text-[#F8FAFC] tabular-nums">
                Xem trước câu hỏi ({selectedQuizCount}/{previewQuiz.length} đã chọn)
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setPreviewQuiz((prev) => prev.map((q) => ({ ...q, selected: true })))}
                  className="text-[#1D4ED8] hover:underline dark:text-[#60A5FA] cursor-pointer"
                >
                  Chọn tất cả
                </button>
                <span className="text-[#CBD5E1]">·</span>
                <button
                  type="button"
                  onClick={() => setPreviewQuiz((prev) => prev.map((q) => ({ ...q, selected: false })))}
                  className="text-[#64748B] hover:underline dark:text-[#94A3B8] cursor-pointer"
                >
                  Bỏ chọn
                </button>
              </div>
            </div>

            <div className="max-h-96 overflow-y-auto space-y-3 pr-1">
              {previewQuiz.map((q, qIdx) => (
                <div
                  key={q.id}
                  className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-3.5 space-y-2.5 dark:border-[#30363D] dark:bg-[#0D1117]"
                >
                  <div className="flex items-start gap-2.5">
                    <input
                      type="checkbox"
                      checked={q.selected}
                      onChange={(e) =>
                        setPreviewQuiz((prev) =>
                          prev.map((item, i) => (i === qIdx ? { ...item, selected: e.target.checked } : item))
                        )
                      }
                      className="mt-2 accent-[#1D4ED8]"
                    />
                    <div className="flex-1 space-y-1">
                      <div className="text-[11px] font-medium text-[#64748B] dark:text-[#8B949E]">
                        Câu {qIdx + 1} · {q.type === 'mcq' ? 'Trắc nghiệm 4 lựa chọn' : q.type === 'tfng' ? 'True/False/NG' : 'Điền từ'}
                      </div>
                      <Input
                        value={q.prompt}
                        onChange={(e) =>
                          setPreviewQuiz((prev) =>
                            prev.map((item, i) => (i === qIdx ? { ...item, prompt: e.target.value } : item))
                          )
                        }
                        className="h-8 text-xs font-medium"
                      />
                    </div>
                  </div>

                  {q.type === 'mcq' ? (
                    <div className="pl-6 grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {q.options.map((opt, oIdx) => (
                        <div key={oIdx} className="flex items-center gap-2">
                          <input
                            type="radio"
                            name={`correct_${q.id}`}
                            checked={q.correctIndex === oIdx}
                            title="Chọn làm đáp án đúng"
                            onChange={() =>
                              setPreviewQuiz((prev) =>
                                prev.map((item, i) =>
                                  i === qIdx
                                    ? { ...item, correctIndex: oIdx, answer: item.options[oIdx] || '' }
                                    : item
                                )
                              )
                            }
                            className="accent-[#1D4ED8] cursor-pointer"
                          />
                          <span className="w-4 text-[11px] font-mono font-semibold text-[#64748B]">
                            {OPTION_LETTERS[oIdx]}.
                          </span>
                          <Input
                            value={opt}
                            placeholder={`Đáp án ${OPTION_LETTERS[oIdx]}`}
                            onChange={(e) =>
                              setPreviewQuiz((prev) =>
                                prev.map((item, i) => {
                                  if (i !== qIdx) return item;
                                  const nextOpts = [...item.options];
                                  nextOpts[oIdx] = e.target.value;
                                  return {
                                    ...item,
                                    options: nextOpts,
                                    answer: item.correctIndex === oIdx ? e.target.value : item.answer,
                                  };
                                })
                              )
                            }
                            className={cn(
                              'h-8 text-xs',
                              q.correctIndex === oIdx
                                ? 'border-[#15803D] dark:border-[#4ADE80]'
                                : ''
                            )}
                          />
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="pl-6">
                      <Input
                        value={q.answer}
                        placeholder="Đáp án đúng"
                        onChange={(e) =>
                          setPreviewQuiz((prev) =>
                            prev.map((item, i) => (i === qIdx ? { ...item, answer: e.target.value } : item))
                          )
                        }
                        className="h-8 text-xs"
                      />
                    </div>
                  )}

                  <div className="pl-6">
                    <Input
                      value={q.explanation}
                      placeholder="Giải thích đáp án (tùy chọn)"
                      onChange={(e) =>
                        setPreviewQuiz((prev) =>
                          prev.map((item, i) => (i === qIdx ? { ...item, explanation: e.target.value } : item))
                        )
                      }
                      className="h-8 text-xs text-[#475569] dark:text-[#94A3B8]"
                    />
                  </div>
                </div>
              ))}
            </div>

            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="ghost" onClick={() => setPreviewQuiz([])}>
                Xóa bản xem trước
              </Button>
              <Button variant="outline" disabled={saving} onClick={() => void handleSaveQuiz(false)}>
                Lưu đề trắc nghiệm
              </Button>
              <Button variant="primary" disabled={saving} onClick={() => void handleSaveQuiz(true)}>
                {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
                Lưu &amp; Làm bài ngay
              </Button>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}
