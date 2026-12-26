import fs from 'fs';
import path from 'path';
import mammoth from 'mammoth';
import * as XLSX from 'xlsx';
export async function extractDocumentText(filePath, extension) {
    const ext = extension.toLowerCase();
    const warnings = [];
    try {
        if (ext === '.txt' || ext === '.md' || ext === '.json' || ext === '.csv') {
            const raw = fs.readFileSync(filePath, 'utf-8');
            if (ext === '.csv') {
                const wb = XLSX.read(raw, { type: 'string' });
                const sheet = wb.Sheets[wb.SheetNames[0]];
                const text = XLSX.utils.sheet_to_csv(sheet);
                return { text, preview: text.slice(0, 280), warnings };
            }
            return { text: raw, preview: raw.slice(0, 280), warnings };
        }
        if (ext === '.docx') {
            const result = await mammoth.extractRawText({ path: filePath });
            const text = result.value.trim();
            return {
                text,
                preview: text.slice(0, 280),
                warnings: result.messages.map((m) => m.message),
            };
        }
        if (ext === '.xlsx' || ext === '.xls') {
            const wb = XLSX.readFile(filePath);
            const sections = [];
            for (const name of wb.SheetNames) {
                const sheet = wb.Sheets[name];
                const rows = XLSX.utils.sheet_to_json(sheet, {
                    defval: '',
                });
                if (rows.length === 0)
                    continue;
                const headers = Object.keys(rows[0]);
                sections.push(`# Sheet: ${name}`);
                sections.push(headers.join(' | '));
                for (const row of rows.slice(0, 200)) {
                    sections.push(headers.map((h) => String(row[h] ?? '')).join(' | '));
                }
                if (rows.length > 200) {
                    sections.push(`... (${rows.length - 200} thêm dòng chưa hiển thị)`);
                }
            }
            const text = sections.join('\n');
            return { text, preview: text.slice(0, 280), warnings };
        }
        if (ext === '.pdf') {
            // Lightweight text extraction for PDFs without heavy binary dependencies;
            // AI-based flashcard extraction also reads the raw PDF bytes directly via Gemini.
            const buffer = fs.readFileSync(filePath);
            const rawLatin = buffer.toString('latin1');
            const matches = rawLatin.match(/\(([^()]{3,120})\)\s*Tj/g) || [];
            const extracted = matches
                .map((m) => m.replace(/^\(|\)\s*Tj$/g, '').replace(/\\n/g, '\n'))
                .join(' ')
                .trim();
            if (extracted.length > 40) {
                return { text: extracted, preview: extracted.slice(0, 280), warnings };
            }
            const info = `Tài liệu PDF (${path.basename(filePath)}, ${(buffer.length / 1024).toFixed(1)} KB). Đã lưu cục bộ — có thể gửi trực tiếp tới AI để trích xuất từ vựng & flashcard.`;
            warnings.push('PDF có thể là bản scan hoặc nén luồng; dùng chức năng Tạo Flashcard bằng AI để phân tích đầy đủ.');
            return { text: info, preview: info, warnings };
        }
        const fallback = `Đã lưu tài liệu ${path.basename(filePath)} (${ext}).`;
        return { text: fallback, preview: fallback, warnings };
    }
    catch (err) {
        const message = err instanceof Error ? err.message : 'Không thể trích xuất văn bản';
        return {
            text: `Không thể tự động trích xuất nội dung: ${message}`,
            preview: message.slice(0, 200),
            warnings: [message],
        };
    }
}
export function parseStructuredCardsFromTable(filePath, extension) {
    const ext = extension.toLowerCase();
    if (ext === '.csv') {
        const raw = fs.readFileSync(filePath, 'utf-8');
        const wb = XLSX.read(raw, { type: 'string' });
        const sheet = wb.Sheets[wb.SheetNames[0]];
        return XLSX.utils.sheet_to_json(sheet, { defval: '' });
    }
    if (ext === '.xlsx' || ext === '.xls') {
        const wb = XLSX.readFile(filePath);
        const sheet = wb.Sheets[wb.SheetNames[0]];
        return XLSX.utils.sheet_to_json(sheet, { defval: '' });
    }
    return [];
}
