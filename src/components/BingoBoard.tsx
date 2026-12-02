import { memo, useMemo } from 'react';
import {
  Check,
  Star,
  Eye,
  EyeOff,
  RefreshCw,
  Lock,
  CheckCircle2,
  AlertCircle,
  Trophy,
  Clock,
} from 'lucide-react';
import {
  BINGO_LETTERS,
  formatCountdownTime,
  type BingoCellValue,
  type GameStatus,
  type ReadyCountdownState,
} from '../types/bingo';
import { getOneAwayWinningCellKeys } from '../utils/bingoWinHint';
import { useReadyCountdownSeconds } from '../utils/useReadyCountdown';

interface BingoBoardProps {
  boardId: string;
  boardNumber: number;
  board: BingoCellValue[][];
  marked: boolean[][];
  drawnNumbers: number[];
  currentNumber: number | null;
  winningCells: Array<[number, number]>;
  status: GameStatus;
  allowFourCorners?: boolean;
  allowUnmark?: boolean;
  autoMarkEnabled?: boolean;
  highlightOneAwayEnabled?: boolean;
  hasPreparedNextBoard?: boolean;
  oneAwayCleared?: boolean;
  highlightDrawn: boolean;
  isRerolling: boolean;
  rerollDisabled?: boolean;
  rerollSuccess: string | null;
  rerollError: string | null;
  showHighlightToggle?: boolean;
  showReadyControl?: boolean;
  isPlayerReady?: boolean;
  readyUpdating?: boolean;
  readyCountdown?: ReadyCountdownState;
  compact?: boolean;
  onToggleHighlight: () => void;
  onRerollBoard: (boardId: string) => void;
  onToggleReady?: () => void;
  onCellClick: (boardId: string, row: number, col: number) => void;
  shakeCell: string | null;
}

const COLUMN_STYLES = [
  {
    headerBg: 'bg-blue-600 text-white',
    markedBg: 'bg-[#E8F0FF] text-[#243047] border-blue-200',
    checkCircleBg: 'bg-blue-600 text-white',
    hintRing: 'ring-1 ring-blue-400 border-blue-400 bg-white',
  },
  {
    headerBg: 'bg-rose-600 text-white',
    markedBg: 'bg-[#FFE7EE] text-[#243047] border-rose-200',
    checkCircleBg: 'bg-rose-600 text-white',
    hintRing: 'ring-1 ring-rose-400 border-rose-400 bg-white',
  },
  {
    headerBg: 'bg-amber-500 text-slate-950',
    markedBg: 'bg-[#FFF0D6] text-[#243047] border-amber-200',
    checkCircleBg: 'bg-amber-600 text-white',
    hintRing: 'ring-1 ring-amber-500 border-amber-400 bg-white',
  },
  {
    headerBg: 'bg-emerald-600 text-white',
    markedBg: 'bg-[#E0F5ED] text-[#243047] border-emerald-200',
    checkCircleBg: 'bg-emerald-600 text-white',
    hintRing: 'ring-1 ring-emerald-400 border-emerald-400 bg-white',
  },
  {
    headerBg: 'bg-violet-600 text-white',
    markedBg: 'bg-[#F0E6FF] text-[#243047] border-violet-200',
    checkCircleBg: 'bg-violet-600 text-white',
    hintRing: 'ring-1 ring-violet-400 border-violet-400 bg-white',
  },
];

