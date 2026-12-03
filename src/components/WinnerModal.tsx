import { useEffect, useMemo, useRef, useState } from 'react';
import confetti from 'canvas-confetti';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  History,
  Medal,
  RotateCcw,
  ShieldCheck,
  Star,
  Trophy,
  X,
  CheckCircle2,
  Clock,
  AlertCircle,
} from 'lucide-react';
import {
  BINGO_LETTERS,
  formatBingoCall,
  formatCountdownTime,
  type GameStatus,
  type MemberRole,
  type PastRoundWinnerSummary,
  type PublicPlayer,
  type ReadyCountdownState,
  type WinnerInfo,
} from '../types/bingo';
import { useReadyCountdownSeconds } from '../utils/useReadyCountdown';

export type WinnerModalMode = 'auto' | 'self' | 'history';

interface WinnerModalProps {
  winners: WinnerInfo[];
  pastRoundWinners?: PastRoundWinnerSummary[];
  players?: PublicPlayer[];
  currentRoundNumber: number;
  drawnCount: number;
  status: GameStatus;
  isHost: boolean;
  myId: string;
  myRole?: MemberRole;
  mode?: WinnerModalMode;
  readyCountdown?: ReadyCountdownState;
  onRestartGame: () => void;
  onClose: () => void;
}

const COLUMN_HEADER_STYLES = [
  'bg-blue-600 text-white',
  'bg-rose-600 text-white',
  'bg-amber-500 text-slate-950',
  'bg-emerald-600 text-white',
  'bg-violet-600 text-white',
];

const COLUMN_MARKED_STYLES = [
  { cell: 'bg-[#E8F0FF] border-blue-200 text-[#243047]', badge: 'bg-blue-600 text-white' },
  { cell: 'bg-[#FFE7EE] border-rose-200 text-[#243047]', badge: 'bg-rose-600 text-white' },
  { cell: 'bg-[#FFF0D6] border-amber-200 text-[#243047]', badge: 'bg-amber-600 text-white' },
  { cell: 'bg-[#E0F5ED] border-emerald-200 text-[#243047]', badge: 'bg-emerald-600 text-white' },
  { cell: 'bg-[#F0E6FF] border-violet-200 text-[#243047]', badge: 'bg-violet-600 text-white' },
];

