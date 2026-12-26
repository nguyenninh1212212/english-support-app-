import * as XLSX from 'xlsx';
import { downloadBlob } from './utils';

export type TemplateFormat = 'csv' | 'xlsx' | 'json' | 'txt';

export const FLASHCARD_SAMPLE_ROWS = [
  {
    word: 'resilient',
    ipa: '/rɪˈzɪl.jənt/',
    partOfSpeech: 'adjective',
    meaningVi: 'kiên cường, phục hồi nhanh',
    definitionEn: 'Able to recover quickly from difficult conditions.',
    example: 'Local ecosystems are resilient after seasonal flooding.',
    exampleTranslation: 'Hệ sinh thái địa phương phục hồi nhanh sau lũ lụt theo mùa.',
    synonyms: 'adaptable, durable',
    antonyms: 'fragile, vulnerable',
    topic: 'Academic',
    notes: 'Từ vựng IELTS Band 7+',
  },
  {
    word: 'mitigate',
    ipa: '/ˈmɪt.ɪ.ɡeɪt/',
    partOfSpeech: 'verb',
    meaningVi: 'giảm thiểu, làm dịu bớt',
    definitionEn: 'To make something less harmful or serious.',
    example: 'Public transit helps mitigate urban air pollution.',
    exampleTranslation: 'Giao thông công cộng giúp giảm thiểu ô nhiễm không khí đô thị.',
    synonyms: 'alleviate, reduce',
    antonyms: 'aggravate, intensify',
    topic: 'Environment',
    notes: 'Collocation: mitigate risks',
  },
];

export const QUIZ_SAMPLE_ROWS = [
  {
    question: 'What does the word "mitigate" mean?',
    optionA: 'To make a problem worse',
    optionB: 'To reduce the severity of a problem',
    optionC: 'To ignore an issue completely',
    optionD: 'To discover a new theory',
    answer: 'B',
    explanation: '"Mitigate" nghĩa là giảm thiểu mức độ nghiêm trọng của rủi ro hoặc thiệt hại.',
  },
  {
    question: 'Which word is a synonym for "resilient"?',
    optionA: 'Fragile',
    optionB: 'Ambiguous',
    optionC: 'Adaptable',
    optionD: 'Temporary',
    answer: 'C',
    explanation: '"Resilient" (kiên cường, phục hồi nhanh) đồng nghĩa gần nhất với "adaptable".',
  },
];

export const FLASHCARD_FORMAT_PREVIEWS: Record<TemplateFormat, string> = {
  csv: `word,ipa,partOfSpeech,meaningVi,definitionEn,example,exampleTranslation,synonyms,antonyms,topic,notes
resilient,/rɪˈzɪl.jənt/,adjective,kiên cường,"Able to recover quickly.","Ecosystems are resilient.","Hệ sinh thái phục hồi nhanh.","adaptable, durable","fragile",Academic,"IELTS Band 7+"
mitigate,/ˈmɪt.ɪ.ɡeɪt/,verb,giảm thiểu,"Make less harmful.","Trees mitigate heat.","Cây xanh giảm nhiệt.","reduce","aggravate",Environment,""`,
  xlsx: `Các cột Excel (hỗ trợ cả tiếng Anh và tiếng Việt):
word (hoặc Từ vựng) | ipa | partOfSpeech | meaningVi (Nghĩa tiếng Việt) | definitionEn | example | exampleTranslation | synonyms | antonyms | topic | notes

Mỗi dòng là 1 thẻ Flashcard. Bắt buộc có cột word (hoặc Từ vựng).`,
  json: `[
  {
    "word": "resilient",
    "ipa": "/rɪˈzɪl.jənt/",
    "partOfSpeech": "adjective",
    "meaningVi": "kiên cường, phục hồi nhanh",
    "definitionEn": "Able to recover quickly from difficult conditions.",
    "example": "Local ecosystems are resilient after flooding.",
    "exampleTranslation": "Hệ sinh thái phục hồi nhanh sau lũ.",
    "synonyms": ["adaptable", "durable"],
    "antonyms": ["fragile"],
    "topic": "Academic"
  }
]`,
  txt: `resilient | /rɪˈzɪl.jənt/ | kiên cường, phục hồi nhanh | Local ecosystems are resilient.
mitigate | /ˈmɪt.ɪ.ɡeɪt/ | giảm thiểu, làm dịu bớt | Public transit helps mitigate pollution.

Mỗi dòng theo dạng: từ | phiên âm | nghĩa tiếng Việt | câu ví dụ (ngăn cách bằng dấu |).`,
};

