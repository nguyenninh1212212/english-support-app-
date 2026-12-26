import { GoogleGenAI } from '@google/genai';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type { AIProviderConfig, ChatMessage, Flashcard } from './types';

const DEFAULT_GEMINI_MODEL = 'gemini-helium';

let cachedGeminiClient: GoogleGenAI | null = null;
function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error(
      'Chưa cấu hình khóa API Gemini trên máy chủ (GEMINI_API_KEY). Vui lòng thiết lập trong Settings > Secrets hoặc cấu hình nhà cung cấp AI cục bộ (Ollama/LM Studio).'
    );
  }
  if (!cachedGeminiClient) {
    cachedGeminiClient = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
  }
  return cachedGeminiClient;
}

/**
 * Validates outbound Base URLs for custom AI adapters to avoid SSRF against
 * cloud metadata or unexpected schemes. Loopback is allowed strictly for local
 * desktop inference servers (Ollama / LM Studio).
 */
export function validateProviderBaseUrl(baseUrl: string, providerType: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, '');
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`Base URL không hợp lệ: ${baseUrl}`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Base URL chỉ hỗ trợ giao thức http:// hoặc https://');
  }
  const host = parsed.hostname.toLowerCase();
  // Always block link-local metadata endpoints
  if (host === '169.254.169.254' || host === 'metadata.google.internal' || host.startsWith('169.254.')) {
    throw new Error('Địa chỉ metadata nội bộ không được phép.');
  }
  const isLocalProvider = providerType === 'ollama' || providerType === 'lmstudio' || providerType === 'custom';
  const isLoopback = host === 'localhost' || host === '127.0.0.1' || host === '::1';
  if (isLoopback && !isLocalProvider) {
    throw new Error('Chỉ nhà cung cấp cục bộ (Ollama, LM Studio, Custom) mới được phép trỏ về localhost.');
  }
  return trimmed;
}

/**
 * Runtime credential vault for optional non-env desktop provider keys.
 * Uses AES-256-GCM with a machine-bound secret file kept inside data/config/
 * (outside client state and outside source code). On Electron desktop, main.ts
 * prefers OS-level electron.safeStorage (DPAPI on Windows, Secret Service on Linux).
 */
export class LocalKeyVault {
  private vaultPath: string;
  private keyBytes: Buffer;

  constructor(configDir: string) {
    fs.mkdirSync(configDir, { recursive: true });
    this.vaultPath = path.join(configDir, '.keys.enc');
    const machineKeyPath = path.join(configDir, '.machine.key');
    if (fs.existsSync(machineKeyPath)) {
      const hex = fs.readFileSync(machineKeyPath, 'utf-8').trim();
      this.keyBytes = Buffer.from(hex, 'hex');
    } else {
      this.keyBytes = crypto.randomBytes(32);
      fs.writeFileSync(machineKeyPath, this.keyBytes.toString('hex'), { mode: 0o600 });
    }
  }

  private readAll(): Record<string, string> {
    if (!fs.existsSync(this.vaultPath)) return {};
    try {
      const raw = JSON.parse(fs.readFileSync(this.vaultPath, 'utf-8')) as Record<string, string>;
      return raw && typeof raw === 'object' ? raw : {};
    } catch {
      return {};
    }
  }

