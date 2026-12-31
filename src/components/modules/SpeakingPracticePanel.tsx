import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  Mic,
  MicOff,
  RotateCcw,
  Square,
  Volume2,
  X,
} from 'lucide-react';
import { evaluateSpokenText, type SpeechEvalResult } from '../../lib/speaking-eval';
import { cn, getMediaUrl, speakEnglishWord } from '../../lib/utils';
import type { Flashcard } from '../../types/app';
import { Button } from '../ui/primitives';

interface BrowserSpeechRecognitionEvent {
  results: ArrayLike<{
    isFinal: boolean;
    0: { transcript: string };
  }>;
}

interface BrowserSpeechRecognitionErrorEvent {
  error: string;
}

interface BrowserSpeechRecognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((e: BrowserSpeechRecognitionEvent) => void) | null;
  onerror: ((e: BrowserSpeechRecognitionErrorEvent) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionCtor = new () => BrowserSpeechRecognition;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return win.SpeechRecognition || win.webkitSpeechRecognition || null;
}

function formatRecTime(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function SpeakingPracticePanel({
  card,
  alreadyGraded,
  onGraded,
  onNext,
}: {
  card: Flashcard;
  alreadyGraded: 'idle' | 'correct' | 'wrong';
  onGraded: (passed: boolean, accuracy?: number) => void;
  onNext: () => void;
}) {
  const hasExample = Boolean(card.example && card.example.trim().length > 0);
  const [targetType, setTargetType] = useState<'word' | 'sentence'>(hasExample ? 'sentence' : 'word');
  const [accent, setAccent] = useState<'en-US' | 'en-GB'>('en-US');
  const [rate, setRate] = useState<number>(1);

  const [isListening, setIsListening] = useState(false);
  const [liveTranscript, setLiveTranscript] = useState('');
  const [evalResult, setEvalResult] = useState<SpeechEvalResult | null>(null);
  const [speechError, setSpeechError] = useState<string | null>(null);

  const [isRecording, setIsRecording] = useState(false);
  const [recSeconds, setRecSeconds] = useState(0);
  const [recordedUrl, setRecordedUrl] = useState<string | null>(null);
  const [micError, setMicError] = useState<string | null>(null);

  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const recTimerRef = useRef<number | null>(null);
  const finalTranscriptRef = useRef<string>('');
  const recordedUrlRef = useRef<string | null>(null);

  const effectiveTargetType = targetType === 'sentence' && hasExample ? 'sentence' : 'word';
  const targetText = effectiveTargetType === 'sentence' ? (card.example || card.word).trim() : card.word.trim();
  const speechSupported = Boolean(getSpeechRecognitionCtor());

  const stopRecordingCleanup = useCallback(() => {
    if (recTimerRef.current) {
      window.clearInterval(recTimerRef.current);
      recTimerRef.current = null;
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      try {
        mediaRecorderRef.current.stop();
      } catch {
        // ignore stop errors
      }
    }
    mediaRecorderRef.current = null;
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      mediaStreamRef.current = null;
    }
    setIsRecording(false);
  }, []);

  const stopRecognitionCleanup = useCallback(() => {
    if (recognitionRef.current) {
      try {
        recognitionRef.current.abort();
      } catch {
        // ignore abort errors
      }
      recognitionRef.current = null;
    }
    setIsListening(false);
  }, []);

  // Reset local state whenever switching card or target type
  useEffect(() => {
    stopRecognitionCleanup();
    stopRecordingCleanup();
    setLiveTranscript('');
    setEvalResult(null);
    setSpeechError(null);
    setMicError(null);
    setRecSeconds(0);
    if (recordedUrlRef.current) {
      URL.revokeObjectURL(recordedUrlRef.current);
      recordedUrlRef.current = null;
    }
    setRecordedUrl(null);
  }, [card.id, effectiveTargetType, stopRecognitionCleanup, stopRecordingCleanup]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      stopRecognitionCleanup();
      stopRecordingCleanup();
      if (recordedUrlRef.current) {
        URL.revokeObjectURL(recordedUrlRef.current);
        recordedUrlRef.current = null;
      }
    };
  }, [stopRecognitionCleanup, stopRecordingCleanup]);

  const handlePlaySample = () => {
    if (effectiveTargetType === 'word' && card.audioRelativePath) {
      const audio = new Audio(getMediaUrl('flashcards', card.audioRelativePath));
      audio.playbackRate = rate;
      audio.play().catch(() => speakEnglishWord(targetText, { lang: accent, rate }));
      return;
    }
    speakEnglishWord(targetText, { lang: accent, rate });
  };

  const finalizeEvaluation = (transcript: string) => {
    const clean = transcript.trim();
    if (!clean) {
      setSpeechError('Chưa nghe rõ giọng nói. Hãy thử nói gần micro hơn hoặc ghi âm tự kiểm tra.');
      return;
    }
    const result = evaluateSpokenText(targetText, clean, 80);
    setEvalResult(result);
    onGraded(result.passed, result.accuracy);
  };

  const startSpeechCheck = () => {
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      setSpeechError(
        'Môi trường hiện tại không hỗ trợ chấm giọng nói tự động. Bạn vẫn có thể nghe mẫu, ghi âm, nghe lại và tự chấm Đạt / Chưa đạt.'
      );
      return;
    }
    stopRecordingCleanup();
    stopRecognitionCleanup();
    setSpeechError(null);
    setEvalResult(null);
    setLiveTranscript('');
    finalTranscriptRef.current = '';

    try {
      const rec = new Ctor();
      rec.lang = accent;
      rec.continuous = effectiveTargetType === 'sentence';
      rec.interimResults = true;

      rec.onresult = (event) => {
        let full = '';
        for (let i = 0; i < event.results.length; i++) {
          full += `${event.results[i][0]?.transcript || ''} `;
        }
        const trimmed = full.trim();
        finalTranscriptRef.current = trimmed;
        setLiveTranscript(trimmed);
      };

      rec.onerror = (event) => {
        if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
          setSpeechError('Trình duyệt chưa được cấp quyền sử dụng micro.');
        } else if (event.error === 'network') {
          setSpeechError(
            'Chấm giọng nói tự động cần kết nối mạng (hoặc bị chặn trong bản desktop). Bạn vẫn có thể dùng nút Ghi âm ngoại tuyến bên cạnh để tự luyện và nghe lại.'
          );
        } else if (event.error === 'no-speech') {
          setSpeechError('Chưa nhận được âm thanh từ micro. Hãy thử nói rõ hơn.');
        } else if (event.error !== 'aborted') {
          setSpeechError(`Không thể nhận diện giọng nói (${event.error}).`);
        }
        setIsListening(false);
        recognitionRef.current = null;
      };

      rec.onend = () => {
        setIsListening(false);
        recognitionRef.current = null;
        if (finalTranscriptRef.current) {
          finalizeEvaluation(finalTranscriptRef.current);
        }
      };

      recognitionRef.current = rec;
      setIsListening(true);
      rec.start();
    } catch {
      setIsListening(false);
      setSpeechError('Không khởi động được nhận diện giọng nói. Hãy thử ghi âm ngoại tuyến.');
    }
  };

  const stopSpeechCheck = () => {
    if (recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch {
        stopRecognitionCleanup();
      }
    }
  };

  const startRecording = async () => {
    stopRecognitionCleanup();
    stopRecordingCleanup();
    setMicError(null);
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setMicError('Thiết bị này không hỗ trợ ghi âm trực tiếp qua micro.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaStreamRef.current = stream;
      chunksRef.current = [];
      const recorder = new MediaRecorder(stream);
      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) chunksRef.current.push(e.data);
      };
      recorder.onstop = () => {
        if (chunksRef.current.length > 0) {
          const blob = new Blob(chunksRef.current, { type: recorder.mimeType || 'audio/webm' });
          if (recordedUrlRef.current) {
            URL.revokeObjectURL(recordedUrlRef.current);
          }
          const url = URL.createObjectURL(blob);
          recordedUrlRef.current = url;
          setRecordedUrl(url);
        }
        if (mediaStreamRef.current) {
          mediaStreamRef.current.getTracks().forEach((t) => t.stop());
          mediaStreamRef.current = null;
        }
        setIsRecording(false);
      };
      mediaRecorderRef.current = recorder;
      setRecSeconds(0);
      setIsRecording(true);
      recorder.start();
      recTimerRef.current = window.setInterval(() => {
        setRecSeconds((s) => s + 1);
      }, 1000);
    } catch {
      stopRecordingCleanup();
      setMicError('Không truy cập được micro. Hãy kiểm tra quyền micro của ứng dụng/trình duyệt.');
    }
  };

  const stopRecording = () => {
    if (recTimerRef.current) {
      window.clearInterval(recTimerRef.current);
      recTimerRef.current = null;
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    } else {
      stopRecordingCleanup();
    }
  };

  return (
    <div className="rounded-xl border border-[#E2E8F0] bg-white p-7 space-y-6 dark:border-[#262D38] dark:bg-[#161B22]">
      {/* Mode & Audio controls */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E8F0] pb-4 dark:border-[#21262D]">
        <div
          role="radiogroup"
          aria-label="Nội dung luyện nói"
          className="inline-flex items-center rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-0.5 dark:border-[#30363D] dark:bg-[#0D1117]"
        >
          <button
            type="button"
            role="radio"
            aria-checked={effectiveTargetType === 'word'}
            onClick={() => setTargetType('word')}
            className={cn(
              'rounded-md px-3 py-1 text-xs font-medium transition-colors cursor-pointer',
              effectiveTargetType === 'word'
                ? 'bg-white text-[#1D4ED8] shadow-xs dark:bg-[#161B22] dark:text-[#93C5FD]'
                : 'text-[#64748B] hover:text-[#0F172A] dark:text-[#8B949E] dark:hover:text-[#F8FAFC]'
            )}
          >
            Luyện từ
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={effectiveTargetType === 'sentence'}
            disabled={!hasExample}
            onClick={() => setTargetType('sentence')}
            title={hasExample ? 'Đọc cả câu ví dụ tiếng Anh' : 'Thẻ này chưa có câu ví dụ'}
            className={cn(
              'rounded-md px-3 py-1 text-xs font-medium transition-colors cursor-pointer disabled:cursor-not-allowed disabled:opacity-40',
              effectiveTargetType === 'sentence'
                ? 'bg-white text-[#1D4ED8] shadow-xs dark:bg-[#161B22] dark:text-[#93C5FD]'
                : 'text-[#64748B] hover:text-[#0F172A] dark:text-[#8B949E] dark:hover:text-[#F8FAFC]'
            )}
          >
            Luyện câu ví dụ
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <div className="inline-flex items-center rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-0.5 dark:border-[#30363D] dark:bg-[#0D1117]">
            {(['en-US', 'en-GB'] as const).map((code) => (
              <button
                key={code}
                type="button"
                onClick={() => setAccent(code)}
                className={cn(
                  'rounded-md px-2 py-1 text-[11px] font-medium cursor-pointer transition-colors',
                  accent === code
                    ? 'bg-white text-[#0F172A] shadow-xs dark:bg-[#161B22] dark:text-[#F8FAFC]'
                    : 'text-[#64748B] dark:text-[#8B949E]'
                )}
              >
                {code === 'en-US' ? 'US' : 'UK'}
              </button>
            ))}
          </div>

          <div className="inline-flex items-center rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-0.5 dark:border-[#30363D] dark:bg-[#0D1117] tabular-nums">
            {[0.75, 1, 1.25].map((speed) => (
              <button
                key={speed}
                type="button"
                onClick={() => setRate(speed)}
                className={cn(
                  'rounded-md px-2 py-1 text-[11px] font-medium cursor-pointer transition-colors',
                  rate === speed
                    ? 'bg-white text-[#0F172A] shadow-xs dark:bg-[#161B22] dark:text-[#F8FAFC]'
                    : 'text-[#64748B] dark:text-[#8B949E]'
                )}
              >
                {speed}×
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Target prompt */}
      <div className="space-y-2 text-center py-2">
        <div className="text-xs text-[#64748B] dark:text-[#8B949E]">
          {effectiveTargetType === 'sentence' ? 'Đọc to câu tiếng Anh sau' : 'Đọc to từ tiếng Anh sau'}
        </div>
        <div
          className={cn(
            'font-display font-bold text-[#0F172A] dark:text-[#F8FAFC]',
            effectiveTargetType === 'sentence' ? 'text-xl leading-relaxed' : 'text-4xl tracking-tight'
          )}
        >
          {evalResult ? (
            <span className="inline-flex flex-wrap items-center justify-center gap-x-1.5 gap-y-1">
              {evalResult.tokens.map((tok, i) => (
                <span
                  key={`${tok.word}-${i}`}
                  className={cn(
                    tok.matched
                      ? 'text-[#15803D] dark:text-[#4ADE80]'
                      : 'text-[#DC2626] underline decoration-wavy decoration-[#DC2626]/70 underline-offset-4 dark:text-[#F87171]'
                  )}
                >
                  {tok.word}
                </span>
              ))}
            </span>
          ) : (
            targetText
          )}
        </div>
        {effectiveTargetType === 'word' && card.ipa && (
          <div className="font-mono text-sm text-[#64748B] dark:text-[#8B949E]">{card.ipa}</div>
        )}
        <div className="text-sm text-[#475569] dark:text-[#94A3B8]">
          {effectiveTargetType === 'sentence' ? card.exampleTranslation || card.meaningVi : card.meaningVi}
        </div>
      </div>

      {/* Main actions */}
      <div className="flex flex-wrap items-center justify-center gap-2.5">
        <Button type="button" variant="outline" onClick={handlePlaySample}>
          <Volume2 className="h-4 w-4" />
          Nghe mẫu
        </Button>

        {!isListening ? (
          <Button
            type="button"
            variant="primary"
            disabled={!speechSupported && isRecording}
            onClick={startSpeechCheck}
          >
            <Mic className="h-4 w-4" />
            Nói &amp; Chấm điểm
          </Button>
        ) : (
          <Button
            type="button"
            variant="outline"
            onClick={stopSpeechCheck}
            className="border-[#DC2626] text-[#DC2626] hover:bg-[#FEF2F2] dark:border-[#F87171] dark:text-[#F87171] dark:hover:bg-[#450A0A]/40"
          >
            <Square className="h-3.5 w-3.5 fill-current" />
            Dừng chấm
          </Button>
        )}

        {!isRecording ? (
          <Button type="button" variant="outline" onClick={() => void startRecording()}>
            <Mic className="h-4 w-4" />
            Ghi âm tự nghe lại
          </Button>
        ) : (
          <Button
            type="button"
            variant="outline"
            onClick={stopRecording}
            className="border-[#DC2626] text-[#DC2626] hover:bg-[#FEF2F2] dark:border-[#F87171] dark:text-[#F87171] dark:hover:bg-[#450A0A]/40 tabular-nums"
          >
            <Square className="h-3.5 w-3.5 fill-current" />
            Dừng ghi ({formatRecTime(recSeconds)})
          </Button>
        )}
      </div>

      {/* Live transcript */}
      {isListening && (
        <div className="rounded-lg border border-[#93C5FD] bg-[#EFF6FF] px-4 py-3 text-center text-sm text-[#1D4ED8] dark:border-[#3B82F6]/50 dark:bg-[#1D4ED8]/15 dark:text-[#93C5FD]">
          {liveTranscript ? `Đang nghe: “${liveTranscript}”` : 'Đang lắng nghe... hãy đọc to vào micro.'}
        </div>
      )}

      {/* Evaluation result */}
      {evalResult && (
        <div
          className={cn(
            'rounded-lg border px-4 py-3 text-sm space-y-1',
            evalResult.passed
              ? 'border-[#BBF7D0] bg-[#F0FDF4] text-[#166534] dark:border-[#14532D] dark:bg-[#052E16] dark:text-[#86EFAC]'
              : 'border-[#FECACA] bg-[#FEF2F2] text-[#991B1B] dark:border-[#7F1D1D] dark:bg-[#450A0A] dark:text-[#FCA5A5]'
          )}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 font-semibold">
              {evalResult.passed ? <Check className="h-4 w-4" /> : <X className="h-4 w-4" />}
              {evalResult.passed ? 'Phát âm tốt!' : 'Cần luyện thêm'}
            </span>
            <span className="font-mono text-xs font-semibold tabular-nums">
              Khớp {evalResult.matchedCount}/{evalResult.totalCount} từ ({evalResult.accuracy}%)
            </span>
          </div>
          <div className="text-xs opacity-90">
            Máy nghe được: <strong>“{evalResult.transcript}”</strong>
          </div>
        </div>
      )}

      {/* Recorded playback */}
      {recordedUrl && (
        <div className="rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-3.5 space-y-2 dark:border-[#262D38] dark:bg-[#0D1117]">
          <div className="flex items-center justify-between gap-2 text-xs text-[#64748B] dark:text-[#8B949E]">
            <span>Bản ghi âm của bạn</span>
            <button
              type="button"
              onClick={() => void startRecording()}
              className="inline-flex items-center gap-1 font-medium text-[#1D4ED8] hover:underline dark:text-[#60A5FA] cursor-pointer"
            >
              <RotateCcw className="h-3 w-3" />
              Ghi lại
            </button>
          </div>
          <audio controls src={recordedUrl} className="h-9 w-full" />
        </div>
      )}

      {/* Errors / fallback guidance */}
      {(speechError || micError) && (
        <div className="flex items-start gap-2 rounded-lg border border-[#FDE68A] bg-[#FFFBEB] px-3.5 py-2.5 text-xs text-[#92400E] dark:border-[#78350F] dark:bg-[#451A03]/30 dark:text-[#FCD34D]">
          <MicOff className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>{speechError || micError}</span>
        </div>
      )}

      {/* Self-rating & Next */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#E2E8F0] pt-4 dark:border-[#21262D]">
        <div className="flex items-center gap-2">
          <span className="text-xs text-[#64748B] dark:text-[#8B949E]">Tự đánh giá:</span>
          <button
            type="button"
            onClick={() => onGraded(false)}
            className={cn(
              'inline-flex items-center gap-1 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer',
              alreadyGraded === 'wrong'
                ? 'border-[#DC2626] bg-[#FEF2F2] text-[#B91C1C] dark:border-[#F87171] dark:bg-[#450A0A]/40 dark:text-[#FCA5A5]'
                : 'border-[#CBD5E1] text-[#475569] hover:border-[#DC2626] hover:text-[#B91C1C] dark:border-[#30363D] dark:text-[#C9D1D9]'
            )}
          >
            <X className="h-3.5 w-3.5" />
            Chưa đạt
          </button>
          <button
            type="button"
            onClick={() => onGraded(true)}
            className={cn(
              'inline-flex items-center gap-1 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer',
              alreadyGraded === 'correct'
                ? 'border-[#16A34A] bg-[#F0FDF4] text-[#15803D] dark:border-[#4ADE80] dark:bg-[#052E16]/50 dark:text-[#86EFAC]'
                : 'border-[#CBD5E1] text-[#475569] hover:border-[#16A34A] hover:text-[#15803D] dark:border-[#30363D] dark:text-[#C9D1D9]'
            )}
          >
            <Check className="h-3.5 w-3.5" />
            Đạt
          </button>
        </div>

        <Button type="button" variant="primary" onClick={onNext}>
          {alreadyGraded === 'idle' ? 'Bỏ qua / Câu tiếp' : 'Câu tiếp theo'}
        </Button>
      </div>
    </div>
  );
}
