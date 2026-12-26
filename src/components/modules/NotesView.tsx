import React, { useCallback, useEffect, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import {
  Download,
  Eye,
  Pencil,
  Plus,
  Search,
  StickyNote,
  Trash2,
} from 'lucide-react';
import { api } from '../../lib/api';
import { cn, downloadBlob, formatShortDate } from '../../lib/utils';
import { useStudioStore } from '../../store/useStudioStore';
import type { NoteItem } from '../../types/app';
import { Button, EmptyState, Input } from '../ui/primitives';

export function NotesView() {
  const [notes, setNotes] = useState<NoteItem[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [tagsText, setTagsText] = useState('');
  const [viewMode, setViewMode] = useState<'split' | 'edit' | 'preview'>('split');
  const [search, setSearch] = useState('');
  const [saving, setSaving] = useState(false);

  const saveTimerRef = useRef<number | null>(null);
  const pushToast = useStudioStore((s) => s.pushToast);

  const loadNotes = useCallback(async () => {
    try {
      const list = await api.getNotes();
      setNotes(list);
      if (!activeId && list[0]) {
        const first = await api.getNote(list[0].id);
        setActiveId(first.meta.id);
        setTitle(first.meta.title);
        setContent(first.content);
        setTagsText(first.meta.tags.join(', '));
      }
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Lỗi tải ghi chú', 'error');
    }
  }, [activeId, pushToast]);

  useEffect(() => {
    void loadNotes();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const selectNote = async (id: string) => {
    try {
      const res = await api.getNote(id);
      setActiveId(res.meta.id);
      setTitle(res.meta.title);
      setContent(res.content);
      setTagsText(res.meta.tags.join(', '));
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Không mở được ghi chú', 'error');
    }
  };

  const persistCurrent = useCallback(
    async (nextTitle: string, nextContent: string, nextTags: string, targetId?: string | null) => {
      setSaving(true);
      try {
        const res = await api.saveNote({
          id: targetId || undefined,
          title: nextTitle || 'Ghi chú chưa đặt tên',
          content: nextContent,
          tags: nextTags.split(',').map((t) => t.trim()).filter(Boolean),
        });
        setActiveId(res.meta.id);
        setNotes((prev) => {
          const exists = prev.some((n) => n.id === res.meta.id);
          return exists ? prev.map((n) => (n.id === res.meta.id ? res.meta : n)) : [res.meta, ...prev];
        });
      } catch (err) {
        pushToast(err instanceof Error ? err.message : 'Lỗi lưu ghi chú', 'error');
      } finally {
        setSaving(false);
      }
    },
    [pushToast]
  );

  const scheduleAutoSave = (t: string, c: string, tg: string) => {
    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(() => {
      void persistCurrent(t, c, tg, activeId);
    }, 600);
  };

  const handleNewNote = async () => {
    const res = await api.saveNote({
      title: 'Ghi chú mới',
      content: '# Ghi chú mới\n\nBắt đầu viết nội dung Markdown tại đây...',
      tags: [],
    });
    setNotes((prev) => [res.meta, ...prev]);
    setActiveId(res.meta.id);
    setTitle(res.meta.title);
    setContent(res.content);
    setTagsText('');
  };

  const handleDelete = async () => {
    if (!activeId) return;
    await api.deleteNote(activeId);
    const remaining = notes.filter((n) => n.id !== activeId);
    setNotes(remaining);
    if (remaining[0]) void selectNote(remaining[0].id);
    else {
      setActiveId(null);
      setTitle('');
      setContent('');
      setTagsText('');
    }
    pushToast('Đã xóa ghi chú.', 'info');
  };

  const filteredNotes = notes.filter((n) =>
    !search.trim()
      ? true
      : n.title.toLowerCase().includes(search.toLowerCase()) || n.excerpt.toLowerCase().includes(search.toLowerCase())
  );

  return (
    <div className="flex h-full min-h-[calc(100vh-56px)] flex-col md:flex-row">
      {/* Notes sidebar */}
      <aside className="w-full md:w-72 shrink-0 border-b md:border-b-0 md:border-r border-[#E2E8F0] bg-white flex flex-col dark:border-[#21262D] dark:bg-[#11161D]">
        <div className="p-3 space-y-2 border-b border-[#E2E8F0] dark:border-[#21262D]">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
              Ghi chú ({notes.length})
            </span>
            <Button variant="primary" size="sm" onClick={() => void handleNewNote()}>
              <Plus className="h-3.5 w-3.5" />
              Mới
            </Button>
          </div>
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#94A3B8]" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Tìm ghi chú..."
              className="h-8 pl-8 text-xs"
            />
          </div>
        </div>
        <div className="flex-1 overflow-y-auto divide-y divide-[#E2E8F0] dark:divide-[#21262D]">
          {filteredNotes.map((n) => (
            <button
              key={n.id}
              onClick={() => void selectNote(n.id)}
              className={cn(
                'w-full px-4 py-3 text-left transition-colors cursor-pointer',
                n.id === activeId
                  ? 'bg-[#EFF6FF] dark:bg-[#1D4ED8]/15'
                  : 'hover:bg-[#F8FAFC] dark:hover:bg-[#1C2128]'
              )}
            >
              <div className="truncate text-sm font-medium text-[#0F172A] dark:text-[#F8FAFC]">{n.title}</div>
              <div className="mt-0.5 line-clamp-1 text-xs text-[#64748B] dark:text-[#8B949E]">
                {n.excerpt || 'Trống'}
              </div>
              <div className="mt-1 font-mono text-[10px] text-[#94A3B8]">{formatShortDate(n.updatedAt)}</div>
            </button>
          ))}
        </div>
      </aside>

      {/* Editor */}
      <div className="flex flex-1 flex-col min-w-0">
        {!activeId ? (
          <div className="p-8">
            <EmptyState
              icon={<StickyNote className="h-5 w-5" />}
              title="Chọn hoặc tạo ghi chú mới"
              description="Mỗi ghi chú được lưu thành tệp Markdown (.md) thuần trong data/notes/."
              action={
                <Button variant="primary" size="sm" onClick={() => void handleNewNote()}>
                  <Plus className="h-3.5 w-3.5" />
                  Tạo ghi chú đầu tiên
                </Button>
              }
            />
          </div>
        ) : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E8F0] bg-white px-5 py-3 dark:border-[#21262D] dark:bg-[#11161D]">
              <div className="flex-1 min-w-[200px] space-y-1">
                <input
                  value={title}
                  onChange={(e) => {
                    setTitle(e.target.value);
                    scheduleAutoSave(e.target.value, content, tagsText);
                  }}
                  className="w-full bg-transparent font-display text-lg font-semibold text-[#0F172A] focus:outline-none dark:text-[#F8FAFC]"
                  placeholder="Tiêu đề ghi chú..."
                />
                <div className="flex items-center gap-3 text-[11px] text-[#64748B] dark:text-[#8B949E]">
                  <span className="font-mono">data/notes/{notes.find((n) => n.id === activeId)?.fileName}</span>
                  <span aria-hidden="true">·</span>
                  <span>{saving ? 'Đang tự lưu...' : 'Đã lưu'}</span>
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <div className="flex items-center gap-0.5 rounded-lg bg-[#E2E8F0]/60 p-0.5 dark:bg-[#161B22]">
                  {(
                    [
                      { id: 'edit', icon: Pencil, label: 'Viết' },
                      { id: 'split', icon: StickyNote, label: 'Song song' },
                      { id: 'preview', icon: Eye, label: 'Xem trước' },
                    ] as const
                  ).map((m) => (
                    <button
                      key={m.id}
                      onClick={() => setViewMode(m.id)}
                      className={cn(
                        'rounded px-2.5 py-1 text-xs font-medium cursor-pointer',
                        viewMode === m.id
                          ? 'bg-white text-[#0F172A] shadow-xs dark:bg-[#21262D] dark:text-[#F8FAFC]'
                          : 'text-[#64748B] dark:text-[#8B949E]'
                      )}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => downloadBlob(new Blob([content], { type: 'text/markdown' }), `${title || 'note'}.md`)}
                >
                  <Download className="h-3.5 w-3.5" />
                  .MD
                </Button>
                <button
                  onClick={() => void handleDelete()}
                  className="rounded-lg p-2 text-[#94A3B8] hover:bg-[#FEF2F2] hover:text-[#DC2626] dark:hover:bg-[#450A0A] cursor-pointer"
                  title="Xóa ghi chú"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className={cn('grid flex-1 min-h-0', viewMode === 'split' ? 'grid-cols-1 lg:grid-cols-2' : 'grid-cols-1')}>
              {viewMode !== 'preview' && (
                <textarea
                  value={content}
                  onChange={(e) => {
                    setContent(e.target.value);
                    scheduleAutoSave(title, e.target.value, tagsText);
                  }}
                  className="h-full min-h-[400px] w-full resize-none border-r border-[#E2E8F0] bg-white p-6 font-mono text-[13px] leading-relaxed text-[#0F172A] focus:outline-none dark:border-[#21262D] dark:bg-[#0D1117] dark:text-[#E6EDF3]"
                  placeholder="Viết Markdown tại đây..."
                />
              )}
              {viewMode !== 'edit' && (
                <div className="h-full min-h-[400px] overflow-y-auto bg-[#F8FAFC] p-6 dark:bg-[#11161D]">
                  <div className="space-y-3 text-sm leading-relaxed text-[#1E293B] dark:text-[#D1D5DB] [&_h1]:font-display [&_h1]:text-2xl [&_h1]:font-bold [&_h1]:mb-3 [&_h2]:font-display [&_h2]:text-lg [&_h2]:font-semibold [&_h2]:mt-5 [&_h2]:mb-2 [&_ul]:list-disc [&_ul]:pl-5 [&_code]:rounded [&_code]:bg-[#E2E8F0] [&_code]:px-1.5 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-xs dark:[&_code]:bg-[#21262D]">
                    <ReactMarkdown>{content}</ReactMarkdown>
                  </div>
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