  private writeAll(map: Record<string, string>): void {
    const tmp = `${this.vaultPath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(map, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, this.vaultPath);
  }

  setKey(providerId: string, secretValue: string): void {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', this.keyBytes, iv);
    const enc = Buffer.concat([cipher.update(secretValue, 'utf-8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    const map = this.readAll();
    map[providerId] = `${iv.toString('hex')}:${tag.toString('hex')}:${enc.toString('hex')}`;
    this.writeAll(map);
  }

  getKey(providerId: string): string | null {
    const map = this.readAll();
    const payload = map[providerId];
    if (!payload) return null;
    try {
      const [ivHex, tagHex, encHex] = payload.split(':');
      const decipher = crypto.createDecipheriv(
        'aes-256-gcm',
        this.keyBytes,
        Buffer.from(ivHex, 'hex')
      );
      decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
      const dec = Buffer.concat([
        decipher.update(Buffer.from(encHex, 'hex')),
        decipher.final(),
      ]);
      return dec.toString('utf-8');
    } catch {
      return null;
    }
  }

  hasKey(providerId: string): boolean {
    const map = this.readAll();
    return Boolean(map[providerId]);
  }

  deleteKey(providerId: string): void {
    const map = this.readAll();
    delete map[providerId];
    this.writeAll(map);
  }
}

export function resolveProviderApiKey(
  provider: AIProviderConfig,
  vault: LocalKeyVault
): string | null {
  if (provider.type === 'gemini') {
    return process.env.GEMINI_API_KEY?.trim() || vault.getKey(provider.id);
  }
  if (provider.envVarName && process.env[provider.envVarName]?.trim()) {
    return process.env[provider.envVarName]!.trim();
  }
  return vault.getKey(provider.id);
}

export interface AICompletionRequest {
  provider: AIProviderConfig;
  vault: LocalKeyVault;
  messages: Array<{ role: 'user' | 'assistant' | 'system'; content: string }>;
  systemInstruction?: string;
  jsonSchema?: Record<string, unknown>;
  attachment?: {
    mimeType: string;
    base64Data: string;
  };
}

export async function runAICompletion(req: AICompletionRequest): Promise<{
  text: string;
  model: string;
  providerId: string;
}> {
  const { provider, vault, messages, systemInstruction, jsonSchema, attachment } = req;

  if (!provider.enabled) {
    throw new Error(`Nhà cung cấp "${provider.name}" đang bị tắt trong Settings.`);
  }

  const effectiveSystem = systemInstruction || provider.systemPrompt || 'Bạn là trợ lý học tập song ngữ Anh - Việt súc tích, chính xác.';

  if (provider.type === 'gemini') {
    const ai = getGeminiClient();
    const model = provider.modelName?.trim() || DEFAULT_GEMINI_MODEL;

    // Build prompt text or multimodal input
    const lastUserMsg = [...messages].reverse().find((m) => m.role === 'user')?.content || '';
    const historyTranscript = messages
      .slice(0, -1)
      .filter((m) => m.role !== 'system')
      .map((m) => `${m.role === 'user' ? 'Người dùng' : 'Trợ lý'}: ${m.content}`)
      .join('\n\n');

    const promptText = historyTranscript
      ? `Ngữ cảnh hội thoại trước:\n${historyTranscript}\n\nCâu hỏi hiện tại:\n${lastUserMsg}`
      : lastUserMsg;

    const input: unknown = attachment
      ? [
          {
            type: attachment.mimeType.startsWith('image/')
              ? 'image'
              : attachment.mimeType === 'application/pdf'
                ? 'document'
                : 'text',
            ...(attachment.mimeType.startsWith('image/') || attachment.mimeType === 'application/pdf'
              ? { mime_type: attachment.mimeType, data: attachment.base64Data }
              : { text: Buffer.from(attachment.base64Data, 'base64').toString('utf-8') }),
          },
          { type: 'text', text: promptText },
        ]
      : promptText;

    const interactionParams: Record<string, unknown> = {
      model,
      input,
      system_instruction: effectiveSystem,
      store: false,
    };

    if (jsonSchema) {
      interactionParams.response_format = {
        type: 'text',
        mime_type: 'application/json',
        schema: jsonSchema,
      };
    }

    const interaction = (await ai.interactions.create({
      ...(interactionParams as Parameters<typeof ai.interactions.create>[0]),
      stream: false,
    })) as { output_text?: string };
    const text = interaction.output_text?.trim();
    if (!text) {
      throw new Error('Mô hình Gemini không trả về nội dung văn bản.');
    }
    return { text, model, providerId: provider.id };
  }

  // Anthropic Messages API adapter
  if (provider.type === 'anthropic') {
    const apiKey = resolveProviderApiKey(provider, vault);
    if (!apiKey) {
      throw new Error(`Chưa có khóa API cho ${provider.name}. Thiết lập biến môi trường ${provider.envVarName || 'ANTHROPIC_API_KEY'} hoặc lưu khóa mã hóa cục bộ.`);
    }
    const baseUrl = validateProviderBaseUrl(provider.baseUrl || 'https://api.anthropic.com', 'anthropic');
    const resp = await fetch(`${baseUrl}/v1/messages`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: provider.modelName || 'claude-3-5-sonnet-latest',
        max_tokens: provider.maxTokens || 2048,
        system: effectiveSystem,
        temperature: provider.temperature ?? 0.4,
        messages: messages
          .filter((m) => m.role !== 'system')
          .map((m) => ({ role: m.role, content: m.content })),
      }),
    });
    if (!resp.ok) {
      const errBody = await resp.text().catch(() => '');
      throw new Error(`Lỗi ${provider.name} (${resp.status}): ${errBody.slice(0, 240)}`);
    }
    const data = (await resp.json()) as { content?: Array<{ text?: string }> };
    const text = data.content?.map((c) => c.text || '').join('').trim();
    if (!text) throw new Error(`${provider.name} trả về phản hồi rỗng.`);
    return { text, model: provider.modelName, providerId: provider.id };
  }

  // OpenAI-compatible adapter: OpenAI, OpenRouter, DeepSeek, Ollama, LM Studio, Custom
  const baseUrl = validateProviderBaseUrl(provider.baseUrl, provider.type);
  const apiKey = resolveProviderApiKey(provider, vault);
  const requiresKey = provider.type !== 'ollama' && provider.type !== 'lmstudio';
  if (requiresKey && !apiKey) {
    throw new Error(
      `Chưa có khóa API cho ${provider.name}. Hãy thiết lập biến môi trường ${provider.envVarName || 'API_KEY'} hoặc lưu khóa mã hóa trong Settings.`
    );
  }

  const endpoint = baseUrl.endsWith('/v1')
    ? `${baseUrl}/chat/completions`
    : `${baseUrl}/v1/chat/completions`;

  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

  const resp = await fetch(endpoint, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      model: provider.modelName,
      temperature: provider.temperature ?? 0.4,
      max_tokens: provider.maxTokens || 2048,
      messages: [
        { role: 'system', content: effectiveSystem },
        ...messages.filter((m) => m.role !== 'system').map((m) => ({ role: m.role, content: m.content })),
      ],
    }),
  });

  if (!resp.ok) {
    const errBody = await resp.text().catch(() => '');
    throw new Error(`Lỗi ${provider.name} (${resp.status}): ${errBody.slice(0, 240)}`);
  }

  const data = (await resp.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const text = data.choices?.[0]?.message?.content?.trim();
  if (!text) throw new Error(`${provider.name} không trả về nội dung.`);
  return { text, model: provider.modelName, providerId: provider.id };
}

export async function testProviderConnection(
  provider: AIProviderConfig,
  vault: LocalKeyVault
): Promise<{ ok: boolean; message: string; latencyMs: number }> {
  const start = Date.now();
  try {
    const res = await runAICompletion({
      provider: { ...provider, enabled: true },
      vault,
      messages: [{ role: 'user', content: 'Respond with exactly: OK' }],
      systemInstruction: 'You are a connectivity check endpoint. Reply with OK only.',
    });
    return {
      ok: true,
      message: `Kết nối thành công (${res.model})`,
      latencyMs: Date.now() - start,
    };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : 'Kết nối thất bại',
      latencyMs: Date.now() - start,
    };
  }
}

export async function generateFlashcardsWithAI(opts: {
  provider: AIProviderConfig;
  vault: LocalKeyVault;
  sourceText: string;
  count: number;
  topic?: string;
  attachment?: { mimeType: string; base64Data: string };
}): Promise<Array<Omit<Flashcard, 'id' | 'createdAt' | 'updatedAt'>>> {
  const schema = {
    type: 'array',
    items: {
      type: 'object',
      properties: {
        word: { type: 'string' },
        ipa: { type: 'string' },
        partOfSpeech: { type: 'string' },
        meaningVi: { type: 'string' },
        definitionEn: { type: 'string' },
        example: { type: 'string' },
        exampleTranslation: { type: 'string' },
        synonyms: { type: 'array', items: { type: 'string' } },
        antonyms: { type: 'array', items: { type: 'string' } },
        notes: { type: 'string' },
        topic: { type: 'string' },
      },
      required: ['word', 'ipa', 'partOfSpeech', 'meaningVi', 'definitionEn', 'example', 'exampleTranslation'],
    },
  };

  const prompt = [
    `Hãy trích xuất đúng ${opts.count} từ vựng/cụm từ tiếng Anh học thuật hữu ích nhất từ nội dung sau để tạo thẻ Flashcard song ngữ Anh - Việt.`,
    opts.topic ? `Chủ đề ưu tiên: ${opts.topic}.` : '',
    'Chỉ trả về mảng JSON hợp lệ theo schema (không kèm markdown fence).',
    'Nội dung nguồn:',
    opts.sourceText.slice(0, 18000),
  ]
    .filter(Boolean)
    .join('\n\n');

  const res = await runAICompletion({
    provider: opts.provider,
    vault: opts.vault,
    messages: [{ role: 'user', content: prompt }],
    systemInstruction:
      'Bạn là chuyên gia biên soạn giáo trình tiếng Anh - Việt. Luôn trả về JSON thuần đúng cấu trúc với phiên âm IPA chuẩn, nghĩa tiếng Việt tự nhiên, định nghĩa tiếng Anh ngắn gọn, ví dụ rõ ràng và bản dịch chính xác.',
    jsonSchema: opts.provider.type === 'gemini' ? schema : undefined,
    attachment: opts.attachment,
  });

  let cleaned = res.text.trim();
  if (cleaned.startsWith('```')) {
    cleaned = cleaned.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
  }
  const parsed = JSON.parse(cleaned) as Array<Record<string, unknown>>;
  if (!Array.isArray(parsed)) {
    throw new Error('Phản hồi AI không phải danh sách flashcard JSON hợp lệ.');
  }