export function WinnerModal({
  winners,
  pastRoundWinners = [],
  players = [],
  currentRoundNumber,
  drawnCount,
  status,
  isHost,
  myId,
  myRole,
  mode = 'auto',
  readyCountdown,
  onRestartGame,
  onClose,
}: WinnerModalProps) {
  const hasCurrentWinners = winners.length > 0;
  const resolvedMyRole: MemberRole =
    myRole ??
    players.find((p) => p.id === myId)?.role ??
    (isHost ? 'host' : 'player');
  const isCompetingPlayer = !isHost && resolvedMyRole === 'player';
  const didIWinCurrentRound =
    isCompetingPlayer && winners.some((w) => w.playerId === myId);

  const sortedPastRounds = useMemo(() => {
    const seen = new Set<number>();
    return pastRoundWinners
      .filter((r) => {
        if (!r || typeof r.roundNumber !== 'number' || !Number.isFinite(r.roundNumber)) {
          return false;
        }
        if (!Array.isArray(r.winners) || r.winners.length === 0) return false;
        if (hasCurrentWinners && r.roundNumber === currentRoundNumber) return false;
        if (seen.has(r.roundNumber)) return false;
        seen.add(r.roundNumber);
        return true;
      })
      .sort((a, b) => Number(b.roundNumber) - Number(a.roundNumber));
  }, [pastRoundWinners, hasCurrentWinners, currentRoundNumber]);

  const hasPastWinners = sortedPastRounds.length > 0;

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
  const canStartNextRound = competingPlayers.length > 0 && notReadyPlayers.length === 0;
  const readyRemainingSec = useReadyCountdownSeconds(readyCountdown, status);

  const [viewingPastRound, setViewingPastRound] = useState<number | null>(() => {
    if (!hasCurrentWinners && sortedPastRounds.length > 0) {
      return sortedPastRounds[0].roundNumber;
    }
    return null;
  });

  const activeWinners = useMemo(() => {
    if (viewingPastRound !== null) {
      const roundEntry = sortedPastRounds.find((r) => r.roundNumber === viewingPastRound);
      return roundEntry?.winners ?? [];
    }
    if (mode === 'self' && !isHost) {
      const myOwn = winners.filter((w) => w.playerId === myId);
      if (myOwn.length > 0) return myOwn;
    }
    return winners;
  }, [viewingPastRound, sortedPastRounds, mode, isHost, winners, myId]);

  const [selectedIndex, setSelectedIndex] = useState<number>(0);

  // Sync selected tab if activeWinners changes
  useEffect(() => {
    if (mode === 'history' && viewingPastRound === null && !isHost) {
      const myIdx = activeWinners.findIndex((w) => w.playerId === myId);
      if (myIdx >= 0) {
        setSelectedIndex(myIdx);
        return;
      }
    }
    setSelectedIndex((prev) => (prev < activeWinners.length ? prev : 0));
  }, [activeWinners, mode, viewingPastRound, isHost, myId]);

  // Reset past-round switch if current round gets fresh winners in live-win mode,
  // without overriding or interrupting a user actively browsing past rounds in history mode.
  useEffect(() => {
    if (hasCurrentWinners && mode !== 'history') {
      setViewingPastRound(null);
    } else if (!hasCurrentWinners && sortedPastRounds.length > 0 && viewingPastRound === null) {
      setViewingPastRound(sortedPastRounds[0].roundNumber);
    }
  }, [hasCurrentWinners, sortedPastRounds, mode, viewingPastRound]);

  // Escape key support to close modal cleanly
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  // Celebratory confetti on live win pop-up (suppressed for non-winner competing players; respects reduced motion)
  useEffect(() => {
    if (
      mode === 'history' ||
      !hasCurrentWinners ||
      (isCompetingPlayer && !didIWinCurrentRound)
    ) {
      return;
    }
    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (prefersReduced) return;

    confetti({
      particleCount: 75,
      spread: 70,
      origin: { y: 0.52 },
      colors: ['#2563EB', '#E11D48', '#F59E0B', '#059669', '#7C3AED'],
    });

    const t1 = setTimeout(() => {
      confetti({
        particleCount: 40,
        angle: 60,
        spread: 55,
        origin: { x: 0.15, y: 0.65 },
      });
      confetti({
        particleCount: 40,
        angle: 120,
        spread: 55,
        origin: { x: 0.85, y: 0.65 },
      });
    }, 320);

    return () => clearTimeout(t1);
  }, [mode, hasCurrentWinners, isCompetingPlayer, didIWinCurrentRound]);

  const roundSwitcherRef = useRef<HTMLDivElement | null>(null);
  const activeRoundButtonRef = useRef<HTMLButtonElement | null>(null);
  const lastScrolledKeyRef = useRef<string | null>(null);

  // Scroll round history bar horizontally ONLY on initial open (showing leftmost newest round)
  // or when the user explicitly selects another round — never snap back on background updates.
  useEffect(() => {
    if (mode !== 'history' || !hasPastWinners) {
      lastScrolledKeyRef.current = null;
      return;
    }
    const selectionKey = viewingPastRound === null ? 'current' : `past:${viewingPastRound}`;
    if (lastScrolledKeyRef.current === selectionKey) {
      return;
    }
    const isInitialOpen = lastScrolledKeyRef.current === null;
    lastScrolledKeyRef.current = selectionKey;

    const container = roundSwitcherRef.current;
    const activeBtn = activeRoundButtonRef.current;
    if (!container || !activeBtn) return;

    if (isInitialOpen) {
      container.scrollLeft = 0;
      return;
    }

    const btnLeft =
      activeBtn.offsetParent === container
        ? activeBtn.offsetLeft
        : activeBtn.offsetLeft - container.offsetLeft;
    const btnRight = btnLeft + activeBtn.offsetWidth;
    const viewLeft = container.scrollLeft;
    const viewRight = viewLeft + container.clientWidth;

    if (btnLeft < viewLeft) {
      container.scrollLeft = Math.max(0, btnLeft - 6);
    } else if (btnRight > viewRight) {
      container.scrollLeft = Math.max(0, btnRight - container.clientWidth + 6);
    }
  }, [mode, hasPastWinners, viewingPastRound]);

  if (activeWinners.length === 0 && !hasCurrentWinners && !hasPastWinners) {
    return null;
  }

  const selectedWinner = activeWinners[selectedIndex] ?? activeWinners[0];
  if (!selectedWinner) return null;

  const isViewingPast = viewingPastRound !== null;
  const displayRoundNumber = selectedWinner.roundNumber ?? viewingPastRound ?? currentRoundNumber;
  const didIWinSelected = selectedWinner.playerId === myId;
  const didIWinRound = !isHost && activeWinners.some((w) => w.playerId === myId);
  const isNonWinnerCompetitor =
    isCompetingPlayer && !isViewingPast && !didIWinRound && hasCurrentWinners;

  const modalTitle = isViewingPast
    ? `ประวัติผู้ชนะ BINGO (รอบที่ ${displayRoundNumber})`
    : mode === 'self' || (didIWinRound && !isHost && mode !== 'history')
      ? 'ยินดีด้วย! คุณ BINGO แล้ว'
      : isNonWinnerCompetitor
        ? 'จบรอบการแข่งขัน'
        : 'มีผู้เล่น BINGO แล้ว!';

  const modalSubtitle = isViewingPast
    ? 'ข้อมูลตารางที่ชนะจากรอบก่อนหน้า'
    : mode === 'self'
      ? `ขอแสดงความยินดีในรอบที่ ${displayRoundNumber}`
      : isNonWinnerCompetitor
        ? 'เสียดาย รอบนี้ยังไม่ใช่ผู้ชนะ'
        : `ขอแสดงความยินดีกับผู้ชนะรอบที่ ${displayRoundNumber}`;

  const winningLines = useMemo(
    () =>
      selectedWinner.winningLines && selectedWinner.winningLines.length > 0
        ? selectedWinner.winningLines
        : [{ patternType: selectedWinner.patternType, patternLabel: selectedWinner.patternLabel }],
    [selectedWinner.winningLines, selectedWinner.patternType, selectedWinner.patternLabel],
  );
  const winningCellSet = useMemo(
    () => new Set(selectedWinner.winningCells.map(([r, c]) => `${r}-${c}`)),
    [selectedWinner.winningCells],
  );
  const drawnAtWinSet = useMemo(
    () => new Set(selectedWinner.drawnNumbersAtWin ?? []),
    [selectedWinner.drawnNumbersAtWin],
  );
  const board = selectedWinner.boardSnapshot;
  const marked = selectedWinner.markedSnapshot;
  const effectiveDrawnCount =
    selectedWinner.wonAtDrawCount ??
    (isViewingPast
      ? sortedPastRounds.find((r) => r.roundNumber === displayRoundNumber)?.drawnNumbers.length ?? 0
      : drawnCount);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="winner-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 p-3 sm:p-4 backdrop-blur-xs"
    >
      <div
        data-winner-theme={isNonWinnerCompetitor ? 'silver-non-winner' : 'gold-winner'}
        className={`animate-pop-in relative flex max-h-[92vh] w-full max-w-lg flex-col overflow-hidden rounded-3xl shadow-2xl ${
          isNonWinnerCompetitor
            ? 'border border-slate-300 bg-gradient-to-b from-slate-100 via-white to-slate-100/95 ring-1 ring-slate-300/70'
            : 'border border-slate-200 bg-white'
        }`}
      >
        {/* Header */}
        <div
          className={`flex items-start justify-between gap-3 border-b px-5 pt-5 pb-4 sm:px-6 ${
            isNonWinnerCompetitor
              ? 'border-slate-200 bg-gradient-to-r from-slate-200/85 via-slate-100 to-zinc-200/75'
              : 'border-slate-100'
          }`}
        >
          <div className="flex items-center gap-3 min-w-0">
            <div
              className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl shadow-xs ${
                isNonWinnerCompetitor
                  ? 'border border-slate-300 bg-gradient-to-br from-slate-300 via-slate-200 to-slate-400 text-slate-700'
                  : 'bg-amber-400 text-slate-950'
              }`}
            >
              {isNonWinnerCompetitor ? (
                <Medal className="h-6 w-6" aria-hidden="true" />
              ) : (
                <Trophy className="h-6 w-6" aria-hidden="true" />
              )}
            </div>
            <div className="min-w-0">
              <h2
                id="winner-modal-title"
                className={`font-display text-xl sm:text-2xl font-extrabold tracking-tight ${
                  isNonWinnerCompetitor ? 'text-slate-800' : 'text-slate-900'
                }`}
              >
                {modalTitle}
              </h2>
              <p className="text-xs sm:text-sm font-medium text-slate-600 tabular-nums">
                {modalSubtitle}
                <span
                  aria-hidden="true"
                  className={`mx-1.5 ${isNonWinnerCompetitor ? 'text-slate-400' : 'text-slate-300'}`}
                >
                  ·
                </span>
                <span>รอบที่ {displayRoundNumber}</span>
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="ปิด"
            className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border transition-colors cursor-pointer ${
              isNonWinnerCompetitor
                ? 'border-slate-300 bg-white/90 text-slate-600 hover:bg-slate-200/70 hover:text-slate-800'
                : 'border-slate-200 bg-white text-slate-500 hover:bg-slate-50 hover:text-slate-800'
            }`}
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 min-w-0 overflow-y-auto px-5 py-4 sm:px-6 space-y-4">
          {/* Round Switcher (Current vs Past Rounds when History Available) */}
          {mode === 'history' && hasPastWinners && (
            <div
              ref={roundSwitcherRef}
              data-testid="round-history-tabs"
              role="tablist"
              aria-label="ประวัติรอบ"
              className="relative w-full min-w-0 max-w-full overflow-x-auto overscroll-x-contain touch-pan-x flex flex-nowrap items-center gap-1.5 rounded-xl bg-slate-100 p-1.5"
            >
              {hasCurrentWinners && (
                <button
                  ref={viewingPastRound === null ? activeRoundButtonRef : undefined}
                  type="button"
                  role="tab"
                  aria-selected={viewingPastRound === null}
                  onClick={() => setViewingPastRound(null)}
                  className={`shrink-0 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                    viewingPastRound === null
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  รอบปัจจุบัน (รอบที่ {currentRoundNumber})
                </button>
              )}
              {sortedPastRounds.map((r) => {
                const isSelected = viewingPastRound === r.roundNumber;
                return (
                  <button
                    key={r.roundNumber}
                    ref={isSelected ? activeRoundButtonRef : undefined}
                    type="button"
                    role="tab"
                    aria-selected={isSelected}
                    onClick={() => setViewingPastRound(r.roundNumber)}
                    className={`inline-flex shrink-0 items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                      isSelected
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <History className="h-3 w-3 shrink-0" aria-hidden="true" />
                    <span>รอบที่ {r.roundNumber}</span>
                  </button>
                );
              })}
            </div>
          )}

          {/* Multiple Winner Selector Tabs with Prev/Next & Scrollable Container */}
          {activeWinners.length > 1 && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-slate-600 tabular-nums">
                  ผู้ชนะทั้งหมด {activeWinners.length} ตาราง (กำลังดู {selectedIndex + 1}/{activeWinners.length})
                </span>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() =>
                      setSelectedIndex((prev) =>
                        prev > 0 ? prev - 1 : activeWinners.length - 1,
                      )
                    }
                    aria-label="ผู้ชนะก่อนหน้า"
                    className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 cursor-pointer"
                  >
                    <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setSelectedIndex((prev) =>
                        prev + 1 < activeWinners.length ? prev + 1 : 0,
                      )
                    }
                    aria-label="ผู้ชนะถัดไป"
                    className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 cursor-pointer"
                  >
                    <ChevronRight className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>
              </div>
              <div className="max-h-28 overflow-y-auto overscroll-contain flex flex-wrap items-center gap-1.5 rounded-xl bg-slate-100 p-1.5">
                {activeWinners.map((w, idx) => {
                  const isSelected = idx === selectedIndex;
                  return (
                    <button
                      key={`${w.roundNumber ?? displayRoundNumber}-${w.boardId}`}
                      type="button"
                      onClick={() => setSelectedIndex(idx)}
                      className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                        isSelected
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {w.playerName} · ตารางที่ {w.boardNumber}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Winner Summary Info */}
          <div
            className={`rounded-2xl border px-4 py-3 text-left ${
              isNonWinnerCompetitor
                ? 'border-slate-300 bg-slate-100/90'
                : 'border-amber-200 bg-amber-50/70'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p
                className={`font-display text-lg sm:text-xl font-extrabold ${
                  isNonWinnerCompetitor ? 'text-slate-800' : 'text-slate-900'
                }`}
              >
                {selectedWinner.playerName} — ตารางที่ {selectedWinner.boardNumber ?? 1}
                {didIWinSelected && (
                  <span className="ml-1.5 text-sm font-semibold text-blue-700">(คุณ)</span>
                )}
              </p>
              <span
                className={`inline-flex items-center gap-1 text-xs font-bold ${
                  isNonWinnerCompetitor ? 'text-slate-600' : 'text-emerald-700'
                }`}
              >
                <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                <span>เซิร์ฟเวอร์ยืนยันผลแล้ว</span>
              </span>
            </div>

            <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs sm:text-sm text-slate-700 tabular-nums">
              <span>รอบที่ {displayRoundNumber}</span>
              {typeof selectedWinner.winningNumber === 'number' && (
                <>
                  <span
                    aria-hidden="true"
                    className={isNonWinnerCompetitor ? 'text-slate-400' : 'text-amber-400'}
                  >
                    ·
                  </span>
                  <span>
                    เลขที่ออก:{' '}
                    <strong
                      className={`font-mono ${
                        isNonWinnerCompetitor ? 'text-slate-800' : 'text-blue-700'
                      }`}
                    >
                      {formatBingoCall(selectedWinner.winningNumber)}
                    </strong>
                  </span>
                </>
              )}
              <span
                aria-hidden="true"
                className={isNonWinnerCompetitor ? 'text-slate-400' : 'text-amber-400'}
              >
                ·
              </span>
              <span>สุ่มไปแล้ว {effectiveDrawnCount} / 75 ตัว</span>
            </div>

            <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs">
              <span
                className={`font-semibold ${
                  isNonWinnerCompetitor ? 'text-slate-700' : 'text-amber-950'
                }`}
              >
                แนวที่ชนะ:
              </span>
              {winningLines.map((line, idx) => (
                <span
                  key={`${line.patternType}-${line.patternLabel}-${idx}`}
                  className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-extrabold shadow-2xs ${
                    isNonWinnerCompetitor
                      ? 'border-slate-300 bg-gradient-to-r from-slate-200 to-zinc-100 text-slate-800'
                      : 'border-amber-400 bg-gradient-to-r from-amber-200/90 to-yellow-100 text-amber-950'
                  }`}
                >
                  {line.patternLabel}
                </span>
              ))}
              {winningLines.length > 1 && (
                <span
                  className={`inline-flex items-center rounded-md px-2 py-0.5 text-[11px] font-extrabold text-white ${
                    isNonWinnerCompetitor ? 'bg-slate-600' : 'bg-amber-600'
                  }`}
                >
                  {winningLines.length} แนวพร้อมกัน
                </span>
              )}
            </div>
          </div>

          {/* 5x5 Winning Board Snapshot */}
          {board && marked ? (
            <div
              role="region"
              aria-readonly="true"
              aria-label={`ตาราง BINGO 5 คูณ 5 ที่ชนะของ ${selectedWinner.playerName} ตารางที่ ${selectedWinner.boardNumber}`}
              className={`rounded-2xl border p-3 sm:p-4 select-none ${
                isNonWinnerCompetitor
                  ? 'border-slate-300 bg-slate-100/75'
                  : 'border-slate-200 bg-slate-50/60'
              }`}
            >
              <div className="mb-1.5 grid grid-cols-5 gap-1.5">
                {BINGO_LETTERS.map((letter, colIdx) => (
                  <div
                    key={letter}
                    className={`font-display flex h-8 items-center justify-center rounded-lg text-sm font-extrabold ${
                      isNonWinnerCompetitor
                        ? 'bg-slate-600 text-white'
                        : COLUMN_HEADER_STYLES[colIdx]
                    }`}
                  >
                    {letter}
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-5 gap-1.5">
                {board.map((rowCells, rIdx) =>
                  rowCells.map((cellValue, cIdx) => {
                    const isFree = cellValue === 'FREE';
                    const isWinningCell = winningCellSet.has(`${rIdx}-${cIdx}`);
                    const isMarkedAtWin =
                      isFree ||
                      Boolean(marked[rIdx]?.[cIdx]) ||
                      (typeof cellValue === 'number' && drawnAtWinSet.has(cellValue));
                    const colTheme = COLUMN_MARKED_STYLES[cIdx];

                    let cellClasses = 'border-slate-200 bg-white text-slate-700';
                    if (isNonWinnerCompetitor) {
                      if (isWinningCell) {
                        cellClasses =
                          'border-2 border-slate-500 bg-gradient-to-br from-slate-300 via-zinc-100 to-slate-300 text-slate-900 ring-2 ring-slate-400/90 ring-offset-1 shadow-md z-10 bingo-winning-cell';
                      } else if (isFree) {
                        cellClasses = 'border-slate-300 bg-slate-200 text-slate-700';
                      } else if (isMarkedAtWin) {
                        cellClasses = 'border-slate-300 bg-slate-200/75 text-slate-800';
                      } else {
                        cellClasses = 'border-slate-200 bg-white text-slate-500';
                      }
                    } else if (isWinningCell) {
                      cellClasses =
                        'border-2 border-amber-500 bg-gradient-to-br from-amber-300 via-yellow-100 to-amber-300 text-slate-950 ring-2 ring-amber-500/90 ring-offset-1 shadow-md z-10 bingo-winning-cell';
                    } else if (isFree) {
                      cellClasses = 'border-amber-300 bg-[#FFF3C4] text-[#243047]';
                    } else if (isMarkedAtWin) {
                      cellClasses = colTheme.cell;
                    }

                    return (
                      <div
                        key={`${rIdx}-${cIdx}`}
                        data-winning-cell={isWinningCell ? 'true' : undefined}
                        aria-label={
                          isFree
                            ? `ช่อง FREE${isWinningCell ? ' แนว BINGO' : ''}`
                            : `${BINGO_LETTERS[cIdx]} ${cellValue}${
                                isWinningCell
                                  ? ' แนว BINGO'
                                  : isMarkedAtWin
                                    ? ' ทำเครื่องหมายแล้ว'
                                    : ''
                              }`
                        }
                        className={`relative flex aspect-square min-h-[42px] flex-col items-center justify-center rounded-xl border text-center ${cellClasses}`}
                      >
                        {isWinningCell && (
                          <span
                            aria-hidden="true"
                            className={`pointer-events-none absolute top-0.5 right-0.5 h-2 w-2 rounded-full ring-1 ring-white ${
                              isNonWinnerCompetitor ? 'bg-slate-600' : 'bg-amber-600'
                            }`}
                          />
                        )}
                        {isFree ? (
                          <>
                            <Star
                              className={`h-4 w-4 mb-0.5 ${
                                isNonWinnerCompetitor
                                  ? isWinningCell
                                    ? 'fill-slate-700 text-slate-800'
                                    : 'fill-slate-600 text-slate-600'
                                  : isWinningCell
                                    ? 'fill-amber-700 text-amber-800'
                                    : 'fill-[#243047] text-[#243047]'
                              }`}
                              aria-hidden="true"
                            />
                            <span
                              className={`font-display text-[10px] font-extrabold leading-none ${
                                isWinningCell
                                  ? isNonWinnerCompetitor
                                    ? 'text-slate-900'
                                    : 'text-amber-950'
                                  : ''
                              }`}
                            >
                              FREE
                            </span>
                          </>
                        ) : (
                          <>
                            <span className="font-mono text-sm sm:text-base font-bold tabular-nums leading-none">
                              {cellValue}
                            </span>
                            {isWinningCell ? (
                              <span
                                aria-hidden="true"
                                className={`mt-1 inline-flex h-4 w-4 items-center justify-center rounded-full text-white ring-1 ring-white/80 ${
                                  isNonWinnerCompetitor ? 'bg-slate-700' : 'bg-amber-700'
                                }`}
                              >
                                <Check className="h-2.5 w-2.5 stroke-[3]" />
                              </span>
                            ) : isMarkedAtWin ? (
                              <span
                                aria-hidden="true"
                                className={`mt-1 inline-flex h-4 w-4 items-center justify-center rounded-full ${
                                  isNonWinnerCompetitor ? 'bg-slate-500 text-white' : colTheme.badge
                                }`}
                              >
                                <Check className="h-2.5 w-2.5 stroke-[3]" />
                              </span>
                            ) : null}
                          </>
                        )}
                      </div>
                    );
                  }),
                )}
              </div>

              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600">
                <div className="flex flex-wrap items-center gap-3">
                  <span
                    className={`inline-flex items-center gap-1.5 font-bold ${
                      isNonWinnerCompetitor ? 'text-slate-800' : 'text-amber-950'
                    }`}
                  >
                    <span
                      className={`inline-block h-3.5 w-3.5 rounded-xs border-2 ring-1 ${
                        isNonWinnerCompetitor
                          ? 'border-slate-500 bg-gradient-to-br from-slate-300 to-zinc-100 ring-slate-400'
                          : 'border-amber-500 bg-gradient-to-br from-amber-300 to-yellow-100 ring-amber-400'
                      }`}
                    />
                    <span>
                      {isNonWinnerCompetitor
                        ? 'ช่องแนว BINGO (ไฮไลต์สีเงิน)'
                        : 'ช่องแนว BINGO (ไฮไลต์สีทอง)'}
                    </span>
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span
                      className={`inline-block h-3 w-3 rounded-xs border ${
                        isNonWinnerCompetitor
                          ? 'border-slate-300 bg-slate-200'
                          : 'border-blue-300 bg-[#E8F0FF]'
                      }`}
                    />
                    <span>ทำเครื่องหมาย ณ จังหวะชนะ</span>
                  </span>
                </div>
                <span className="text-slate-400">อ่านอย่างเดียว</span>
              </div>
            </div>
          ) : (
            <p className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-center text-xs text-slate-600">
              ไม่มีภาพตารางสำหรับรายการย้อนหลังนี้
            </p>
          )}
        </div>

        {/* Footer Actions */}
        <div
          className={`space-y-2.5 border-t px-5 py-4 sm:px-6 ${
            isNonWinnerCompetitor
              ? 'border-slate-200 bg-slate-100/90'
              : 'border-slate-100 bg-slate-50/70'
          }`}
        >
          {isHost && !isViewingPast && status === 'finished' && (
            <div
              data-testid="winner-modal-ready-status"
              role="status"
              aria-live="polite"
              className={`flex items-start gap-2 rounded-xl border px-3 py-2 text-xs ${
                competingPlayers.length === 0
                  ? 'border-slate-200 bg-white text-slate-700'
                  : canStartNextRound
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                    : 'border-amber-200 bg-amber-50 text-amber-900'
              }`}
            >
              {competingPlayers.length === 0 ? (
                <>
                  <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-slate-500" aria-hidden="true" />
                  <span className="font-semibold">
                    ยังไม่มีผู้เล่นแข่งขันในห้อง (ไม่นับผู้ชมและผู้ควบคุม)
                  </span>
                </>
              ) : canStartNextRound ? (
                <>
                  <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5 text-emerald-600" aria-hidden="true" />
                  <span className="font-bold">
                    ผู้เล่นพร้อมครบแล้ว เริ่มรอบถัดไปได้ ({readyPlayersCount} / {competingPlayers.length} คน)
                  </span>
                </>
              ) : (
                <>
                  <Clock className="h-4 w-4 shrink-0 mt-0.5 text-amber-600" aria-hidden="true" />
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="font-bold tabular-nums">
                        รอผู้เล่นพร้อม {readyPlayersCount} / {competingPlayers.length} คน
                      </p>
                      {readyCountdown?.status === 'running' && (
                        <span
                          data-testid="winner-modal-ready-countdown"
                          className="rounded-md border border-blue-200 bg-blue-50 px-2 py-0.5 font-mono text-[11px] font-bold text-blue-800 tabular-nums"
                        >
                          เหลือเวลาเตรียมพร้อม {formatCountdownTime(readyRemainingSec ?? 0)}
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 text-[11px] font-medium text-amber-800 break-words">
                      ยังไม่พร้อม: {notReadyPlayers.map((p) => p.name).join(', ')}
                    </p>
                  </div>
                </>
              )}
            </div>
          )}

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
            {isHost && !isViewingPast && (status === 'finished' || hasCurrentWinners) ? (
              <button
                type="button"
                onClick={onRestartGame}
                disabled={status === 'finished' && !canStartNextRound}
                data-testid="winner-modal-restart-btn"
                className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-blue-600 px-5 py-2.5 text-sm font-bold text-white shadow-xs hover:bg-blue-700 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-500 disabled:shadow-none transition-colors cursor-pointer whitespace-nowrap"
              >
                <RotateCcw className="h-4 w-4" aria-hidden="true" />
                <span>{status === 'finished' ? 'เริ่มรอบถัดไป' : 'เตรียมรอบใหม่'}</span>
              </button>
            ) : !isHost && status === 'finished' && !isViewingPast ? (
              <div
                className={`flex flex-1 items-center justify-center rounded-xl px-4 py-2.5 text-xs font-medium ${
                  isNonWinnerCompetitor
                    ? 'border border-slate-200 bg-white/85 text-slate-600'
                    : 'bg-slate-100 text-slate-600'
                }`}
              >
                รอผู้เล่นทุกคนกดพร้อมเพื่อให้เจ้าของห้องเริ่มรอบถัดไป
              </div>
            ) : (
              <div className="hidden sm:block sm:flex-1" />
            )}

            <button
              type="button"
              onClick={onClose}
              className={`inline-flex items-center justify-center gap-2 rounded-xl border px-5 py-2.5 text-sm font-bold transition-colors cursor-pointer whitespace-nowrap ${
                isNonWinnerCompetitor
                  ? 'border-slate-600 bg-slate-700 text-white hover:bg-slate-800'
                  : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-50'
              }`}
            >
              <span>ปิด</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
