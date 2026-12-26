import React from 'react';
import {
  BookOpen,
  BookText,
  FileText,
  FolderOpen,
  Headphones,
  LayoutDashboard,
  Layers,
  MessageSquare,
  PanelLeftClose,
  PanelLeftOpen,
  Settings,
  StickyNote,
} from 'lucide-react';
import { cn, formatBytes } from '../../lib/utils';
import { useStudioStore } from '../../store/useStudioStore';
import type { ActiveModule } from '../../types/app';

const NAV_ITEMS: Array<{
  id: ActiveModule;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'overview', label: 'Tổng quan', icon: LayoutDashboard },
  { id: 'listening', label: 'Listening', icon: Headphones },
  { id: 'flashcards', label: 'Flashcards', icon: Layers },
  { id: 'dictionary', label: 'Cambridge Dict', icon: BookOpen },
  { id: 'reading', label: 'Reading', icon: BookText },
  { id: 'documents', label: 'Tài liệu', icon: FileText },
  { id: 'notes', label: 'Ghi chú', icon: StickyNote },
  { id: 'chat', label: 'AI Chat', icon: MessageSquare },
  { id: 'settings', label: 'Cài đặt', icon: Settings },
];

export function Sidebar({
  storageBytes,
  dataMode,
}: {
  storageBytes: number;
  dataMode?: string;
}) {
  const activeModule = useStudioStore((s) => s.activeModule);
  const setActiveModule = useStudioStore((s) => s.setActiveModule);
  const collapsed = useStudioStore((s) => s.sidebarCollapsed);
  const toggleSidebar = useStudioStore((s) => s.toggleSidebar);
  const pushToast = useStudioStore((s) => s.pushToast);

  const handleOpenFolder = async () => {
    if (window.electronAPI?.isElectron) {
      await window.electronAPI.openDataFolder();
    } else {
      setActiveModule('settings');
      pushToast('Đang hiển thị vị trí thư mục data/ trong Cài đặt lưu trữ.', 'info');
    }
  };

  return (
    <aside
      className={cn(
        'flex h-full shrink-0 flex-col border-r border-[#E2E8F0] bg-white transition-[width] duration-200 dark:border-[#21262D] dark:bg-[#11161D]',
        collapsed ? 'w-[68px]' : 'w-[244px]'
      )}
    >
      {/* Brand header */}
      <div className="flex h-14 items-center justify-between border-b border-[#E2E8F0] px-4 dark:border-[#21262D]">
        {!collapsed && (
          <button
            onClick={() => setActiveModule('overview')}
            className="font-display text-[15px] font-bold tracking-tight text-[#0F172A] whitespace-nowrap shrink-0 cursor-pointer dark:text-[#F8FAFC]"
          >
            AI Learning Studio
          </button>
        )}
        <button
          onClick={toggleSidebar}
          title={collapsed ? 'Mở rộng thanh bên' : 'Thu gọn thanh bên'}
          aria-label={collapsed ? 'Mở rộng thanh bên' : 'Thu gọn thanh bên'}
          className="rounded-md p-1.5 text-[#64748B] hover:bg-[#F1F5F9] hover:text-[#0F172A] dark:text-[#8B949E] dark:hover:bg-[#21262D] dark:hover:text-[#F8FAFC] cursor-pointer"
        >
          {collapsed ? <PanelLeftOpen className="h-4 w-4" /> : <PanelLeftClose className="h-4 w-4" />}
        </button>
      </div>

      {/* Navigation links */}
      <nav className="flex-1 overflow-y-auto px-2.5 py-3 space-y-0.5" aria-label="Điều hướng chính">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = activeModule === item.id;
          return (
            <button
              key={item.id}
              onClick={() => setActiveModule(item.id)}
              title={collapsed ? item.label : undefined}
              className={cn(
                'flex w-full items-center gap-3 rounded-lg px-3 py-2 text-[13.5px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer',
                active
                  ? 'bg-[#EFF6FF] text-[#1D4ED8] dark:bg-[#1D4ED8]/20 dark:text-[#93C5FD]'
                  : 'text-[#475569] hover:bg-[#F1F5F9] hover:text-[#0F172A] dark:text-[#94A3B8] dark:hover:bg-[#1C2128] dark:hover:text-[#E6EDF3]',
                collapsed && 'justify-center px-0'
              )}
            >
              <Icon className="h-[18px] w-[18px] shrink-0" />
              {!collapsed && <span className="truncate">{item.label}</span>}
            </button>
          );
        })}
      </nav>

      {/* Bottom local storage summary */}
      <div className="border-t border-[#E2E8F0] p-3 dark:border-[#21262D]">
        {!collapsed ? (
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs text-[#64748B] dark:text-[#8B949E]">
              <span>Thư mục data ({dataMode || 'portable'})</span>
              <span className="font-mono tabular-nums text-[#0F172A] dark:text-[#E6EDF3]">
                {formatBytes(storageBytes)}
              </span>
            </div>
            <button
              onClick={handleOpenFolder}
              className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-1.5 text-xs font-medium text-[#334155] transition-colors hover:bg-[#F1F5F9] dark:border-[#30363D] dark:bg-[#161B22] dark:text-[#C9D1D9] dark:hover:bg-[#21262D] cursor-pointer whitespace-nowrap"
            >
              <FolderOpen className="h-3.5 w-3.5" />
              Mở thư mục dữ liệu
            </button>
          </div>
        ) : (
          <button
            onClick={handleOpenFolder}
            title="Mở thư mục dữ liệu"
            className="flex w-full items-center justify-center rounded-lg p-2 text-[#475569] hover:bg-[#F1F5F9] dark:text-[#94A3B8] dark:hover:bg-[#21262D] cursor-pointer"
          >
            <FolderOpen className="h-4 w-4" />
          </button>
        )}
      </div>
    </aside>
  );
}