  return parsed.slice(0, 50).map((item) => ({
    word: String(item.word || '').trim(),
    ipa: String(item.ipa || '').trim(),
    partOfSpeech: String(item.partOfSpeech || 'noun').trim(),
    meaningVi: String(item.meaningVi || '').trim(),
    definitionEn: String(item.definitionEn || '').trim(),
    example: String(item.example || '').trim(),
    exampleTranslation: String(item.exampleTranslation || '').trim(),
    synonyms: Array.isArray(item.synonyms) ? item.synonyms.map(String).filter(Boolean) : [],
    antonyms: Array.isArray(item.antonyms) ? item.antonyms.map(String).filter(Boolean) : [],
    notes: String(item.notes || '').trim(),
    topic: String(item.topic || opts.topic || 'General').trim(),
  })).filter((c) => c.word.length > 0);
}

export async function lookupWordWithAI(opts: {
  provider: AIProviderConfig;
  vault: LocalKeyVault;
  word: string;
}): Promise<Omit<Flashcard, 'id' | 'createdAt' | 'updatedAt'>> {
  const cards = await generateFlashcardsWithAI({
    provider: opts.provider,
    vault: opts.vault,
    sourceText: `Tra cứu từ vựng chính xác cho mục từ: "${opts.word}".`,
    count: 1,
    topic: 'Dictionary Lookup',
  });
  if (!cards[0]) {
    throw new Error(`Không tìm được dữ liệu cho từ "${opts.word}".`);
  }
  return cards[0];
}

