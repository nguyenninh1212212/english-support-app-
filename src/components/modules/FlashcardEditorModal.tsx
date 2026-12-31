import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ClipboardPaste,
  FileText,
  ImagePlus,
  Layers,
  ListPlus,
  Loader2,
  Paperclip,
  Plus,
  Trash2,
  Volume2,
  X,
} from 'lucide-react';
import { api } from '../../lib/api';
import { cn, getMediaUrl } from '../../lib/utils';
import { useStudioStore } from '../../store/useStudioStore';
import type { Flashcard, FlashcardDeckFull } from '../../types/app';
import { Button, Input, Modal, Textarea } from '../ui/primitives';

type OptionalFieldKey =
  | 'ipa'
  | 'partOfSpeech'
  | 'topic'
  | 'definitionEn'
  | 'example'
  | 'relations'
  | 'notes'
  | 'media';

const FIELD_OPTIONS: Array<{ key: OptionalFieldKey; label: string }> = [
  { key: 'ipa', label: 'Phiên âm IPA' },
  { key: 'partOfSpeech', label: 'Từ loại' },
  { key: 'topic', label: 'Chủ đề' },
  { key: 'definitionEn', label: 'Định nghĩa EN' },
  { key: 'example', label: 'Ví dụ & dịch' },
  { key: 'relations', label: 'Đồng / trái nghĩa' },
  { key: 'notes', label: 'Ghi chú' },
  { key: 'media', label: 'Ảnh / Audio / Tệp' },
];

const DEFAULT_ENABLED_FIELDS: Record<OptionalFieldKey, boolean> = {
  ipa: true,
  partOfSpeech: false,
  topic: false,
  definitionEn: false,
  example: true,
  relations: false,
  notes: false,
  media: true,
};

const STORAGE_KEY = 'als-flashcard-fields-v1';

interface BulkRowDraft {
  id: string;
  word: string;
  meaningVi: string;
  ipa: string;
  example: string;
  imageFile: File | null;
  imagePreview: string | null;
}

