import { memo, useEffect, useMemo, useRef, useState } from 'react';
import {
  Play,
  Pause,
  RotateCcw,
  Square,
  Sparkles,
  Dices,
  Timer,
  Minus,
  Plus,
  Check,
  Copy,
  Link2,
  Columns3,
  Rows3,
  Star,
  CheckCircle2,
  Clock,
  AlertCircle,
  TableProperties,
  X,
} from 'lucide-react';
import {
  BINGO_LETTERS,
  DEFAULT_READY_COOLDOWN_SEC,
  MAX_AUTO_DRAW_SEC,
  MAX_READY_COOLDOWN_SEC,
  MIN_AUTO_DRAW_SEC,
  MIN_READY_COOLDOWN_SEC,
  clampAutoDrawInterval,
  formatBingoCall,
  formatCountdownTime,
  getBingoLetter,
  type AutoDrawState,
  type BingoLetter,
  type GameStatus,
  type PublicPlayer,
  type ReadyCountdownState,
  type RoomSettings,
} from '../types/bingo';
import { useReadyCountdownSeconds } from '../utils/useReadyCountdown';

export type HistoryViewMode = 'classic' | 'vertical';

export const HISTORY_VIEW_STORAGE_KEY = 'bingo_party_history_view_v1';

export function loadHistoryViewMode(): HistoryViewMode {
  try {
    if (typeof localStorage === 'undefined') return 'classic';
    const saved = localStorage.getItem(HISTORY_VIEW_STORAGE_KEY);
    if (saved === 'vertical') return 'vertical';
    return 'classic';
  } catch {
    return 'classic';
  }
}

export function saveHistoryViewMode(mode: HistoryViewMode): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(HISTORY_VIEW_STORAGE_KEY, mode);
  } catch {
    // Ignore storage quota/privacy mode errors
  }
}

export const VERTICAL_BINGO_ROWS: ReadonlyArray<
  ReadonlyArray<{ letter: BingoLetter; number: number }>
> = Array.from({ length: 15 }, (_, rowIdx) =>
  BINGO_LETTERS.map((letter, colIdx) => ({
    letter,
    number: colIdx * 15 + rowIdx + 1,
  })),
);

interface CallerPanelProps {
  status: GameStatus;
  currentNumber: number | null;
  drawnNumbers: number[];
  isHost: boolean;
  roomCode?: string;
  roundNumber?: number;
  players?: PublicPlayer[];
  settings: RoomSettings;
  autoDraw: AutoDrawState;
  readyCountdown?: ReadyCountdownState;
  onStartGame: () => void;
  onPauseGame: () => void;
  onResumeGame: () => void;
  onDrawNumber: () => void;
  onSetAutoDraw: (payload: { enabled?: boolean; intervalSec?: number }) => void;
  onStartReadyCountdown?: (
    durationSec?: number,
  ) => Promise<{ ok: boolean; error?: string }>;
  onSetReadyCountdownDuration?: (
    durationSec: number,
  ) => Promise<{ ok: boolean; error?: string }>;
  onRestartGame: () => void;
  onEndGame: () => void;
  onUpdateSettings: (
    partial: Partial<RoomSettings>,
  ) => Promise<{ ok: boolean; error?: string }> | void;
  onOpenRoundRecords?: () => void;
}

const LETTER_COLORS: Record<BingoLetter, string> = {
  B: 'bg-blue-600 text-white border-blue-700',
  I: 'bg-rose-600 text-white border-rose-700',
  N: 'bg-amber-500 text-slate-950 border-amber-600',
  G: 'bg-emerald-600 text-white border-emerald-700',
  O: 'bg-violet-600 text-white border-violet-700',
};

const LETTER_RING: Record<BingoLetter, string> = {
  B: 'border-blue-600 text-blue-700 bg-blue-50',
  I: 'border-rose-600 text-rose-700 bg-rose-50',
  N: 'border-amber-500 text-amber-800 bg-amber-50',
  G: 'border-emerald-600 text-emerald-700 bg-emerald-50',
  O: 'border-violet-600 text-violet-700 bg-violet-50',
};

const STATUS_DISPLAY: Record<GameStatus, { label: string; tone: string }> = {
  waiting: { label: 'รอเจ้าของห้องเริ่มเกม', tone: 'text-slate-600' },
  playing: { label: 'กำลังเล่น — ติ๊กเลขที่ออกให้อัตโนมัติ', tone: 'text-emerald-700' },
  paused: { label: 'หยุดเกมชั่วคราว', tone: 'text-amber-700' },
  finished: { label: 'จบรอบแล้ว', tone: 'text-violet-700' },
};

