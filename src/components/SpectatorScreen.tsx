import { memo, useCallback, useEffect, useMemo, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Clock,
  Dices,
  Eye,
  History,
  LayoutGrid,
  LogOut,
  Maximize2,
  Minimize2,
  Search,
  Star,
  Trophy,
  Users,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import {
  BINGO_LETTERS,
  formatBingoCall,
  getBingoLetter,
  type BingoLetter,
  type ClientGameState,
} from '../types/bingo';
import { VERTICAL_BINGO_ROWS } from './CallerPanel';

interface SpectatorScreenProps {
  gameState: ClientGameState;
  muted: boolean;
  wsConnected: boolean;
  actionError: string | null;
  onToggleMute: () => void;
  onOpenWinnerModal: () => void;
  onLeaveRoom: () => void;
}

const STATUS_THAI: Record<ClientGameState['status'], string> = {
  waiting: 'รอเริ่มเกม',
  playing: 'กำลังเล่น',
  paused: 'หยุดชั่วคราว',
  finished: 'จบเกมแล้ว',
};

const LETTER_SOLID: Record<BingoLetter, string> = {
  B: 'bg-blue-600 text-white border-blue-700',
  I: 'bg-rose-600 text-white border-rose-700',
  N: 'bg-amber-500 text-slate-950 border-amber-600',
  G: 'bg-emerald-600 text-white border-emerald-700',
  O: 'bg-violet-600 text-white border-violet-700',
};

const LETTER_DRAWN_CELL: Record<BingoLetter, string> = {
  B: 'bg-blue-100 border-blue-400 text-blue-950',
  I: 'bg-rose-100 border-rose-400 text-rose-950',
  N: 'bg-amber-100 border-amber-400 text-amber-950',
  G: 'bg-emerald-100 border-emerald-400 text-emerald-950',
  O: 'bg-violet-100 border-violet-400 text-violet-950',
};

const LETTER_RING: Record<BingoLetter, string> = {
  B: 'border-blue-600 text-blue-700 bg-blue-50',
  I: 'border-rose-600 text-rose-700 bg-rose-50',
  N: 'border-amber-500 text-amber-800 bg-amber-50',
  G: 'border-emerald-600 text-emerald-700 bg-emerald-50',
  O: 'border-violet-600 text-violet-700 bg-violet-50',
};

interface FullscreenDocument extends Document {
  webkitFullscreenEnabled?: boolean;
  webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => Promise<void> | void;
}

interface FullscreenElement extends HTMLElement {
  webkitRequestFullscreen?: () => Promise<void> | void;
}

export function isBrowserFullscreenSupported(): boolean {
  if (typeof document === 'undefined') return false;
  const doc = document as FullscreenDocument;
  const el = document.documentElement as FullscreenElement | null;
  return Boolean(
    doc.fullscreenEnabled ||
      doc.webkitFullscreenEnabled ||
      (el &&
        (typeof el.requestFullscreen === 'function' ||
          typeof el.webkitRequestFullscreen === 'function')),
  );
}

function getActiveFullscreenElement(): Element | null {
  if (typeof document === 'undefined') return null;
  const doc = document as FullscreenDocument;
  return doc.fullscreenElement ?? doc.webkitFullscreenElement ?? null;
}

export const SPECTATOR_MEMBERS_VISIBLE_STORAGE_KEY =
  'bingo_party_spectator_members_visible_v2';

export function loadSpectatorMembersVisible(): boolean {
  try {
    if (typeof localStorage === 'undefined') return false;
    const saved = localStorage.getItem(SPECTATOR_MEMBERS_VISIBLE_STORAGE_KEY);
    if (saved === 'true') return true;
    return false;
  } catch {
    return false;
  }
}

export function saveSpectatorMembersVisible(visible: boolean): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(
      SPECTATOR_MEMBERS_VISIBLE_STORAGE_KEY,
      visible ? 'true' : 'false',
    );
  } catch {
    // Ignore storage quota/privacy mode errors
  }
}

