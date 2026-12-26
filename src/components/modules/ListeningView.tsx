import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Circle,
  Copy,
  Folder,
  FolderOpen,
  FolderPlus,
  FolderUp,
  Headphones,
  ImagePlus,
  Loader2,
  Play,
  Plus,
  Scissors,
  Search,
  Trash2,
  Upload,
} from 'lucide-react';
import { api } from '../../lib/api';
import { cn, formatBytes, formatDuration, getMediaUrl } from '../../lib/utils';
import { useStudioStore, type ActiveAudioItem } from '../../store/useStudioStore';
import type { ListeningBook, ListeningFolder } from '../../types/app';
import { Button, ConfirmDialog, EmptyState, Input, Modal, SkeletonRows, Textarea } from '../ui/primitives';

interface FolderTreeNode extends ListeningFolder {
  children: FolderTreeNode[];
  trackCount: number;
  subfolderCount: number;
}

interface DropCollectedFile {
  file: File;
  relativePath: string;
}

function buildFolderTree(folders: ListeningFolder[], tracks: ListeningBook['tracks']): FolderTreeNode[] {
  const map = new Map<string, FolderTreeNode>();
  const sorted = [...folders].sort((a, b) => a.relativePath.localeCompare(b.relativePath, undefined, { numeric: true }));

  for (const f of sorted) {
    const prefix = `${f.relativePath}/`;
    const trackCount = tracks.filter((t) => t.folderPath === f.relativePath || t.folderPath.startsWith(prefix)).length;
    const subfolderCount = sorted.filter((other) => other.relativePath.startsWith(prefix)).length;
    map.set(f.relativePath, { ...f, children: [], trackCount, subfolderCount });
  }

  const roots: FolderTreeNode[] = [];
  for (const node of map.values()) {
    const parent = node.parentPath ? map.get(node.parentPath) : undefined;
    if (parent) {
      parent.children.push(node);
    } else {
      roots.push(node);
    }
  }
  return roots;
}

async function readAllDirectoryEntries(dirReader: FileSystemDirectoryReader): Promise<FileSystemEntry[]> {
  const all: FileSystemEntry[] = [];
  while (true) {
    const batch = await new Promise<FileSystemEntry[]>((resolve, reject) => {
      dirReader.readEntries(resolve, reject);
    });
    if (!batch || batch.length === 0) break;
    all.push(...batch);
  }
  return all;
}

async function collectFromEntry(entry: FileSystemEntry, prefix = ''): Promise<DropCollectedFile[]> {
  if (entry.isFile) {
    const file = await new Promise<File>((resolve, reject) => {
      (entry as FileSystemFileEntry).file(resolve, reject);
    });
    const rel = prefix ? `${prefix}/${file.name}` : file.name;
    return [{ file, relativePath: rel }];
  }
  if (entry.isDirectory) {
    const dirEntry = entry as FileSystemDirectoryEntry;
    const entries = await readAllDirectoryEntries(dirEntry.createReader());
    const nextPrefix = prefix ? `${prefix}/${dirEntry.name}` : dirEntry.name;
    const results: DropCollectedFile[] = [];
    for (const child of entries) {
      const sub = await collectFromEntry(child, nextPrefix);
      results.push(...sub);
    }
    return results;
  }
  return [];
}

async function extractDroppedItems(dataTransfer: DataTransfer): Promise<{ files: DropCollectedFile[]; hasDirectory: boolean }> {
  const items = Array.from(dataTransfer.items || []);
  const entries = items
    .map((it) => (it as DataTransferItem & { webkitGetAsEntry?: () => FileSystemEntry | null }).webkitGetAsEntry?.())
    .filter((e): e is FileSystemEntry => Boolean(e));

  if (entries.length > 0) {
    const hasDirectory = entries.some((e) => e.isDirectory);
    const collected: DropCollectedFile[] = [];
    for (const entry of entries) {
      const sub = await collectFromEntry(entry, '');
      collected.push(...sub);
    }
    return { files: collected, hasDirectory };
  }

  return {
    files: Array.from(dataTransfer.files || []).map((f) => ({ file: f, relativePath: f.name })),
    hasDirectory: false,
  };
}

