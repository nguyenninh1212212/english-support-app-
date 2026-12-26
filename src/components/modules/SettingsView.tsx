import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Archive,
  CheckCircle2,
  Download,
  FolderCheck,
  FolderOpen,
  HardDrive,
  Loader2,
  RotateCcw,
  ShieldCheck,
  Trash2,
  Upload,
  WifiOff,
} from 'lucide-react';
import { api } from '../../lib/api';
import { cn, formatBytes, formatDateTime } from '../../lib/utils';
import { useStudioStore } from '../../store/useStudioStore';
import type {
  AIProviderConfig,
  AppSettings,
  BackupEntry,
  BackupValidationReport,
  ProvidersFile,
  StorageStats,
} from '../../types/app';
import { Button, ConfirmDialog, Input, Modal, Textarea } from '../ui/primitives';

type SettingsTab = 'storage' | 'backup' | 'ai' | 'preferences';

export function SettingsView({ onStorageChanged }: { onStorageChanged: () => void }) {
  const [tab, setTab] = useState<SettingsTab>('storage');
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [stats, setStats] = useState<StorageStats | null>(null);
  const [backups, setBackups] = useState<BackupEntry[]>([]);
  const [providers, setProviders] = useState<ProvidersFile | null>(null);
  const [editingProvId, setEditingProvId] = useState<string>('prov_gemini');
  const [testingId, setTestingId] = useState<string | null>(null);
  const [creatingBackup, setCreatingBackup] = useState(false);

  const [uploadReport, setUploadReport] = useState<{ file: File; report: BackupValidationReport } | null>(null);
  const [confirmClearCache, setConfirmClearCache] = useState(false);
  const [confirmRestoreName, setConfirmRestoreName] = useState<string | null>(null);
  const [existingFolderModalOpen, setExistingFolderModalOpen] = useState(false);
  const [existingFolderInput, setExistingFolderInput] = useState('');
  const [pendingDataDir, setPendingDataDir] = useState<{
    path: string;
    autoResolvedDataSubdir?: boolean;
    detectedModules?: string[];
  } | null>(null);

  const backupUploadRef = useRef<HTMLInputElement>(null);

  const theme = useStudioStore((s) => s.theme);
  const setTheme = useStudioStore((s) => s.setTheme);
  const setSkipSeconds = useStudioStore((s) => s.setSkipSeconds);
  const pushToast = useStudioStore((s) => s.pushToast);

  const loadAll = useCallback(async () => {
    try {
      const [st, ss, bk, pv] = await Promise.all([
        api.getSettings(),
        api.getStorageStats(),
        api.getBackups(),
        api.getProviders(),
      ]);
      setSettings(st);
      setStats(ss);
      setBackups(bk);
      setProviders(pv);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Lỗi tải cấu hình', 'error');
    }
  }, [pushToast]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleOpenDataFolder = async () => {
    if (window.electronAPI?.isElectron) {
      await window.electronAPI.openDataFolder();
    } else {
      pushToast(`Đường dẫn dữ liệu cục bộ hiện tại: ${stats?.dataDir}`, 'info');
    }
  };

  const handleSelectCustomFolder = async () => {
    if (!window.electronAPI?.isElectron) {
      pushToast('Chọn thư mục data tùy chỉnh bằng hộp thoại hệ điều hành khả dụng trong bản Desktop Electron.', 'info');
      return;
    }
    const chosen = await window.electronAPI.selectDataFolder();
    if (chosen) {
      await api.saveSettings({ customDataDirectory: chosen });
      setPendingDataDir({ path: chosen });
      pushToast(`Đã chọn thư mục dữ liệu: ${chosen}. Khởi động lại ứng dụng để áp dụng.`, 'success');
    }
  };

  const handleUseExistingFolder = async () => {
    if (!window.electronAPI?.isElectron) {
      setExistingFolderInput(settings?.customDataDirectory || stats?.dataDir || '');
      setExistingFolderModalOpen(true);
      return;
    }
    try {
      const res = await window.electronAPI.useExistingDataFolder();
      if (res.canceled || !res.path) return;
      await api.saveSettings({ customDataDirectory: res.path });
      setSettings((prev) => (prev ? { ...prev, customDataDirectory: res.path! } : prev));
      setPendingDataDir({
        path: res.path,
        autoResolvedDataSubdir: res.autoResolvedDataSubdir,
        detectedModules: res.detectedModules,
      });
      const modCount = res.detectedModules?.length ?? 0;
      pushToast(
        modCount > 0
          ? `Đã kết nối thư mục có sẵn (${modCount} mục dữ liệu). Bấm "Khởi động lại ngay" để mở.`
          : 'Đã lưu đường dẫn thư mục có sẵn. Khởi động lại ứng dụng để áp dụng.',
        'success'
      );
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Không thể chọn thư mục có sẵn', 'error');
    }
  };

  const handleSaveExistingFolderWeb = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = existingFolderInput.trim();
    if (!cleaned) return;
    try {
      const next = await api.saveSettings({ customDataDirectory: cleaned });
      setSettings(next);
      setPendingDataDir({ path: cleaned });
      setExistingFolderModalOpen(false);
      pushToast(`Đã lưu đường dẫn thư mục có sẵn: ${cleaned}.`, 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Không lưu được đường dẫn thư mục', 'error');
    }
  };

  const handleClearCache = async () => {
    try {
      const res = await api.clearCache();
      setConfirmClearCache(false);
      await loadAll();
      onStorageChanged();
      pushToast(`Đã dọn dẹp cache (${formatBytes(res.freedBytes)}). Dữ liệu học tập được giữ nguyên.`, 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Lỗi dọn cache', 'error');
    }
  };

  const handleCreateBackup = async () => {
    setCreatingBackup(true);
    try {
      const entry = await api.createBackup();
      setBackups((prev) => [entry, ...prev]);
      await loadAll();
      onStorageChanged();
      pushToast(`Đã tạo bản sao lưu ${entry.fileName} (${entry.fileCount} tệp).`, 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Lỗi tạo bản sao lưu', 'error');
    } finally {
      setCreatingBackup(false);
    }
  };

  const handleRestoreExisting = async () => {
    if (!confirmRestoreName) return;
    try {
      const res = await api.restoreBackup(confirmRestoreName);
      setConfirmRestoreName(null);
      await loadAll();
      onStorageChanged();
      pushToast(`Đã phục hồi ${res.restoredFiles} tệp từ ${confirmRestoreName}.`, 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Lỗi phục hồi bản sao lưu', 'error');
    }
  };

  const handleValidateBackupFile = async (file: File) => {
    try {
      const report = await api.validateBackupUpload(file);
      setUploadReport({ file, report });
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Không kiểm tra được tệp ZIP', 'error');
    }
  };

  const handleConfirmRestoreUpload = async () => {
    if (!uploadReport?.report.valid) return;
    try {
      const res = await api.restoreBackupUpload(uploadReport.file);
      setUploadReport(null);
      await loadAll();
      onStorageChanged();
      pushToast(`Đã phục hồi ${res.restoredFiles} tệp thành công.`, 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Lỗi phục hồi từ tệp ZIP', 'error');
    }
  };

  const activeProvider: AIProviderConfig | undefined = providers?.providers.find((p) => p.id === editingProvId);

  const handleUpdateProviderField = (patch: Partial<AIProviderConfig>) => {
    if (!providers || !activeProvider) return;
    setProviders({
      ...providers,
      providers: providers.providers.map((p) => (p.id === activeProvider.id ? { ...p, ...patch } : p)),
    });
  };

  const handleSaveProviders = async () => {
    if (!providers) return;
    try {
      const saved = await api.saveProviders(providers);
      setProviders(saved);
      pushToast('Đã lưu cấu hình nhà cung cấp AI vào data/config/providers.json.', 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Không lưu được cấu hình AI', 'error');
    }
  };

  const handleTestProvider = async (id: string) => {
    if (!providers) return;
    await api.saveProviders(providers).catch(() => {});
    setTestingId(id);
    try {
      const res = await api.testProvider(id);
      pushToast(res.ok ? `${res.message} (${res.latencyMs}ms)` : res.message, res.ok ? 'success' : 'error');
      await loadAll();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Kiểm tra kết nối thất bại', 'error');
    } finally {
      setTestingId(null);
    }
  };

  const handleSaveSettingsPatch = async (patch: Partial<AppSettings>) => {
    if (!settings) return;
    const updated = await api.saveSettings(patch);
    setSettings(updated);
    if (patch.audioSkipSeconds) setSkipSeconds(patch.audioSkipSeconds);
    pushToast('Đã lưu cài đặt.', 'success');
  };

  const tabs: Array<{ id: SettingsTab; label: string }> = [
    { id: 'storage', label: 'Lưu trữ & Dữ liệu' },
    { id: 'backup', label: 'Sao lưu & Phục hồi' },
    { id: 'ai', label: 'Nhà cung cấp AI' },
    { id: 'preferences', label: 'Giao diện & Học tập' },
  ];

  return (
    <div className="mx-auto max-w-5xl p-6 space-y-6">
      <div className="flex flex-wrap items-center gap-1 rounded-lg bg-[#E2E8F0]/60 p-1 w-fit dark:bg-[#161B22]">
        {tabs.map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            className={cn(
              'rounded-md px-3.5 py-1.5 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap',
              tab === t.id
                ? 'bg-white text-[#0F172A] shadow-xs dark:bg-[#21262D] dark:text-[#F8FAFC]'
                : 'text-[#475569] dark:text-[#8B949E]'
            )}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* TAB 1: Storage */}
      {tab === 'storage' && stats && (
        <div className="space-y-6">
          <div className="rounded-xl border border-[#E2E8F0] bg-white p-6 space-y-4 dark:border-[#262D38] dark:bg-[#161B22]">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <div className="flex items-center gap-2 text-sm font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                  <HardDrive className="h-4 w-4 text-[#1D4ED8] dark:text-[#60A5FA]" />
                  Thư mục dữ liệu Local-First
                </div>
                <div className="mt-1.5 font-mono text-xs text-[#475569] dark:text-[#94A3B8] break-all">
                  {stats.dataDir}
                </div>
                <div className="mt-1 text-xs text-[#64748B] dark:text-[#8B949E]">
                  Chế độ:{' '}
                  <strong>
                    {stats.mode === 'portable'
                      ? 'Portable (cùng cấp ứng dụng)'
                      : stats.mode === 'custom'
                        ? 'Tùy chỉnh (thư mục riêng)'
                        : stats.mode === 'userData'
                          ? 'Cục bộ (AppData)'
                          : stats.mode}
                  </strong>{' '}
                  · {stats.totalFiles} tệp · Tổng {formatBytes(stats.totalBytes)}
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" size="sm" onClick={() => void handleOpenDataFolder()}>
                  <FolderOpen className="h-3.5 w-3.5" />
                  Open Data Folder
                </Button>
                <Button variant="primary" size="sm" onClick={() => void handleUseExistingFolder()}>
                  <FolderCheck className="h-3.5 w-3.5" />
                  Chọn thư mục có sẵn
                </Button>
                <Button variant="outline" size="sm" onClick={() => void handleSelectCustomFolder()}>
                  Đổi vị trí data/
                </Button>
                <Button variant="secondary" size="sm" onClick={() => setConfirmClearCache(true)}>
                  <Trash2 className="h-3.5 w-3.5" />
                  Clear Cache ({formatBytes(stats.cacheBytes)})
                </Button>
              </div>
            </div>

            {pendingDataDir && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#93C5FD] bg-[#EFF6FF] p-3.5 text-xs text-[#1E3A8A] dark:border-[#3B82F6]/50 dark:bg-[#1D4ED8]/15 dark:text-[#BFDBFE]">
                <div className="space-y-0.5 min-w-0">
                  <div className="font-semibold">
                    Đã chọn thư mục dữ liệu mới — cần khởi động lại để áp dụng
                  </div>
                  <div className="font-mono text-[11px] break-all">{pendingDataDir.path}</div>
                  {pendingDataDir.detectedModules && (
                    <div className="text-[11px] opacity-90">
                      {pendingDataDir.detectedModules.length > 0
                        ? `Phát hiện dữ liệu có sẵn: ${pendingDataDir.detectedModules.join(' · ')}${
                            pendingDataDir.autoResolvedDataSubdir ? ' (đã tự trỏ vào thư mục con data/)' : ''
                          }`
                        : 'Chưa thấy thư mục con dữ liệu cũ; khi khởi động lại app sẽ tự khởi tạo cấu trúc tại đây.'}
                    </div>
                  )}
                </div>
                {window.electronAPI?.isElectron && (
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={() => void window.electronAPI?.relaunchApp()}
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    Khởi động lại ngay
                  </Button>
                )}
              </div>
            )}
          </div>

          <Modal
            open={existingFolderModalOpen}
            onClose={() => setExistingFolderModalOpen(false)}
            title="Chọn thư mục dữ liệu có sẵn"
            description="Trong bản web, bạn có thể nhập trực tiếp đường dẫn thư mục data cũ. Trên bản Windows (.exe), nút này sẽ mở hộp thoại chọn thư mục trực tiếp trên máy."
            maxWidth="max-w-md"
          >
            <form onSubmit={(e) => void handleSaveExistingFolderWeb(e)} className="space-y-4">
              <div>
                <label className="mb-1.5 block text-xs font-medium text-[#334155] dark:text-[#C9D1D9]">
                  Đường dẫn thư mục dữ liệu có sẵn
                </label>
                <Input
                  value={existingFolderInput}
                  onChange={(e) => setExistingFolderInput(e.target.value)}
                  placeholder="Ví dụ: D:\\AI-Learning-Data"
                  className="font-mono text-xs"
                  autoFocus
                  required
                />
              </div>
              <div className="flex justify-end gap-2">
                <Button variant="ghost" onClick={() => setExistingFolderModalOpen(false)}>
                  Hủy
                </Button>
                <Button type="submit" variant="primary">
                  Lưu đường dẫn
                </Button>
              </div>
            </form>
          </Modal>

          <div className="overflow-hidden rounded-xl border border-[#E2E8F0] bg-white dark:border-[#262D38] dark:bg-[#161B22]">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-xs font-medium text-[#64748B] dark:border-[#21262D] dark:bg-[#11161D] dark:text-[#8B949E]">
                <tr>
                  <th className="px-4 py-2.5">Nhóm dữ liệu</th>
                  <th className="px-4 py-2.5 font-mono">Thư mục</th>
                  <th className="px-4 py-2.5 text-right">Số tệp</th>
                  <th className="px-4 py-2.5 text-right">Dung lượng</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0] dark:divide-[#21262D]">
                {stats.categories.map((cat) => (
                  <tr key={cat.key}>
                    <td className="px-4 py-2.5 font-medium text-[#0F172A] dark:text-[#F8FAFC]">{cat.label}</td>
                    <td className="px-4 py-2.5 font-mono text-xs text-[#64748B] dark:text-[#8B949E]">data/{cat.key}/</td>
                    <td className="px-4 py-2.5 text-right font-mono text-xs tabular-nums">{cat.fileCount}</td>
                    <td className="px-4 py-2.5 text-right font-mono text-xs tabular-nums">{formatBytes(cat.bytes)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 2: Backup & Restore */}
      {tab === 'backup' && (
        <div className="space-y-6">
          <input
            ref={backupUploadRef}
            type="file"
            accept=".zip"
            className="hidden"
            onChange={(e) => e.target.files?.[0] && void handleValidateBackupFile(e.target.files[0])}
          />
          <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-[#E2E8F0] bg-white p-6 dark:border-[#262D38] dark:bg-[#161B22]">
            <div>
              <h3 className="font-display text-base font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                Sao lưu & Phục hồi ZIP
              </h3>
              <p className="mt-1 text-xs text-[#64748B] dark:text-[#8B949E]">
                Đóng gói toàn bộ dữ liệu học tập (không bao gồm cache và khóa mã hóa máy) thành file ZIP có kiểm tra tính hợp lệ.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <Button variant="outline" size="sm" onClick={() => backupUploadRef.current?.click()}>
                <Upload className="h-3.5 w-3.5" />
                Import ZIP sao lưu
              </Button>
              <Button variant="primary" size="sm" onClick={() => void handleCreateBackup()} disabled={creatingBackup}>
                {creatingBackup ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Archive className="h-3.5 w-3.5" />}
                Sao lưu ngay
              </Button>
            </div>
          </div>

          {uploadReport && (
            <div className="rounded-xl border border-[#CBD5E1] bg-white p-5 space-y-3 dark:border-[#30363D] dark:bg-[#161B22]">
              <div className="flex items-center justify-between">
                <div className="text-sm font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                  Báo cáo kiểm tra: {uploadReport.report.fileName}
                </div>
                <span className={cn('text-xs font-semibold', uploadReport.report.valid ? 'text-[#15803D]' : 'text-[#DC2626]')}>
                  {uploadReport.report.valid ? 'Hợp lệ' : 'Không hợp lệ'}
                </span>
              </div>
              <div className="text-xs text-[#64748B] dark:text-[#8B949E] tabular-nums">
                {uploadReport.report.fileCount} tệp · {formatBytes(uploadReport.report.totalUncompressedBytes)} · Nhóm: {uploadReport.report.categories.join(', ')}
              </div>
              {uploadReport.report.errors.length > 0 && (
                <div className="text-xs text-[#DC2626]">{uploadReport.report.errors.join('; ')}</div>
              )}
              <div className="flex justify-end gap-2">
                <Button variant="ghost" size="sm" onClick={() => setUploadReport(null)}>Hủy</Button>
                <Button variant="primary" size="sm" disabled={!uploadReport.report.valid} onClick={() => void handleConfirmRestoreUpload()}>
                  Phục hồi ngay
                </Button>
              </div>
            </div>
          )}

          <div className="overflow-hidden rounded-xl border border-[#E2E8F0] bg-white dark:border-[#262D38] dark:bg-[#161B22]">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-[#64748B] dark:border-[#21262D] dark:bg-[#11161D] dark:text-[#8B949E]">
                <tr>
                  <th className="px-4 py-2.5">Tệp sao lưu</th>
                  <th className="px-4 py-2.5 text-right">Số tệp</th>
                  <th className="px-4 py-2.5 text-right">Dung lượng</th>
                  <th className="px-4 py-2.5 text-right">Ngày tạo</th>
                  <th className="px-4 py-2.5 text-right">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0] dark:divide-[#21262D]">
                {backups.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-8 text-center text-[#64748B]">
                      Chưa có bản sao lưu nào trong data/backups/.
                    </td>
                  </tr>
                ) : (
                  backups.map((b) => (
                    <tr key={b.fileName}>
                      <td className="px-4 py-3 font-mono text-[#0F172A] dark:text-[#F8FAFC]">{b.fileName}</td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums">{b.fileCount}</td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums">{formatBytes(b.sizeBytes)}</td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-[#64748B]">{formatDateTime(b.createdAt)}</td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center gap-1">
                          <a
                            href={`/api/backups/${encodeURIComponent(b.fileName)}/download`}
                            className="rounded p-1.5 text-[#475569] hover:bg-[#F1F5F9] dark:text-[#94A3B8] dark:hover:bg-[#21262D]"
                            title="Tải ZIP"
                          >
                            <Download className="h-3.5 w-3.5" />
                          </a>
                          <button
                            onClick={() => setConfirmRestoreName(b.fileName)}
                            className="rounded p-1.5 text-[#1D4ED8] hover:bg-[#EFF6FF] dark:text-[#60A5FA] cursor-pointer"
                            title="Phục hồi"
                          >
                            <RotateCcw className="h-3.5 w-3.5" />
                          </button>
                          <button
                            onClick={() => {
                              void api.deleteBackup(b.fileName).then(() => loadAll());
                            }}
                            className="rounded p-1.5 text-[#94A3B8] hover:text-[#DC2626] cursor-pointer"
                            title="Xóa bản sao lưu"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 3: AI Providers */}
      {tab === 'ai' && providers && activeProvider && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-4 rounded-xl border border-[#E2E8F0] bg-white divide-y divide-[#E2E8F0] dark:border-[#262D38] dark:bg-[#161B22] dark:divide-[#21262D]">
            {providers.providers.map((p) => (
              <button
                key={p.id}
                onClick={() => setEditingProvId(p.id)}
                className={cn(
                  'flex w-full items-center justify-between px-4 py-3 text-left text-sm cursor-pointer',
                  p.id === editingProvId ? 'bg-[#EFF6FF] dark:bg-[#1D4ED8]/15' : 'hover:bg-[#F8FAFC] dark:hover:bg-[#1C2128]'
                )}
              >
                <div className="min-w-0">
                  <div className="truncate font-medium text-[#0F172A] dark:text-[#F8FAFC]">{p.name}</div>
                  <div className="truncate font-mono text-[11px] text-[#64748B] dark:text-[#8B949E]">{p.modelName}</div>
                </div>
                {p.hasKey ? (
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-[#15803D] dark:text-[#4ADE80]" />
                ) : (
                  <span className="text-[11px] text-[#94A3B8]">{p.type === 'ollama' || p.type === 'lmstudio' ? 'Local' : 'Env'}</span>
                )}
              </button>
            ))}
          </div>

          <div className="lg:col-span-8 rounded-xl border border-[#E2E8F0] bg-white p-6 space-y-5 dark:border-[#262D38] dark:bg-[#161B22]">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="font-display text-base font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                  {activeProvider.name}
                </h3>
                <div className="mt-0.5 flex items-center gap-1.5 text-xs text-[#64748B] dark:text-[#8B949E]">
                  <ShieldCheck className="h-3.5 w-3.5 text-[#15803D]" />
                  {activeProvider.type === 'gemini'
                    ? 'Sử dụng GEMINI_API_KEY được quản lý tự động trên máy chủ'
                    : activeProvider.type === 'ollama' || activeProvider.type === 'lmstudio'
                      ? 'Mô hình cục bộ ngoại tuyến — không cần khóa API'
                      : `Biến môi trường ${activeProvider.envVarName || 'API_KEY'} hoặc Electron OS safeStorage`}
                </div>
              </div>
              <Button
                variant="outline"
                size="sm"
                onClick={() => void handleTestProvider(activeProvider.id)}
                disabled={testingId === activeProvider.id}
              >
                {testingId === activeProvider.id && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Kiểm tra kết nối
              </Button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="mb-1 block text-xs font-medium text-[#334155] dark:text-[#C9D1D9]">Base URL</label>
                <Input
                  value={activeProvider.baseUrl}
                  onChange={(e) => handleUpdateProviderField({ baseUrl: e.target.value })}
                  className="font-mono text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#334155] dark:text-[#C9D1D9]">Model Name</label>
                <Input
                  value={activeProvider.modelName}
                  onChange={(e) => handleUpdateProviderField({ modelName: e.target.value })}
                  className="font-mono text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#334155] dark:text-[#C9D1D9]">
                  Temperature ({activeProvider.temperature})
                </label>
                <input
                  type="range"
                  min={0}
                  max={1.5}
                  step={0.1}
                  value={activeProvider.temperature}
                  onChange={(e) => handleUpdateProviderField({ temperature: Number(e.target.value) })}
                  className="w-full accent-[#1D4ED8]"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[#334155] dark:text-[#C9D1D9]">Max Tokens</label>
                <Input
                  type="number"
                  min={256}
                  max={32768}
                  value={activeProvider.maxTokens}
                  onChange={(e) => handleUpdateProviderField({ maxTokens: Number(e.target.value) || 2048 })}
                />
              </div>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-[#334155] dark:text-[#C9D1D9]">System Prompt</label>
              <Textarea
                rows={3}
                value={activeProvider.systemPrompt}
                onChange={(e) => handleUpdateProviderField({ systemPrompt: e.target.value })}
              />
            </div>

            {/* Task default mapping */}
            <div className="border-t border-[#E2E8F0] pt-4 dark:border-[#21262D]">
              <div className="mb-3 text-xs font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                Nhà cung cấp mặc định theo nhóm chức năng
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {(
                  [
                    ['chat', 'AI Chat'],
                    ['flashcards', 'Tạo Flashcard & Từ điển'],
                    ['reading', 'Phân tích Reading'],
                    ['summarization', 'Tóm tắt tài liệu'],
                  ] as const
                ).map(([taskKey, label]) => (
                  <div key={taskKey}>
                    <label className="mb-1 block text-[11px] text-[#64748B] dark:text-[#8B949E]">{label}</label>
                    <select
                      value={providers.taskDefaults[taskKey]}
                      onChange={(e) =>
                        setProviders({
                          ...providers,
                          taskDefaults: { ...providers.taskDefaults, [taskKey]: e.target.value },
                        })
                      }
                      className="h-8 w-full rounded-md border border-[#CBD5E1] bg-white px-2 text-xs text-[#0F172A] dark:border-[#30363D] dark:bg-[#0D1117] dark:text-[#E6EDF3]"
                    >
                      {providers.providers.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  </div>
                ))}
              </div>
            </div>

            <div className="flex justify-end">
              <Button variant="primary" onClick={() => void handleSaveProviders()}>
                Lưu cấu hình nhà cung cấp
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: Preferences */}
      {tab === 'preferences' && settings && (
        <div className="rounded-xl border border-[#E2E8F0] bg-white p-6 space-y-6 dark:border-[#262D38] dark:bg-[#161B22]">
          <div className="flex items-center justify-between gap-4 border-b border-[#E2E8F0] pb-4 dark:border-[#21262D]">
            <div>
              <div className="text-sm font-medium text-[#0F172A] dark:text-[#F8FAFC]">Giao diện Sáng / Tối</div>
              <div className="text-xs text-[#64748B] dark:text-[#8B949E]">Áp dụng cho toàn bộ cửa sổ ứng dụng.</div>
            </div>
            <div className="flex gap-1 rounded-lg bg-[#E2E8F0]/60 p-1 dark:bg-[#0D1117]">
              <button
                onClick={() => {
                  setTheme('light');
                  void handleSaveSettingsPatch({ theme: 'light' });
                }}
                className={cn(
                  'rounded px-3 py-1 text-xs font-medium cursor-pointer',
                  theme === 'light' ? 'bg-white text-[#0F172A] shadow-xs' : 'text-[#64748B]'
                )}
              >
                Sáng
              </button>
              <button
                onClick={() => {
                  setTheme('dark');
                  void handleSaveSettingsPatch({ theme: 'dark' });
                }}
                className={cn(
                  'rounded px-3 py-1 text-xs font-medium cursor-pointer',
                  theme === 'dark' ? 'bg-[#21262D] text-[#F8FAFC] shadow-xs' : 'text-[#64748B]'
                )}
              >
                Tối
              </button>
            </div>
          </div>

          <div className="flex items-center justify-between gap-4 border-b border-[#E2E8F0] pb-4 dark:border-[#21262D]">
            <div>
              <div className="text-sm font-medium text-[#0F172A] dark:text-[#F8FAFC]">Bước tua nhanh audio Listening</div>
              <div className="text-xs text-[#64748B] dark:text-[#8B949E]">Dùng cho nút tua tiến/lùi trên trình phát.</div>
            </div>
            <div className="flex gap-1.5">
              {([5, 10, 15] as const).map((sec) => (
                <Button
                  key={sec}
                  size="sm"
                  variant={settings.audioSkipSeconds === sec ? 'primary' : 'outline'}
                  onClick={() => void handleSaveSettingsPatch({ audioSkipSeconds: sec })}
                >
                  {sec}s
                </Button>
              ))}
            </div>
          </div>

          <div className="flex items-center justify-between gap-4">
            <div>
              <div className="flex items-center gap-1.5 text-sm font-medium text-[#0F172A] dark:text-[#F8FAFC]">
                <WifiOff className="h-4 w-4 text-[#64748B]" />
                Chế độ chỉ ngoại tuyến (Offline-Only)
              </div>
              <div className="text-xs text-[#64748B] dark:text-[#8B949E]">
                Chặn mọi cuộc gọi AI đám mây (chỉ cho phép Ollama / LM Studio cục bộ).
              </div>
            </div>
            <input
              type="checkbox"
              checked={settings.offlineModeOnly}
              onChange={(e) => void handleSaveSettingsPatch({ offlineModeOnly: e.target.checked })}
              className="h-4 w-4 accent-[#1D4ED8] cursor-pointer"
            />
          </div>
        </div>
      )}

      <ConfirmDialog
        open={confirmClearCache}
        title="Dọn dẹp bộ nhớ đệm (Cache)?"
        message="Chỉ xóa tệp tạm bên trong data/cache/. Toàn bộ sách Listening, Flashcards, Ghi chú, Tài liệu và Lịch sử trò chuyện được giữ nguyên tuyệt đối."
        confirmLabel="Dọn cache"
        onConfirm={() => void handleClearCache()}
        onCancel={() => setConfirmClearCache(false)}
      />

      <ConfirmDialog
        open={Boolean(confirmRestoreName)}
        title="Phục hồi dữ liệu từ bản sao lưu?"
        message={`Các tệp trong bản sao lưu "${confirmRestoreName}" sẽ ghi đè lên các tệp cùng tên trong thư mục data/. Hãy sao lưu dữ liệu hiện tại trước nếu cần.`}
        confirmLabel="Phục hồi"
        onConfirm={() => void handleRestoreExisting()}
        onCancel={() => setConfirmRestoreName(null)}
      />
    </div>
  );
}