export const SpectatorScreen = memo(function SpectatorScreen({
  gameState,
  muted,
  wsConnected,
  actionError,
  onToggleMute,
  onOpenWinnerModal,
  onLeaveRoom,
}: SpectatorScreenProps) {
  const [fullscreenSupported] = useState<boolean>(() => isBrowserFullscreenSupported());
  const [isFullscreen, setIsFullscreen] = useState<boolean>(() =>
    Boolean(getActiveFullscreenElement()),
  );
  const [showMembersPanel, setShowMembersPanel] = useState<boolean>(() =>
    loadSpectatorMembersVisible(),
  );
  const [memberFilter, setMemberFilter] = useState<'all' | 'players' | 'spectators' | 'bingo'>(
    'all',
  );
  const [searchQuery, setSearchQuery] = useState('');

  const handleToggleMembersPanel = useCallback(() => {
    setShowMembersPanel((prev) => {
      const next = !prev;
      saveSpectatorMembersVisible(next);
      return next;
    });
  }, []);

  const handleCloseMembersPanel = useCallback(() => {
    setShowMembersPanel(false);
    saveSpectatorMembersVisible(false);
  }, []);

  const currentNumber = gameState.currentNumber;
  const currentLetter = currentNumber !== null ? getBingoLetter(currentNumber) : null;
  const drawnSet = useMemo(() => new Set(gameState.drawnNumbers), [gameState.drawnNumbers]);
  const recentNumbers = useMemo(
    () => [...gameState.drawnNumbers].reverse(),
    [gameState.drawnNumbers],
  );

  const allMembers = useMemo(
    () => gameState.players.filter((p) => !p.isHost),
    [gameState.players],
  );
  const competingPlayers = useMemo(
    () => allMembers.filter((p) => p.role !== 'spectator'),
    [allMembers],
  );
  const spectators = useMemo(
    () => allMembers.filter((p) => p.role === 'spectator'),
    [allMembers],
  );
  const onlineCompetingCount = useMemo(
    () => competingPlayers.filter((p) => p.connected).length,
    [competingPlayers],
  );
  const onlineSpectatorsCount = useMemo(
    () => spectators.filter((p) => p.connected).length,
    [spectators],
  );
  const bingoWinnersCount = useMemo(
    () => competingPlayers.filter((p) => p.hasBingo).length,
    [competingPlayers],
  );
  const readyCompetingCount = useMemo(
    () => competingPlayers.filter((p) => p.isReady).length,
    [competingPlayers],
  );

  useEffect(() => {
    if (bingoWinnersCount === 0 && memberFilter === 'bingo') {
      setMemberFilter('all');
    }
  }, [bingoWinnersCount, memberFilter]);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const syncFullscreenState = () => {
      setIsFullscreen(Boolean(getActiveFullscreenElement()));
    };
    document.addEventListener('fullscreenchange', syncFullscreenState);
    document.addEventListener('webkitfullscreenchange', syncFullscreenState);
    return () => {
      document.removeEventListener('fullscreenchange', syncFullscreenState);
      document.removeEventListener('webkitfullscreenchange', syncFullscreenState);
    };
  }, []);

  const handleToggleFullscreen = useCallback(async () => {
    if (typeof document === 'undefined' || !fullscreenSupported) return;
    const doc = document as FullscreenDocument;
    const rootEl = document.documentElement as FullscreenElement;

    try {
      if (getActiveFullscreenElement()) {
        if (typeof doc.exitFullscreen === 'function') {
          await doc.exitFullscreen();
        } else if (typeof doc.webkitExitFullscreen === 'function') {
          await doc.webkitExitFullscreen();
        }
      } else if (typeof rootEl.requestFullscreen === 'function') {
        await rootEl.requestFullscreen();
      } else if (typeof rootEl.webkitRequestFullscreen === 'function') {
        await rootEl.webkitRequestFullscreen();
      }
    } catch {
      setIsFullscreen(Boolean(getActiveFullscreenElement()));
    }
  }, [fullscreenSupported]);

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const filteredCompeting = useMemo(() => {
    if (memberFilter === 'spectators') return [];
    return competingPlayers.filter((p) => {
      if (memberFilter === 'bingo' && !p.hasBingo) return false;
      if (normalizedQuery && !p.name.toLowerCase().includes(normalizedQuery)) return false;
      return true;
    });
  }, [competingPlayers, memberFilter, normalizedQuery]);

  const filteredSpectators = useMemo(() => {
    if (memberFilter === 'players' || memberFilter === 'bingo') return [];
    return spectators.filter((p) => {
      if (normalizedQuery && !p.name.toLowerCase().includes(normalizedQuery)) return false;
      return true;
    });
  }, [spectators, memberFilter, normalizedQuery]);

  const hasCurrentWinners = gameState.winners.length > 0;
  const hasPastWinners = (gameState.pastRoundWinners?.length ?? 0) > 0;

  return (
    <div
      data-testid="spectator-screen"
      className="flex min-h-dvh w-full flex-col bg-[#F6F7FB] text-slate-900 lg:h-dvh lg:overflow-hidden"
    >
      {/* Compact Spectator Utility Bar (full-width, no unrelated nav or room code) */}
      <header className="shrink-0 border-b border-slate-200 bg-white px-3 py-2 sm:px-4 lg:px-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
            <div className="flex items-center gap-2 whitespace-nowrap">
              <span
                aria-hidden="true"
                className="grid h-6 w-6 grid-cols-2 gap-0.5 rounded-md bg-slate-900 p-1"
              >
                <span className="rounded-[1px] bg-blue-500" />
                <span className="rounded-[1px] bg-rose-500" />
                <span className="rounded-[1px] bg-amber-400" />
                <span className="rounded-[1px] bg-emerald-500" />
              </span>
              <span className="font-display text-sm sm:text-base font-extrabold tracking-tight text-slate-900">
                BINGO Party
              </span>
              <span aria-hidden="true" className="text-slate-300">·</span>
              <span className="inline-flex items-center gap-1 text-xs sm:text-sm font-bold text-slate-700">
                <Eye className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
                <span>จอผู้ชม</span>
              </span>
            </div>

            <span aria-hidden="true" className="hidden sm:inline text-slate-300">·</span>
            <span className="text-xs sm:text-sm font-semibold text-slate-800 tabular-nums whitespace-nowrap">
              {STATUS_THAI[gameState.status]}
            </span>
            <span aria-hidden="true" className="text-slate-300">·</span>
            <span className="text-xs sm:text-sm font-medium text-slate-600 tabular-nums whitespace-nowrap">
              รอบที่ {gameState.roundNumber}
            </span>

            <span aria-hidden="true" className="text-slate-300">·</span>
            {wsConnected ? (
              <span
                data-testid="spectator-connection-status"
                className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 whitespace-nowrap"
              >
                <Wifi className="h-3.5 w-3.5" aria-hidden="true" />
                <span>อัปเดตสด</span>
              </span>
            ) : (
              <span
                role="status"
                aria-live="polite"
                data-testid="spectator-connection-status"
                className="inline-flex items-center gap-1 rounded-md border border-amber-300 bg-amber-50 px-2 py-0.5 text-xs font-bold text-amber-900 whitespace-nowrap"
              >
                <WifiOff className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>ขาดการเชื่อมต่อ · ข้อมูลอาจไม่เป็นปัจจุบัน</span>
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 shrink-0">
            {hasCurrentWinners ? (
              <button
                type="button"
                onClick={onOpenWinnerModal}
                className="inline-flex items-center gap-1.5 rounded-lg bg-amber-400 px-2.5 py-1.5 text-xs font-bold text-slate-950 hover:bg-amber-500 transition-colors cursor-pointer whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
              >
                <Trophy className="h-3.5 w-3.5" aria-hidden="true" />
                <span>ดูผลผู้ชนะ</span>
              </button>
            ) : hasPastWinners ? (
              <button
                type="button"
                onClick={onOpenWinnerModal}
                className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-xs font-bold text-amber-900 hover:bg-amber-100 transition-colors cursor-pointer whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
              >
                <History className="h-3.5 w-3.5" aria-hidden="true" />
                <span>ประวัติผู้ชนะ</span>
              </button>
            ) : null}

            <button
              type="button"
              onClick={handleToggleMembersPanel}
              aria-pressed={showMembersPanel}
              aria-label={
                showMembersPanel ? 'ปิดแสดงสมาชิกในห้อง' : 'เปิดแสดงสมาชิกในห้อง'
              }
              data-testid="spectator-toggle-members-btn"
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 ${
                showMembersPanel
                  ? 'border-blue-200 bg-blue-50 text-blue-700 hover:bg-blue-100'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              <Users
                className={`h-3.5 w-3.5 ${
                  showMembersPanel ? 'text-blue-600' : 'text-slate-600'
                }`}
                aria-hidden="true"
              />
              <span>{showMembersPanel ? 'ซ่อนสมาชิก' : 'แสดงสมาชิก'}</span>
            </button>

            <button
              type="button"
              onClick={onToggleMute}
              aria-label={muted ? 'เปิดเสียงเอฟเฟกต์' : 'ปิดเสียงเอฟเฟกต์'}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
            >
              {muted ? (
                <VolumeX className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
              ) : (
                <Volume2 className="h-3.5 w-3.5 text-blue-600" aria-hidden="true" />
              )}
              <span className="hidden sm:inline">{muted ? 'ปิดเสียง' : 'เปิดเสียง'}</span>
            </button>

            {fullscreenSupported && (
              <button
                type="button"
                onClick={() => void handleToggleFullscreen()}
                aria-pressed={isFullscreen}
                aria-label={isFullscreen ? 'ออกจากโหมดเต็มหน้าจอ' : 'เต็มหน้าจอ'}
                data-testid="spectator-fullscreen-btn"
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
              >
                {isFullscreen ? (
                  <>
                    <Minimize2 className="h-3.5 w-3.5 text-blue-600" aria-hidden="true" />
                    <span>ออกเต็มหน้าจอ</span>
                  </>
                ) : (
                  <>
                    <Maximize2 className="h-3.5 w-3.5 text-slate-600" aria-hidden="true" />
                    <span>เต็มหน้าจอ</span>
                  </>
                )}
              </button>
            )}

            <span
              title={gameState.me.name}
              className="hidden md:inline-block max-w-[140px] truncate px-1 text-xs font-semibold text-slate-700"
            >
              {gameState.me.name}
            </span>

            <button
              type="button"
              onClick={onLeaveRoom}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 hover:text-rose-600 transition-colors cursor-pointer whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
            >
              <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
              <span>ออกจากห้อง</span>
            </button>
          </div>
        </div>
      </header>

      {actionError && (
        <div
          role="alert"
          className="shrink-0 border-b border-rose-200 bg-rose-50 px-4 py-1.5 text-center text-xs font-semibold text-rose-700"
        >
          {actionError}
        </div>
      )}

      {/* Full-Viewport Spectator Layout: 3-Column when Members shown, 2-Column when Members hidden */}
      <main className="flex-1 min-h-0 w-full p-2.5 sm:p-3 lg:p-3.5">
        <div
          className={`grid grid-cols-1 gap-3 lg:h-full lg:min-h-0 lg:gap-3.5 ${
            showMembersPanel
              ? 'lg:grid-cols-[minmax(0,2fr)_minmax(0,2fr)_minmax(0,1fr)]'
              : 'lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]'
          }`}
        >
          {/* LEFT COLUMN (40%): Current Drawn Number */}
          <section
            aria-label="ตัวเลขที่สุ่มได้"
            data-testid="spectator-current-number-panel"
            className="flex min-w-0 flex-col rounded-2xl border border-slate-200 bg-white p-3.5 sm:p-4 shadow-sm lg:h-full lg:min-h-0"
          >
            <div className="flex shrink-0 items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
              <h1 className="font-display text-base xl:text-lg font-extrabold text-slate-900">
                ตัวเลขที่สุ่มได้
              </h1>
              <span className="font-mono text-xs xl:text-sm font-bold text-slate-600 tabular-nums whitespace-nowrap">
                สุ่มแล้ว {gameState.drawnNumbers.length} / 75
              </span>
            </div>

            {!wsConnected && (
              <div
                role="status"
                className="mt-2.5 shrink-0 rounded-xl border border-amber-200 bg-amber-50 px-3 py-1.5 text-center text-xs font-semibold text-amber-900"
              >
                ขาดการเชื่อมต่อ — กำลังแสดงข้อมูลล่าสุดก่อนหลุด
              </div>
            )}

            <div className="flex flex-1 min-h-0 flex-col items-center justify-center py-5 lg:py-3 text-center">
              {currentNumber !== null && currentLetter ? (
                <div
                  key={currentNumber}
                  className="animate-pop-in flex flex-col items-center"
                >
                  <div
                    data-testid="spectator-current-ball"
                    className={`flex h-44 w-44 sm:h-48 sm:w-48 lg:h-[clamp(12rem,22vw,23rem)] lg:w-[clamp(12rem,22vw,23rem)] lg:max-h-[48vh] lg:max-w-[48vh] flex-col items-center justify-center rounded-full border-[6px] shadow-lg ${LETTER_SOLID[currentLetter]}`}
                  >
                    <span className="font-display text-2xl sm:text-3xl lg:text-[clamp(1.75rem,3.2vw,3.5rem)] font-extrabold tracking-widest leading-none opacity-95">
                      {currentLetter}
                    </span>
                    <span className="mt-1 font-mono text-6xl sm:text-7xl lg:text-[clamp(4.5rem,8vw,9rem)] font-extrabold tabular-nums leading-none">
                      {currentNumber}
                    </span>
                  </div>
                  <p className="mt-3 sm:mt-4 font-mono text-2xl sm:text-3xl lg:text-[clamp(1.75rem,3vw,3.25rem)] font-extrabold tracking-wide text-slate-900 tabular-nums">
                    {formatBingoCall(currentNumber)}
                  </p>
                </div>
              ) : (
                <div className="flex flex-col items-center px-2">
                  <div className="flex h-28 w-28 sm:h-32 sm:w-32 lg:h-44 lg:w-44 items-center justify-center rounded-full border-2 border-dashed border-slate-300 bg-slate-50 text-slate-400">
                    <Dices className="h-12 w-12 lg:h-16 lg:w-16" aria-hidden="true" />
                  </div>
                  <p
                    data-testid="spectator-waiting-draw-text"
                    className="mt-4 font-display text-xl sm:text-2xl xl:text-3xl font-extrabold text-slate-800"
                  >
                    รอเริ่มสุ่มตัวเลข
                  </p>
                  <p className="mt-1 text-xs sm:text-sm font-medium text-slate-500">
                    {gameState.status === 'waiting'
                      ? 'กำลังรอเริ่มเกม'
                      : 'กำลังรอสุ่มตัวเลขแรกของรอบ'}
                  </p>
                </div>
              )}
            </div>

            {recentNumbers.length > 0 && (
              <div
                data-testid="spectator-recent-history"
                className="shrink-0 border-t border-slate-100 pt-2.5"
              >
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
                    const letter = getBingoLetter(num);
                    return (
                      <span
                        key={num}
                        className={`inline-flex shrink-0 items-center justify-center rounded-lg border px-2.5 py-1 font-mono text-xs font-bold tabular-nums ${
                          idx === 0
                            ? LETTER_SOLID[letter]
                            : LETTER_RING[letter]
                        }`}
                      >
                        {letter} {num}
                      </span>
                    );
                  })}
                </div>
              </div>
            )}
          </section>

          {/* CENTER COLUMN (40%): Full 1-75 Vertical BINGO History */}
          <section
            aria-label="ประวัติเลขทั้งหมด (1–75)"
            data-testid="spectator-history-panel"
            className="flex min-w-0 flex-col rounded-2xl border border-slate-200 bg-white p-3 xl:p-4 shadow-sm lg:h-full lg:min-h-0"
          >
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 pb-2">
              <div className="flex items-center gap-2">
                <h2 className="font-display text-base xl:text-lg font-extrabold text-slate-900">
                  ประวัติเลขทั้งหมด (1–75)
                </h2>
                <span className="font-mono text-xs xl:text-sm font-bold text-slate-500 tabular-nums">
                  {gameState.drawnNumbers.length}/75
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-semibold text-slate-600">
                <span className="inline-flex items-center gap-1">
                  <Star className="h-3 w-3 fill-amber-400 text-slate-900" aria-hidden="true" />
                  <span>ล่าสุด</span>
                </span>
                <span className="inline-flex items-center gap-1">
                  <Check className="h-3 w-3 text-blue-700" aria-hidden="true" />
                  <span>ออกแล้ว</span>
                </span>
                <span className="text-slate-400">ยังไม่ออก</span>
              </div>
            </div>

            <div
              aria-label="ตารางประวัติตัวเลขแนวตั้ง BINGO 1–75"
              className="flex flex-1 min-h-0 flex-col"
            >
              {/* B I N G O Column Headers */}
              <div className="grid shrink-0 grid-cols-5 gap-1.5 xl:gap-2 pb-1.5">
                {BINGO_LETTERS.map((letter) => (
                  <div
                    key={letter}
                    className={`font-display flex h-8 sm:h-9 xl:h-10 2xl:h-11 items-center justify-center rounded-lg border text-base sm:text-lg xl:text-xl font-extrabold tracking-wider shadow-2xs ${LETTER_SOLID[letter]}`}
                  >
                    {letter}
                  </div>
                ))}
              </div>

              {/* 15 Ascending Rows x 5 Columns (75 Numbers Total) */}
              <div className="grid flex-1 min-h-0 grid-cols-5 gap-1 xl:gap-1.5 lg:grid-rows-[repeat(15,minmax(0,1fr))]">
                {VERTICAL_BINGO_ROWS.flatMap((row) =>
                  row.map(({ letter, number: n }) => {
                    const isDrawn = drawnSet.has(n);
                    const isCurrent = n === currentNumber;
                    return (
                      <div
                        key={n}
                        data-number={n}
                        data-drawn={isDrawn ? 'true' : 'false'}
                        aria-current={isCurrent ? 'true' : undefined}
                        aria-label={`${letter} ${n} ${
                          isCurrent ? 'เลขล่าสุดที่ออก' : isDrawn ? 'ออกแล้ว' : 'ยังไม่ออก'
                        }`}
                        className={`relative flex h-9 sm:h-10 lg:h-full lg:min-h-0 select-none items-center justify-center rounded-lg font-mono text-sm sm:text-base lg:text-[clamp(0.875rem,1.85vh,1.5rem)] tabular-nums leading-none transition-colors ${
                          isCurrent
                            ? `${LETTER_SOLID[letter]} border-2 border-slate-900 ring-2 ring-amber-400 ring-offset-1 font-extrabold shadow-md z-10`
                            : isDrawn
                              ? `${LETTER_DRAWN_CELL[letter]} border font-extrabold`
                              : 'border border-slate-200/70 bg-slate-100/75 font-medium text-slate-400'
                        }`}
                      >
                        <span>{n}</span>
                        {isCurrent ? (
                          <span
                            aria-hidden="true"
                            className="absolute -top-1 -right-1 flex h-3.5 w-3.5 items-center justify-center rounded-full bg-slate-900 ring-2 ring-white"
                          >
                            <Star className="h-2 w-2 fill-amber-300 text-amber-300" />
                          </span>
                        ) : isDrawn ? (
                          <Check
                            aria-hidden="true"
                            className="absolute top-0.5 right-0.5 h-3 w-3 opacity-80"
                          />
                        ) : null}
                      </div>
                    );
                  }),
                )}
              </div>
            </div>
          </section>

          {/* RIGHT COLUMN (20%): Room Members (Toggleable, Competing vs Spectators) */}
          {showMembersPanel && (
          <section
            aria-label="สมาชิกในห้อง"
            data-testid="spectator-members-panel"
            className="flex min-w-0 flex-col rounded-2xl border border-slate-200 bg-white p-3 xl:p-3.5 shadow-sm lg:h-full lg:min-h-0"
          >
            <div className="flex shrink-0 items-center justify-between gap-1.5 pb-2">
              <div className="flex items-center gap-1.5 min-w-0">
                <Users className="h-4 w-4 shrink-0 text-slate-500" aria-hidden="true" />
                <h2 className="font-display truncate text-sm xl:text-base font-extrabold text-slate-900">
                  สมาชิกในห้อง
                </h2>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <span className="font-mono text-xs font-bold text-slate-600 tabular-nums whitespace-nowrap">
                  {allMembers.length} / {gameState.maxPlayers} คน
                </span>
                <button
                  type="button"
                  onClick={handleCloseMembersPanel}
                  aria-label="ปิดแสดงสมาชิกในห้อง"
                  title="ปิดแสดงสมาชิกในห้อง"
                  data-testid="spectator-close-members-btn"
                  className="inline-flex h-6 w-6 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-500 hover:bg-slate-100 hover:text-slate-900 transition-colors cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            </div>

            {/* Competing Players vs Spectators Count Summary */}
            <div
              className={`mb-2.5 grid shrink-0 gap-1.5 ${
                memberFilter === 'all' ? 'grid-cols-2' : 'grid-cols-1'
              }`}
            >
              {memberFilter !== 'spectators' && (
                <div
                  data-testid="spectator-summary-players"
                  className="min-w-0 rounded-xl border border-blue-100 bg-blue-50/70 px-2 py-1.5 text-[11px] xl:px-2.5 xl:py-2 xl:text-xs"
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="truncate font-semibold text-blue-900">ผู้แข่งขัน</span>
                    <span className="font-mono font-bold text-blue-700 tabular-nums shrink-0">
                      {competingPlayers.length} คน
                    </span>
                  </div>
                  <p className="mt-0.5 truncate text-[10px] xl:text-[11px] text-slate-600 tabular-nums">
                    ออนไลน์ {onlineCompetingCount} คน
                  </p>
                  <p
                    data-testid="spectator-ready-summary"
                    className="mt-0.5 inline-flex items-center gap-1 truncate text-[10px] xl:text-[11px] font-semibold text-emerald-700 tabular-nums"
                  >
                    <CheckCircle2 className="h-3 w-3 shrink-0" aria-hidden="true" />
                    <span>
                      พร้อมแล้ว {readyCompetingCount} / {competingPlayers.length}
                    </span>
                  </p>
                </div>
              )}
              {(memberFilter === 'all' || memberFilter === 'spectators') && (
                <div
                  data-testid="spectator-summary-spectators"
                  className="min-w-0 rounded-xl border border-slate-200 bg-slate-50 px-2 py-1.5 text-[11px] xl:px-2.5 xl:py-2 xl:text-xs"
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="truncate font-semibold text-slate-800">ผู้ชม</span>
                    <span className="font-mono font-bold text-slate-700 tabular-nums shrink-0">
                      {spectators.length} คน
                    </span>
                  </div>
                  <p className="mt-0.5 truncate text-[10px] xl:text-[11px] text-slate-500 tabular-nums">
                    ออนไลน์ {onlineSpectatorsCount} คน
                  </p>
                </div>
              )}
            </div>

            {/* Filter & Search (for rooms up to 50+ members) */}
            {allMembers.length > 0 && (
              <div className="mb-2.5 shrink-0 space-y-2">
                {allMembers.length > 8 && (
                  <div className="relative">
                    <Search
                      className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400"
                      aria-hidden="true"
                    />
                    <input
                      type="search"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="ค้นหาชื่อสมาชิก..."
                      aria-label="ค้นหาชื่อสมาชิก"
                      className="h-8 w-full rounded-lg border border-slate-200 bg-slate-50 pl-8 pr-7 text-xs font-medium text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:bg-white focus:outline-none"
                    />
                    {searchQuery && (
                      <button
                        type="button"
                        onClick={() => setSearchQuery('')}
                        aria-label="ล้างคำค้นหา"
                        className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-slate-400 hover:bg-slate-200 hover:text-slate-700 cursor-pointer"
                      >
                        <X className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setMemberFilter('all')}
                    className={`rounded-md px-2 py-1 text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                      memberFilter === 'all'
                        ? 'bg-slate-900 text-white'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                    }`}
                  >
                    ทั้งหมด ({allMembers.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setMemberFilter('players')}
                    className={`rounded-md px-2 py-1 text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                      memberFilter === 'players'
                        ? 'bg-blue-600 text-white'
                        : 'bg-blue-50 text-blue-700 hover:bg-blue-100'
                    }`}
                  >
                    ผู้แข่งขัน ({competingPlayers.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setMemberFilter('spectators')}
                    className={`rounded-md px-2 py-1 text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                      memberFilter === 'spectators'
                        ? 'bg-slate-700 text-white'
                        : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                    }`}
                  >
                    ผู้ชม ({spectators.length})
                  </button>
                  {bingoWinnersCount > 0 && (
                    <button
                      type="button"
                      onClick={() => setMemberFilter('bingo')}
                      className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                        memberFilter === 'bingo'
                          ? 'bg-amber-500 text-slate-950'
                          : 'bg-amber-50 text-amber-800 hover:bg-amber-100'
                      }`}
                    >
                      <Trophy className="h-3 w-3" aria-hidden="true" />
                      <span>BINGO ({bingoWinnersCount})</span>
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* Internal Scrollable Member List (never expands column or pushes page layout) */}
            <div
              data-testid="spectator-members-scroll"
              className="min-h-0 flex-1 overflow-y-auto overscroll-contain max-h-[380px] lg:max-h-none pr-1"
            >
              {allMembers.length === 0 ? (
                <p className="rounded-xl bg-slate-50 px-3 py-5 text-center text-xs text-slate-500">
                  ยังไม่มีผู้แข่งขันหรือผู้ชมในห้องขณะนี้
                </p>
              ) : filteredCompeting.length === 0 && filteredSpectators.length === 0 ? (
                <p className="rounded-xl bg-slate-50 px-3 py-5 text-center text-xs text-slate-500">
                  {normalizedQuery
                    ? `ไม่พบสมาชิกที่ตรงกับ "${searchQuery.trim()}"`
                    : memberFilter === 'players'
                      ? 'ยังไม่มีผู้เล่นแข่งขันในห้องขณะนี้'
                      : memberFilter === 'spectators'
                        ? 'ยังไม่มีผู้ชมในห้องขณะนี้'
                        : 'ยังไม่มีผู้เล่นที่ได้ BINGO ในรอบนี้'}
                </p>
              ) : (
                <div className="space-y-3">
                  {filteredCompeting.length > 0 && (
                    <div>
                      <div className="sticky top-0 z-10 flex items-center justify-between bg-white/95 py-1 text-[11px] font-bold text-blue-800 border-b border-blue-100">
                        <span className="inline-flex items-center gap-1">
                          <LayoutGrid className="h-3 w-3" aria-hidden="true" />
                          <span>ผู้เล่นแข่งขัน</span>
                        </span>
                        <span className="font-mono tabular-nums">
                          {filteredCompeting.length} คน
                        </span>
                      </div>
                      <ul className="divide-y divide-slate-100">
                        {filteredCompeting.map((p, idx) => (
                          <li key={p.id} className="py-2 text-xs sm:text-sm">
                            <div className="flex min-w-0 items-center justify-between gap-2">
                              <div className="min-w-0 flex-1">
                                <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                                  <span
                                    data-testid={`spectator-member-order-${p.id}`}
                                    className="font-mono text-[11px] font-bold text-slate-400 tabular-nums shrink-0"
                                  >
                                    {idx + 1}.
                                  </span>
                                  <span
                                    title={p.name}
                                    className="truncate max-w-full font-semibold text-slate-900"
                                  >
                                    {p.name}
                                  </span>
                                  <span
                                    data-testid={`spectator-member-ready-badge-${p.id}`}
                                    className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] xl:text-[11px] font-bold shrink-0 whitespace-nowrap ${
                                      p.isReady
                                        ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                                        : 'border-amber-200 bg-amber-50 text-amber-800'
                                    }`}
                                  >
                                    {p.isReady ? (
                                      <CheckCircle2
                                        className="h-3 w-3 text-emerald-600 shrink-0"
                                        aria-hidden="true"
                                      />
                                    ) : (
                                      <Clock
                                        className="h-3 w-3 text-amber-600 shrink-0"
                                        aria-hidden="true"
                                      />
                                    )}
                                    <span>{p.isReady ? 'พร้อมแล้ว' : 'ยังไม่พร้อม'}</span>
                                  </span>
                                  {p.hasBingo && (
                                    <span className="inline-flex shrink-0 items-center gap-0.5 rounded bg-amber-100 px-1.5 py-0.5 font-display text-[10px] font-extrabold text-amber-900">
                                      <Trophy className="h-2.5 w-2.5" aria-hidden="true" />
                                      <span>BINGO!</span>
                                    </span>
                                  )}
                                </div>
                                <p className="truncate text-[11px] text-slate-500 tabular-nums">
                                  <span
                                    className={
                                      p.connected
                                        ? 'font-medium text-emerald-700'
                                        : 'font-medium text-slate-400'
                                    }
                                  >
                                    {p.connected ? 'ออนไลน์' : 'หลุดการเชื่อมต่อ'}
                                  </span>
                                  <span aria-hidden="true" className="mx-1">·</span>
                                  <span>{p.boardCount} ตาราง</span>
                                </p>
                              </div>
                            </div>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {filteredSpectators.length > 0 && (
                    <div>
                      <div className="sticky top-0 z-10 flex items-center justify-between bg-white/95 py-1 text-[11px] font-bold text-slate-700 border-b border-slate-200">
                        <span className="inline-flex items-center gap-1">
                          <Eye className="h-3 w-3" aria-hidden="true" />
                          <span>ผู้ชม</span>
                        </span>
                        <span className="font-mono tabular-nums">
                          {filteredSpectators.length} คน
                        </span>
                      </div>
                      <ul className="divide-y divide-slate-100">
                        {filteredSpectators.map((p, idx) => {
                          const isMe = p.id === gameState.me.id;
                          return (
                            <li key={p.id} className="py-2 text-xs sm:text-sm">
                              <div className="flex min-w-0 items-center justify-between gap-2">
                                <div className="min-w-0 flex-1">
                                  <div className="flex min-w-0 items-center gap-1.5">
                                    <span
                                      data-testid={`spectator-member-order-${p.id}`}
                                      className="font-mono text-[11px] font-bold text-slate-400 tabular-nums shrink-0"
                                    >
                                      {idx + 1}.
                                    </span>
                                    <span
                                      title={p.name}
                                      className={`truncate font-semibold ${
                                        isMe ? 'text-blue-700' : 'text-slate-800'
                                      }`}
                                    >
                                      {p.name}
                                    </span>
                                    {isMe && (
                                      <span className="shrink-0 text-[11px] font-semibold text-blue-600">
                                        (คุณ)
                                      </span>
                                    )}
                                  </div>
                                  <p className="truncate text-[11px] text-slate-500">
                                    <span
                                      className={
                                        p.connected
                                          ? 'font-medium text-emerald-700'
                                          : 'font-medium text-slate-400'
                                      }
                                    >
                                      {p.connected ? 'ออนไลน์' : 'หลุดการเชื่อมต่อ'}
                                    </span>
                                    <span aria-hidden="true" className="mx-1">·</span>
                                    <span>ผู้ชม (ไม่มีตาราง)</span>
                                  </p>
                                </div>
                              </div>
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  )}
                </div>
              )}
            </div>
          </section>
          )}
        </div>
      </main>
    </div>
  );
});
