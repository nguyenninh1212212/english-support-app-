import React, { useCallback, useEffect, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import {
  BookOpen,
  Loader2,
  MessageSquare,
  Plus,
  Send,
  Trash2,
} from 'lucide-react';
import { api } from '../../lib/api';
import { cn, formatShortDate } from '../../lib/utils';
import { useStudioStore } from '../../store/useStudioStore';
import type { ChatConversationMeta, ChatMessage, ProvidersFile } from '../../types/app';
import { Button, EmptyState } from '../ui/primitives';

export function AIChatView() {
  const [chats, setChats] = useState<ChatConversationMeta[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [providers, setProviders] = useState<ProvidersFile | null>(null);
  const [selectedProviderId, setSelectedProviderId] = useState<string>('');
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);

  const endRef = useRef<HTMLDivElement>(null);
  const openDictLookup = useStudioStore((s) => s.openDictLookup);
  const pushToast = useStudioStore((s) => s.pushToast);

  const loadInitial = useCallback(async () => {
    try {
      const [chatList, provFile] = await Promise.all([api.getChats(), api.getProviders()]);
      setChats(chatList);
      setProviders(provFile);
      setSelectedProviderId(provFile.taskDefaults.chat || provFile.defaultProviderId);
      if (chatList[0]) {
        setActiveId(chatList[0].id);
        const msgs = await api.getChatMessages(chatList[0].id);
        setMessages(msgs);
      }
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Lỗi tải lịch sử trò chuyện', 'error');
    }
  }, [pushToast]);

  useEffect(() => {
    void loadInitial();
  }, [loadInitial]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, sending]);

  const selectChat = async (id: string) => {
    setActiveId(id);
    const msgs = await api.getChatMessages(id).catch(() => []);
    setMessages(msgs);
  };

  const handleNewChat = async () => {
    const created = await api.createChat({ providerId: selectedProviderId });
    setChats((prev) => [created, ...prev]);
    setActiveId(created.id);
    setMessages([]);
  };

  const handleDeleteChat = async (id: string) => {
    await api.deleteChat(id);
    const remaining = chats.filter((c) => c.id !== id);
    setChats(remaining);
    if (activeId === id) {
      if (remaining[0]) void selectChat(remaining[0].id);
      else {
        setActiveId(null);
        setMessages([]);
      }
    }
  };

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = input.trim();
    if (!text || sending) return;

    let chatId = activeId;
    if (!chatId) {
      const created = await api.createChat({ providerId: selectedProviderId });
      setChats((prev) => [created, ...prev]);
      setActiveId(created.id);
      chatId = created.id;
    }

    setInput('');
    setSending(true);
    try {
      const res = await api.sendChatMessage(chatId, text, selectedProviderId);
      setMessages((prev) => [...prev, res.userMessage, res.assistantMessage]);
      const updatedList = await api.getChats();
      setChats(updatedList);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Không nhận được phản hồi từ nhà cung cấp AI.';
      pushToast(msg, 'error');
      const reloaded = await api.getChatMessages(chatId).catch(() => []);
      setMessages(reloaded);
    } finally {
      setSending(false);
    }
  };

  const handleLookupSelection = () => {
    const sel = window.getSelection()?.toString().trim();
    if (sel && sel.split(/\s+/).length <= 3) {
      openDictLookup(sel, 'AI Chat', true);
    }
  };

  return (
    <div className="flex h-full min-h-[calc(100vh-56px)] flex-col md:flex-row">
      {/* Conversations list */}
      <aside className="w-full md:w-72 shrink-0 border-b md:border-b-0 md:border-r border-[#E2E8F0] bg-white flex flex-col dark:border-[#21262D] dark:bg-[#11161D]">
        <div className="flex items-center justify-between border-b border-[#E2E8F0] p-3 dark:border-[#21262D]">
          <span className="text-xs font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
            Hội thoại JSONL ({chats.length})
          </span>
          <Button variant="primary" size="sm" onClick={() => void handleNewChat()}>
            <Plus className="h-3.5 w-3.5" />
            Mới
          </Button>
        </div>
        <div className="flex-1 overflow-y-auto divide-y divide-[#E2E8F0] dark:divide-[#21262D]">
          {chats.map((c) => (
            <div
              key={c.id}
              onClick={() => void selectChat(c.id)}
              className={cn(
                'group flex items-start justify-between gap-2 px-4 py-3 cursor-pointer',
                c.id === activeId ? 'bg-[#EFF6FF] dark:bg-[#1D4ED8]/15' : 'hover:bg-[#F8FAFC] dark:hover:bg-[#1C2128]'
              )}
            >
              <div className="min-w-0">
                <div className="truncate text-sm font-medium text-[#0F172A] dark:text-[#F8FAFC]">{c.title}</div>
                <div className="mt-0.5 text-[11px] text-[#64748B] dark:text-[#8B949E] tabular-nums">
                  {c.messageCount} tin nhắn · {formatShortDate(c.updatedAt)}
                </div>
              </div>
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  void handleDeleteChat(c.id);
                }}
                className="opacity-0 group-hover:opacity-100 rounded p-1 text-[#94A3B8] hover:text-[#DC2626] cursor-pointer"
                title="Xóa cuộc trò chuyện"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>
      </aside>

      {/* Main chat pane */}
      <div className="flex flex-1 flex-col min-w-0">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E8F0] bg-white px-5 py-2.5 dark:border-[#21262D] dark:bg-[#11161D]">
          <div className="flex items-center gap-2">
            <label className="text-xs text-[#64748B] dark:text-[#8B949E]">Nhà cung cấp:</label>
            <select
              value={selectedProviderId}
              onChange={(e) => setSelectedProviderId(e.target.value)}
              className="h-8 rounded-md border border-[#CBD5E1] bg-white px-2.5 text-xs text-[#0F172A] dark:border-[#30363D] dark:bg-[#161B22] dark:text-[#E6EDF3]"
            >
              {(providers?.providers || []).map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} — {p.modelName}
                </option>
              ))}
            </select>
          </div>
          <Button variant="ghost" size="sm" onClick={handleLookupSelection}>
            <BookOpen className="h-3.5 w-3.5" />
            Tra từ đang bôi đen
          </Button>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          {messages.length === 0 ? (
            <EmptyState
              icon={<MessageSquare className="h-5 w-5" />}
              title="Bắt đầu cuộc trò chuyện học tập"
              description="Toàn bộ lịch sử trò chuyện được lưu dạng JSONL tại data/chats/conversations/. Có thể chọn Gemini, OpenAI, Claude, DeepSeek hoặc Ollama ngoại tuyến."
            />
          ) : (
            messages.map((m) => (
              <div
                key={m.id}
                className={cn(
                  'max-w-3xl rounded-xl border px-4 py-3 text-sm leading-relaxed',
                  m.role === 'user'
                    ? 'ml-auto border-[#BFDBFE] bg-[#EFF6FF] text-[#0F172A] dark:border-[#1E3A8A] dark:bg-[#1D4ED8]/20 dark:text-[#F8FAFC]'
                    : 'mr-auto border-[#E2E8F0] bg-white text-[#1E293B] dark:border-[#262D38] dark:bg-[#161B22] dark:text-[#E6EDF3]'
                )}
              >
                <div className="mb-1 text-[11px] font-medium text-[#64748B] dark:text-[#8B949E]">
                  {m.role === 'user' ? 'Bạn' : m.modelName || 'Trợ lý AI'}
                </div>
                <div className="space-y-2 [&_ul]:list-disc [&_ul]:pl-5 [&_code]:rounded [&_code]:bg-[#E2E8F0] [&_code]:px-1 [&_code]:font-mono [&_code]:text-xs dark:[&_code]:bg-[#21262D]">
                  <ReactMarkdown>{m.content}</ReactMarkdown>
                </div>
              </div>
            ))
          )}
          {sending && (
            <div className="mr-auto flex items-center gap-2 rounded-xl border border-[#E2E8F0] bg-white px-4 py-3 text-xs text-[#64748B] dark:border-[#262D38] dark:bg-[#161B22]">
              <Loader2 className="h-4 w-4 animate-spin" />
              Đang chờ phản hồi thực tế từ dịch vụ AI...
            </div>
          )}
          <div ref={endRef} />
        </div>

        <form onSubmit={handleSend} className="border-t border-[#E2E8F0] bg-white p-4 dark:border-[#21262D] dark:bg-[#11161D]">
          <div className="mx-auto flex max-w-4xl items-end gap-2">
            <textarea
              rows={2}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void handleSend(e);
                }
              }}
              placeholder="Đặt câu hỏi về từ vựng, ngữ pháp, giải thích đoạn văn..."
              className="flex-1 resize-none rounded-lg border border-[#CBD5E1] bg-white p-2.5 text-sm text-[#0F172A] focus:border-[#1D4ED8] focus:outline-none dark:border-[#30363D] dark:bg-[#0D1117] dark:text-[#E6EDF3]"
            />
            <Button type="submit" variant="primary" disabled={sending || !input.trim()} className="h-10">
              <Send className="h-4 w-4" />
              Gửi
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}
