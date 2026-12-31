import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';
import * as XLSX from 'xlsx';
import { jsPDF } from 'jspdf';
import type { Flashcard } from '../types/app';

export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const exp = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const val = bytes / Math.pow(1024, exp);
  return `${val >= 100 ? val.toFixed(0) : val.toFixed(1)} ${units[exp]}`;
}

export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '00:00';
  const total = Math.floor(seconds);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function formatShortDate(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
}

export function formatDateTime(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function getMediaUrl(scope: 'listening' | 'flashcards' | 'documents' | 'media', relativePath?: string): string {
  if (!relativePath) return '';
  const clean = relativePath.replace(/^\/+/, '');
  const encoded = clean.split('/').map(encodeURIComponent).join('/');
  if (typeof window !== 'undefined' && window.location.protocol === 'file:' && window.electronAPI?.isElectron) {
    return `local-media://${scope}/${encoded}`;
  }
  return `/api/media/${scope}/${encoded}`;
}

export function speakEnglishWord(
  text: string,
  options?: { lang?: 'en-US' | 'en-GB'; rate?: number }
): void {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  window.speechSynthesis.cancel();
  const utter = new SpeechSynthesisUtterance(text);
  utter.lang = options?.lang || 'en-US';
  utter.rate = options?.rate ?? 0.92;
  window.speechSynthesis.speak(utter);
}

export function downloadBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function exportCardsToFormat(
  cards: Flashcard[],
  deckTitle: string,
  format: 'json' | 'csv' | 'xlsx' | 'txt' | 'pdf'
): void {
  const baseName = deckTitle.replace(/[^\w\s-]+/g, '').trim().replace(/\s+/g, '-') || 'flashcards';

  if (format === 'json') {
    downloadBlob(new Blob([JSON.stringify(cards, null, 2)], { type: 'application/json' }), `${baseName}.json`);
    return;
  }

  if (format === 'txt') {
    const content = cards
      .map(
        (c, i) =>
          `${i + 1}. ${c.word} ${c.ipa} (${c.partOfSpeech})\n   Nghĩa: ${c.meaningVi}\n   Def: ${c.definitionEn}\n   Ví dụ: ${c.example}\n   Dịch: ${c.exampleTranslation}`
      )
      .join('\n\n');
    downloadBlob(new Blob([content], { type: 'text/plain;charset=utf-8' }), `${baseName}.txt`);
    return;
  }

  const rows = cards.map((c) => ({
    word: c.word,
    ipa: c.ipa,
    partOfSpeech: c.partOfSpeech,
    meaningVi: c.meaningVi,
    definitionEn: c.definitionEn,
    example: c.example,
    exampleTranslation: c.exampleTranslation,
    synonyms: c.synonyms.join(', '),
    antonyms: c.antonyms.join(', '),
    topic: c.topic,
    notes: c.notes,
  }));

  if (format === 'csv') {
    const ws = XLSX.utils.json_to_sheet(rows);
    const csv = XLSX.utils.sheet_to_csv(ws);
    downloadBlob(new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' }), `${baseName}.csv`);
    return;
  }

  if (format === 'xlsx') {
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Flashcards');
    const out = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
    downloadBlob(
      new Blob([out], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
      `${baseName}.xlsx`
    );
    return;
  }

  if (format === 'pdf') {
    const doc = new jsPDF({ unit: 'pt', format: 'a4' });
    doc.setFontSize(16);
    doc.text(deckTitle, 40, 48);
    doc.setFontSize(9);
    doc.text(`Exported ${new Date().toLocaleDateString()} - ${cards.length} cards`, 40, 64);

    let y = 92;
    for (let i = 0; i < cards.length; i++) {
      const c = cards[i];
      if (y > 760) {
        doc.addPage();
        y = 48;
      }
      doc.setFontSize(11);
      doc.setFont('helvetica', 'bold');
      doc.text(`${i + 1}. ${c.word}  (${c.partOfSpeech})`, 40, y);
      y += 14;
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9.5);
      const lines = doc.splitTextToSize(
        `Meaning: ${c.definitionEn || c.meaningVi}\nExample: ${c.example}`,
        515
      );
      doc.text(lines, 48, y);
      y += lines.length * 12 + 12;
    }
    doc.save(`${baseName}.pdf`);
  }
}

export function shuffleArray<T>(items: T[]): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}