export const CallerPanel = memo(function CallerPanel({
  status,
  currentNumber,
  drawnNumbers,
  isHost,
  roomCode,
  roundNumber = 1,
  players = [],
  settings,
  autoDraw,
  readyCountdown,
  onStartGame,
  onPauseGame,
  onResumeGame,
  onDrawNumber,
  onSetAutoDraw,
  onStartReadyCountdown,
  onSetReadyCountdownDuration,
  onRestartGame,
  onEndGame,
  onUpdateSettings,
  onOpenRoundRecords,
}: CallerPanelProps) {
  const drawnSet = useMemo(() => new Set(drawnNumbers), [drawnNumbers]);
  const recentNumbers = useMemo(() => [...drawnNumbers].reverse(), [drawnNumbers]);
  const currentLetter = currentNumber ? getBingoLetter(currentNumber) : null;

  const competingPlayers = useMemo(
    () => players.filter((p) => !p.isHost && p.role !== 'spectator'),
    [players],
  );
  const readyPlayersCount = useMemo(
    () => competingPlayers.filter((p) => p.isReady).length,
    [competingPlayers],
  );
  const notReadyPlayers = useMemo(
    () => competingPlayers.filter((p) => !p.isReady),
    [competingPlayers],
  );
  const canStartRound = competingPlayers.length > 0 && notReadyPlayers.length === 0;
  const isNextRoundContext = status === 'finished' || roundNumber > 1;

  const [localInterval, setLocalInterval] = useState<number>(autoDraw.intervalSec);
  const [intervalInput, setIntervalInput] = useState<string>(String(autoDraw.intervalSec));
  const [countdownSec, setCountdownSec] = useState<number | null>(null);
  const [savingAutoMark, setSavingAutoMark] = useState(false);
  const [pendingAutoMark, setPendingAutoMark] = useState<boolean | null>(null);
  const [autoMarkError, setAutoMarkError] = useState<string | null>(null);
  const [savingHighlightOneAway, setSavingHighlightOneAway] = useState(false);
  const [pendingHighlightOneAway, setPendingHighlightOneAway] = useState<boolean | null>(null);
  const [highlightOneAwayError, setHighlightOneAwayError] = useState<string | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [historyView, setHistoryView] = useState<HistoryViewMode>(() =>
    loadHistoryViewMode(),
  );
  const serverCooldownDuration =
    readyCountdown?.durationSec ?? DEFAULT_READY_COOLDOWN_SEC;
  const [cooldownInput, setCooldownInput] = useState<string>(() =>
    String(serverCooldownDuration),
  );
  const [cooldownError, setCooldownError] = useState<string | null>(null);
  const [cooldownSubmitting, setCooldownSubmitting] = useState(false);
  const readyRemainingSec = useReadyCountdownSeconds(readyCountdown, status);
  const lastLocalEditAtRef = useRef<number>(0);
  const cooldownInputFocusedRef = useRef<boolean>(false);
  const lastCooldownEditAtRef = useRef<number>(0);
  const deadlineRef = useRef<number | null>(null);
  const [pendingConfirmAction, setPendingConfirmAction] = useState<'restart' | 'end' | null>(null);
  const copyCodeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const copyLinkTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (copyCodeTimerRef.current) clearTimeout(copyCodeTimerRef.current);
      if (copyLinkTimerRef.current) clearTimeout(copyLinkTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (status !== 'playing' && status !== 'paused') {
      setPendingConfirmAction(null);
    }
  }, [status]);

  useEffect(() => {
    if (!pendingConfirmAction) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPendingConfirmAction(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [pendingConfirmAction]);

  const handleConfirmAction = () => {
    const action = pendingConfirmAction;
    setPendingConfirmAction(null);
    if (action === 'restart') {
      onRestartGame();
    } else if (action === 'end') {
      onEndGame();
    }
  };

  const handleCopyCode = async () => {
    if (!isHost || !roomCode) return;
    try {
      await navigator.clipboard.writeText(roomCode);
      setCopiedCode(true);
      if (copyCodeTimerRef.current) clearTimeout(copyCodeTimerRef.current);
      copyCodeTimerRef.current = setTimeout(() => setCopiedCode(false), 1800);
    } catch {
      // Clipboard fallback ignored
    }
  };

  const handleCopyLink = async () => {
    if (!isHost || !roomCode) return;
    try {
      const url = `${window.location.origin}/?room=${roomCode}`;
      await navigator.clipboard.writeText(url);
      setCopiedLink(true);
      if (copyLinkTimerRef.current) clearTimeout(copyLinkTimerRef.current);
      copyLinkTimerRef.current = setTimeout(() => setCopiedLink(false), 1800);
    } catch {
      // Clipboard fallback ignored
    }
  };

  const serverAutoMark = settings.autoMarkEnabled !== false;
  const effectiveAutoMark = pendingAutoMark !== null ? pendingAutoMark : serverAutoMark;

  useEffect(() => {
    setPendingAutoMark(null);
  }, [serverAutoMark]);

  const handleToggleAutoMark = async () => {
    if (!isHost || savingAutoMark) return;
    const nextValue = !serverAutoMark;
    setSavingAutoMark(true);
    setPendingAutoMark(nextValue);
    setAutoMarkError(null);
    try {
      const result = await onUpdateSettings({ autoMarkEnabled: nextValue });
      if (result && !result.ok) {
        setPendingAutoMark(null);
        setAutoMarkError(result.error ?? 'ไม่สามารถบันทึกการตั้งค่าติ๊กอัตโนมัติได้');
      } else {
        setPendingAutoMark(null);
      }
    } catch {
      setPendingAutoMark(null);
      setAutoMarkError('ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์เพื่อบันทึกการตั้งค่าได้');
    } finally {
      setSavingAutoMark(false);
    }
  };

  const serverHighlightOneAway = settings.highlightOneAwayEnabled !== false;
  const effectiveHighlightOneAway =
    pendingHighlightOneAway !== null ? pendingHighlightOneAway : serverHighlightOneAway;

  useEffect(() => {
    setPendingHighlightOneAway(null);
  }, [serverHighlightOneAway]);

  const handleToggleHighlightOneAway = async () => {
    if (!isHost || savingHighlightOneAway) return;
    const nextValue = !serverHighlightOneAway;
    setSavingHighlightOneAway(true);
    setPendingHighlightOneAway(nextValue);
    setHighlightOneAwayError(null);
    try {
      const result = await onUpdateSettings({ highlightOneAwayEnabled: nextValue });
      if (result && !result.ok) {
        setPendingHighlightOneAway(null);
        setHighlightOneAwayError(
          result.error ?? 'ไม่สามารถบันทึกการตั้งค่าไฮไลท์ช่องที่รอบิงโกได้',
        );
      } else {
        setPendingHighlightOneAway(null);
      }
    } catch {
      setPendingHighlightOneAway(null);
      setHighlightOneAwayError('ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์เพื่อบันทึกการตั้งค่าได้');
    } finally {
      setSavingHighlightOneAway(false);
    }
  };

  const handleChangeHistoryView = (mode: HistoryViewMode) => {
    setHistoryView(mode);
    saveHistoryViewMode(mode);
  };

  useEffect(() => {
    if (Date.now() - lastLocalEditAtRef.current < 400) return;
    setLocalInterval(autoDraw.intervalSec);
    setIntervalInput(String(autoDraw.intervalSec));
  }, [autoDraw.intervalSec]);

  useEffect(() => {
    if (cooldownInputFocusedRef.current) return;
    if (Date.now() - lastCooldownEditAtRef.current < 400) return;
    setCooldownInput(String(serverCooldownDuration));
  }, [serverCooldownDuration]);

  const parseCooldownDuration = (
    raw: string,
  ): { valid: true; value: number } | { valid: false; error: string } => {
    const trimmed = raw.trim();
    if (!trimmed || !/^\d+$/.test(trimmed)) {
      return {
        valid: false,
        error: 'เวลาเตรียมพร้อมต้องเป็นจำนวนเต็มมากกว่า 0 วินาที',
      };
    }
    const parsed = Number(trimmed);
    if (
      !Number.isInteger(parsed) ||
      parsed < MIN_READY_COOLDOWN_SEC ||
      parsed > MAX_READY_COOLDOWN_SEC
    ) {
      return {
        valid: false,
        error:
          parsed > MAX_READY_COOLDOWN_SEC
            ? `เวลาเตรียมพร้อมต้องไม่เกิน ${MAX_READY_COOLDOWN_SEC} วินาที`
            : 'เวลาเตรียมพร้อมต้องเป็นจำนวนเต็มมากกว่า 0 วินาที',
      };
    }
    return { valid: true, value: parsed };
  };

  const handleCooldownInputBlur = async () => {
    cooldownInputFocusedRef.current = false;
    const result = parseCooldownDuration(cooldownInput);
    if (!result.valid) {
      setCooldownError(result.error);
      return;
    }
    setCooldownError(null);
    setCooldownInput(String(result.value));
    if (result.value !== serverCooldownDuration && onSetReadyCountdownDuration) {
      lastCooldownEditAtRef.current = Date.now();
      const res = await onSetReadyCountdownDuration(result.value);
      if (!res.ok && res.error) {
        setCooldownError(res.error);
      }
    }
  };

  const handleStartCountdownClick = async () => {
    if (!onStartReadyCountdown || cooldownSubmitting) return;
    const result = parseCooldownDuration(cooldownInput);
    if (!result.valid) {
      setCooldownError(result.error);
      return;
    }
    setCooldownError(null);
    setCooldownInput(String(result.value));
    setCooldownSubmitting(true);
    try {
      const res = await onStartReadyCountdown(result.value);
      if (!res.ok && res.error) {
        setCooldownError(res.error);
      }
    } finally {
      setCooldownSubmitting(false);
    }
  };

  useEffect(() => {
    if (
      !isHost ||
      !autoDraw.enabled ||
      status !== 'playing' ||
      autoDraw.remainingMs === null ||
      drawnNumbers.length >= 75
    ) {
      deadlineRef.current = null;
      setCountdownSec(null);
      return;
    }

    deadlineRef.current = Date.now() + autoDraw.remainingMs;
    const updateCountdown = () => {
      if (deadlineRef.current === null) return;
      const msLeft = deadlineRef.current - Date.now();
      setCountdownSec(msLeft <= 0 ? 0 : Math.ceil(msLeft / 1000));
    };

    updateCountdown();
    const timer = setInterval(updateCountdown, 200);
    return () => clearInterval(timer);
  }, [
    isHost,
    autoDraw.enabled,
    autoDraw.intervalSec,
    autoDraw.remainingMs,
    drawnNumbers.length,
    status,
  ]);

  const commitInterval = (rawValue: number) => {
    const clamped = clampAutoDrawInterval(rawValue);
    lastLocalEditAtRef.current = Date.now();
    setLocalInterval(clamped);
    setIntervalInput(String(clamped));
    onSetAutoDraw({ intervalSec: clamped });
  };

  const handleStepInterval = (delta: number) => {
    commitInterval(localInterval + delta);
  };

  const handleInputBlur = () => {
    const parsed = Number(intervalInput);
    if (!Number.isFinite(parsed) || intervalInput.trim() === '') {
      setIntervalInput(String(localInterval));
      return;
    }
    commitInterval(parsed);
  };

  const canEnableAutoDraw = status !== 'finished' && drawnNumbers.length < 75;
  const displayCountdownSec =
    countdownSec !== null
      ? countdownSec
      : autoDraw.enabled &&
          status === 'playing' &&
          autoDraw.remainingMs !== null &&
          drawnNumbers.length < 75
        ? autoDraw.remainingMs <= 0
          ? 0
          : Math.ceil(autoDraw.remainingMs / 1000)
        : null;

  return (
    <div
      className={
        isHost
          ? 'grid grid-cols-1 gap-6 xl:grid-cols-12 items-start'
          : 'space-y-4'
      }
    >
      {/* Current Drawn Number + Host Controls */}
      <section
        className={`rounded-2xl border border-slate-200 bg-white p-5 shadow-sm ${
          isHost ? 'xl:col-span-6' : ''
        }`}
      >
        <div className="flex items-center justify-between gap-2 mb-4">
          <div>
            <h2 className="font-display text-base font-bold text-slate-900">
              ตัวเลขล่าสุดที่สุ่มได้
            </h2>
            <p className={`text-xs font-semibold ${STATUS_DISPLAY[status].tone}`}>
              {status === 'playing'
                ? serverAutoMark
                  ? 'กำลังเล่น — ติ๊กเลขที่ออกให้อัตโนมัติ'
                  : 'กำลังเล่น — ผู้เล่นกดติ๊กเลขเอง'
                : STATUS_DISPLAY[status].label}
            </p>
          </div>
          <div className="flex items-center gap-3">
            {isHost && onOpenRoundRecords && (
              <button
                type="button"
                onClick={onOpenRoundRecords}
                data-testid="host-round-records-button"
                className="inline-flex items-center gap-1.5 rounded-xl border border-blue-200 bg-blue-50 px-3 py-1.5 text-xs font-bold text-blue-700 hover:bg-blue-100 transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <TableProperties className="h-3.5 w-3.5" aria-hidden="true" />
                <span>ดูบันทึกข้อมูล</span>
              </button>
            )}
            <div className="text-right tabular-nums">
              <span className="font-mono text-sm font-bold text-slate-900">
                {drawnNumbers.length} / 75
              </span>
              <p className="text-xs text-slate-500">สุ่มแล้ว</p>
            </div>
          </div>
        </div>

        {/* Big Bingo Ball */}
        <div
          className={`flex flex-col items-center justify-center rounded-xl bg-slate-50 border border-slate-200/80 py-6 px-4 ${
            isHost || recentNumbers.length > 0 ? 'mb-4' : ''
          }`}
        >
          {currentNumber && currentLetter ? (
            <div key={currentNumber} className="animate-pop-in flex flex-col items-center">
              <div
                className={`flex h-24 w-24 sm:h-28 sm:w-28 flex-col items-center justify-center rounded-full border-4 shadow-md ${LETTER_COLORS[currentLetter]}`}
              >
                <span className="font-display text-sm font-extrabold tracking-widest opacity-90">
                  {currentLetter}
                </span>
                <span className="font-mono text-4xl sm:text-5xl font-bold tabular-nums leading-none">
                  {currentNumber}
                </span>
              </div>
              <p className="mt-3 font-mono text-2xl font-extrabold text-slate-900 tracking-wide">
                {formatBingoCall(currentNumber)}
              </p>
            </div>
          ) : (
            <div className="flex flex-col items-center text-center py-3">
              <div className="flex h-20 w-20 items-center justify-center rounded-full border-2 border-dashed border-slate-300 bg-white text-slate-400">
                <Dices className="h-8 w-8" aria-hidden="true" />
              </div>
              <p className="mt-3 text-sm font-medium text-slate-500">
                ยังไม่มีการสุ่มตัวเลขในรอบนี้
              </p>
            </div>
          )}
        </div>

        {/* Recent Drawn Strip (horizontally scrollable full call order) */}
        {recentNumbers.length > 0 && (
          <div className={isHost ? 'mb-4' : ''}>
            <div className="mb-2 flex items-center justify-between gap-2">
              <p className="text-xs font-semibold text-slate-500">
                ลำดับตัวเลขที่ออก (ใหม่ไปเก่า)
              </p>
              <span className="font-mono text-[11px] font-semibold text-slate-500 tabular-nums">
                ทั้งหมด {recentNumbers.length} ตัว
              </span>
            </div>
            <div
              aria-label="ลำดับตัวเลขที่ออกล่าสุด"
              className="flex items-center gap-1.5 overflow-x-auto overscroll-x-contain pb-1.5"
            >
              {recentNumbers.map((num, idx) => {
                const l = getBingoLetter(num);
                return (
                  <span
                    key={num}
                    className={`inline-flex shrink-0 items-center justify-center rounded-lg border px-2.5 py-1 font-mono text-xs font-bold tabular-nums ${
                      idx === 0
                        ? LETTER_COLORS[l]
                        : LETTER_RING[l]
                    }`}
                  >
                    {l} {num}
                  </span>
                );
              })}
            </div>
          </div>
        )}

        {/* Host Control Bar (Host controller only; never rendered for regular players) */}
        {isHost && (
          <div className="space-y-2.5 pt-2 border-t border-slate-100">
            {status === 'waiting' && (
              <>
                <div className="space-y-2 rounded-xl bg-slate-50 p-3 text-xs text-slate-700 mb-3">
                  <p className="font-semibold text-slate-900">กติกาห้อง (ตั้งค่าก่อนเริ่มเกม)</p>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={settings.allowFourCorners}
                      onChange={(e) =>
                        onUpdateSettings({ allowFourCorners: e.target.checked })
                      }
                      className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                    />
                    <span>นับมุมทั้ง 4 ช่องเป็น BINGO (กติกาเสริม)</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={settings.stopOnWin}
                      onChange={(e) =>
                        onUpdateSettings({ stopOnWin: e.target.checked })
                      }
                      className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                    />
                    <span>หยุดสุ่มทันทีเมื่อมีผู้ชนะคนแรก</span>
                  </label>
                </div>
                {onStartReadyCountdown && (
                  <div
                    data-testid="host-ready-countdown-panel"
                    className="rounded-xl border border-slate-200 bg-slate-50/90 p-3 space-y-2.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 text-xs font-bold text-slate-900">
                        <Timer className="h-4 w-4 text-blue-600" aria-hidden="true" />
                        <span>นับถอยหลังเตรียมพร้อม</span>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 tabular-nums">
                        {readyCountdown?.status === 'running' ? (
                          <span
                            data-testid="host-ready-countdown-remaining"
                            className="inline-flex items-center gap-1 rounded-md border border-blue-200 bg-blue-50 px-2 py-0.5 font-mono text-xs font-bold text-blue-800"
                          >
                            <Clock className="h-3 w-3 shrink-0" aria-hidden="true" />
                            <span>เหลือ {formatCountdownTime(readyRemainingSec ?? 0)}</span>
                          </span>
                        ) : readyCountdown?.status === 'expired' ? (
                          <span
                            data-testid="host-ready-countdown-remaining"
                            className="inline-flex items-center gap-1 rounded-md border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-bold text-amber-800"
                          >
                            <span>หมดเวลาแล้ว</span>
                          </span>
                        ) : (
                          <span
                            data-testid="host-ready-countdown-remaining"
                            className="inline-flex items-center rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-600"
                          >
                            <span>ยังไม่เริ่มนับ</span>
                          </span>
                        )}
                        <span className="font-mono text-[11px] font-bold text-slate-700">
                          พร้อมแล้ว {readyPlayersCount} / {competingPlayers.length} คน
                        </span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-end gap-2">
                      <div className="flex-1 min-w-[150px]">
                        <label
                          htmlFor="host-ready-cooldown-input"
                          className="block text-[11px] font-semibold text-slate-700 mb-1"
                        >
                          เวลาเตรียมพร้อม (วินาที)
                        </label>
                        <input
                          id="host-ready-cooldown-input"
                          data-testid="host-ready-cooldown-input"
                          type="number"
                          min={MIN_READY_COOLDOWN_SEC}
                          max={MAX_READY_COOLDOWN_SEC}
                          step={1}
                          value={cooldownInput}
                          onFocus={() => {
                            cooldownInputFocusedRef.current = true;
                          }}
                          onChange={(e) => {
                            lastCooldownEditAtRef.current = Date.now();
                            const val = e.target.value;
                            setCooldownInput(val);
                            const check = parseCooldownDuration(val);
                            if (check.valid) {
                              setCooldownError(null);
                            } else if (val.trim() !== '') {
                              setCooldownError(check.error);
                            }
                          }}
                          onBlur={() => {
                            void handleCooldownInputBlur();
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.currentTarget.blur();
                            }
                          }}
                          className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 font-mono text-sm font-bold text-slate-900 tabular-nums focus:border-blue-500 focus:outline-none"
                        />
                      </div>

                      <button
                        type="button"
                        onClick={() => void handleStartCountdownClick()}
                        disabled={cooldownSubmitting || readyCountdown?.status === 'running'}
                        data-testid="host-start-ready-countdown-btn"
                        className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-3.5 text-xs font-bold text-white hover:bg-slate-800 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-500 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                      >
                        <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>
                          {readyCountdown?.status === 'running'
                            ? 'กำลังนับถอยหลัง…'
                            : 'เริ่มนับถอยหลัง'}
                        </span>
                      </button>
                    </div>

                    {readyCountdown?.status === 'running' && (
                      <p className="text-[11px] text-slate-600 tabular-nums">
                        {readyCountdown.activeDurationSec !== null &&
                        serverCooldownDuration !== readyCountdown.activeDurationSec
                          ? `กำลังนับ ${readyCountdown.activeDurationSec} วินาที · ค่าที่แก้ใหม่ (${serverCooldownDuration} วินาที) จะใช้กับการเริ่มนับครั้งถัดไป`
                          : 'ใช้เวลาสิ้นสุดเดียวกันทั้งห้อง เมื่อหมดเวลาผู้เล่นที่ยังไม่พร้อมจะถูกตั้งพร้อมอัตโนมัติ (แก้เวลาได้สำหรับครั้งถัดไป)'}
                      </p>
                    )}

                    {cooldownError && (
                      <p
                        role="alert"
                        data-testid="host-ready-cooldown-error"
                        className="text-[11px] font-semibold text-rose-600"
                      >
                        {cooldownError}
                      </p>
                    )}

                    {readyCountdown &&
                      readyCountdown.invalidBoardPlayerNames.length > 0 && (
                        <div
                          role="alert"
                          data-testid="host-invalid-board-warning"
                          className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-2 text-[11px] font-semibold text-rose-700"
                        >
                          <AlertCircle className="h-3.5 w-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                          <span>
                            ไม่สามารถตั้งพร้อมอัตโนมัติได้เนื่องจากไม่มีตารางที่ถูกต้อง:{' '}
                            {readyCountdown.invalidBoardPlayerNames.join(', ')}
                          </span>
                        </div>
                      )}
                  </div>
                )}

                <div
                  data-testid="host-ready-gate-status"
                  role="status"
                  aria-live="polite"
                  className={`rounded-xl border px-3.5 py-2.5 text-xs ${
                    competingPlayers.length === 0
                      ? 'border-slate-200 bg-slate-50 text-slate-700'
                      : canStartRound
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                        : 'border-amber-200 bg-amber-50 text-amber-900'
                  }`}
                >
                  {competingPlayers.length === 0 ? (
                    <div className="flex items-start gap-2">
                      <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-slate-500" aria-hidden="true" />
                      <div>
                        <p className="font-bold">ยังไม่มีผู้เล่นแข่งขันในห้อง</p>
                        <p className="mt-0.5 text-[11px] text-slate-600">
                          ต้องมีผู้เล่นอย่างน้อย 1 คนและกดพร้อมครบทุกคนก่อนเริ่มรอบ (ไม่นับผู้ชมและผู้ควบคุม)
                        </p>
                      </div>
                    </div>
                  ) : canStartRound ? (
                    <div className="flex items-center gap-2 font-bold">
                      <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />
                      <span>
                        {isNextRoundContext
                          ? 'ผู้เล่นพร้อมครบแล้ว เริ่มรอบถัดไปได้'
                          : 'ผู้เล่นพร้อมครบแล้ว เริ่มเกมได้'}{' '}
                        ({readyPlayersCount} / {competingPlayers.length} คน)
                      </span>
                    </div>
                  ) : (
                    <div className="flex items-start gap-2">
                      <Clock className="h-4 w-4 shrink-0 mt-0.5 text-amber-600" aria-hidden="true" />
                      <div className="min-w-0">
                        <p className="font-bold tabular-nums">
                          รอผู้เล่นพร้อม {readyPlayersCount} / {competingPlayers.length} คน
                        </p>
                        <p className="mt-0.5 text-[11px] font-medium text-amber-800 break-words">
                          ยังไม่พร้อม: {notReadyPlayers.map((p) => p.name).join(', ')}
                        </p>
                      </div>
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  onClick={onStartGame}
                  disabled={!canStartRound}
                  data-testid="host-start-game-btn"
                  className="flex w-full items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-3 text-sm font-bold text-white shadow-sm hover:bg-blue-700 active:scale-[0.99] disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-500 disabled:shadow-none disabled:active:scale-100 transition-all cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
                >
                  <Play className="h-4 w-4 fill-current" aria-hidden="true" />
                  <span>{isNextRoundContext ? 'เริ่มรอบถัดไป' : 'เริ่มเกมเลย'}</span>
                </button>
              </>
            )}

            {status === 'playing' && (
              <div className="space-y-2">
                <button
                  type="button"
                  onClick={onDrawNumber}
                  disabled={drawnNumbers.length >= 75}
                  className="flex w-full items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-3.5 text-base font-bold text-white shadow-sm hover:bg-blue-700 active:scale-[0.99] disabled:opacity-50 disabled:cursor-not-allowed transition-all cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
                >
                  <Sparkles className="h-5 w-5" aria-hidden="true" />
                  <span>สุ่มตัวเลขถัดไป</span>
                </button>
                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={onPauseGame}
                    className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-amber-50 hover:text-amber-700 hover:border-amber-200 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Pause className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>หยุดชั่วคราว</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setPendingConfirmAction('restart')}
                    data-testid="host-restart-btn"
                    className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>เริ่มใหม่</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setPendingConfirmAction('end')}
                    data-testid="host-end-game-btn"
                    className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-rose-600 hover:bg-rose-50 hover:border-rose-200 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Square className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>จบเกม</span>
                  </button>
                </div>
              </div>
            )}

            {status === 'paused' && (
              <div className="space-y-2">
                <button
                  type="button"
                  onClick={onResumeGame}
                  className="flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-3 text-sm font-bold text-white shadow-sm hover:bg-emerald-700 transition-all cursor-pointer"
                >
                  <Play className="h-4 w-4 fill-current" aria-hidden="true" />
                  <span>เล่นต่อ</span>
                </button>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setPendingConfirmAction('restart')}
                    data-testid="host-restart-btn"
                    className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer"
                  >
                    <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>เริ่มเกมใหม่</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setPendingConfirmAction('end')}
                    data-testid="host-end-game-btn"
                    className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer"
                  >
                    <Square className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>จบเกม</span>
                  </button>
                </div>
              </div>
            )}

            {status === 'finished' && (
              <div className="space-y-2.5">
                {onStartReadyCountdown && (
                  <div
                    data-testid="host-ready-countdown-panel"
                    className="rounded-xl border border-slate-200 bg-slate-50/90 p-3 space-y-2.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 text-xs font-bold text-slate-900">
                        <Timer className="h-4 w-4 text-blue-600" aria-hidden="true" />
                        <span>นับถอยหลังเตรียมพร้อม</span>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 tabular-nums">
                        {readyCountdown?.status === 'running' ? (
                          <span
                            data-testid="host-ready-countdown-remaining"
                            className="inline-flex items-center gap-1 rounded-md border border-blue-200 bg-blue-50 px-2 py-0.5 font-mono text-xs font-bold text-blue-800"
                          >
                            <Clock className="h-3 w-3 shrink-0" aria-hidden="true" />
                            <span>เหลือ {formatCountdownTime(readyRemainingSec ?? 0)}</span>
                          </span>
                        ) : readyCountdown?.status === 'expired' ? (
                          <span
                            data-testid="host-ready-countdown-remaining"
                            className="inline-flex items-center gap-1 rounded-md border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-bold text-amber-800"
                          >
                            <span>หมดเวลาแล้ว</span>
                          </span>
                        ) : (
                          <span
                            data-testid="host-ready-countdown-remaining"
                            className="inline-flex items-center rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-600"
                          >
                            <span>ยังไม่เริ่มนับ</span>
                          </span>
                        )}
                        <span className="font-mono text-[11px] font-bold text-slate-700">
                          พร้อมแล้ว {readyPlayersCount} / {competingPlayers.length} คน
                        </span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-end gap-2">
                      <div className="flex-1 min-w-[150px]">
                        <label
                          htmlFor="host-ready-cooldown-input-finished"
                          className="block text-[11px] font-semibold text-slate-700 mb-1"
                        >
                          เวลาเตรียมพร้อม (วินาที)
                        </label>
                        <input
                          id="host-ready-cooldown-input-finished"
                          data-testid="host-ready-cooldown-input"
                          type="number"
                          min={MIN_READY_COOLDOWN_SEC}
                          max={MAX_READY_COOLDOWN_SEC}
                          step={1}
                          value={cooldownInput}
                          onFocus={() => {
                            cooldownInputFocusedRef.current = true;
                          }}
                          onChange={(e) => {
                            lastCooldownEditAtRef.current = Date.now();
                            const val = e.target.value;
                            setCooldownInput(val);
                            const check = parseCooldownDuration(val);
                            if (check.valid) {
                              setCooldownError(null);
                            } else if (val.trim() !== '') {
                              setCooldownError(check.error);
                            }
                          }}
                          onBlur={() => {
                            void handleCooldownInputBlur();
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.currentTarget.blur();
                            }
                          }}
                          className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 font-mono text-sm font-bold text-slate-900 tabular-nums focus:border-blue-500 focus:outline-none"
                        />
                      </div>

                      <button
                        type="button"
                        onClick={() => void handleStartCountdownClick()}
                        disabled={cooldownSubmitting || readyCountdown?.status === 'running'}
                        data-testid="host-start-ready-countdown-btn"
                        className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-3.5 text-xs font-bold text-white hover:bg-slate-800 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-500 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                      >
                        <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>
                          {readyCountdown?.status === 'running'
                            ? 'กำลังนับถอยหลัง…'
                            : 'เริ่มนับถอยหลัง'}
                        </span>
                      </button>
                    </div>

                    {readyCountdown?.status === 'running' && (
                      <p className="text-[11px] text-slate-600 tabular-nums">
                        {readyCountdown.activeDurationSec !== null &&
                        serverCooldownDuration !== readyCountdown.activeDurationSec
                          ? `กำลังนับ ${readyCountdown.activeDurationSec} วินาที · ค่าที่แก้ใหม่ (${serverCooldownDuration} วินาที) จะใช้กับการเริ่มนับครั้งถัดไป`
                          : 'ใช้เวลาสิ้นสุดเดียวกันทั้งห้อง เมื่อหมดเวลาผู้เล่นที่ยังไม่พร้อมจะถูกตั้งพร้อมอัตโนมัติ (แก้เวลาได้สำหรับครั้งถัดไป)'}
                      </p>
                    )}

                    {cooldownError && (
                      <p
                        role="alert"
                        data-testid="host-ready-cooldown-error"
                        className="text-[11px] font-semibold text-rose-600"
                      >
                        {cooldownError}
                      </p>
                    )}

                    {readyCountdown &&
                      readyCountdown.invalidBoardPlayerNames.length > 0 && (
                        <div
                          role="alert"
                          data-testid="host-invalid-board-warning"
                          className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-2 text-[11px] font-semibold text-rose-700"
                        >
                          <AlertCircle className="h-3.5 w-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                          <span>
                            ไม่สามารถตั้งพร้อมอัตโนมัติได้เนื่องจากไม่มีตารางที่ถูกต้อง:{' '}
                            {readyCountdown.invalidBoardPlayerNames.join(', ')}
                          </span>
                        </div>
                      )}
                  </div>
                )}

                <div
                  data-testid="host-ready-gate-status"
                  role="status"
                  aria-live="polite"
                  className={`rounded-xl border px-3.5 py-2.5 text-xs ${
                    competingPlayers.length === 0
                      ? 'border-slate-200 bg-slate-50 text-slate-700'
                      : canStartRound
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                        : 'border-amber-200 bg-amber-50 text-amber-900'
                  }`}
                >
                  {competingPlayers.length === 0 ? (
                    <div className="flex items-start gap-2">
                      <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-slate-500" aria-hidden="true" />
                      <div>
                        <p className="font-bold">ยังไม่มีผู้เล่นแข่งขันในห้อง</p>
                        <p className="mt-0.5 text-[11px] text-slate-600">
                          ต้องมีผู้เล่นอย่างน้อย 1 คนและกดพร้อมครบทุกคนก่อนเริ่มรอบถัดไป (ไม่นับผู้ชมและผู้ควบคุม)
                        </p>
                      </div>
                    </div>
                  ) : canStartRound ? (
                    <div className="flex items-center gap-2 font-bold">
                      <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />
                      <span>
                        ผู้เล่นพร้อมครบแล้ว เริ่มรอบถัดไปได้ ({readyPlayersCount} / {competingPlayers.length} คน)
                      </span>
                    </div>
                  ) : (
                    <div className="flex items-start gap-2">
                      <Clock className="h-4 w-4 shrink-0 mt-0.5 text-amber-600" aria-hidden="true" />
                      <div className="min-w-0">
                        <p className="font-bold tabular-nums">
                          รอผู้เล่นพร้อม {readyPlayersCount} / {competingPlayers.length} คน
                        </p>
                        <p className="mt-0.5 text-[11px] font-medium text-amber-800 break-words">
                          ยังไม่พร้อม: {notReadyPlayers.map((p) => p.name).join(', ')}
                        </p>
                      </div>
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  onClick={onRestartGame}
                  disabled={!canStartRound}
                  data-testid="host-next-round-btn"
                  className="flex w-full items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-3 text-sm font-bold text-white shadow-sm hover:bg-blue-700 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-500 disabled:shadow-none transition-all cursor-pointer"
                >
                  <RotateCcw className="h-4 w-4" aria-hidden="true" />
                  <span>เริ่มรอบถัดไป</span>
                </button>
              </div>
            )}

            {/* Host Room-Wide Auto-Mark Switch (Host Controller only) */}
            <div className="mt-3 pt-3 border-t border-slate-100 space-y-2">
              <div className="flex items-center justify-between gap-3 rounded-xl border border-slate-200/80 bg-slate-50 px-3 py-2.5">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-bold text-slate-900">
                      ติ๊กอัตโนมัติเมื่อออกเลข
                    </span>
                    <span
                      className={`inline-flex items-center rounded-md px-1.5 py-0.5 text-[10px] font-extrabold ${
                        effectiveAutoMark
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'bg-slate-200 text-slate-700'
                      }`}
                    >
                      {effectiveAutoMark ? 'เปิด' : 'ปิด'}
                    </span>
                  </div>
                  <p className="mt-0.5 text-[11px] text-slate-600">
                    {effectiveAutoMark
                      ? 'ระบบติ๊กเลขที่ออกให้ทุกตารางของผู้แข่งขันอัตโนมัติ'
                      : 'ผู้แข่งขันต้องกดติ๊กหรือยกเลิกเลขที่ออกแล้วบนตารางเอง'}
                  </p>
                </div>

                <button
                  type="button"
                  role="switch"
                  aria-checked={effectiveAutoMark}
                  aria-label="ติ๊กอัตโนมัติเมื่อออกเลข"
                  disabled={savingAutoMark}
                  onClick={handleToggleAutoMark}
                  className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border-2 border-transparent transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 ${
                    savingAutoMark ? 'opacity-60 cursor-wait' : 'cursor-pointer'
                  } ${effectiveAutoMark ? 'bg-emerald-600' : 'bg-slate-300'}`}
                >
                  <span
                    aria-hidden="true"
                    className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-sm transition-transform ${
                      effectiveAutoMark ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>

              {autoMarkError && (
                <p role="alert" className="text-xs font-semibold text-rose-600">
                  {autoMarkError}
                </p>
              )}

              {/* Host Room-Wide One-Away Highlight Switch */}
              <div className="flex items-center justify-between gap-3 rounded-xl border border-slate-200/80 bg-slate-50 px-3 py-2.5">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-bold text-slate-900">
                      ไฮไลท์ช่องที่รอบิงโก
                    </span>
                    <span
                      className={`inline-flex items-center rounded-md px-1.5 py-0.5 text-[10px] font-extrabold ${
                        effectiveHighlightOneAway
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'bg-slate-200 text-slate-700'
                      }`}
                    >
                      {effectiveHighlightOneAway ? 'เปิด' : 'ปิด'}
                    </span>
                  </div>
                  <p className="mt-0.5 text-[11px] text-slate-600">
                    {effectiveHighlightOneAway
                      ? 'เน้นขอบสีทองรอบช่องที่เหลืออีกเลขเดียวจะบิงโกบนตารางผู้เล่น'
                      : 'ซ่อนขอบสีทองบนช่องที่รออีกเลขเดียวจะบิงโกทุกตาราง'}
                  </p>
                </div>

                <button
                  type="button"
                  role="switch"
                  aria-checked={effectiveHighlightOneAway}
                  aria-label="ไฮไลท์ช่องที่รอบิงโก"
                  data-testid="host-highlight-one-away-switch"
                  disabled={savingHighlightOneAway}
                  onClick={handleToggleHighlightOneAway}
                  className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border-2 border-transparent transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 ${
                    savingHighlightOneAway ? 'opacity-60 cursor-wait' : 'cursor-pointer'
                  } ${effectiveHighlightOneAway ? 'bg-emerald-600' : 'bg-slate-300'}`}
                >
                  <span
                    aria-hidden="true"
                    className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-sm transition-transform ${
                      effectiveHighlightOneAway ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>

              {highlightOneAwayError && (
                <p role="alert" className="text-xs font-semibold text-rose-600">
                  {highlightOneAwayError}
                </p>
              )}
            </div>

            {/* Host Auto-Draw Timer Controls */}
            <div className="mt-3 pt-3 border-t border-slate-100 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
                  <Timer className="h-4 w-4 text-blue-600" aria-hidden="true" />
                  <span>สุ่มอัตโนมัติ (ตั้งเวลา)</span>
                </div>

                <button
                  type="button"
                  onClick={() => onSetAutoDraw({ enabled: !autoDraw.enabled })}
                  disabled={!autoDraw.enabled && !canEnableAutoDraw}
                  aria-pressed={autoDraw.enabled}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-bold transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                    autoDraw.enabled
                      ? 'border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100'
                      : 'border-slate-900 bg-slate-900 text-white hover:bg-slate-800'
                  }`}
                >
                  {autoDraw.enabled ? (
                    <>
                      <Square className="h-3 w-3 fill-current" aria-hidden="true" />
                      <span>หยุดสุ่มอัตโนมัติ</span>
                    </>
                  ) : (
                    <>
                      <Play className="h-3 w-3 fill-current" aria-hidden="true" />
                      <span>เปิดสุ่มอัตโนมัติ</span>
                    </>
                  )}
                </button>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-slate-50 px-3 py-2">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => handleStepInterval(-1)}
                    disabled={localInterval <= MIN_AUTO_DRAW_SEC}
                    aria-label="ลดเวลาสุ่มอัตโนมัติ"
                    className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                  >
                    <Minus className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>

                  <div className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1">
                    <input
                      type="number"
                      min={MIN_AUTO_DRAW_SEC}
                      max={MAX_AUTO_DRAW_SEC}
                      value={intervalInput}
                      aria-label="ระยะเวลาสุ่มอัตโนมัติ (วินาที)"
                      onChange={(e) => {
                        setIntervalInput(e.target.value);
                        const num = Number(e.target.value);
                        if (
                          Number.isInteger(num) &&
                          num >= MIN_AUTO_DRAW_SEC &&
                          num <= MAX_AUTO_DRAW_SEC
                        ) {
                          lastLocalEditAtRef.current = Date.now();
                          setLocalInterval(num);
                        }
                      }}
                      onBlur={handleInputBlur}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.currentTarget.blur();
                        }
                      }}
                      className="w-12 text-center font-mono text-sm font-bold text-slate-900 tabular-nums focus:outline-none"
                    />
                    <span className="text-xs font-medium text-slate-600 whitespace-nowrap">
                      วินาที
                    </span>
                  </div>

                  <button
                    type="button"
                    onClick={() => handleStepInterval(1)}
                    disabled={localInterval >= MAX_AUTO_DRAW_SEC}
                    aria-label="เพิ่มเวลาสุ่มอัตโนมัติ"
                    className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>

                <span className="text-xs text-slate-500 tabular-nums whitespace-nowrap">
                  {MIN_AUTO_DRAW_SEC}–{MAX_AUTO_DRAW_SEC} วินาที
                </span>
              </div>

              {autoDraw.enabled && status === 'playing' && drawnNumbers.length < 75 && (
                <p
                  role="status"
                  aria-live="polite"
                  className="text-xs font-semibold text-blue-700 tabular-nums"
                >
                  {displayCountdownSec !== null && displayCountdownSec > 0
                    ? `สุ่มเลขถัดไปใน ${displayCountdownSec}...`
                    : 'กำลังสุ่มเลขถัดไป...'}
                </p>
              )}
              {autoDraw.enabled && status === 'waiting' && (
                <p className="text-xs text-slate-600 tabular-nums">
                  เปิดสุ่มอัตโนมัติไว้แล้ว (ทุก {localInterval} วินาที เมื่อเริ่มเกม)
                </p>
              )}
              {autoDraw.enabled && status === 'paused' && (
                <p className="text-xs text-amber-700 tabular-nums">
                  สุ่มอัตโนมัติหยุดชั่วคราว (ตั้งไว้ทุก {localInterval} วินาที)
                </p>
              )}
              {drawnNumbers.length >= 75 && (
                <p className="text-xs font-medium text-slate-600">
                  ออกเลขครบทั้ง 75 ตัวแล้ว — หยุดสุ่มอัตโนมัติและจบเกมแล้ว
                </p>
              )}
            </div>
          </div>
        )}
      </section>

      {/* Full 1-75 Number History Grid (+ Host-only Room Code & Invite Card below) */}
      <div className={isHost ? 'xl:col-span-6 space-y-4' : ''}>
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h3 className="font-display text-sm font-bold text-slate-900">
              ประวัติตัวเลขทั้งหมด (1–75)
            </h3>
            <span className="font-mono text-xs font-semibold text-slate-500 tabular-nums">
              {drawnNumbers.length}/75
            </span>
          </div>

          <div
            role="group"
            aria-label="เลือกรูปแบบการแสดงประวัติตัวเลข"
            className="inline-flex items-center rounded-lg border border-slate-200 bg-slate-100 p-0.5"
          >
            <button
              type="button"
              onClick={() => handleChangeHistoryView('classic')}
              aria-pressed={historyView === 'classic'}
              className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-bold transition-colors cursor-pointer whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-blue-600 ${
                historyView === 'classic'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Rows3 className="h-3 w-3" aria-hidden="true" />
              <span>รูปแบบเดิม</span>
            </button>
            <button
              type="button"
              onClick={() => handleChangeHistoryView('vertical')}
              aria-pressed={historyView === 'vertical'}
              className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-bold transition-colors cursor-pointer whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-blue-600 ${
                historyView === 'vertical'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Columns3 className="h-3 w-3" aria-hidden="true" />
              <span>แนวตั้ง BINGO</span>
            </button>
          </div>
        </div>

        {historyView === 'classic' ? (
          <div className="space-y-2">
            {BINGO_LETTERS.map((letter, colIdx) => {
              const start = colIdx * 15 + 1;
              const nums = Array.from({ length: 15 }, (_, i) => start + i);
              return (
                <div key={letter} className="flex items-start gap-2">
                  <span
                    className={`font-display flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-xs font-extrabold ${LETTER_COLORS[letter]}`}
                  >
                    {letter}
                  </span>
                  <div className="grid flex-1 grid-cols-5 sm:grid-cols-8 md:grid-cols-5 lg:grid-cols-8 gap-1">
                    {nums.map((n) => {
                      const isDrawn = drawnSet.has(n);
                      const isCurrent = n === currentNumber;
                      return (
                        <span
                          key={n}
                          className={`flex h-7 items-center justify-center rounded-md font-mono text-xs font-semibold tabular-nums transition-colors ${
                            isCurrent
                              ? `${LETTER_COLORS[letter]} ring-2 ring-offset-1 ring-slate-900 font-bold`
                              : isDrawn
                                ? `${LETTER_RING[letter]} border font-bold`
                                : 'bg-slate-100/80 text-slate-400'
                          }`}
                        >
                          {n}
                        </span>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div
            aria-label="ตารางประวัติตัวเลขแนวตั้ง BINGO 1–75"
            className="max-h-[400px] sm:max-h-none overflow-y-auto overscroll-y-contain"
          >
            <div className="sticky top-0 z-10 grid grid-cols-5 gap-1.5 bg-white px-1 pb-1.5">
              {BINGO_LETTERS.map((letter) => (
                <div
                  key={letter}
                  className={`font-display flex h-8 items-center justify-center rounded-md border text-sm font-extrabold tracking-wide shadow-2xs ${LETTER_COLORS[letter]}`}
                >
                  {letter}
                </div>
              ))}
            </div>

            <div className="grid grid-cols-5 gap-1.5 px-1 pt-1 pb-1">
              {VERTICAL_BINGO_ROWS.flatMap((row) =>
                row.map(({ letter, number: n }) => {
                  const isDrawn = drawnSet.has(n);
                  const isCurrent = n === currentNumber;
                  return (
                    <span
                      key={n}
                      aria-current={isCurrent ? 'true' : undefined}
                      aria-label={`${letter} ${n} ${
                        isCurrent ? 'เลขล่าสุดที่ออก' : isDrawn ? 'ออกแล้ว' : 'ยังไม่ออก'
                      }`}
                      className={`relative flex h-7 select-none items-center justify-center rounded-md font-mono text-xs tabular-nums transition-colors ${
                        isCurrent
                          ? `${LETTER_COLORS[letter]} border border-slate-900 ring-2 ring-offset-1 ring-slate-900 font-extrabold shadow-sm`
                          : isDrawn
                            ? `${LETTER_RING[letter]} border font-bold`
                            : 'border border-transparent bg-slate-100/80 font-medium text-slate-400'
                      }`}
                    >
                      <span>{n}</span>
                      {isCurrent ? (
                        <span
                          aria-hidden="true"
                          className="absolute -top-1 -right-1 flex h-3 w-3 items-center justify-center rounded-full bg-slate-900 ring-2 ring-white"
                        >
                          <Star className="h-2 w-2 fill-amber-300 text-amber-300" />
                        </span>
                      ) : isDrawn ? (
                        <Check
                          aria-hidden="true"
                          className="absolute top-0.5 right-0.5 h-2.5 w-2.5 opacity-75"
                        />
                      ) : null}
                    </span>
                  );
                }),
              )}
            </div>
          </div>
        )}
        </section>

        {/* Room Code & Invite Card (Host controller only, strictly placed below 1-75 history) */}
        {isHost && roomCode && (
          <section
            aria-label="รหัสห้องเกมและลิงก์เชิญเพื่อน"
            data-testid="host-room-invite-card"
            className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 shadow-sm"
          >
            <p className="text-xs font-semibold text-slate-500 mb-1.5">
              รหัสห้องเกม (ส่งให้เพื่อน)
            </p>
            <div className="flex items-center justify-between gap-3 rounded-xl bg-slate-900 px-3.5 py-2.5 text-white mb-2.5">
              <span className="font-mono text-xl sm:text-2xl font-bold tracking-[0.2em] tabular-nums">
                {roomCode}
              </span>
              <button
                type="button"
                onClick={handleCopyCode}
                className="inline-flex items-center gap-1.5 rounded-lg bg-white/15 px-3 py-1.5 text-xs font-semibold text-white hover:bg-white/25 transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                {copiedCode ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                    <span>คัดลอกแล้ว</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>คัดลอกรหัส</span>
                  </>
                )}
              </button>
            </div>

            <button
              type="button"
              onClick={handleCopyLink}
              className="flex w-full items-center justify-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer"
            >
              {copiedLink ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
                  <span className="text-emerald-700">คัดลอกลิงก์ชวนเพื่อนแล้ว!</span>
                </>
              ) : (
                <>
                  <Link2 className="h-3.5 w-3.5 text-blue-600" aria-hidden="true" />
                  <span>คัดลอกลิงก์ชวนเพื่อนเข้าห้องอัตโนมัติ</span>
                </>
              )}
            </button>
          </section>
        )}
      </div>

      {isHost && pendingConfirmAction && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="host-action-confirm-title"
          data-testid="host-action-confirm-modal"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-[1px]"
          onClick={() => setPendingConfirmAction(null)}
        >
          <div
            className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-5 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span
                  className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
                    pendingConfirmAction === 'end'
                      ? 'bg-rose-100 text-rose-600'
                      : 'bg-amber-100 text-amber-700'
                  }`}
                >
                  {pendingConfirmAction === 'end' ? (
                    <Square className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <RotateCcw className="h-4 w-4" aria-hidden="true" />
                  )}
                </span>
                <h3
                  id="host-action-confirm-title"
                  className="font-display text-base font-extrabold text-slate-900"
                >
                  {pendingConfirmAction === 'restart'
                    ? 'ยืนยันการเริ่มใหม่?'
                    : 'ยืนยันการจบเกม?'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setPendingConfirmAction(null)}
                aria-label="ปิดหน้าต่างยืนยัน"
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 transition-colors cursor-pointer"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <p className="mt-3 text-xs sm:text-sm leading-relaxed text-slate-600">
              {pendingConfirmAction === 'restart'
                ? 'ตัวเลขที่สุ่มไว้ในรอบปัจจุบันจะถูกล้างและเริ่มรอบใหม่ ผู้เล่นทุกคนต้องกดพร้อมอีกครั้ง'
                : 'การจบเกมจะหยุดการสุ่มตัวเลขและสิ้นสุดรอบปัจจุบันทันที'}
            </p>

            <div className="mt-5 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setPendingConfirmAction(null)}
                data-testid="host-action-cancel-btn"
                className="inline-flex items-center justify-center rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs sm:text-sm font-semibold text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer"
              >
                ยกเลิก
              </button>
              <button
                type="button"
                onClick={handleConfirmAction}
                data-testid="host-action-confirm-btn"
                className={`inline-flex items-center justify-center rounded-xl px-4 py-2 text-xs sm:text-sm font-bold text-white shadow-xs transition-colors cursor-pointer ${
                  pendingConfirmAction === 'end'
                    ? 'bg-rose-600 hover:bg-rose-700'
                    : 'bg-blue-600 hover:bg-blue-700'
                }`}
              >
                ยืนยัน
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
});
