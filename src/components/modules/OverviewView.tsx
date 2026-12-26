import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  FileText,
  Headphones,
  Layers,
  Play,
  StickyNote,
} from 'lucide-react';
import { api } from '../../lib/api';
import { formatBytes, formatDuration, formatShortDate, getMediaUrl } from '../../lib/utils';
import { useStudioStore } from '../../store/useStudioStore';
import type { OverviewResponse } from '../../types/app';
import { Button, SkeletonRows } from '../ui/primitives';

export function OverviewView() {
  const [data, setData] = useState<OverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const setActiveModule = useStudioStore((s) => s.setActiveModule);
  const setSelectedBookId = useStudioStore((s) => s.setSelectedBookId);
  const setSelectedDeckId = useStudioStore((s) => s.setSelectedDeckId);
  const playTrack = useStudioStore((s) => s.playTrack);

  useEffect(() => {
    setLoading(true);
    api
      .getOverview()
      .then((res) => {
        setData(res);
        setError(null);
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Không tải được tổng quan'))
      .finally(() => setLoading(false));
  }, []);

  if (loading) {
    return (
      <div className="mx-auto max-w-6xl p-6 space-y-6">
        <SkeletonRows count={5} />
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="mx-auto max-w-6xl p-6">
        <div className="rounded-xl border border-[#FECACA] bg-[#FEF2F2] p-5 text-sm text-[#991B1B] dark:border-[#7F1D1D] dark:bg-[#450A0A] dark:text-[#FCA5A5]">
          {error || 'Không thể đọc dữ liệu cục bộ.'}
        </div>
      </div>
    );
  }

  const metrics = [
    { label: 'Sách Listening', value: data.counts.books, sub: `${data.counts.completedTracks}/${data.counts.tracks} bài đã nghe` },
    { label: 'Flashcards cần ôn', value: data.counts.dueCards, sub: `${data.counts.cards} thẻ trong ${data.counts.decks} bộ` },
    { label: 'Tài liệu & Bài đọc', value: data.counts.documents + data.counts.passages, sub: `${data.counts.documents} tài liệu · ${data.counts.passages} bài đọc` },
    { label: 'Dung lượng data/', value: formatBytes(data.storage.totalBytes), sub: `${data.storage.totalFiles} tệp cục bộ` },
  ];

  return (
    <div className="mx-auto max-w-6xl p-6 space-y-8">
      {/* Intro & Primary Actions */}
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#E2E8F0] pb-6 dark:border-[#21262D]">
        <div>
          <h2 className="font-display text-2xl font-bold tracking-tight text-[#0F172A] dark:text-[#F8FAFC] text-balance">
            Không gian học tập cục bộ
          </h2>
          <p className="mt-1 text-sm text-[#64748B] dark:text-[#8B949E]">
            Toàn bộ giáo trình, audio, flashcard và ghi chú được lưu trực tiếp thành tệp phổ thông trong thư mục data/.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" onClick={() => setActiveModule('listening')}>
            <Headphones className="h-4 w-4" />
            Mở Listening
          </Button>
          <Button variant="primary" onClick={() => setActiveModule('flashcards')}>
            <Layers className="h-4 w-4" />
            Ôn Flashcards
          </Button>
        </div>
      </div>

      {/* Clean horizontal metric strip (zero pill cards, single hairline dividers) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-[#E2E8F0] rounded-xl border border-[#E2E8F0] bg-white dark:divide-[#21262D] dark:border-[#262D38] dark:bg-[#161B22]">
        {metrics.map((m) => (
          <div key={m.label} className="p-5">
            <div className="text-xs font-medium text-[#64748B] dark:text-[#8B949E]">{m.label}</div>
            <div className="mt-1.5 font-display text-2xl font-semibold tabular-nums text-[#0F172A] dark:text-[#F8FAFC]">
              {m.value}
            </div>
            <div className="mt-1 text-xs text-[#64748B] dark:text-[#8B949E] tabular-nums">{m.sub}</div>
          </div>
        ))}
      </div>

      {/* Main 2-column grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Recent Listening */}
        <section className="lg:col-span-7 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="font-display text-sm font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
              Nghe gần đây
            </h3>
            <button
              onClick={() => setActiveModule('listening')}
              className="inline-flex items-center gap-1 text-xs font-medium text-[#1D4ED8] hover:underline dark:text-[#60A5FA] cursor-pointer"
            >
              Xem thư viện <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="divide-y divide-[#E2E8F0] rounded-xl border border-[#E2E8F0] bg-white dark:divide-[#21262D] dark:border-[#262D38] dark:bg-[#161B22]">
            {data.recentTracks.length === 0 ? (
              <div className="p-6 text-xs text-[#64748B] dark:text-[#8B949E]">
                Chưa có lịch sử nghe. Mở thư viện Listening để phát bài đầu tiên.
              </div>
            ) : (
              data.recentTracks.map((item) => (
                <div
                  key={item.track.id}
                  className="flex items-center gap-4 px-4 py-3 hover:bg-[#F8FAFC] dark:hover:bg-[#1C2128]"
                >
                  {item.coverRelativePath ? (
                    <img
                      src={getMediaUrl('listening', item.coverRelativePath)}
                      alt={item.bookTitle}
                      className="h-12 w-9 shrink-0 rounded object-cover"
                      referrerPolicy="no-referrer"
                    />
                  ) : (
                    <div className="flex h-12 w-9 shrink-0 items-center justify-center rounded bg-[#F1F5F9] text-[#64748B] dark:bg-[#21262D]">
                      <Headphones className="h-4 w-4" />
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <button
                      onClick={() => {
                        setSelectedBookId(item.bookId);
                        setActiveModule('listening');
                      }}
                      className="block truncate text-left text-sm font-medium text-[#0F172A] hover:text-[#1D4ED8] dark:text-[#F8FAFC] dark:hover:text-[#60A5FA] cursor-pointer"
                    >
                      {item.track.title}
                    </button>
                    <div className="mt-0.5 flex items-center gap-2 text-xs text-[#64748B] dark:text-[#8B949E]">
                      <span className="truncate">{item.bookTitle}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">
                        {formatDuration(item.track.lastPosition)} / {formatDuration(item.track.duration)}
                      </span>
                      {item.track.completed && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-[#15803D] dark:text-[#4ADE80]">Đã nghe</span>
                        </>
                      )}
                    </div>
                  </div>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => playTrack(item)}
                  >
                    <Play className="h-3.5 w-3.5" />
                    Phát
                  </Button>
                </div>
              ))
            )}
          </div>
        </section>

        {/* Due Flashcard Decks */}
        <section className="lg:col-span-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="font-display text-sm font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
              Bộ thẻ cần ôn tập
            </h3>
            <button
              onClick={() => setActiveModule('flashcards')}
              className="inline-flex items-center gap-1 text-xs font-medium text-[#1D4ED8] hover:underline dark:text-[#60A5FA] cursor-pointer"
            >
              Mở Flashcards <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="divide-y divide-[#E2E8F0] rounded-xl border border-[#E2E8F0] bg-white dark:divide-[#21262D] dark:border-[#262D38] dark:bg-[#161B22]">
            {data.dueDecks.length === 0 ? (
              <div className="p-6 text-xs text-[#64748B] dark:text-[#8B949E]">
                Bạn đã hoàn thành toàn bộ thẻ cần ôn hôm nay.
              </div>
            ) : (
              data.dueDecks.map((deck) => (
                <button
                  key={deck.id}
                  onClick={() => {
                    setSelectedDeckId(deck.id);
                    setActiveModule('flashcards');
                  }}
                  className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left hover:bg-[#F8FAFC] dark:hover:bg-[#1C2128] cursor-pointer"
                >
                  <div className="min-w-0">
                    <div className="truncate text-sm font-medium text-[#0F172A] dark:text-[#F8FAFC]">
                      {deck.title}
                    </div>
                    <div className="mt-0.5 text-xs text-[#64748B] dark:text-[#8B949E] tabular-nums">
                      {deck.category} · {deck.dueCount} thẻ đến hạn · {deck.cardCount} tổng
                    </div>
                  </div>
                  <ArrowRight className="h-4 w-4 shrink-0 text-[#94A3B8]" />
                </button>
              ))
            )}
          </div>
        </section>
      </div>

      {/* Recent Notes & Quick Module Links */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <section className="lg:col-span-7 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="font-display text-sm font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
              Ghi chú Markdown gần đây
            </h3>
            <button
              onClick={() => setActiveModule('notes')}
              className="inline-flex items-center gap-1 text-xs font-medium text-[#1D4ED8] hover:underline dark:text-[#60A5FA] cursor-pointer"
            >
              Tất cả ghi chú <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="divide-y divide-[#E2E8F0] rounded-xl border border-[#E2E8F0] bg-white dark:divide-[#21262D] dark:border-[#262D38] dark:bg-[#161B22]">
            {data.recentNotes.map((note) => (
              <button
                key={note.id}
                onClick={() => setActiveModule('notes')}
                className="flex w-full items-start justify-between gap-4 px-4 py-3.5 text-left hover:bg-[#F8FAFC] dark:hover:bg-[#1C2128] cursor-pointer"
              >
                <div className="min-w-0">
                  <div className="truncate text-sm font-medium text-[#0F172A] dark:text-[#F8FAFC]">
                    {note.title}
                  </div>
                  <div className="mt-0.5 line-clamp-1 text-xs text-[#64748B] dark:text-[#8B949E]">
                    {note.excerpt || 'Ghi chú trống'}
                  </div>
                </div>
                <span className="shrink-0 font-mono text-[11px] tabular-nums text-[#64748B] dark:text-[#8B949E]">
                  {formatShortDate(note.updatedAt)}
                </span>
              </button>
            ))}
          </div>
        </section>

        <section className="lg:col-span-5 space-y-3">
          <h3 className="font-display text-sm font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
            Lối tắt học tập
          </h3>
          <div className="divide-y divide-[#E2E8F0] rounded-xl border border-[#E2E8F0] bg-white dark:divide-[#21262D] dark:border-[#262D38] dark:bg-[#161B22]">
            {[
              { id: 'dictionary' as const, icon: BookOpen, title: 'Cambridge Dictionary', desc: 'Tra từ, lưu bookmark và chuyển thẳng thành Flashcard' },
              { id: 'documents' as const, icon: FileText, title: 'Thư viện tài liệu', desc: 'Import PDF, DOCX, XLSX và trích xuất văn bản cục bộ' },
              { id: 'notes' as const, icon: StickyNote, title: 'Ghi chú Markdown', desc: 'Lưu tệp .md độc lập, tương thích mọi trình soạn thảo' },
            ].map((s) => (
              <button
                key={s.id}
                onClick={() => setActiveModule(s.id)}
                className="flex w-full items-start gap-3 px-4 py-3 text-left hover:bg-[#F8FAFC] dark:hover:bg-[#1C2128] cursor-pointer"
              >
                <s.icon className="mt-0.5 h-4 w-4 shrink-0 text-[#475569] dark:text-[#94A3B8]" />
                <div className="min-w-0">
                  <div className="text-sm font-medium text-[#0F172A] dark:text-[#F8FAFC]">{s.title}</div>
                  <div className="text-xs text-[#64748B] dark:text-[#8B949E]">{s.desc}</div>
                </div>
              </button>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