export const BingoBoard = memo(function BingoBoard({
  boardId,
  boardNumber,
  board,
  marked,
  drawnNumbers,
  currentNumber,
  winningCells,
  status,
  allowFourCorners = true,
  autoMarkEnabled = true,
  highlightOneAwayEnabled = true,
  hasPreparedNextBoard = false,
  oneAwayCleared = false,
  highlightDrawn,
  isRerolling,
  rerollDisabled = false,
  rerollSuccess,
  rerollError,
  showHighlightToggle = true,
  showReadyControl = false,
  isPlayerReady = false,
  readyUpdating = false,
  readyCountdown,
  compact = false,
  onToggleHighlight,
  onRerollBoard,
  onToggleReady,
  onCellClick,
  shakeCell,
}: BingoBoardProps) {
  const drawnSet = useMemo(() => new Set(drawnNumbers), [drawnNumbers]);
  const winningSet = useMemo(
    () => new Set(winningCells.map(([r, c]) => `${r}-${c}`)),
    [winningCells],
  );
  const oneAwaySet = useMemo(
    () =>
      getOneAwayWinningCellKeys({
        board,
        drawnNumbers,
        winningCells,
        status,
        allowFourCorners,
        enabled: highlightOneAwayEnabled,
        hasPreparedNextBoard,
        oneAwayCleared,
      }),
    [
      board,
      drawnNumbers,
      winningCells,
      status,
      allowFourCorners,
      highlightOneAwayEnabled,
      hasPreparedNextBoard,
      oneAwayCleared,
    ],
  );
  const isRerollAllowedStatus = status === 'waiting' || status === 'finished';
  const isLockedByReady = isRerollAllowedStatus && isPlayerReady;
  const canReroll = isRerollAllowedStatus && !isPlayerReady && !isRerolling && !rerollDisabled;
  const hasWonThisBoard = winningCells.length > 0;
  const readyRemainingSec = useReadyCountdownSeconds(readyCountdown, status);

  let markedCount = 0;
  for (let r = 0; r < 5; r++) {
    for (let c = 0; c < 5; c++) {
      if (marked[r]?.[c]) markedCount++;
    }
  }

  return (
    <section
      aria-label={`ตารางบิงโก 5 คูณ 5 ตารางที่ ${boardNumber}`}
      className={`rounded-2xl border bg-white shadow-[0_1px_3px_rgba(15,23,42,0.04)] ${
        hasWonThisBoard ? 'border-amber-400 ring-1 ring-amber-300' : 'border-slate-200'
      } ${compact ? 'p-4' : 'p-4 sm:p-6'}`}
    >
      <div className="mb-3.5 flex flex-wrap items-center justify-between gap-2.5">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2
              className={`font-display font-bold text-slate-900 ${
                compact ? 'text-base sm:text-lg' : 'text-lg sm:text-xl'
              }`}
            >
              ตารางที่ {boardNumber}
            </h2>
            {showReadyControl && (
              <span
                data-testid="player-ready-status"
                className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-bold ${
                  isPlayerReady
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                    : 'border-amber-200 bg-amber-50 text-amber-800'
                }`}
              >
                {isPlayerReady ? (
                  <CheckCircle2 className="h-3 w-3 shrink-0" aria-hidden="true" />
                ) : (
                  <Clock className="h-3 w-3 shrink-0" aria-hidden="true" />
                )}
                <span>{isPlayerReady ? 'พร้อมแล้ว' : 'ยังไม่พร้อม'}</span>
              </span>
            )}
            {hasWonThisBoard && (
              <span className="inline-flex items-center gap-1 rounded-md bg-amber-100 px-2 py-0.5 text-[11px] font-extrabold text-amber-800">
                <Trophy className="h-3 w-3" aria-hidden="true" />
                <span>BINGO!</span>
              </span>
            )}
          </div>
          <p className="text-xs text-slate-500 tabular-nums">
            ทำเครื่องหมายแล้ว {markedCount} / 25 ช่อง
            <span aria-hidden="true" className="mx-1.5 text-slate-300">·</span>
            <span className={autoMarkEnabled ? 'text-emerald-700 font-semibold' : 'text-amber-700 font-semibold'}>
              {autoMarkEnabled ? 'ติ๊กอัตโนมัติเมื่อออกเลข' : 'กดติ๊กเอง (เฉพาะเลขที่ออกแล้ว)'}
            </span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onRerollBoard(boardId)}
            disabled={!canReroll}
            aria-busy={isRerolling}
            data-testid={`reroll-board-${boardId}`}
            title={
              !isRerollAllowedStatus
                ? 'ปิดการสุ่มตารางใหม่ระหว่างเล่นเกม'
                : isLockedByReady
                  ? 'ยืนยันพร้อมแล้ว หากต้องการแก้ไขตาราง กรุณาแจ้งผู้ควบคุมห้อง'
                  : `สุ่มเลขใหม่เฉพาะตารางที่ ${boardNumber}`
            }
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 ${
              !isRerollAllowedStatus || isLockedByReady
                ? 'border-slate-200 bg-slate-100 text-slate-400 cursor-not-allowed'
                : isRerolling
                  ? 'border-blue-200 bg-blue-50 text-blue-700 cursor-wait'
                  : rerollDisabled
                    ? 'border-slate-200 bg-slate-50 text-slate-400 cursor-not-allowed'
                    : 'border-slate-200 bg-white text-slate-700 hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700 cursor-pointer'
            }`}
          >
            {!isRerollAllowedStatus || isLockedByReady ? (
              <Lock className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <RefreshCw
                className={`h-3.5 w-3.5 ${isRerolling ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
            )}
            <span>
              {isRerolling
                ? 'กำลังสุ่มตารางใหม่…'
                : !isRerollAllowedStatus
                  ? 'ปิดสุ่มระหว่างเล่น'
                  : 'สุ่มตารางใหม่'}
            </span>
          </button>

          {showReadyControl &&
            isRerollAllowedStatus &&
            readyCountdown &&
            (readyCountdown.status === 'running' || readyCountdown.status === 'expired') && (
              <span
                data-testid="player-ready-countdown"
                role="status"
                aria-live="polite"
                className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 font-mono text-xs font-bold tabular-nums whitespace-nowrap shrink-0 ${
                  readyCountdown.status === 'running'
                    ? (readyRemainingSec ?? 0) <= 5
                      ? 'border-rose-200 bg-rose-50 text-rose-700'
                      : 'border-blue-200 bg-blue-50 text-blue-800'
                    : 'border-amber-200 bg-amber-50 text-amber-800'
                }`}
              >
                <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>
                  {readyCountdown.status === 'running'
                    ? `เวลาเลือกตาราง ${formatCountdownTime(readyRemainingSec ?? 0)}`
                    : 'หมดเวลาเลือกตาราง 00:00'}
                </span>
              </span>
            )}

          {showReadyControl && onToggleReady && (
            <button
              type="button"
              onClick={onToggleReady}
              disabled={!isRerollAllowedStatus || isPlayerReady || readyUpdating}
              data-testid="player-ready-toggle"
              aria-pressed={isPlayerReady}
              title={
                !isRerollAllowedStatus
                  ? 'ปิดการเปลี่ยนสถานะพร้อมระหว่างเล่นเกม'
                  : isPlayerReady
                    ? 'ยืนยันพร้อมแล้ว หากต้องการแก้ไขตาราง กรุณาแจ้งผู้ควบคุมห้อง'
                    : 'กดยืนยันว่าเลือกตารางเรียบร้อยแล้ว'
              }
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-bold transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 ${
                readyUpdating
                  ? 'border-slate-200 bg-slate-100 text-slate-500 cursor-wait'
                  : isPlayerReady
                    ? 'border-red-600 bg-red-600 text-white opacity-100 disabled:opacity-100 cursor-not-allowed focus-visible:outline-red-600'
                    : !isRerollAllowedStatus
                      ? 'border-slate-200 bg-slate-100 text-slate-400 cursor-not-allowed focus-visible:outline-slate-400'
                      : 'border-emerald-600 bg-emerald-600 text-white hover:bg-emerald-700 cursor-pointer focus-visible:outline-emerald-600'
              }`}
            >
              {!isRerollAllowedStatus && !isPlayerReady ? (
                <Lock className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>
                {readyUpdating
                  ? 'กำลังบันทึก…'
                  : isPlayerReady
                    ? 'พร้อมแล้ว'
                    : 'พร้อม'}
              </span>
            </button>
          )}

          {showHighlightToggle && (
            <button
              type="button"
              onClick={onToggleHighlight}
              aria-pressed={highlightDrawn}
              title={
                highlightDrawn
                  ? 'กำลังช่วยเน้นเลขล่าสุดที่ออก (ไม่กระทบการติ๊กอัตโนมัติ)'
                  : 'ปิดเน้นเลขล่าสุดอยู่ (กดเพื่อเปิด)'
              }
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 ${
                highlightDrawn
                  ? 'border-blue-300 bg-blue-50 text-blue-700 hover:bg-blue-100'
                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
              }`}
            >
              {highlightDrawn ? (
                <Eye className="h-3.5 w-3.5 text-blue-600" aria-hidden="true" />
              ) : (
                <EyeOff className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
              )}
              <span>{highlightDrawn ? 'กำลังช่วยชี้เลขที่ออก' : 'ช่วยชี้เลขที่ออก'}</span>
            </button>
          )}
        </div>
      </div>

      {rerollSuccess && (
        <div
          role="status"
          aria-live="polite"
          className="mb-3 flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs font-semibold text-emerald-700"
        >
          <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{rerollSuccess}</span>
        </div>
      )}

      {rerollError && (
        <div
          role="alert"
          className="mb-3 flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs font-semibold text-rose-700"
        >
          <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{rerollError}</span>
        </div>
      )}

      {/* B I N G O Headers */}
      <div className={`grid grid-cols-5 ${compact ? 'gap-1.5 mb-1.5' : 'gap-2 sm:gap-2.5 mb-2 sm:mb-2.5'}`}>
        {BINGO_LETTERS.map((letter, colIdx) => (
          <div
            key={letter}
            className={`font-display flex items-center justify-center rounded-xl font-extrabold tracking-wide ${
              COLUMN_STYLES[colIdx].headerBg
            } ${compact ? 'h-9 text-base sm:text-lg' : 'h-11 sm:h-12 text-xl sm:text-2xl'}`}
          >
            {letter}
          </div>
        ))}
      </div>

      {/* 5x5 Matrix */}
      <div className={`grid grid-cols-5 ${compact ? 'gap-1.5' : 'gap-2 sm:gap-2.5'}`}>
        {board.map((rowCells, rIdx) =>
          rowCells.map((cellValue, cIdx) => {
            const isFree = cellValue === 'FREE';
            const isDrawn = isFree || (typeof cellValue === 'number' && drawnSet.has(cellValue));
            const isMarked = isFree || Boolean(marked[rIdx]?.[cIdx]);
            const isLatestDrawn =
              status === 'playing' &&
              highlightDrawn &&
              typeof cellValue === 'number' &&
              cellValue === currentNumber;
            const isWinningCell = winningSet.has(`${rIdx}-${cIdx}`);
            const isOneAwayCell = !isWinningCell && oneAwaySet.has(`${rIdx}-${cIdx}`);
            const isShaking = shakeCell === `${boardId}:${rIdx}-${cIdx}`;
            const colTheme = COLUMN_STYLES[cIdx];

            let cellClasses =
              'bg-white border-slate-200 text-[#243047] hover:border-slate-300 hover:bg-slate-50';

            if (isFree) {
              cellClasses =
                'bg-[#FFF3C4] border-amber-300 text-[#243047] cursor-default';
            } else if (isMarked) {
              cellClasses = `${colTheme.markedBg} animate-daub`;
            } else if (highlightDrawn && isDrawn && status === 'playing') {
              cellClasses = `${colTheme.hintRing} text-[#243047]`;
            } else if (isOneAwayCell) {
              cellClasses =
                'bg-amber-50/45 border-amber-400 text-[#243047] hover:border-amber-500 hover:bg-amber-50/75';
            }

            const isDisabled = isFree || status !== 'playing';
            const canToggleManually = !isFree && status === 'playing' && !autoMarkEnabled;

            return (
              <button
                key={`${rIdx}-${cIdx}`}
                type="button"
                data-one-away={isOneAwayCell ? 'true' : undefined}
                onClick={() => {
                  if (!isFree) onCellClick(boardId, rIdx, cIdx);
                }}
                disabled={isFree}
                aria-pressed={isMarked}
                aria-label={
                  isFree
                    ? `ตารางที่ ${boardNumber} ช่องตรงกลาง FREE เลือกอัตโนมัติ`
                    : `ตารางที่ ${boardNumber} คอลัมน์ ${BINGO_LETTERS[cIdx]} เลข ${cellValue}${isMarked ? ' เลือกแล้ว' : ''}${isLatestDrawn ? ' เลขล่าสุด' : ''}`
                }
                className={`relative flex aspect-square w-full flex-col items-center justify-center rounded-xl border transition-all duration-150 select-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 ${
                  compact ? 'min-h-[42px]' : 'min-h-[48px]'
                } ${cellClasses} ${
                  isWinningCell
                    ? 'ring-2 ring-amber-500 border-amber-500 ring-offset-1 z-10'
                    : isLatestDrawn
                      ? 'ring-2 ring-slate-900 border-slate-900 ring-offset-1 shadow-sm z-10'
                      : isOneAwayCell
                        ? 'ring-2 ring-amber-400/90 bingo-one-away-cell z-[5]'
                        : ''
                } ${isShaking ? 'animate-shake border-rose-500 bg-rose-50 text-rose-700' : ''} ${
                  isDisabled && !isFree
                    ? 'cursor-not-allowed'
                    : canToggleManually
                      ? 'cursor-pointer active:scale-95'
                      : !isFree && isMarked
                        ? 'cursor-default'
                        : !isFree
                          ? 'cursor-pointer active:scale-95'
                          : ''
                }`}
              >
                {isLatestDrawn && (
                  <span
                    aria-hidden="true"
                    className="absolute -top-1.5 right-1 rounded-sm bg-slate-900 px-1 py-0.5 font-display text-[9px] font-extrabold leading-none text-white shadow-xs"
                  >
                    ล่าสุด
                  </span>
                )}
                {isFree ? (
                  <>
                    <Star
                      className={`fill-[#243047] text-[#243047] mb-0.5 ${
                        compact ? 'h-4 w-4' : 'h-5 w-5 sm:h-6 sm:w-6'
                      }`}
                      aria-hidden="true"
                    />
                    <span
                      className={`font-display font-extrabold tracking-wider text-[#243047] ${
                        compact ? 'text-[10px]' : 'text-[11px] sm:text-xs'
                      }`}
                    >
                      FREE
                    </span>
                  </>
                ) : (
                  <>
                    <span
                      className={`font-mono font-bold tabular-nums leading-none ${
                        compact ? 'text-base sm:text-lg' : 'text-lg sm:text-2xl'
                      }`}
                    >
                      {cellValue}
                    </span>
                    {isMarked && (
                      <span
                        aria-hidden="true"
                        className={`mt-1 inline-flex items-center justify-center rounded-full ${
                          colTheme.checkCircleBg
                        } ${compact ? 'h-3.5 w-3.5' : 'h-4 w-4 sm:h-5 sm:w-5'}`}
                      >
                        <Check
                          className={`text-white stroke-[3] ${
                            compact ? 'h-2.5 w-2.5' : 'h-2.5 w-2.5 sm:h-3 sm:w-3'
                          }`}
                        />
                      </span>
                    )}
                  </>
                )}
              </button>
            );
          }),
        )}
      </div>
    </section>
  );
});