function makeBulkRow(): BulkRowDraft {
  return {
    id: `row_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    word: '',
    meaningVi: '',
    ipa: '',
    example: '',
    imageFile: null,
    imagePreview: null,
  };
}

function parseBulkText(raw: string): Array<{ word: string; meaningVi: string; ipa: string; example: string }> {
  return raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const sep = line.includes('\t') ? '\t' : line.includes('|') ? '|' : null;
      if (!sep) return { word: line, meaningVi: '', ipa: '', example: '' };
      const parts = line.split(sep).map((s) => s.trim());
      if (parts.length === 2) {
        return { word: parts[0], meaningVi: parts[1], ipa: '', example: '' };
      }
      if (parts.length === 3) {
        // Detect if middle column looks like IPA (/.../)
        if (/^\/.*\/$/.test(parts[1])) {
          return { word: parts[0], ipa: parts[1], meaningVi: parts[2], example: '' };
        }
        return { word: parts[0], meaningVi: parts[1], ipa: '', example: parts[2] };
      }
      return {
        word: parts[0] || '',
        ipa: parts[1] || '',
        meaningVi: parts[2] || '',
        example: parts[3] || '',
      };
    })
    .filter((r) => r.word.length > 0);
}

interface FlashcardEditorModalProps {
  open: boolean;
  onClose: () => void;
  deckId: string;
  defaultCategory: string;
  editingCard: Flashcard | null;
  onSaved: (updated: FlashcardDeckFull) => void;
}

export function FlashcardEditorModal({
  open,
  onClose,
  deckId,
  defaultCategory,
  editingCard,
  onSaved,
}: FlashcardEditorModalProps) {
  const pushToast = useStudioStore((s) => s.pushToast);
  const isEditing = Boolean(editingCard?.id);

  const [mode, setMode] = useState<'single' | 'bulk'>('single');
  const [bulkTab, setBulkTab] = useState<'rows' | 'paste'>('rows');
  const [saving, setSaving] = useState(false);

  const [enabledFields, setEnabledFields] = useState<Record<OptionalFieldKey, boolean>>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) return { ...DEFAULT_ENABLED_FIELDS, ...(JSON.parse(raw) as Partial<Record<OptionalFieldKey, boolean>>) };
    } catch {
      // ignore storage error
    }
    return DEFAULT_ENABLED_FIELDS;
  });

  // Single card state
  const [word, setWord] = useState('');
  const [meaningVi, setMeaningVi] = useState('');
  const [ipa, setIpa] = useState('');
  const [partOfSpeech, setPartOfSpeech] = useState('noun');
  const [topic, setTopic] = useState(defaultCategory || 'General');
  const [definitionEn, setDefinitionEn] = useState('');
  const [example, setExample] = useState('');
  const [exampleTranslation, setExampleTranslation] = useState('');
  const [synText, setSynText] = useState('');
  const [antText, setAntText] = useState('');
  const [notes, setNotes] = useState('');

  // Queued attachments for single card
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [imagePreview, setImagePreview] = useState<string | null>(null);
  const [removeImage, setRemoveImage] = useState(false);
  const [audioFile, setAudioFile] = useState<File | null>(null);
  const [audioPreview, setAudioPreview] = useState<string | null>(null);
  const [removeAudio, setRemoveAudio] = useState(false);
  const [attachFile, setAttachFile] = useState<File | null>(null);
  const [removeAttachment, setRemoveAttachment] = useState(false);

  // Bulk mode state
  const [bulkRows, setBulkRows] = useState<BulkRowDraft[]>(() => [makeBulkRow(), makeBulkRow(), makeBulkRow()]);
  const [bulkPaste, setBulkPaste] = useState('');

  const frontRef = useRef<HTMLTextAreaElement>(null);
  const rowImgTargetRef = useRef<string | null>(null);
  const rowImgInputRef = useRef<HTMLInputElement>(null);

  const resetSingleForm = () => {
    setWord('');
    setMeaningVi('');
    setIpa('');
    setPartOfSpeech('noun');
    setTopic(defaultCategory || 'General');
    setDefinitionEn('');
    setExample('');
    setExampleTranslation('');
    setSynText('');
    setAntText('');
    setNotes('');
    setImageFile(null);
    setImagePreview((prev) => {
      if (prev && prev.startsWith('blob:')) URL.revokeObjectURL(prev);
      return null;
    });
    setRemoveImage(false);
    setAudioFile(null);
    setAudioPreview((prev) => {
      if (prev && prev.startsWith('blob:')) URL.revokeObjectURL(prev);
      return null;
    });
    setRemoveAudio(false);
    setAttachFile(null);
    setRemoveAttachment(false);
  };

  useEffect(() => {
    if (!open) return;
    if (editingCard) {
      setMode('single');
      setWord(editingCard.word || '');
      setMeaningVi(editingCard.meaningVi || '');
      setIpa(editingCard.ipa || '');
      setPartOfSpeech(editingCard.partOfSpeech || 'noun');
      setTopic(editingCard.topic || defaultCategory || 'General');
      setDefinitionEn(editingCard.definitionEn || '');
      setExample(editingCard.example || '');
      setExampleTranslation(editingCard.exampleTranslation || '');
      setSynText((editingCard.synonyms || []).join(', '));
      setAntText((editingCard.antonyms || []).join(', '));
      setNotes(editingCard.notes || '');
      setImageFile(null);
      setImagePreview(editingCard.imageRelativePath ? getMediaUrl('flashcards', editingCard.imageRelativePath) : null);
      setRemoveImage(false);
      setAudioFile(null);
      setAudioPreview(editingCard.audioRelativePath ? getMediaUrl('flashcards', editingCard.audioRelativePath) : null);
      setRemoveAudio(false);
      setAttachFile(null);
      setRemoveAttachment(false);

      // Auto-reveal any optional fields that already have content on the card
      setEnabledFields((prev) => ({
        ...prev,
        ipa: prev.ipa || Boolean(editingCard.ipa),
        partOfSpeech: prev.partOfSpeech || Boolean(editingCard.partOfSpeech && editingCard.partOfSpeech !== 'noun'),
        topic: prev.topic || Boolean(editingCard.topic && editingCard.topic !== defaultCategory),
        definitionEn: prev.definitionEn || Boolean(editingCard.definitionEn),
        example: prev.example || Boolean(editingCard.example || editingCard.exampleTranslation),
        relations: prev.relations || editingCard.synonyms.length > 0 || editingCard.antonyms.length > 0,
        notes: prev.notes || Boolean(editingCard.notes),
        media:
          prev.media ||
          Boolean(editingCard.imageRelativePath || editingCard.audioRelativePath || editingCard.attachmentRelativePath),
      }));
    } else {
      resetSingleForm();
      setMode('single');
    }
    setTimeout(() => frontRef.current?.focus(), 60);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, editingCard?.id]);

  const persistFields = (next: Record<OptionalFieldKey, boolean>) => {
    setEnabledFields(next);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore storage error
    }
  };

  const toggleField = (key: OptionalFieldKey) => {
    persistFields({ ...enabledFields, [key]: !enabledFields[key] });
  };

  const applyFieldPreset = (preset: 'minimal' | 'basic' | 'all') => {
    if (preset === 'minimal') {
      persistFields({
        ipa: false,
        partOfSpeech: false,
        topic: false,
        definitionEn: false,
        example: false,
        relations: false,
        notes: false,
        media: false,
      });
    } else if (preset === 'basic') {
      persistFields({ ...DEFAULT_ENABLED_FIELDS });
    } else {
      persistFields({
        ipa: true,
        partOfSpeech: true,
        topic: true,
        definitionEn: true,
        example: true,
        relations: true,
        notes: true,
        media: true,
      });
    }
  };

  const activeFieldCount = FIELD_OPTIONS.reduce((acc, opt) => acc + (enabledFields[opt.key] ? 1 : 0), 0);

  const setPickedImage = (file: File | null) => {
    setImagePreview((prev) => {
      if (prev && prev.startsWith('blob:')) URL.revokeObjectURL(prev);
      return file ? URL.createObjectURL(file) : null;
    });
    setImageFile(file);
    setRemoveImage(file === null && Boolean(editingCard?.imageRelativePath));
  };

  const setPickedAudio = (file: File | null) => {
    setAudioPreview((prev) => {
      if (prev && prev.startsWith('blob:')) URL.revokeObjectURL(prev);
      return file ? URL.createObjectURL(file) : null;
    });
    setAudioFile(file);
    setRemoveAudio(file === null && Boolean(editingCard?.audioRelativePath));
  };

  const handlePasteInsideModal = (e: React.ClipboardEvent) => {
    if (mode !== 'single') return;
    const items = Array.from(e.clipboardData?.items || []);
    const imgItem = items.find((it) => it.type.startsWith('image/'));
    if (!imgItem) return;
    const file = imgItem.getAsFile();
    if (!file) return;
    const ext = file.type === 'image/jpeg' ? '.jpg' : file.type === 'image/webp' ? '.webp' : '.png';
    const named = new File([file], `pasted_${Date.now()}${ext}`, { type: file.type });
    setPickedImage(named);
    setEnabledFields((prev) => ({ ...prev, media: true }));
    pushToast('Đã dán hình ảnh từ clipboard vào thẻ.', 'info');
  };

  const handleSaveSingle = async (keepOpen: boolean) => {
    if (!word.trim()) {
      pushToast('Vui lòng nhập nội dung Mặt trước.', 'error');
      frontRef.current?.focus();
      return;
    }
    setSaving(true);
    try {
      const beforeIds = new Set(
        isEditing ? [] : (await api.getDeckFull(deckId)).cards.map((c) => c.id)
      );
      let updated = await api.saveCardsBatch(deckId, [
        {
          ...(editingCard ? { id: editingCard.id } : {}),
          word: word.trim(),
          meaningVi: meaningVi.trim(),
          ipa: ipa.trim(),
          partOfSpeech: partOfSpeech.trim() || 'noun',
          topic: topic.trim() || defaultCategory || 'General',
          definitionEn: definitionEn.trim(),
          example: example.trim(),
          exampleTranslation: exampleTranslation.trim(),
          synonyms: synText.split(',').map((s) => s.trim()).filter(Boolean),
          antonyms: antText.split(',').map((s) => s.trim()).filter(Boolean),
          notes: notes.trim(),
        },
      ]);

      const targetCard = editingCard?.id
        ? updated.cards.find((c) => c.id === editingCard.id)
        : updated.cards.find((c) => !beforeIds.has(c.id)) || updated.cards[updated.cards.length - 1];

      if (
        targetCard &&
        (imageFile ||
          audioFile ||
          attachFile ||
          (removeImage && editingCard?.imageRelativePath) ||
          (removeAudio && editingCard?.audioRelativePath) ||
          (removeAttachment && editingCard?.attachmentRelativePath))
      ) {
        let latestCard = targetCard;
        if (imageFile) {
          latestCard = await api.uploadCardMedia(deckId, targetCard.id, 'image', imageFile);
        } else if (removeImage && editingCard?.imageRelativePath) {
          latestCard = await api.removeCardMedia(deckId, targetCard.id, 'image');
        }
        if (audioFile) {
          latestCard = await api.uploadCardMedia(deckId, targetCard.id, 'audio', audioFile);
        } else if (removeAudio && editingCard?.audioRelativePath) {
          latestCard = await api.removeCardMedia(deckId, targetCard.id, 'audio');
        }
        if (attachFile) {
          latestCard = await api.uploadCardMedia(deckId, targetCard.id, 'file', attachFile);
        } else if (removeAttachment && editingCard?.attachmentRelativePath) {
          latestCard = await api.removeCardMedia(deckId, targetCard.id, 'file');
        }
        updated = {
          ...updated,
          cards: updated.cards.map((c) => (c.id === latestCard.id ? latestCard : c)),
        };
      }

      onSaved(updated);
      pushToast(isEditing ? 'Đã cập nhật thẻ flashcard.' : 'Đã thêm thẻ flashcard mới.', 'success');

      if (keepOpen && !isEditing) {
        resetSingleForm();
        setTimeout(() => frontRef.current?.focus(), 40);
      } else {
        onClose();
      }
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Không lưu được thẻ flashcard', 'error');
    } finally {
      setSaving(false);
    }
  };

  const parsedPasteRows = useMemo(() => parseBulkText(bulkPaste), [bulkPaste]);

  const handleMovePasteToRows = () => {
    if (parsedPasteRows.length === 0) {
      pushToast('Chưa có dòng dữ liệu hợp lệ để chuyển.', 'error');
      return;
    }
    setBulkRows(
      parsedPasteRows.map((p) => ({
        ...makeBulkRow(),
        word: p.word,
        meaningVi: p.meaningVi,
        ipa: p.ipa,
        example: p.example,
      }))
    );
    setBulkTab('rows');
  };

  const handleSaveBulk = async () => {
    const sourceRows =
      bulkTab === 'paste'
        ? parsedPasteRows.map((p) => ({ ...p, imageFile: null as File | null }))
        : bulkRows
            .filter((r) => r.word.trim().length > 0)
            .map((r) => ({
              word: r.word.trim(),
              meaningVi: r.meaningVi.trim(),
              ipa: r.ipa.trim(),
              example: r.example.trim(),
              imageFile: r.imageFile,
            }));

    if (sourceRows.length === 0) {
      pushToast('Vui lòng nhập ít nhất 1 thẻ (Mặt trước) để lưu hàng loạt.', 'error');
      return;
    }

    setSaving(true);
    try {
      const before = await api.getDeckFull(deckId);
      const beforeIds = new Set(before.cards.map((c) => c.id));
      let updated = await api.saveCardsBatch(
        deckId,
        sourceRows.map((r) => ({
          word: r.word,
          meaningVi: r.meaningVi,
          ipa: r.ipa,
          example: r.example,
          partOfSpeech: 'noun',
          topic: defaultCategory || 'General',
          definitionEn: '',
          exampleTranslation: '',
          synonyms: [],
          antonyms: [],
          notes: '',
        }))
      );

      // Attach any per-row images in order
      const newlyCreated = updated.cards.filter((c) => !beforeIds.has(c.id));
      for (let i = 0; i < sourceRows.length; i++) {
        const img = sourceRows[i].imageFile;
        const created = newlyCreated[i];
        if (img && created) {
          const withMedia = await api.uploadCardMedia(deckId, created.id, 'image', img);
          updated = {
            ...updated,
            cards: updated.cards.map((c) => (c.id === withMedia.id ? withMedia : c)),
          };
        }
      }

      onSaved(updated);
      bulkRows.forEach((r) => {
        if (r.imagePreview && r.imagePreview.startsWith('blob:')) URL.revokeObjectURL(r.imagePreview);
      });
      setBulkRows([makeBulkRow(), makeBulkRow(), makeBulkRow()]);
      setBulkPaste('');
      onClose();
      pushToast(`Đã thêm hàng loạt ${sourceRows.length} thẻ mới vào bộ thẻ.`, 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Lỗi lưu thẻ hàng loạt', 'error');
    } finally {
      setSaving(false);
    }
  };

  const validBulkRowCount =
    bulkTab === 'paste'
      ? parsedPasteRows.length
      : bulkRows.filter((r) => r.word.trim().length > 0).length;

  return (
    <Modal
      open={open}
      onClose={() => !saving && onClose()}
      title={isEditing ? 'Chỉnh sửa thẻ Flashcard' : 'Thêm thẻ Flashcard mới'}
      description={
        mode === 'single'
          ? 'Thiết kế giống Anki: chọn các trường cần thêm, hỗ trợ dán ảnh (Ctrl+V), thêm audio và tệp đính kèm.'
          : 'Nhập nhiều thẻ cùng lúc bằng bảng hoặc dán từ Excel / Google Sheets / Anki.'
      }
      maxWidth="max-w-3xl"
    >
      <div className="space-y-4" onPaste={handlePasteInsideModal}>
        {/* Mode switcher: Single vs Bulk Add (only when creating) */}
        {!isEditing && (
          <div className="grid grid-cols-2 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-1 dark:border-[#262D38] dark:bg-[#0D1117]">
            <button
              type="button"
              onClick={() => setMode('single')}
              className={cn(
                'flex items-center justify-center gap-2 rounded-md py-2 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap',
                mode === 'single'
                  ? 'bg-white text-[#1D4ED8] shadow-xs dark:bg-[#161B22] dark:text-[#60A5FA]'
                  : 'text-[#64748B] hover:text-[#0F172A] dark:text-[#8B949E]'
              )}
            >
              <Layers className="h-3.5 w-3.5" />
              Thêm từng thẻ
            </button>
            <button
              type="button"
              onClick={() => setMode('bulk')}
              className={cn(
                'flex items-center justify-center gap-2 rounded-md py-2 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap',
                mode === 'bulk'
                  ? 'bg-white text-[#1D4ED8] shadow-xs dark:bg-[#161B22] dark:text-[#60A5FA]'
                  : 'text-[#64748B] hover:text-[#0F172A] dark:text-[#8B949E]'
              )}
            >
              <ListPlus className="h-3.5 w-3.5" />
              Thêm hàng loạt
            </button>
          </div>
        )}

        {/* SINGLE CARD ANKI EDITOR */}
        {mode === 'single' && (
          <div className="space-y-4">
            {/* Optional Field Toggles — Clean aligned 2x4 grid */}
            <div className="border-b border-[#E2E8F0] pb-4 dark:border-[#262D38]">
              <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs">
                  <span className="font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                    Các phần hiển thị trên thẻ
                  </span>
                  <span className="text-[#CBD5E1] dark:text-[#30363D]" aria-hidden="true">·</span>
                  <span className="text-[#64748B] tabular-nums dark:text-[#8B949E]">
                    {activeFieldCount}/{FIELD_OPTIONS.length} đang bật
                  </span>
                </div>
                <div className="flex items-center gap-2.5 text-xs text-[#64748B] dark:text-[#8B949E]">
                  <button
                    type="button"
                    onClick={() => applyFieldPreset('basic')}
                    className="transition-colors hover:text-[#1D4ED8] dark:hover:text-[#60A5FA] cursor-pointer whitespace-nowrap"
                  >
                    Cơ bản
                  </button>
                  <span className="text-[#CBD5E1] dark:text-[#30363D]" aria-hidden="true">·</span>
                  <button
                    type="button"
                    onClick={() => applyFieldPreset('all')}
                    className="transition-colors hover:text-[#1D4ED8] dark:hover:text-[#60A5FA] cursor-pointer whitespace-nowrap"
                  >
                    Tất cả
                  </button>
                  <span className="text-[#CBD5E1] dark:text-[#30363D]" aria-hidden="true">·</span>
                  <button
                    type="button"
                    onClick={() => applyFieldPreset('minimal')}
                    className="transition-colors hover:text-[#0F172A] dark:hover:text-[#F8FAFC] cursor-pointer whitespace-nowrap"
                  >
                    Bỏ chọn
                  </button>
                </div>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {FIELD_OPTIONS.map((opt) => {
                  const active = enabledFields[opt.key];
                  return (
                    <button
                      key={opt.key}
                      type="button"
                      role="checkbox"
                      aria-checked={active}
                      onClick={() => toggleField(opt.key)}
                      className={cn(
                        'group flex min-h-[38px] items-center gap-2 rounded-lg border px-3 py-2 text-left text-xs font-medium transition-all duration-150 cursor-pointer select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]/40 dark:focus-visible:ring-[#60A5FA]/40',
                        active
                          ? 'border-[#93C5FD] bg-[#EFF6FF] text-[#1D4ED8] dark:border-[#3B82F6]/60 dark:bg-[#1D4ED8]/15 dark:text-[#93C5FD]'
                          : 'border-[#E2E8F0] bg-[#F8FAFC] text-[#475569] hover:border-[#CBD5E1] hover:bg-white hover:text-[#0F172A] dark:border-[#262D38] dark:bg-[#0D1117] dark:text-[#8B949E] dark:hover:border-[#30363D] dark:hover:bg-[#161B22] dark:hover:text-[#E6EDF3]'
                      )}
                    >
                      <span
                        aria-hidden="true"
                        className={cn(
                          'flex h-4 w-4 shrink-0 items-center justify-center rounded-[5px] border transition-colors duration-150',
                          active
                            ? 'border-[#1D4ED8] bg-[#1D4ED8] text-white dark:border-[#3B82F6] dark:bg-[#3B82F6]'
                            : 'border-[#CBD5E1] bg-white group-hover:border-[#94A3B8] dark:border-[#30363D] dark:bg-[#161B22] dark:group-hover:border-[#484F58]'
                        )}
                      >
                        {active && <Check className="h-3 w-3 stroke-[2.75]" />}
                      </span>
                      <span className="truncate">{opt.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Required Anki-style Front & Back */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-xs font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                  Mặt trước <span className="text-[#DC2626]">*</span>
                </label>
                <Textarea
                  ref={frontRef}
                  rows={3}
                  value={word}
                  onChange={(e) => setWord(e.target.value)}
                  placeholder="Nhập từ vựng, câu hỏi hoặc khái niệm... (Ctrl+V để dán ảnh)"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                  Mặt sau
                </label>
                <Textarea
                  rows={3}
                  value={meaningVi}
                  onChange={(e) => setMeaningVi(e.target.value)}
                  placeholder="Nhập nghĩa tiếng Việt, đáp án hoặc giải thích..."
                />
              </div>
            </div>

            {/* Optional checked sections */}
            {(enabledFields.ipa || enabledFields.partOfSpeech || enabledFields.topic) && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {enabledFields.ipa && (
                  <div>
                    <label className="mb-1 block text-xs font-medium text-[#334155] dark:text-[#C9D1D9]">
                      Phiên âm IPA
                    </label>
                    <Input
                      value={ipa}
                      onChange={(e) => setIpa(e.target.value)}
                      placeholder="/rɪˈzɪl.jənt/"
                      className="font-mono text-xs"
                    />
                  </div>
                )}
                {enabledFields.partOfSpeech && (
                  <div>
                    <label className="mb-1 block text-xs font-medium text-[#334155] dark:text-[#C9D1D9]">
                      Từ loại
                    </label>
                    <Input
                      value={partOfSpeech}
                      onChange={(e) => setPartOfSpeech(e.target.value)}
                      placeholder="noun / verb / adj"
                    />
                  </div>
                )}
                {enabledFields.topic && (
                  <div>
                    <label className="mb-1 block text-xs font-medium text-[#334155] dark:text-[#C9D1D9]">
                      Chủ đề
                    </label>
                    <Input
                      value={topic}
                      onChange={(e) => setTopic(e.target.value)}
                      placeholder="IELTS / Business..."
                    />
                  </div>
                )}
              </div>
            )}

            {enabledFields.definitionEn && (
              <div>
                <label className="mb-1 block text-xs font-medium text-[#334155] dark:text-[#C9D1D9]">
                  Định nghĩa tiếng Anh
                </label>
                <Textarea
                  rows={2}
                  value={definitionEn}
                  onChange={(e) => setDefinitionEn(e.target.value)}
                  placeholder="Able to recover quickly from difficult conditions."
                />
              </div>
            )}

            {enabledFields.example && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-medium text-[#334155] dark:text-[#C9D1D9]">
                    Câu ví dụ
                  </label>
                  <Textarea
                    rows={2}
                    value={example}
                    onChange={(e) => setExample(e.target.value)}
                    placeholder="Local ecosystems are resilient after flooding."
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-[#334155] dark:text-[#C9D1D9]">
                    Bản dịch câu ví dụ
                  </label>
                  <Textarea
                    rows={2}
                    value={exampleTranslation}
                    onChange={(e) => setExampleTranslation(e.target.value)}
                    placeholder="Hệ sinh thái địa phương phục hồi nhanh sau lũ."
                  />
                </div>
              </div>
            )}

            {enabledFields.relations && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-medium text-[#334155] dark:text-[#C9D1D9]">
                    Từ đồng nghĩa (phân cách bằng dấu phẩy)
                  </label>
                  <Input
                    value={synText}
                    onChange={(e) => setSynText(e.target.value)}
                    placeholder="adaptable, durable"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-[#334155] dark:text-[#C9D1D9]">
                    Từ trái nghĩa (phân cách bằng dấu phẩy)
                  </label>
                  <Input
                    value={antText}
                    onChange={(e) => setAntText(e.target.value)}
                    placeholder="fragile, weak"
                  />
                </div>
              </div>
            )}

            {enabledFields.notes && (
              <div>
                <label className="mb-1 block text-xs font-medium text-[#334155] dark:text-[#C9D1D9]">
                  Ghi chú
                </label>
                <Input
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Mẹo nhớ hoặc collocation..."
                />
              </div>
            )}

            {/* Media Attachments (Image / Audio / General File) */}
            {enabledFields.media && (
              <div className="rounded-lg border border-dashed border-[#CBD5E1] p-3.5 space-y-3 dark:border-[#30363D]">
                <div className="flex flex-wrap items-center gap-2">
                  <label className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md border border-[#CBD5E1] bg-white px-3 text-xs font-medium text-[#0F172A] hover:bg-[#F8FAFC] dark:border-[#30363D] dark:bg-[#161B22] dark:text-[#E6EDF3]">
                    <ImagePlus className="h-3.5 w-3.5 text-[#1D4ED8] dark:text-[#60A5FA]" />
                    {imagePreview ? 'Đổi hình ảnh' : 'Thêm hình ảnh'}
                    <input
                      type="file"
                      accept=".png,.jpg,.jpeg,.webp"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0] || null;
                        e.target.value = '';
                        if (f) setPickedImage(f);
                      }}
                    />
                  </label>

                  {imagePreview && (
                    <button
                      type="button"
                      onClick={() => setPickedImage(null)}
                      className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[#FECACA] bg-[#FEF2F2] px-2.5 text-xs font-medium text-[#DC2626] hover:bg-[#FEE2E2] dark:border-[#7F1D1D] dark:bg-[#450A0A]/40 dark:text-[#F87171] cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Xóa ảnh
                    </button>
                  )}

                  <label className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md border border-[#CBD5E1] bg-white px-3 text-xs font-medium text-[#0F172A] hover:bg-[#F8FAFC] dark:border-[#30363D] dark:bg-[#161B22] dark:text-[#E6EDF3]">
                    <Volume2 className="h-3.5 w-3.5 text-[#1D4ED8] dark:text-[#60A5FA]" />
                    Thêm audio
                    <input
                      type="file"
                      accept=".mp3,.wav,.m4a,.ogg,.flac"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0] || null;
                        e.target.value = '';
                        if (f) setPickedAudio(f);
                      }}
                    />
                  </label>

                  <label className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md border border-[#CBD5E1] bg-white px-3 text-xs font-medium text-[#0F172A] hover:bg-[#F8FAFC] dark:border-[#30363D] dark:bg-[#161B22] dark:text-[#E6EDF3]">
                    <Paperclip className="h-3.5 w-3.5 text-[#1D4ED8] dark:text-[#60A5FA]" />
                    Đính kèm tệp
                    <input
                      type="file"
                      accept=".pdf,.doc,.docx,.txt,.md,.csv,.xlsx,.xls,.pptx,.zip,.png,.jpg,.webp"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0] || null;
                        e.target.value = '';
                        if (f) {
                          setAttachFile(f);
                          setRemoveAttachment(false);
                        }
                      }}
                    />
                  </label>

                  <span className="text-[11px] text-[#94A3B8]">
                    Mẹo: nhấn Ctrl+V để dán nhanh ảnh chụp màn hình.
                  </span>
                </div>

                {/* Live Previews */}
                {(imagePreview || audioPreview || attachFile || (!removeAttachment && editingCard?.attachmentName)) && (
                  <div className="flex flex-wrap items-center gap-3 pt-1">
                    {imagePreview && (
                      <div className="relative inline-block rounded-lg border border-[#E2E8F0] overflow-hidden dark:border-[#30363D]">
                        <img
                          src={imagePreview}
                          alt="Xem trước"
                          className="h-20 w-24 object-cover"
                          referrerPolicy="no-referrer"
                        />
                        <button
                          type="button"
                          onClick={() => setPickedImage(null)}
                          className="absolute right-1 top-1 rounded-full bg-slate-900/75 p-0.5 text-white hover:bg-[#DC2626] cursor-pointer"
                          title="Xóa ảnh khỏi thẻ"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </div>
                    )}

                    {audioPreview && (
                      <div className="flex items-center gap-2 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-1.5 dark:border-[#30363D] dark:bg-[#0D1117]">
                        <audio controls src={audioPreview} className="h-8 w-44" />
                        <button
                          type="button"
                          onClick={() => setPickedAudio(null)}
                          className="rounded p-1 text-[#94A3B8] hover:text-[#DC2626] cursor-pointer"
                          title="Xóa audio"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    )}

                    {(attachFile || (!removeAttachment && editingCard?.attachmentName)) && (
                      <div className="inline-flex items-center gap-2 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-1.5 text-xs text-[#334155] dark:border-[#30363D] dark:bg-[#0D1117] dark:text-[#C9D1D9]">
                        <FileText className="h-3.5 w-3.5 shrink-0 text-[#1D4ED8] dark:text-[#60A5FA]" />
                        <span className="max-w-[200px] truncate">
                          {attachFile?.name || editingCard?.attachmentName}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            if (attachFile) {
                              setAttachFile(null);
                            } else {
                              setRemoveAttachment(true);
                            }
                          }}
                          className="text-[#94A3B8] hover:text-[#DC2626] cursor-pointer"
                          title="Xóa tệp"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            <div className="flex flex-wrap justify-end gap-2 pt-2">
              <Button variant="ghost" disabled={saving} onClick={onClose}>
                Hủy
              </Button>
              {!isEditing && (
                <Button variant="outline" disabled={saving} onClick={() => void handleSaveSingle(true)}>
                  {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
                  Lưu &amp; Thêm tiếp
                </Button>
              )}
              <Button variant="primary" disabled={saving} onClick={() => void handleSaveSingle(false)}>
                {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                {isEditing ? 'Lưu thay đổi' : 'Lưu thẻ'}
              </Button>
            </div>
          </div>
        )}

        {/* BULK ADD MODE */}
        {mode === 'bulk' && !isEditing && (
          <div className="space-y-4">
            <input
              ref={rowImgInputRef}
              type="file"
              accept=".png,.jpg,.jpeg,.webp"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                const targetId = rowImgTargetRef.current;
                e.target.value = '';
                rowImgTargetRef.current = null;
                if (!file || !targetId) return;
                const preview = URL.createObjectURL(file);
                setBulkRows((prev) =>
                  prev.map((r) => {
                    if (r.id !== targetId) return r;
                    if (r.imagePreview && r.imagePreview.startsWith('blob:')) URL.revokeObjectURL(r.imagePreview);
                    return { ...r, imageFile: file, imagePreview: preview };
                  })
                );
              }}
            />

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex rounded-md border border-[#E2E8F0] bg-[#F8FAFC] p-0.5 dark:border-[#262D38] dark:bg-[#0D1117]">
                <button
                  type="button"
                  onClick={() => setBulkTab('rows')}
                  className={cn(
                    'rounded px-3 py-1.5 text-xs font-medium cursor-pointer whitespace-nowrap',
                    bulkTab === 'rows'
                      ? 'bg-white text-[#0F172A] shadow-xs dark:bg-[#161B22] dark:text-[#F8FAFC]'
                      : 'text-[#64748B] dark:text-[#8B949E]'
                  )}
                >
                  Bảng thêm nhanh
                </button>
                <button
                  type="button"
                  onClick={() => setBulkTab('paste')}
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded px-3 py-1.5 text-xs font-medium cursor-pointer whitespace-nowrap',
                    bulkTab === 'paste'
                      ? 'bg-white text-[#0F172A] shadow-xs dark:bg-[#161B22] dark:text-[#F8FAFC]'
                      : 'text-[#64748B] dark:text-[#8B949E]'
                  )}
                >
                  <ClipboardPaste className="h-3.5 w-3.5" />
                  Dán nhiều dòng
                </button>
              </div>

              {bulkTab === 'rows' && (
                <div className="flex items-center gap-1.5">
                  <Button variant="outline" size="sm" onClick={() => setBulkRows((prev) => [...prev, makeBulkRow()])}>
                    <Plus className="h-3.5 w-3.5" />
                    Thêm dòng
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      setBulkRows((prev) => [...prev, makeBulkRow(), makeBulkRow(), makeBulkRow(), makeBulkRow(), makeBulkRow()])
                    }
                  >
                    +5 dòng
                  </Button>
                </div>
              )}
            </div>

            {bulkTab === 'rows' ? (
              <div className="max-h-80 overflow-y-auto space-y-2 pr-1">
                <div className="grid grid-cols-12 gap-2 px-1 text-[11px] font-semibold text-[#64748B] dark:text-[#8B949E]">
                  <div className="col-span-4">Mặt trước *</div>
                  <div className="col-span-4">Mặt sau</div>
                  <div className="col-span-2">IPA / Ví dụ</div>
                  <div className="col-span-2 text-right">Ảnh / Xóa</div>
                </div>
                {bulkRows.map((row, idx) => (
                  <div
                    key={row.id}
                    className="grid grid-cols-12 gap-2 items-center rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-2 dark:border-[#30363D] dark:bg-[#0D1117]"
                  >
                    <div className="col-span-4">
                      <Input
                        value={row.word}
                        placeholder={`Mặt trước #${idx + 1}`}
                        onChange={(e) =>
                          setBulkRows((prev) =>
                            prev.map((r) => (r.id === row.id ? { ...r, word: e.target.value } : r))
                          )
                        }
                        className="h-8 text-xs font-medium"
                      />
                    </div>
                    <div className="col-span-4">
                      <Input
                        value={row.meaningVi}
                        placeholder={`Mặt sau #${idx + 1}`}
                        onChange={(e) =>
                          setBulkRows((prev) =>
                            prev.map((r) => (r.id === row.id ? { ...r, meaningVi: e.target.value } : r))
                          )
                        }
                        className="h-8 text-xs"
                      />
                    </div>
                    <div className="col-span-2">
                      <Input
                        value={row.ipa}
                        placeholder="/IPA/"
                        onChange={(e) =>
                          setBulkRows((prev) =>
                            prev.map((r) => (r.id === row.id ? { ...r, ipa: e.target.value } : r))
                          )
                        }
                        className="h-8 font-mono text-[11px]"
                      />
                    </div>
                    <div className="col-span-2 flex items-center justify-end gap-1">
                      <div className="relative flex h-8 w-8 shrink-0 items-center justify-center">
                        <button
                          type="button"
                          onClick={() => {
                            rowImgTargetRef.current = row.id;
                            rowImgInputRef.current?.click();
                          }}
                          title={row.imagePreview ? 'Đổi ảnh cho thẻ này' : 'Gắn ảnh cho thẻ này'}
                          className="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded border border-[#CBD5E1] bg-white text-[#64748B] hover:text-[#1D4ED8] dark:border-[#30363D] dark:bg-[#161B22] cursor-pointer"
                        >
                          {row.imagePreview ? (
                            <img src={row.imagePreview} alt="" className="h-full w-full object-cover" />
                          ) : (
                            <ImagePlus className="h-3.5 w-3.5" />
                          )}
                        </button>
                        {row.imagePreview && (
                          <button
                            type="button"
                            onClick={() =>
                              setBulkRows((prev) =>
                                prev.map((r) => {
                                  if (r.id !== row.id) return r;
                                  if (r.imagePreview && r.imagePreview.startsWith('blob:')) {
                                    URL.revokeObjectURL(r.imagePreview);
                                  }
                                  return { ...r, imageFile: null, imagePreview: null };
                                })
                              )
                            }
                            title="Xóa ảnh"
                            className="absolute -right-1.5 -top-1.5 flex h-4 w-4 items-center justify-center rounded-full bg-slate-900/80 text-white hover:bg-[#DC2626] cursor-pointer"
                          >
                            <X className="h-2.5 w-2.5" />
                          </button>
                        )}
                      </div>
                      <button
                        type="button"
                        disabled={bulkRows.length <= 1}
                        onClick={() =>
                          setBulkRows((prev) => {
                            const found = prev.find((r) => r.id === row.id);
                            if (found?.imagePreview && found.imagePreview.startsWith('blob:')) {
                              URL.revokeObjectURL(found.imagePreview);
                            }
                            return prev.filter((r) => r.id !== row.id);
                          })
                        }
                        title="Xóa dòng"
                        className="rounded p-1.5 text-[#94A3B8] hover:text-[#DC2626] disabled:opacity-30 cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="space-y-2.5">
                <p className="text-xs text-[#64748B] dark:text-[#8B949E]">
                  Mỗi dòng 1 thẻ, ngăn cách bằng dấu <code className="font-mono">|</code> hoặc <strong>Tab</strong> (dán thẳng từ Excel / Google Sheets / Anki):
                  <br />
                  <code className="font-mono text-[11px]">Mặt trước | Mặt sau</code> hoặc{' '}
                  <code className="font-mono text-[11px]">Mặt trước | /IPA/ | Mặt sau | Ví dụ</code>
                </p>
                <Textarea
                  rows={7}
                  value={bulkPaste}
                  onChange={(e) => setBulkPaste(e.target.value)}
                  className="font-mono text-xs"
                  placeholder={
                    'resilient | /rɪˈzɪl.jənt/ | kiên cường, phục hồi nhanh | Ecosystems are resilient.\nmitigate | giảm thiểu, làm dịu bớt'
                  }
                />
                <div className="flex items-center justify-between text-xs">
                  <span className="text-[#475569] dark:text-[#94A3B8] tabular-nums">
                    Nhận diện được <strong>{parsedPasteRows.length}</strong> thẻ hợp lệ
                  </span>
                  {parsedPasteRows.length > 0 && (
                    <button
                      type="button"
                      onClick={handleMovePasteToRows}
                      className="font-medium text-[#1D4ED8] hover:underline dark:text-[#60A5FA] cursor-pointer"
                    >
                      Chuyển sang bảng để chỉnh sửa &amp; gắn ảnh →
                    </button>
                  )}
                </div>
              </div>
            )}

            <div className="flex flex-wrap justify-end gap-2 border-t border-[#E2E8F0] pt-3 dark:border-[#21262D]">
              <Button variant="ghost" disabled={saving} onClick={onClose}>
                Hủy
              </Button>
              <Button
                variant="primary"
                disabled={saving || validBulkRowCount === 0}
                onClick={() => void handleSaveBulk()}
              >
                {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ListPlus className="h-3.5 w-3.5" />}
                Lưu tất cả {validBulkRowCount} thẻ
              </Button>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}