export const QUIZ_FORMAT_PREVIEWS: Record<TemplateFormat, string> = {
  csv: `question,optionA,optionB,optionC,optionD,answer,explanation
"What does mitigate mean?","Make worse","Reduce severity","Ignore","Discover",B,"Mitigate nghĩa là giảm thiểu."
"Synonym for resilient?","Fragile","Ambiguous","Adaptable","Temporary",C,"Đồng nghĩa với adaptable."`,
  xlsx: `Các cột Excel (hỗ trợ cả tiếng Anh và tiếng Việt):
question (Câu hỏi) | optionA (Đáp án A) | optionB (Đáp án B) | optionC (Đáp án C) | optionD (Đáp án D) | answer (Đáp án đúng: A/B/C/D hoặc nội dung) | explanation (Giải thích)

Mỗi dòng là 1 câu hỏi trắc nghiệm.`,
  json: `[
  {
    "prompt": "What does the word \\"mitigate\\" mean?",
    "options": [
      "To make a problem worse",
      "To reduce the severity of a problem",
      "To ignore an issue completely",
      "To discover a new theory"
    ],
    "answer": "To reduce the severity of a problem",
    "explanation": "Mitigate nghĩa là giảm thiểu mức độ nghiêm trọng."
  }
]`,
  txt: `Q: What does the word "mitigate" mean?
A. To make a problem worse
B. To reduce the severity of a problem
C. To ignore an issue completely
D. To discover a new theory
ANSWER: B
EXPLAIN: Mitigate nghĩa là giảm thiểu mức độ nghiêm trọng.

(Cách 1 dòng trống giữa các câu hỏi.)`,
};

export function downloadFlashcardTemplate(format: TemplateFormat): void {
  if (format === 'json') {
    const data = FLASHCARD_SAMPLE_ROWS.map((r) => ({
      ...r,
      synonyms: r.synonyms.split(',').map((s) => s.trim()),
      antonyms: r.antonyms.split(',').map((s) => s.trim()),
    }));
    downloadBlob(
      new Blob([JSON.stringify(data, null, 2)], { type: 'application/json;charset=utf-8' }),
      'mau-flashcards.json'
    );
    return;
  }
  if (format === 'txt') {
    const txt = FLASHCARD_SAMPLE_ROWS.map((r) => `${r.word} | ${r.ipa} | ${r.meaningVi} | ${r.example}`).join('\n');
    downloadBlob(new Blob([txt], { type: 'text/plain;charset=utf-8' }), 'mau-flashcards.txt');
    return;
  }
  const ws = XLSX.utils.json_to_sheet(FLASHCARD_SAMPLE_ROWS);
  if (format === 'csv') {
    const csv = XLSX.utils.sheet_to_csv(ws);
    downloadBlob(new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' }), 'mau-flashcards.csv');
    return;
  }
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Flashcards');
  const out = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
  downloadBlob(
    new Blob([out], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
    'mau-flashcards.xlsx'
  );
}

export function downloadQuizTemplate(format: TemplateFormat): void {
  if (format === 'json') {
    const data = QUIZ_SAMPLE_ROWS.map((r) => {
      const options = [r.optionA, r.optionB, r.optionC, r.optionD];
      const idx = ['A', 'B', 'C', 'D'].indexOf(r.answer);
      return {
        prompt: r.question,
        options,
        answer: options[idx] || r.optionA,
        explanation: r.explanation,
      };
    });
    downloadBlob(
      new Blob([JSON.stringify(data, null, 2)], { type: 'application/json;charset=utf-8' }),
      'mau-trac-nghiem.json'
    );
    return;
  }
  if (format === 'txt') {
    const txt = QUIZ_SAMPLE_ROWS.map(
      (r) =>
        `Q: ${r.question}\nA. ${r.optionA}\nB. ${r.optionB}\nC. ${r.optionC}\nD. ${r.optionD}\nANSWER: ${r.answer}\nEXPLAIN: ${r.explanation}`
    ).join('\n\n');
    downloadBlob(new Blob([txt], { type: 'text/plain;charset=utf-8' }), 'mau-trac-nghiem.txt');
    return;
  }
  const ws = XLSX.utils.json_to_sheet(QUIZ_SAMPLE_ROWS);
  if (format === 'csv') {
    const csv = XLSX.utils.sheet_to_csv(ws);
    downloadBlob(new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' }), 'mau-trac-nghiem.csv');
    return;
  }
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'TracNghiem');
  const out = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
  downloadBlob(
    new Blob([out], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
    'mau-trac-nghiem.xlsx'
  );
}