export function ListeningView() {
  const [books, setBooks] = useState<ListeningBook[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [activeFolder, setActiveFolder] = useState<string>('ALL');
  const [expandedFolders, setExpandedFolders] = useState<Record<string, boolean>>({});
  const [dragActive, setDragActive] = useState(false);

  const selectedBookId = useStudioStore((s) => s.selectedBookId);
  const setSelectedBookId = useStudioStore((s) => s.setSelectedBookId);
  const currentAudio = useStudioStore((s) => s.currentAudio);
  const playTrack = useStudioStore((s) => s.playTrack);
  const pushToast = useStudioStore((s) => s.pushToast);

  // Modals
  const [newBookOpen, setNewBookOpen] = useState(false);
  const [bookForm, setBookForm] = useState({ title: '', author: '', level: 'B2', description: '' });
  const [newFolderOpen, setNewFolderOpen] = useState(false);
  const [folderName, setFolderName] = useState('');
  const [confirmDeleteBook, setConfirmDeleteBook] = useState<ListeningBook | null>(null);
  const [confirmDeleteFolder, setConfirmDeleteFolder] = useState<FolderTreeNode | null>(null);

  // Import Modal state (Copy / Cut, Folder / Files, target folder)
  const [importOpen, setImportOpen] = useState(false);
  const [importKind, setImportKind] = useState<'folder' | 'files'>('folder');
  const [importMode, setImportMode] = useState<'copy' | 'move'>('copy');
  const [importTargetFolder, setImportTargetFolder] = useState('');
  const [keepCompanionFiles, setKeepCompanionFiles] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<{ done: number; total: number } | null>(null);

  const coverInputRef = useRef<HTMLInputElement>(null);
  const audioInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);

  const isDesktop = typeof window !== 'undefined' && Boolean(window.electronAPI?.isElectron);

  const loadBooks = useCallback(async () => {
    try {
      const list = await api.getBooks();
      setBooks(list);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Không tải được thư viện Listening', 'error');
    } finally {
      setLoading(false);
    }
  }, [pushToast]);

  useEffect(() => {
    void loadBooks();
  }, [loadBooks]);

  const activeBook = useMemo(
    () => books.find((b) => b.id === selectedBookId) || null,
    [books, selectedBookId]
  );

  const folderTree = useMemo(
    () => (activeBook ? buildFolderTree(activeBook.folders, activeBook.tracks) : []),
    [activeBook]
  );

  // Auto-expand newly imported parent folders so users see the tree immediately
  useEffect(() => {
    if (!activeBook) return;
    setExpandedFolders((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const f of activeBook.folders) {
        if (next[f.relativePath] === undefined && !f.parentPath) {
          next[f.relativePath] = true;
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [activeBook]);

  const filteredBooks = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return books;
    return books.filter(
      (b) =>
        b.title.toLowerCase().includes(q) ||
        b.author.toLowerCase().includes(q) ||
        b.tracks.some((t) => t.title.toLowerCase().includes(q) || t.folderPath.toLowerCase().includes(q))
    );
  }, [books, search]);

  const filteredTracks = useMemo(() => {
    if (!activeBook) return [];
    const q = search.trim().toLowerCase();
    return activeBook.tracks.filter((t) => {
      if (activeFolder !== 'ALL') {
        const inside = t.folderPath === activeFolder || t.folderPath.startsWith(`${activeFolder}/`);
        if (!inside) return false;
      }
      if (
        q &&
        !t.title.toLowerCase().includes(q) &&
        !t.fileName.toLowerCase().includes(q) &&
        !t.folderPath.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [activeBook, activeFolder, search]);

  const openImportModal = (kind: 'folder' | 'files') => {
    setImportKind(kind);
    setImportTargetFolder(activeFolder !== 'ALL' ? activeFolder : '');
    setImportOpen(true);
  };

  const expandPathAncestors = (folderPath: string) => {
    if (!folderPath) return;
    const parts = folderPath.split('/').filter(Boolean);
    const patch: Record<string, boolean> = {};
    let acc = '';
    for (const part of parts) {
      acc = acc ? `${acc}/${part}` : part;
      patch[acc] = true;
    }
    setExpandedFolders((prev) => ({ ...prev, ...patch }));
  };

  const handleCreateBook = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bookForm.title.trim()) return;
    try {
      const created = await api.createBook(bookForm);
      setBooks((prev) => [...prev, created]);
      setSelectedBookId(created.id);
      setNewBookOpen(false);
      setBookForm({ title: '', author: '', level: 'B2', description: '' });
      pushToast(`Đã tạo sách "${created.title}" trong data/listening/books/`, 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Không thể tạo sách', 'error');
    }
  };

  const handleDeleteBook = async () => {
    if (!confirmDeleteBook) return;
    try {
      await api.deleteBook(confirmDeleteBook.id);
      setBooks((prev) => prev.filter((b) => b.id !== confirmDeleteBook.id));
      if (selectedBookId === confirmDeleteBook.id) setSelectedBookId(null);
      pushToast(`Đã xóa sách "${confirmDeleteBook.title}".`, 'info');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Lỗi xóa sách', 'error');
    } finally {
      setConfirmDeleteBook(null);
    }
  };

  const handleCreateFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeBook || !folderName.trim()) return;
    const parent = activeFolder !== 'ALL' ? activeFolder : '';
    try {
      const updated = await api.addFolder(activeBook.id, folderName.trim(), parent);
      setBooks((prev) => prev.map((b) => (b.id === updated.id ? updated : b)));
      if (parent) expandPathAncestors(parent);
      setFolderName('');
      setNewFolderOpen(false);
      pushToast('Đã tạo thư mục bài học mới.', 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Lỗi tạo thư mục', 'error');
    }
  };

  const handleDeleteFolder = async () => {
    if (!activeBook || !confirmDeleteFolder) return;
    const targetPath = confirmDeleteFolder.relativePath;
    try {
      const res = await api.deleteFolder(activeBook.id, targetPath);
      setBooks((prev) => prev.map((b) => (b.id === res.book.id ? res.book : b)));
      if (activeFolder === targetPath || activeFolder.startsWith(`${targetPath}/`)) {
        setActiveFolder(confirmDeleteFolder.parentPath || 'ALL');
      }
      pushToast(
        `Đã xóa thư mục "${confirmDeleteFolder.name}" (${res.deletedTracks} bài nghe).`,
        'info'
      );
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Không thể xóa thư mục', 'error');
    } finally {
      setConfirmDeleteFolder(null);
    }
  };

  const handleUploadCover = async (file: File) => {
    if (!activeBook) return;
    try {
      const updated = await api.uploadBookCover(activeBook.id, file);
      setBooks((prev) => prev.map((b) => (b.id === updated.id ? updated : b)));
      pushToast('Đã cập nhật ảnh bìa sách.', 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Không tải được ảnh bìa', 'error');
    }
  };

  const handleUploadAudioBatch = async (
    entries: DropCollectedFile[],
    targetFolder: string,
    preserveTree: boolean,
    withCompanionFiles: boolean
  ) => {
    if (!activeBook) return;
    const filtered = withCompanionFiles
      ? entries
      : entries.filter((e) => /\.(mp3|wav|m4a|ogg|flac|webm|aac)$/i.test(e.file.name));

    const audioCount = filtered.filter((e) => /\.(mp3|wav|m4a|ogg|flac|webm|aac)$/i.test(e.file.name)).length;
    if (filtered.length === 0 || (audioCount === 0 && !withCompanionFiles)) {
      pushToast('Không tìm thấy tệp audio hợp lệ (MP3, WAV, M4A, OGG, FLAC).', 'error');
      return;
    }

    const files = filtered.map((e) => e.file);
    // Keep full relative path including the root folder name so tree matches explorer 1:1
    const rels = preserveTree ? filtered.map((e) => e.relativePath.replace(/\\/g, '/')) : undefined;

    setUploading(true);
    setUploadProgress({ done: 0, total: files.length });
    try {
      const res = await api.uploadAudioFiles(activeBook.id, targetFolder, files, rels, {
        keepCompanionFiles: withCompanionFiles,
        onProgress: (done, total) => setUploadProgress({ done, total }),
      });
      setBooks((prev) => prev.map((b) => (b.id === res.book.id ? res.book : b)));
      if (preserveTree && rels) {
        const nextExpand: Record<string, boolean> = {};
        for (const f of res.book.folders) {
          nextExpand[f.relativePath] = true;
        }
        setExpandedFolders((prev) => ({ ...prev, ...nextExpand }));
      }
      setImportOpen(false);
      pushToast(
        withCompanionFiles && res.copiedFiles > res.addedCount
          ? `Đã sao chép ${res.copiedFiles} tệp (${res.addedCount} bài audio) giữ nguyên cấu trúc thư mục.`
          : `Đã import ${res.addedCount} bài audio vào sách "${activeBook.title}".`,
        'success'
      );
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Lỗi import audio', 'error');
    } finally {
      setUploading(false);
      setUploadProgress(null);
    }
  };

  const handleTriggerNativeImport = async () => {
    if (!activeBook) return;
    if (!window.electronAPI?.isElectron) {
      if (importKind === 'folder') {
        folderInputRef.current?.click();
      } else {
        audioInputRef.current?.click();
      }
      return;
    }

    setUploading(true);
    try {
      const res =
        importKind === 'folder'
          ? await window.electronAPI.importAudioFolder({
              bookId: activeBook.id,
              targetFolderPath: importTargetFolder,
              mode: importMode,
            })
          : await window.electronAPI.importAudioFiles({
              bookId: activeBook.id,
              targetFolderPath: importTargetFolder,
              mode: importMode,
            });

      if (res.canceled || !res.book) return;
      setBooks((prev) => prev.map((b) => (b.id === res.book!.id ? res.book! : b)));
      const nextExpand: Record<string, boolean> = {};
      for (const f of res.book.folders) {
        nextExpand[f.relativePath] = true;
      }
      setExpandedFolders((prev) => ({ ...prev, ...nextExpand }));
      setImportOpen(false);
      const verb = importMode === 'move' ? 'di chuyển (Cut)' : 'sao chép (Copy)';
      const folderRes = res as { sourceRemoved?: boolean; leftoverCount?: number; sourceName?: string };
      if (importKind === 'folder' && importMode === 'move' && folderRes.sourceRemoved === false) {
        pushToast(
          `Đã chuyển ${res.copiedFiles ?? res.addedCount ?? 0} tệp vào data/, nhưng thư mục gốc "${folderRes.sourceName || ''}" vẫn còn ${folderRes.leftoverCount ?? 1} mục chưa xóa được (có thể đang mở bởi ứng dụng khác hoặc thiếu quyền).`,
          'info'
        );
      } else {
        pushToast(
          `Đã ${verb} ${res.copiedFiles ?? res.addedCount ?? 0} tệp (${res.addedCount ?? 0} bài audio) vào data/listening/books/${activeBook.slug}/.`,
          'success'
        );
      }
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Không thể import từ ổ đĩa', 'error');
    } finally {
      setUploading(false);
    }
  };

  const handleToggleCompleted = async (book: ListeningBook, trackId: string, nextVal: boolean) => {
    try {
      const updatedTrack = await api.updateTrack(book.id, trackId, { completed: nextVal });
      setBooks((prev) =>
        prev.map((b) =>
          b.id === book.id
            ? { ...b, tracks: b.tracks.map((t) => (t.id === trackId ? updatedTrack : t)) }
            : b
        )
      );
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Không cập nhật được trạng thái', 'error');
    }
  };

  const handleDeleteTrack = async (bookId: string, trackId: string) => {
    try {
      const updated = await api.deleteTrack(bookId, trackId);
      setBooks((prev) => prev.map((b) => (b.id === updated.id ? updated : b)));
      pushToast('Đã xóa bài nghe khỏi thư mục sách.', 'info');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Không xóa được bài nghe', 'error');
    }
  };

  const renderFolderNode = (node: FolderTreeNode, depth = 0): React.ReactNode => {
    const isExpanded = Boolean(expandedFolders[node.relativePath]);
    const isActive = activeFolder === node.relativePath;
    const hasChildren = node.children.length > 0;

    return (
      <div key={node.id}>
        <div
          style={{ paddingLeft: `${8 + depth * 14}px` }}
          className={cn(
            'group flex items-center gap-1 rounded-md py-1.5 pr-1.5 text-xs transition-colors',
            isActive
              ? 'bg-[#EFF6FF] font-semibold text-[#1D4ED8] dark:bg-[#1D4ED8]/15 dark:text-[#93C5FD]'
              : 'text-[#334155] hover:bg-[#F1F5F9] dark:text-[#C9D1D9] dark:hover:bg-[#21262D]'
          )}
        >
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              if (!hasChildren) return;
              setExpandedFolders((prev) => ({ ...prev, [node.relativePath]: !prev[node.relativePath] }));
            }}
            className={cn(
              'flex h-4 w-4 shrink-0 items-center justify-center rounded',
              hasChildren ? 'cursor-pointer hover:bg-black/5 dark:hover:bg-white/10' : 'opacity-0 pointer-events-none'
            )}
            aria-label={isExpanded ? 'Thu gọn' : 'Mở rộng'}
          >
            {isExpanded ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveFolder(node.relativePath);
              if (hasChildren && !isExpanded) {
                setExpandedFolders((prev) => ({ ...prev, [node.relativePath]: true }));
              }
            }}
            className="flex min-w-0 flex-1 items-center gap-1.5 text-left cursor-pointer"
            title={node.relativePath}
          >
            {isActive || isExpanded ? (
              <FolderOpen className="h-3.5 w-3.5 shrink-0 text-[#1D4ED8] dark:text-[#60A5FA]" />
            ) : (
              <Folder className="h-3.5 w-3.5 shrink-0 text-[#64748B] dark:text-[#8B949E]" />
            )}
            <span className="truncate">{node.name}</span>
            <span className="ml-auto shrink-0 font-mono text-[10px] tabular-nums text-[#94A3B8]">
              {node.trackCount}
            </span>
          </button>

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setConfirmDeleteFolder(node);
            }}
            title={`Xóa thư mục "${node.name}"`}
            className="shrink-0 rounded p-1 text-[#94A3B8] opacity-0 transition-opacity group-hover:opacity-100 focus:opacity-100 hover:bg-[#FEF2F2] hover:text-[#DC2626] dark:hover:bg-[#450A0A] cursor-pointer"
          >
            <Trash2 className="h-3 w-3" />
          </button>
        </div>

        {hasChildren && isExpanded && (
          <div className="mt-0.5 space-y-0.5">
            {node.children.map((child) => renderFolderNode(child, depth + 1))}
          </div>
        )}
      </div>
    );
  };

  if (loading) {
    return (
      <div className="mx-auto max-w-6xl p-6">
        <SkeletonRows count={5} />
      </div>
    );
  }

  // Book Detail View
  if (activeBook) {
    const queue: ActiveAudioItem[] = filteredTracks.map((t) => ({
      bookId: activeBook.id,
      bookTitle: activeBook.title,
      coverRelativePath: activeBook.coverRelativePath,
      track: t,
    }));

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
          void (async () => {
            const dropped = await extractDroppedItems(e.dataTransfer);
            if (dropped.files.length > 0) {
              await handleUploadAudioBatch(
                dropped.files,
                activeFolder !== 'ALL' ? activeFolder : '',
                dropped.hasDirectory,
                dropped.hasDirectory
              );
            }
          })();
        }}
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <button
            onClick={() => {
              setSelectedBookId(null);
              setActiveFolder('ALL');
            }}
            className="inline-flex items-center gap-1.5 text-sm font-medium text-[#475569] hover:text-[#0F172A] dark:text-[#94A3B8] dark:hover:text-[#F8FAFC] cursor-pointer"
          >
            <ArrowLeft className="h-4 w-4" />
            Quay lại tủ sách Listening
          </button>

          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={coverInputRef}
              type="file"
              accept=".png,.jpg,.jpeg,.webp"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (file) void handleUploadCover(file);
              }}
            />
            <input
              ref={audioInputRef}
              type="file"
              multiple
              accept=".mp3,.wav,.m4a,.ogg,.flac,.webm,.aac,.txt,.lrc,.srt,.pdf,.docx"
              className="hidden"
              onChange={(e) => {
                const list = Array.from(e.target.files || []);
                e.target.value = '';
                if (list.length > 0) {
                  void handleUploadAudioBatch(
                    list.map((file) => ({ file, relativePath: file.name })),
                    importTargetFolder,
                    false,
                    keepCompanionFiles
                  );
                }
              }}
            />
            <input
              ref={folderInputRef}
              type="file"
              multiple
              {...({ webkitdirectory: '', directory: '' } as React.InputHTMLAttributes<HTMLInputElement>)}
              className="hidden"
              onChange={(e) => {
                const list = Array.from(e.target.files || []);
                e.target.value = '';
                if (list.length > 0) {
                  void handleUploadAudioBatch(
                    list.map((file) => ({
                      file,
                      relativePath: (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name,
                    })),
                    importTargetFolder,
                    true,
                    keepCompanionFiles
                  );
                }
              }}
            />
            <Button variant="outline" size="sm" onClick={() => coverInputRef.current?.click()}>
              <ImagePlus className="h-3.5 w-3.5" />
              Đổi bìa
            </Button>
            <Button variant="outline" size="sm" onClick={() => setNewFolderOpen(true)}>
              <FolderPlus className="h-3.5 w-3.5" />
              Thư mục mới
            </Button>
            <Button variant="outline" size="sm" onClick={() => openImportModal('folder')} disabled={uploading}>
              <FolderUp className="h-3.5 w-3.5" />
              Import thư mục
            </Button>
            <Button variant="primary" size="sm" onClick={() => openImportModal('files')} disabled={uploading}>
              <Upload className="h-3.5 w-3.5" />
              {uploading ? 'Đang nhập...' : 'Import audio'}
            </Button>
          </div>
        </div>

        {/* Book Hero Header */}
        <div
          className={cn(
            'flex flex-col sm:flex-row gap-6 rounded-xl border bg-white p-6 transition-colors dark:bg-[#161B22]',
            dragActive
              ? 'border-[#1D4ED8] ring-2 ring-[#1D4ED8]/20'
              : 'border-[#E2E8F0] dark:border-[#262D38]'
          )}
        >
          <div className="h-44 w-32 shrink-0 overflow-hidden rounded-lg bg-[#F1F5F9] dark:bg-[#21262D]">
            {activeBook.coverRelativePath ? (
              <img
                src={getMediaUrl('listening', activeBook.coverRelativePath)}
                alt={activeBook.title}
                className="h-full w-full object-cover"
                referrerPolicy="no-referrer"
              />
            ) : (
              <div className="flex h-full w-full items-center justify-center text-[#94A3B8]">
                <Headphones className="h-8 w-8" />
              </div>
            )}
          </div>
          <div className="flex-1 min-w-0 flex flex-col justify-between">
            <div>
              <h2 className="font-display text-2xl font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                {activeBook.title}
              </h2>
              <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-[#64748B] dark:text-[#8B949E]">
                {activeBook.author && <span>{activeBook.author}</span>}
                {activeBook.author && <span aria-hidden="true">·</span>}
                <span>{activeBook.level}</span>
                <span aria-hidden="true">·</span>
                <span className="tabular-nums">{activeBook.tracks.length} track audio</span>
                <span aria-hidden="true">·</span>
                <span className="tabular-nums">{activeBook.folders.length} thư mục</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono text-[11px]">data/listening/books/{activeBook.slug}/</span>
              </div>
              {activeBook.description && (
                <p className="mt-3 max-w-2xl text-sm leading-relaxed text-[#475569] dark:text-[#94A3B8]">
                  {activeBook.description}
                </p>
              )}
            </div>
            <div className="mt-4 flex flex-wrap items-center justify-between gap-4">
              <div className="text-xs text-[#64748B] dark:text-[#8B949E]">
                Kéo thả tệp hoặc cả thư mục vào đây để chép giữ nguyên cây vào thư mục đang chọn.
              </div>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setConfirmDeleteBook(activeBook)}
                className="text-[#DC2626] hover:bg-[#FEF2F2] hover:text-[#B91C1C] dark:text-[#F87171] dark:hover:bg-[#450A0A]"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Xóa sách
              </Button>
            </div>
          </div>
        </div>

        {/* Folder Tree Sidebar + Tracks Table */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Folder Tree */}
          <aside className="lg:col-span-4 xl:col-span-3 rounded-xl border border-[#E2E8F0] bg-white p-3 space-y-2 dark:border-[#262D38] dark:bg-[#161B22]">
            <div className="flex items-center justify-between px-1.5 pb-1 border-b border-[#E2E8F0] dark:border-[#21262D]">
              <span className="text-xs font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                Cây thư mục
              </span>
              <button
                type="button"
                onClick={() => setNewFolderOpen(true)}
                title={activeFolder !== 'ALL' ? `Thêm thư mục con trong "${activeFolder}"` : 'Thêm thư mục mới'}
                className="rounded p-1 text-[#64748B] hover:bg-[#F1F5F9] hover:text-[#1D4ED8] dark:hover:bg-[#21262D] dark:hover:text-[#60A5FA] cursor-pointer"
              >
                <FolderPlus className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="max-h-[60vh] overflow-y-auto space-y-0.5 pr-0.5">
              <button
                type="button"
                onClick={() => setActiveFolder('ALL')}
                className={cn(
                  'flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs transition-colors cursor-pointer',
                  activeFolder === 'ALL'
                    ? 'bg-[#EFF6FF] font-semibold text-[#1D4ED8] dark:bg-[#1D4ED8]/15 dark:text-[#93C5FD]'
                    : 'text-[#334155] hover:bg-[#F1F5F9] dark:text-[#C9D1D9] dark:hover:bg-[#21262D]'
                )}
              >
                <Headphones className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">Tất cả bài nghe</span>
                <span className="ml-auto font-mono text-[10px] tabular-nums text-[#94A3B8]">
                  {activeBook.tracks.length}
                </span>
              </button>

              {folderTree.length === 0 ? (
                <div className="px-2.5 py-4 text-[11px] leading-relaxed text-[#94A3B8]">
                  Chưa có thư mục con. Dùng <strong>Import thư mục</strong> để chép nguyên cây thư mục từ máy tính.
                </div>
              ) : (
                folderTree.map((node) => renderFolderNode(node, 0))
              )}
            </div>
          </aside>

          {/* Right Track List Panel */}
          <div className="lg:col-span-8 xl:col-span-9 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2 min-w-0 text-xs text-[#64748B] dark:text-[#8B949E]">
                <span className="font-medium text-[#0F172A] dark:text-[#F8FAFC] truncate">
                  {activeFolder === 'ALL' ? 'Tất cả bài nghe' : activeFolder}
                </span>
                <span className="tabular-nums shrink-0">({filteredTracks.length} track)</span>
              </div>
              <div className="relative w-full sm:w-64">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#94A3B8]" />
                <Input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Tìm tên track hoặc thư mục..."
                  className="h-8 pl-8 text-xs"
                />
              </div>
            </div>

            {filteredTracks.length === 0 ? (
              <EmptyState
                icon={<Headphones className="h-5 w-5" />}
                title="Chưa có tệp audio nào trong thư mục này"
                description="Chọn Import thư mục (giữ nguyên cây) hoặc Import audio để Copy / Cut tệp vào thư mục này."
                action={
                  <div className="flex flex-wrap justify-center gap-2">
                    <Button variant="outline" size="sm" onClick={() => openImportModal('folder')}>
                      <FolderUp className="h-3.5 w-3.5" />
                      Import thư mục
                    </Button>
                    <Button variant="primary" size="sm" onClick={() => openImportModal('files')}>
                      <Upload className="h-3.5 w-3.5" />
                      Import nhiều audio
                    </Button>
                  </div>
                }
              />
            ) : (
              <div className="overflow-x-auto rounded-xl border border-[#E2E8F0] bg-white dark:border-[#262D38] dark:bg-[#161B22]">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-xs font-medium text-[#64748B] dark:border-[#21262D] dark:bg-[#11161D] dark:text-[#8B949E]">
                    <tr>
                      <th className="px-4 py-2.5 w-10"></th>
                      <th className="px-4 py-2.5">Bài nghe</th>
                      <th className="px-4 py-2.5 hidden sm:table-cell">Đường dẫn</th>
                      <th className="px-4 py-2.5 text-right">Tiến độ</th>
                      <th className="px-4 py-2.5 text-right hidden md:table-cell">Dung lượng</th>
                      <th className="px-4 py-2.5 text-right w-28">Thao tác</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E8F0] dark:divide-[#21262D]">
                    {filteredTracks.map((track) => {
                      const isCurrent = currentAudio?.track.id === track.id;
                      return (
                        <tr
                          key={track.id}
                          className={cn(
                            'transition-colors hover:bg-[#F8FAFC] dark:hover:bg-[#1C2128]',
                            isCurrent && 'bg-[#EFF6FF]/60 dark:bg-[#1D4ED8]/10'
                          )}
                        >
                          <td className="px-4 py-3">
                            <button
                              onClick={() => void handleToggleCompleted(activeBook, track.id, !track.completed)}
                              title={track.completed ? 'Đã hoàn thành' : 'Đánh dấu đã nghe'}
                              className={cn(
                                'cursor-pointer',
                                track.completed ? 'text-[#15803D] dark:text-[#4ADE80]' : 'text-[#CBD5E1] hover:text-[#64748B] dark:text-[#484F58]'
                              )}
                            >
                              {track.completed ? <CheckCircle2 className="h-4 w-4" /> : <Circle className="h-4 w-4" />}
                            </button>
                          </td>
                          <td className="px-4 py-3">
                            <button
                              onClick={() =>
                                playTrack(
                                  {
                                    bookId: activeBook.id,
                                    bookTitle: activeBook.title,
                                    coverRelativePath: activeBook.coverRelativePath,
                                    track,
                                  },
                                  queue
                                )
                              }
                              className="text-left cursor-pointer group"
                            >
                              <div
                                className={cn(
                                  'font-medium group-hover:text-[#1D4ED8] dark:group-hover:text-[#60A5FA]',
                                  isCurrent ? 'text-[#1D4ED8] dark:text-[#93C5FD]' : 'text-[#0F172A] dark:text-[#F8FAFC]'
                                )}
                              >
                                {track.title}
                              </div>
                              <div className="font-mono text-[11px] text-[#64748B] dark:text-[#8B949E]">
                                {track.fileName}
                              </div>
                            </button>
                          </td>
                          <td className="px-4 py-3 hidden sm:table-cell text-xs text-[#64748B] dark:text-[#8B949E]">
                            {track.folderPath || 'Gốc'}
                          </td>
                          <td className="px-4 py-3 text-right font-mono text-xs tabular-nums text-[#475569] dark:text-[#94A3B8]">
                            {track.lastPosition > 0 ? formatDuration(track.lastPosition) : '00:00'}
                            {track.duration > 0 ? ` / ${formatDuration(track.duration)}` : ''}
                          </td>
                          <td className="px-4 py-3 text-right hidden md:table-cell font-mono text-xs tabular-nums text-[#64748B] dark:text-[#8B949E]">
                            {formatBytes(track.sizeBytes)}
                          </td>
                          <td className="px-4 py-3 text-right">
                            <div className="inline-flex items-center gap-1">
                              <Button
                                variant={isCurrent ? 'primary' : 'secondary'}
                                size="sm"
                                onClick={() =>
                                  playTrack(
                                    {
                                      bookId: activeBook.id,
                                      bookTitle: activeBook.title,
                                      coverRelativePath: activeBook.coverRelativePath,
                                      track,
                                    },
                                    queue
                                  )
                                }
                              >
                                <Play className="h-3 w-3" />
                                Nghe
                              </Button>
                              <button
                                onClick={() => void handleDeleteTrack(activeBook.id, track.id)}
                                title="Xóa bài nghe"
                                className="rounded p-1.5 text-[#94A3B8] hover:bg-[#FEF2F2] hover:text-[#DC2626] dark:hover:bg-[#450A0A] cursor-pointer"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>

        {/* Import Folder / Multi-file Modal (Copy or Cut) */}
        <Modal
          open={importOpen}
          onClose={() => !uploading && setImportOpen(false)}
          title={importKind === 'folder' ? 'Import nguyên cây thư mục' : 'Import nhiều tệp audio'}
          description={`Toàn bộ tệp sẽ được đưa vào thư mục cục bộ data/listening/books/${activeBook.slug}/ (không chỉ lưu đường dẫn).`}
          maxWidth="max-w-lg"
        >
          <div className="space-y-4">
            {/* Kind switcher */}
            <div className="grid grid-cols-2 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-1 dark:border-[#262D38] dark:bg-[#0D1117]">
              <button
                type="button"
                disabled={uploading}
                onClick={() => setImportKind('folder')}
                className={cn(
                  'flex items-center justify-center gap-2 rounded-md py-2 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap',
                  importKind === 'folder'
                    ? 'bg-white text-[#1D4ED8] shadow-xs dark:bg-[#161B22] dark:text-[#60A5FA]'
                    : 'text-[#64748B] hover:text-[#0F172A] dark:text-[#8B949E]'
                )}
              >
                <FolderUp className="h-3.5 w-3.5" />
                Cả thư mục (giữ cây)
              </button>
              <button
                type="button"
                disabled={uploading}
                onClick={() => setImportKind('files')}
                className={cn(
                  'flex items-center justify-center gap-2 rounded-md py-2 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap',
                  importKind === 'files'
                    ? 'bg-white text-[#1D4ED8] shadow-xs dark:bg-[#161B22] dark:text-[#60A5FA]'
                    : 'text-[#64748B] hover:text-[#0F172A] dark:text-[#8B949E]'
                )}
              >
                <Upload className="h-3.5 w-3.5" />
                Nhiều tệp audio
              </button>
            </div>

            {/* Copy vs Cut selection */}
            <div className="space-y-2">
              <div className="text-xs font-medium text-[#334155] dark:text-[#C9D1D9]">
                Cách đưa tệp vào ứng dụng
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <button
                  type="button"
                  disabled={uploading}
                  onClick={() => setImportMode('copy')}
                  className={cn(
                    'flex items-start gap-2.5 rounded-lg border p-3 text-left transition-colors cursor-pointer',
                    importMode === 'copy'
                      ? 'border-[#1D4ED8] bg-[#EFF6FF]/60 dark:border-[#60A5FA] dark:bg-[#1D4ED8]/10'
                      : 'border-[#E2E8F0] hover:bg-[#F8FAFC] dark:border-[#30363D] dark:hover:bg-[#1C2128]'
                  )}
                >
                  <Copy className="mt-0.5 h-4 w-4 shrink-0 text-[#1D4ED8] dark:text-[#60A5FA]" />
                  <div>
                    <div className="text-xs font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                      Copy (Sao chép)
                    </div>
                    <div className="mt-0.5 text-[11px] leading-snug text-[#64748B] dark:text-[#8B949E]">
                      Giữ nguyên tệp gốc bên ngoài, tạo bản sao trong thư mục <code className="font-mono">data/</code>.
                    </div>
                  </div>
                </button>

                <button
                  type="button"
                  disabled={uploading || !isDesktop}
                  onClick={() => isDesktop && setImportMode('move')}
                  className={cn(
                    'flex items-start gap-2.5 rounded-lg border p-3 text-left transition-colors',
                    !isDesktop
                      ? 'cursor-not-allowed opacity-60 border-[#E2E8F0] bg-[#F8FAFC] dark:border-[#262D38] dark:bg-[#0D1117]'
                      : importMode === 'move'
                        ? 'cursor-pointer border-[#DC2626] bg-[#FEF2F2]/70 dark:border-[#F87171] dark:bg-[#450A0A]/30'
                        : 'cursor-pointer border-[#E2E8F0] hover:bg-[#F8FAFC] dark:border-[#30363D] dark:hover:bg-[#1C2128]'
                  )}
                >
                  <Scissors className="mt-0.5 h-4 w-4 shrink-0 text-[#DC2626] dark:text-[#F87171]" />
                  <div>
                    <div className="text-xs font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                      Cut (Di chuyển)
                    </div>
                    <div className="mt-0.5 text-[11px] leading-snug text-[#64748B] dark:text-[#8B949E]">
                      {isDesktop
                        ? 'Chuyển hẳn toàn bộ tệp vào data/ và xóa thư mục gốc (kể cả desktop.ini/Thumbs.db).'
                        : 'Chỉ khả dụng trên bản Desktop (.exe). Trình duyệt web không có quyền xóa tệp gốc trên máy.'}
                    </div>
                  </div>
                </button>
              </div>
              {!isDesktop && (
                <p className="text-[11px] text-[#B45309] dark:text-[#FBBF24]">
                  Lưu ý: Bạn đang mở bản web nên chỉ hỗ trợ Copy. Muốn Cut và xóa hẳn thư mục gốc, hãy dùng bản ứng dụng Windows (.exe).
                </p>
              )}
            </div>

            {/* Destination folder */}
            <div>
              <label className="mb-1.5 block text-xs font-medium text-[#334155] dark:text-[#C9D1D9]">
                Thư mục đích trong sách
              </label>
              <select
                value={importTargetFolder}
                disabled={uploading}
                onChange={(e) => setImportTargetFolder(e.target.value)}
                className="h-9 w-full rounded-lg border border-[#CBD5E1] bg-white px-3 text-xs text-[#0F172A] focus:border-[#1D4ED8] focus:outline-none dark:border-[#30363D] dark:bg-[#0D1117] dark:text-[#E6EDF3]"
              >
                <option value="">(Thư mục gốc của sách)</option>
                {activeBook.folders.map((f) => (
                  <option key={f.id} value={f.relativePath}>
                    {f.relativePath}
                  </option>
                ))}
              </select>
            </div>

            {!isDesktop && (
              <label className="flex items-center gap-2 text-xs text-[#475569] dark:text-[#94A3B8] cursor-pointer">
                <input
                  type="checkbox"
                  checked={keepCompanionFiles}
                  disabled={uploading}
                  onChange={(e) => setKeepCompanionFiles(e.target.checked)}
                  className="accent-[#1D4ED8]"
                />
                <span>Giữ cả tệp đi kèm (.txt, .lrc, .srt, .pdf, .docx, hình ảnh...) trong cùng thư mục</span>
              </label>
            )}

            {uploadProgress && (
              <div className="space-y-1.5 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-3 dark:border-[#262D38] dark:bg-[#0D1117]">
                <div className="flex items-center justify-between text-xs text-[#475569] dark:text-[#C9D1D9] tabular-nums">
                  <span>Đang tải theo lô (tự động chia nhỏ 20 tệp/lượt)...</span>
                  <span>
                    {uploadProgress.done}/{uploadProgress.total}
                  </span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#E2E8F0] dark:bg-[#30363D]">
                  <div
                    className="h-full bg-[#1D4ED8] transition-all dark:bg-[#60A5FA]"
                    style={{ width: `${Math.round((uploadProgress.done / Math.max(1, uploadProgress.total)) * 100)}%` }}
                  />
                </div>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <Button variant="ghost" disabled={uploading} onClick={() => setImportOpen(false)}>
                Hủy
              </Button>
              <Button
                variant={importMode === 'move' && isDesktop ? 'danger' : 'primary'}
                disabled={uploading}
                onClick={() => void handleTriggerNativeImport()}
              >
                {uploading ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : importKind === 'folder' ? (
                  <FolderUp className="h-4 w-4" />
                ) : (
                  <Upload className="h-4 w-4" />
                )}
                {uploading
                  ? 'Đang xử lý...'
                  : importKind === 'folder'
                    ? `Chọn thư mục để ${importMode === 'move' && isDesktop ? 'Cut' : 'Copy'}`
                    : `Chọn tệp để ${importMode === 'move' && isDesktop ? 'Cut' : 'Copy'}`}
              </Button>
            </div>
          </div>
        </Modal>

        <Modal open={newFolderOpen} onClose={() => setNewFolderOpen(false)} title="Tạo thư mục bài học" maxWidth="max-w-sm">
          <form onSubmit={handleCreateFolder} className="space-y-4">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-[#334155] dark:text-[#C9D1D9]">
                {activeFolder !== 'ALL'
                  ? `Tên thư mục con (bên trong "${activeFolder}")`
                  : 'Tên thư mục (ví dụ: Test 03, Unit 02)'}
              </label>
              <Input
                value={folderName}
                onChange={(e) => setFolderName(e.target.value)}
                placeholder="Test 03"
                autoFocus
                required
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setNewFolderOpen(false)}>
                Hủy
              </Button>
              <Button type="submit" variant="primary">
                Tạo thư mục
              </Button>
            </div>
          </form>
        </Modal>

        <ConfirmDialog
          open={Boolean(confirmDeleteFolder)}
          title="Xóa thư mục bài học?"
          message={`Thư mục "${confirmDeleteFolder?.relativePath}" cùng ${confirmDeleteFolder?.subfolderCount ?? 0} thư mục con và ${confirmDeleteFolder?.trackCount ?? 0} bài nghe bên trong sẽ bị xóa khỏi ổ đĩa.`}
          confirmLabel="Xóa thư mục"
          danger
          onConfirm={() => void handleDeleteFolder()}
          onCancel={() => setConfirmDeleteFolder(null)}
        />

        <ConfirmDialog
          open={Boolean(confirmDeleteBook)}
          title="Xóa sách Listening?"
          message={`Toàn bộ thư mục "${confirmDeleteBook?.title}" và các tệp audio bên trong sẽ bị xóa khỏi ổ đĩa.`}
          confirmLabel="Xóa vĩnh viễn"
          danger
          onConfirm={() => void handleDeleteBook()}
          onCancel={() => setConfirmDeleteBook(null)}
        />
      </div>
    );
  }

  // Bookshelf Grid View
  return (
    <div className="mx-auto max-w-6xl p-6 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="relative w-full sm:w-80">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#94A3B8]" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Tìm tên sách, tác giả hoặc bài nghe..."
            className="pl-9"
          />
        </div>
        <Button variant="primary" onClick={() => setNewBookOpen(true)}>
          <Plus className="h-4 w-4" />
          Tạo sách mới
        </Button>
      </div>

      {filteredBooks.length === 0 ? (
        <EmptyState
          icon={<Headphones className="h-5 w-5" />}
          title="Chưa có sách Listening nào"
          description="Tạo sách mới như Cambridge IELTS 18 hoặc English File rồi import tệp audio offline."
          action={
            <Button variant="primary" onClick={() => setNewBookOpen(true)}>
              <Plus className="h-4 w-4" />
              Tạo sách đầu tiên
            </Button>
          }
        />
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
          {filteredBooks.map((book) => {
            const done = book.tracks.filter((t) => t.completed).length;
            const total = book.tracks.length;
            const pct = total > 0 ? Math.round((done / total) * 100) : 0;
            return (
              <div
                key={book.id}
                onClick={() => setSelectedBookId(book.id)}
                className="group flex flex-col overflow-hidden rounded-xl border border-[#E2E8F0] bg-white transition-colors hover:border-[#94A3B8] dark:border-[#262D38] dark:bg-[#161B22] dark:hover:border-[#484F58] cursor-pointer"
              >
                <div className="relative aspect-[4/3] w-full overflow-hidden bg-[#F1F5F9] dark:bg-[#21262D]">
                  {book.coverRelativePath ? (
                    <img
                      src={getMediaUrl('listening', book.coverRelativePath)}
                      alt={book.title}
                      className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                      referrerPolicy="no-referrer"
                    />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center text-[#94A3B8]">
                      <Headphones className="h-10 w-10" />
                    </div>
                  )}
                </div>
                <div className="flex flex-1 flex-col justify-between p-5">
                  <div>
                    <h3 className="font-display text-base font-semibold text-[#0F172A] group-hover:text-[#1D4ED8] dark:text-[#F8FAFC] dark:group-hover:text-[#60A5FA]">
                      {book.title}
                    </h3>
                    <div className="mt-1 flex items-center gap-2 text-xs text-[#64748B] dark:text-[#8B949E]">
                      <span>{book.level}</span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">{total} bài nghe</span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">{book.folders.length} thư mục</span>
                    </div>
                    {book.description && (
                      <p className="mt-2 line-clamp-2 text-xs leading-relaxed text-[#64748B] dark:text-[#8B949E]">
                        {book.description}
                      </p>
                    )}
                  </div>
                  <div className="mt-4 space-y-1.5">
                    <div className="flex items-center justify-between text-xs text-[#64748B] dark:text-[#8B949E] tabular-nums">
                      <span>Tiến độ nghe</span>
                      <span>
                        {done}/{total} ({pct}%)
                      </span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#E2E8F0] dark:bg-[#30363D]">
                      <div className="h-full bg-[#1D4ED8] dark:bg-[#60A5FA]" style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <Modal open={newBookOpen} onClose={() => setNewBookOpen(false)} title="Tạo sách Listening mới">
        <form onSubmit={handleCreateBook} className="space-y-4">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-[#334155] dark:text-[#C9D1D9]">Tên sách</label>
            <Input
              value={bookForm.title}
              onChange={(e) => setBookForm((s) => ({ ...s, title: e.target.value }))}
              placeholder="Ví dụ: Cambridge IELTS 19"
              required
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-[#334155] dark:text-[#C9D1D9]">Tác giả / NXB</label>
              <Input
                value={bookForm.author}
                onChange={(e) => setBookForm((s) => ({ ...s, author: e.target.value }))}
                placeholder="Cambridge University Press"
              />
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-medium text-[#334155] dark:text-[#C9D1D9]">Trình độ</label>
              <Input
                value={bookForm.level}
                onChange={(e) => setBookForm((s) => ({ ...s, level: e.target.value }))}
                placeholder="B2 / Band 6.0-8.0"
              />
            </div>
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-medium text-[#334155] dark:text-[#C9D1D9]">Mô tả ngắn</label>
            <Textarea
              rows={3}
              value={bookForm.description}
              onChange={(e) => setBookForm((s) => ({ ...s, description: e.target.value }))}
              placeholder="Ghi chú nội dung giáo trình..."
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="ghost" onClick={() => setNewBookOpen(false)}>
              Hủy
            </Button>
            <Button type="submit" variant="primary">
              Tạo sách
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
