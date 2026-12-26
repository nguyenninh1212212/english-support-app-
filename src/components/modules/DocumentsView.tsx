import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  FileText,
  Loader2,
  Search,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import { api } from '../../lib/api';
import { cn, formatBytes, formatShortDate } from '../../lib/utils';
import { useStudioStore } from '../../store/useStudioStore';
import type { DocumentCategory, DocumentItem, FlashcardDeckMeta } from '../../types/app';
import { Button, EmptyState, Input, Modal, SkeletonRows } from '../ui/primitives';

const CATEGORY_TABS: Array<{ id: 'all' | DocumentCategory; label: string }> = [
  { id: 'all', label: 'Tất cả' },
  { id: 'pdf', label: 'PDF' },
  { id: 'word', label: 'Word / TXT' },
  { id: 'excel', label: 'Excel / CSV' },
  { id: 'slides', label: 'Slides' },
];

export function DocumentsView() {
  const [docs, setDocs] = useState<DocumentItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [filter, setFilter] = useState<'all' | DocumentCategory>('all');
  const [search, setSearch] = useState('');
  const [dragActive, setDragActive] = useState(false);

  const [viewerDoc, setViewerDoc] = useState<DocumentItem | null>(null);
  const [viewerText, setViewerText] = useState('');
  const [decks, setDecks] = useState<FlashcardDeckMeta[]>([]);
  const [targetDeckId, setTargetDeckId] = useState('');
  const [extractingCards, setExtractingCards] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const pushToast = useStudioStore((s) => s.pushToast);

  const loadData = useCallback(async () => {
    try {
      const [docList, deckList] = await Promise.all([api.getDocuments(), api.getDecks()]);
      setDocs(docList);
      setDecks(deckList);
      if (!targetDeckId && deckList[0]) setTargetDeckId(deckList[0].id);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Lỗi tải danh sách tài liệu', 'error');
    } finally {
      setLoading(false);
    }
  }, [pushToast, targetDeckId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return docs.filter((d) => {
      if (filter !== 'all' && d.category !== filter) return false;
      if (q && !d.name.toLowerCase().includes(q) && !d.originalName.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [docs, filter, search]);

  const handleUpload = async (file: File) => {
    setUploading(true);
    try {
      const res = await api.uploadDocument(file);
      setDocs((prev) => [res.document, ...prev]);
      pushToast(`Đã lưu "${res.document.originalName}" vào data/documents/${res.document.category}/`, 'success');
      if (res.warnings?.length) {
        pushToast(res.warnings[0], 'info');
      }
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Không tải lên được tài liệu', 'error');
    } finally {
      setUploading(false);
    }
  };

  const handleOpenDoc = async (doc: DocumentItem) => {
    setViewerDoc(doc);
    setViewerText('Đang tải nội dung...');
    try {
      const res = await api.getDocumentText(doc.id);
      setViewerText(res.text);
    } catch (err) {
      setViewerText(err instanceof Error ? err.message : 'Không đọc được nội dung.');
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await api.deleteDocument(id);
      setDocs((prev) => prev.filter((d) => d.id !== id));
      if (viewerDoc?.id === id) setViewerDoc(null);
      pushToast('Đã xóa tài liệu khỏi thư mục cục bộ.', 'info');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Lỗi xóa tài liệu', 'error');
    }
  };

  const handleCreateFlashcardsFromDoc = async () => {
    if (!viewerDoc || !targetDeckId || !viewerText.trim()) return;
    setExtractingCards(true);
    try {
      const res = await api.generateFlashcards({
        sourceText: viewerText,
        count: 6,
        topic: viewerDoc.name,
        mode: 'ai',
      });
      await api.saveCardsBatch(targetDeckId, res.cards);
      pushToast(`Đã tạo và lưu ${res.cards.length} flashcard từ tài liệu "${viewerDoc.name}".`, 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Không thể tạo flashcard bằng AI lúc này.', 'error');
    } finally {
      setExtractingCards(false);
    }
  };

  if (loading) {
    return (
      <div className="mx-auto max-w-6xl p-6">
        <SkeletonRows count={4} />
      </div>
    );
  }

  return (
    <div
      className="mx-auto max-w-6xl p-6 space-y-6"
      onDragOver={(e) => {
        e.preventDefault();
        setDragActive(true);
      }}
      onDragLeave={() => setDragActive(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragActive(false);
        const f = e.dataTransfer.files?.[0];
        if (f) void handleUpload(f);
      }}
    >
      <input
        ref={fileInputRef}
        type="file"
        accept=".pdf,.doc,.docx,.txt,.md,.xls,.xlsx,.csv,.ppt,.pptx"
        className="hidden"
        onChange={(e) => e.target.files?.[0] && void handleUpload(e.target.files[0])}
      />

      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-1 rounded-lg bg-[#E2E8F0]/60 p-1 dark:bg-[#161B22]">
          {CATEGORY_TABS.map((t) => (
            <button
              key={t.id}
              onClick={() => setFilter(t.id)}
              className={cn(
                'rounded-md px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap',
                filter === t.id
                  ? 'bg-white text-[#0F172A] shadow-xs dark:bg-[#21262D] dark:text-[#F8FAFC]'
                  : 'text-[#475569] dark:text-[#8B949E]'
              )}
            >
              {t.label}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2">
          <div className="relative w-56">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#94A3B8]" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Tìm tài liệu..."
              className="h-8 pl-8 text-xs"
            />
          </div>
          <Button variant="primary" size="sm" onClick={() => fileInputRef.current?.click()} disabled={uploading}>
            {uploading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
            Tải tài liệu lên
          </Button>
        </div>
      </div>

      <div
        className={cn(
          'rounded-xl border border-dashed px-6 py-4 text-center text-xs transition-colors',
          dragActive
            ? 'border-[#1D4ED8] bg-[#EFF6FF]/60 text-[#1D4ED8] dark:bg-[#1D4ED8]/15'
            : 'border-[#CBD5E1] text-[#64748B] dark:border-[#30363D] dark:text-[#8B949E]'
        )}
      >
        Kéo thả tệp PDF, DOCX, XLSX, CSV, PPTX, TXT hoặc Markdown vào đây để trích xuất và lưu vào <code className="font-mono">data/documents/</code>.
      </div>

      {filtered.length === 0 ? (
        <EmptyState
          icon={<FileText className="h-5 w-5" />}
          title="Chưa có tài liệu nào"
          description="Tải tài liệu học tập lên để xem ngoại tuyến và tự động trích xuất Flashcard."
        />
      ) : (
        <div className="overflow-hidden rounded-xl border border-[#E2E8F0] bg-white dark:border-[#262D38] dark:bg-[#161B22]">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-xs font-medium text-[#64748B] dark:border-[#21262D] dark:bg-[#11161D] dark:text-[#8B949E]">
              <tr>
                <th className="px-4 py-2.5">Tên tài liệu</th>
                <th className="px-4 py-2.5 hidden sm:table-cell">Định dạng</th>
                <th className="px-4 py-2.5 text-right">Dung lượng</th>
                <th className="px-4 py-2.5 text-right hidden md:table-cell">Cập nhật</th>
                <th className="px-4 py-2.5 text-right w-32">Thao tác</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0] dark:divide-[#21262D]">
              {filtered.map((doc) => (
                <tr key={doc.id} className="hover:bg-[#F8FAFC] dark:hover:bg-[#1C2128]">
                  <td className="px-4 py-3">
                    <button
                      onClick={() => void handleOpenDoc(doc)}
                      className="text-left font-medium text-[#0F172A] hover:text-[#1D4ED8] dark:text-[#F8FAFC] dark:hover:text-[#60A5FA] cursor-pointer"
                    >
                      {doc.name}
                    </button>
                    <div className="font-mono text-[11px] text-[#64748B] dark:text-[#8B949E]">
                      {doc.relativePath}
                    </div>
                  </td>
                  <td className="px-4 py-3 hidden sm:table-cell font-mono text-xs text-[#64748B] dark:text-[#8B949E]">
                    {doc.extension.toUpperCase()}
                  </td>
                  <td className="px-4 py-3 text-right font-mono text-xs tabular-nums text-[#64748B]">
                    {formatBytes(doc.sizeBytes)}
                  </td>
                  <td className="px-4 py-3 text-right hidden md:table-cell font-mono text-xs tabular-nums text-[#64748B]">
                    {formatShortDate(doc.updatedAt)}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="inline-flex items-center gap-1">
                      <Button variant="ghost" size="sm" onClick={() => void handleOpenDoc(doc)}>
                        Đọc
                      </Button>
                      <button
                        onClick={() => void handleDelete(doc.id)}
                        className="rounded p-1.5 text-[#94A3B8] hover:text-[#DC2626] cursor-pointer"
                        title="Xóa tài liệu"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Modal
        open={Boolean(viewerDoc)}
        onClose={() => setViewerDoc(null)}
        title={viewerDoc?.name || 'Xem tài liệu'}
        description={viewerDoc?.relativePath}
        maxWidth="max-w-3xl"
      >
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[#F8FAFC] p-3 dark:bg-[#0D1117]">
            <select
              value={targetDeckId}
              onChange={(e) => setTargetDeckId(e.target.value)}
              className="h-8 rounded-md border border-[#CBD5E1] bg-white px-2 text-xs text-[#0F172A] dark:border-[#30363D] dark:bg-[#161B22] dark:text-[#E6EDF3]"
            >
              {decks.map((d) => (
                <option key={d.id} value={d.id}>
                  Lưu vào: {d.title}
                </option>
              ))}
            </select>
            <Button
              variant="primary"
              size="sm"
              onClick={() => void handleCreateFlashcardsFromDoc()}
              disabled={extractingCards || !targetDeckId}
            >
              {extractingCards ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
              Tạo 6 Flashcard bằng AI
            </Button>
          </div>
          <pre className="max-h-[55vh] overflow-y-auto whitespace-pre-wrap rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-4 font-sans text-xs leading-relaxed text-[#1E293B] dark:border-[#30363D] dark:bg-[#0D1117] dark:text-[#D1D5DB]">
            {viewerText}
          </pre>
        </div>
      </Modal>
    </div>
  );
}