export async function generateQuizWithAI(opts: {
  provider: AIProviderConfig;
  vault: LocalKeyVault;
  sourceText: string;
  count: number;
  topic?: string;
  attachment?: { mimeType: string; base64Data: string };
}): Promise<
  Array<{
    id: string;
    type: 'mcq' | 'tfng' | 'fill';
    prompt: string;
    options: string[];
    answer: string;
    explanation: string;
  }>
> {
  const schema = {
    type: 'array',
    items: {
      type: 'object',
      properties: {
        prompt: { type: 'string' },
        options: { type: 'array', items: { type: 'string' } },
        answer: { type: 'string' },
        explanation: { type: 'string' },
      },
      required: ['prompt', 'options', 'answer', 'explanation'],
    },
  };

  const prompt = [
    `Hãy tạo đúng ${opts.count} câu hỏi trắc nghiệm khách quan (4 đáp án A/B/C/D) chất lượng cao từ nội dung sau.`,
    opts.topic ? `Chủ đề: ${opts.topic}.` : '',
    'Yêu cầu: trường "answer" phải khớp CHÍNH XÁC từng ký tự với 1 phần tử trong mảng "options". Viết giải thích ngắn gọn bằng tiếng Việt.',
    'Chỉ trả về mảng JSON hợp lệ theo schema (không kèm markdown fence).',
    'Nội dung nguồn:',
    opts.sourceText.slice(0, 18000),
  ]
    .filter(Boolean)
    .join('\n\n');

  const res = await runAICompletion({
    provider: opts.provider,
    vault: opts.vault,
    messages: [{ role: 'user', content: prompt }],
    systemInstruction:
      'Bạn là chuyên gia biên soạn đề thi trắc nghiệm. Luôn trả về JSON thuần hợp lệ với 4 phương án rõ ràng và 1 đáp án đúng khớp chính xác.',
    jsonSchema: opts.provider.type === 'gemini' ? schema : undefined,
    attachment: opts.attachment,
  });

  let cleaned = res.text.trim();
  if (cleaned.startsWith('```')) {
    cleaned = cleaned.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
  }
  const parsed = JSON.parse(cleaned) as Array<Record<string, unknown>>;
  if (!Array.isArray(parsed)) {
    throw new Error('Phản hồi AI không phải danh sách câu hỏi trắc nghiệm JSON hợp lệ.');
  }

  return parsed
    .slice(0, 50)
    .map((item, idx) => {
      const options = Array.isArray(item.options)
        ? item.options.map((o) => String(o).trim()).filter(Boolean)
        : [];
      const rawAnswer = String(item.answer || '').trim();
      const matchedAnswer =
        options.find((o) => o.toLowerCase() === rawAnswer.toLowerCase()) ||
        (['A', 'B', 'C', 'D'].includes(rawAnswer.toUpperCase())
          ? options[['A', 'B', 'C', 'D'].indexOf(rawAnswer.toUpperCase())]
          : '') ||
        options[0] ||
        rawAnswer;
      return {
        id: `q_${Date.now().toString(36)}_${idx}`,
        type: 'mcq' as const,
        prompt: String(item.prompt || '').trim(),
        options: options.slice(0, 4),
        answer: matchedAnswer,
        explanation: String(item.explanation || '').trim(),
      };
    })
    .filter((q) => q.prompt.length > 0 && q.options.length >= 2);
}

export function buildSystemMessage(history: ChatMessage[]): string {
  return history.map((m) => `${m.role}: ${m.content}`).join('\n');
}
