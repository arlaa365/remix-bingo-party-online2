import { useState } from 'react';
import { Check, ChevronDown, ChevronUp, History, ShieldCheck, Star, Trophy } from 'lucide-react';
import {
  BINGO_LETTERS,
  formatBingoCall,
  type PastRoundWinnerSummary,
  type WinnerInfo,
} from '../types/bingo';

interface HostWinnerBoardsProps {
  winners: WinnerInfo[];
  pastRoundWinners?: PastRoundWinnerSummary[];
  currentRoundNumber: number;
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

function deduplicateWinners(
  winners: WinnerInfo[],
  fallbackRound: number,
): WinnerInfo[] {
  const seen = new Set<string>();
  const unique: WinnerInfo[] = [];
  for (const w of winners) {
    const key = `${w.roomCode ?? ''}:${w.roundNumber ?? fallbackRound}:${w.playerId}:${w.boardId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(w);
  }
  return unique;
}

function WinnerBoardInspectionCard({
  winner,
  fallbackRound,
}: {
  winner: WinnerInfo;
  fallbackRound: number;
}) {
  const roundNum = winner.roundNumber ?? fallbackRound;
  const winningCellSet = new Set(winner.winningCells.map(([r, c]) => `${r}-${c}`));
  const drawnAtWinSet = new Set(winner.drawnNumbersAtWin ?? []);
  const lines =
    winner.winningLines && winner.winningLines.length > 0
      ? winner.winningLines.map((l) => l.patternLabel)
      : [winner.patternLabel];
  const board = winner.boardSnapshot;
  const marked = winner.markedSnapshot;

  return (
    <article
      aria-label={`ตารางชนะของ ${winner.playerName} ตารางที่ ${winner.boardNumber}`}
      className="rounded-2xl border border-amber-300 bg-white p-4 shadow-xs"
    >
      <div className="mb-3 flex flex-wrap items-start justify-between gap-2 border-b border-slate-100 pb-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-display text-base font-extrabold text-slate-900">
              {winner.playerName} — ตารางที่ {winner.boardNumber}
            </h3>
            <span className="inline-flex items-center gap-1 rounded-md bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-800">
              <ShieldCheck className="h-3 w-3" aria-hidden="true" />
              <span>ตรวจสอบแล้ว</span>
            </span>
          </div>

          <p className="mt-1 text-xs text-slate-600 tabular-nums">
            รอบที่ <strong className="font-mono text-slate-900">{roundNum}</strong>
            {typeof winner.winningNumber === 'number' && (
              <>
                <span aria-hidden="true" className="mx-1.5 text-slate-300">·</span>
                <span>
                  เลขที่ทำให้ BINGO:{' '}
                  <strong className="font-mono text-blue-700">
                    {formatBingoCall(winner.winningNumber)}
                  </strong>
                </span>
              </>
            )}
            <span aria-hidden="true" className="mx-1.5 text-slate-300">·</span>
            <span>สุ่มแล้ว {winner.wonAtDrawCount}/75</span>
          </p>
        </div>
      </div>

      {/* Qualifying Winning Lines */}
      <div className="mb-3 flex flex-wrap items-center gap-1.5 text-xs">
        <span className="font-semibold text-slate-700">แนวที่ชนะ:</span>
        {lines.map((label, idx) => (
          <span
            key={`${label}-${idx}`}
            className="inline-flex items-center rounded-md border border-amber-400 bg-gradient-to-r from-amber-200/90 to-yellow-100 px-2 py-0.5 text-[11px] font-extrabold text-amber-950"
          >
            {label}
          </span>
        ))}
        {lines.length > 1 && (
          <span className="inline-flex items-center rounded-md bg-amber-600 px-2 py-0.5 text-[11px] font-extrabold text-white">
            {lines.length} แนวพร้อมกัน
          </span>
        )}
      </div>

      {/* Read-only 5x5 Verified Board Snapshot */}
      {board && marked ? (
        <div
          role="region"
          aria-readonly="true"
          aria-label={`ตาราง 5 คูณ 5 ที่ชนะของ ${winner.playerName} ตารางที่ ${winner.boardNumber} (สำหรับตรวจสอบเท่านั้น)`}
          className="select-none"
        >
          <div className="mb-1.5 grid grid-cols-5 gap-1.5">
            {BINGO_LETTERS.map((letter, colIdx) => (
              <div
                key={letter}
                className={`font-display flex h-7 items-center justify-center rounded-lg text-xs font-extrabold ${COLUMN_HEADER_STYLES[colIdx]}`}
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
                const isMarkedAtWin = Boolean(marked[rIdx]?.[cIdx]);
                const isDrawnAtWin =
                  isFree ||
                  (typeof cellValue === 'number' && drawnAtWinSet.has(cellValue));
                const colTheme = COLUMN_MARKED_STYLES[cIdx];

                let cellStyle = 'border-slate-200 bg-white text-slate-700';
                if (isWinningCell) {
                  cellStyle =
                    'border-2 border-amber-500 bg-gradient-to-br from-amber-300 via-yellow-100 to-amber-300 text-slate-950 ring-2 ring-amber-500/90 ring-offset-1 shadow-md z-10 bingo-winning-cell';
                } else if (isFree) {
                  cellStyle = 'border-amber-300 bg-[#FFF3C4] text-[#243047]';
                } else if (isMarkedAtWin) {
                  cellStyle = colTheme.cell;
                } else if (isDrawnAtWin) {
                  cellStyle = 'border-slate-300 bg-slate-50 text-slate-600';
                }

                return (
                  <div
                    key={`${rIdx}-${cIdx}`}
                    data-winning-cell={isWinningCell ? 'true' : undefined}
                    aria-label={
                      isFree
                        ? `ช่อง FREE${isWinningCell ? ' (แนว BINGO)' : ''}`
                        : `${BINGO_LETTERS[cIdx]} ${cellValue}${
                            isWinningCell
                              ? ' (แนว BINGO)'
                              : isMarkedAtWin
                                ? ' (ทำเครื่องหมายแล้ว)'
                                : isDrawnAtWin
                                  ? ' (ออกเลขแล้ว)'
                                  : ''
                          }`
                    }
                    className={`relative flex aspect-square min-h-[40px] flex-col items-center justify-center rounded-lg border px-0.5 text-center ${cellStyle}`}
                  >
                    {isWinningCell && (
                      <span
                        aria-hidden="true"
                        className="pointer-events-none absolute top-0.5 right-0.5 h-1.5 w-1.5 rounded-full bg-amber-700 ring-1 ring-white"
                      />
                    )}
                    {isFree ? (
                      <>
                        <Star
                          className={`h-3.5 w-3.5 mb-0.5 ${
                            isWinningCell
                              ? 'fill-amber-700 text-amber-800'
                              : 'fill-[#243047] text-[#243047]'
                          }`}
                          aria-hidden="true"
                        />
                        <span
                          className={`font-display text-[9px] font-extrabold leading-none ${
                            isWinningCell ? 'text-amber-950' : ''
                          }`}
                        >
                          FREE
                        </span>
                      </>
                    ) : (
                      <>
                        <span className="font-mono text-sm font-bold tabular-nums leading-none">
                          {cellValue}
                        </span>
                        {isWinningCell ? (
                          <span
                            aria-hidden="true"
                            className="mt-1 inline-flex h-3.5 w-3.5 items-center justify-center rounded-full bg-amber-700 text-white ring-1 ring-white/80"
                          >
                            <Check className="h-2.5 w-2.5 stroke-[3]" />
                          </span>
                        ) : isMarkedAtWin ? (
                          <span
                            aria-hidden="true"
                            className={`mt-1 inline-flex h-3.5 w-3.5 items-center justify-center rounded-full ${colTheme.badge}`}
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

          <div className="mt-2.5 flex flex-wrap items-center gap-3 text-[11px] text-slate-600">
            <span className="inline-flex items-center gap-1 font-bold text-amber-950">
              <span className="inline-block h-3 w-3 rounded-xs border-2 border-amber-500 bg-gradient-to-br from-amber-300 to-yellow-100 ring-1 ring-amber-400" />
              <span>แนว BINGO (ไฮไลต์สีทอง)</span>
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="inline-block h-2.5 w-2.5 rounded-xs border border-blue-300 bg-[#E8F0FF]" />
              <span>ทำเครื่องหมาย ณ จังหวะชนะ</span>
            </span>
            <span className="text-slate-400">· อ่านอย่างเดียว (ตรวจสอบเท่านั้น)</span>
          </div>
        </div>
      ) : (
        <p className="rounded-xl bg-slate-50 px-3 py-2 text-xs text-slate-500">
          ไม่มีภาพตารางของรายการย้อนหลังนี้
        </p>
      )}
    </article>
  );
}

export function HostWinnerBoards({
  winners,
  pastRoundWinners = [],
  currentRoundNumber,
}: HostWinnerBoardsProps) {
  const [showPastHistory, setShowPastHistory] = useState(false);

  const uniqueCurrentWinners = deduplicateWinners(winners, currentRoundNumber);
  const hasCurrentWinners = uniqueCurrentWinners.length > 0;
  const hasPastWinners = pastRoundWinners.length > 0;

  if (!hasCurrentWinners && !hasPastWinners) {
    return null;
  }

  return (
    <section
      aria-label="ผู้เล่นที่ BINGO"
      className="mb-6 rounded-2xl border border-amber-200 bg-amber-50/40 p-4 sm:p-5 shadow-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-amber-400 text-slate-950">
            <Trophy className="h-4 w-4" aria-hidden="true" />
          </div>
          <div>
            <h2 className="font-display text-base sm:text-lg font-extrabold text-slate-900">
              ผู้เล่นที่ BINGO
            </h2>
            <p className="text-xs text-slate-600 tabular-nums">
              {hasCurrentWinners
                ? `รอบที่ ${currentRoundNumber} · ผ่านการตรวจสอบจากเซิร์ฟเวอร์ ${uniqueCurrentWinners.length} ตาราง`
                : `รอบที่ ${currentRoundNumber} · ยังไม่มีผู้ชนะในรอบปัจจุบัน`}
            </p>
          </div>
        </div>

        {hasPastWinners && (
          <button
            type="button"
            onClick={() => setShowPastHistory((prev) => !prev)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer"
          >
            <History className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
            <span>
              ประวัติผู้ชนะรอบก่อน ({pastRoundWinners.length} รอบ)
            </span>
            {showPastHistory ? (
              <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
            )}
          </button>
        )}
      </div>

      {hasCurrentWinners && (
        <div className="mt-4 max-h-[680px] overflow-y-auto pr-1">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {uniqueCurrentWinners.map((winner) => (
              <WinnerBoardInspectionCard
                key={`${winner.roomCode ?? ''}:${winner.roundNumber ?? currentRoundNumber}:${winner.playerId}:${winner.boardId}`}
                winner={winner}
                fallbackRound={currentRoundNumber}
              />
            ))}
          </div>
        </div>
      )}

      {hasPastWinners && showPastHistory && (
        <div className="mt-4 space-y-4 border-t border-amber-200/80 pt-4">
          <h3 className="font-display text-sm font-bold text-slate-800">
            ประวัติผู้ชนะรอบก่อนหน้า (ข้อมูลย้อนหลังแบบคงที่)
          </h3>
          {pastRoundWinners.map((roundEntry) => {
            const uniqueRoundWinners = deduplicateWinners(
              roundEntry.winners,
              roundEntry.roundNumber,
            );
            return (
              <div key={roundEntry.roundNumber} className="space-y-2.5">
                <p className="text-xs font-semibold text-slate-600 tabular-nums">
                  รอบที่ {roundEntry.roundNumber} · สุ่มเลขทั้งหมด {roundEntry.drawnNumbers.length}/75 ตัว · ผู้ชนะ {uniqueRoundWinners.length} ตาราง
                </p>
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  {uniqueRoundWinners.map((winner) => (
                    <WinnerBoardInspectionCard
                      key={`past-${roundEntry.roundNumber}-${winner.playerId}-${winner.boardId}`}
                      winner={winner}
                      fallbackRound={roundEntry.roundNumber}
                    />
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
