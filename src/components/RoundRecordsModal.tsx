import { useEffect, useMemo, useState } from 'react';
import {
  Award,
  Eye,
  LayoutGrid,
  TableProperties,
  Trophy,
  X,
} from 'lucide-react';
import {
  formatBingoCall,
  type PastRoundWinnerSummary,
  type WinnerInfo,
} from '../types/bingo';
import type {
  FirebaseRoomRoundSummary,
  RoundSummaryWinner,
} from './FirebaseProvider';

export interface RoundSummaryRow {
  roomCode: string;
  roundNumber: number;
  playerCount: number;
  boardCount: number;
  winners: RoundSummaryWinner[];
}

export interface RoundSummaryTotals {
  totalBoards: number;
}

export function calculateRoundSummaryTotals(
  rows: ReadonlyArray<Pick<RoundSummaryRow, 'boardCount'>>,
): RoundSummaryTotals {
  return rows.reduce<RoundSummaryTotals>(
    (acc, row) => ({
      totalBoards: acc.totalBoards + Math.max(0, Math.trunc(Number(row.boardCount) || 0)),
    }),
    { totalBoards: 0 },
  );
}

export function convertWinnerInfosToSummary(
  winners: ReadonlyArray<WinnerInfo>,
): RoundSummaryWinner[] {
  const seen = new Set<string>();
  const out: RoundSummaryWinner[] = [];
  for (const w of winners) {
    const patternLabel =
      w.winningLines && w.winningLines.length > 0
        ? w.winningLines.map((l) => l.patternLabel).join(' + ')
        : w.patternLabel;
    const dedupeKey = `${w.playerId || w.playerName}:${w.boardId || w.boardNumber}:${patternLabel}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    out.push({
      playerName: w.playerName,
      boardNumber: Math.max(1, Math.trunc(Number(w.boardNumber) || 1)),
      patternLabel: patternLabel || 'BINGO',
      winningNumber:
        typeof w.winningNumber === 'number' && w.winningNumber >= 1 && w.winningNumber <= 75
          ? w.winningNumber
          : undefined,
      wonAtDrawCount:
        typeof w.wonAtDrawCount === 'number'
          ? Math.min(75, Math.max(0, Math.trunc(w.wonAtDrawCount)))
          : undefined,
    });
  }
  return out;
}

interface RoundRecordsModalProps {
  isOpen: boolean;
  currentRoomCode: string;
  currentRoundNumber: number;
  livePlayerCount: number;
  liveBoardCount: number;
  currentRoundWinners?: WinnerInfo[];
  pastRoundWinners?: PastRoundWinnerSummary[];
  summaries: FirebaseRoomRoundSummary[];
  onClose: () => void;
}

export function buildMergedRoundSummaryRows(
  selectedRoomCode: string,
  currentRoomCode: string,
  currentRoundNumber: number,
  livePlayerCount: number,
  liveBoardCount: number,
  summaries: ReadonlyArray<FirebaseRoomRoundSummary>,
  currentRoundWinners: ReadonlyArray<WinnerInfo> = [],
  pastRoundWinners: ReadonlyArray<PastRoundWinnerSummary> = [],
): RoundSummaryRow[] {
  const byRound = new Map<number, RoundSummaryRow>();

  for (const item of summaries) {
    if (item.roomCode !== selectedRoomCode) continue;
    const roundNum = Math.max(1, Math.trunc(Number(item.roundNumber) || 1));
    byRound.set(roundNum, {
      roomCode: selectedRoomCode,
      roundNumber: roundNum,
      playerCount: Math.max(0, Math.trunc(Number(item.playerCount) || 0)),
      boardCount: Math.max(0, Math.trunc(Number(item.boardCount) || 0)),
      winners: Array.isArray(item.winners) ? [...item.winners] : [],
    });
  }

  if (selectedRoomCode === currentRoomCode) {
    for (const past of pastRoundWinners) {
      const pastRoundNum = Math.max(1, Math.trunc(Number(past.roundNumber) || 1));
      const converted = convertWinnerInfosToSummary(past.winners ?? []);
      const existing = byRound.get(pastRoundNum);
      if (existing) {
        if (converted.length > 0) {
          existing.winners = converted;
        }
      } else if (converted.length > 0) {
        byRound.set(pastRoundNum, {
          roomCode: currentRoomCode,
          roundNumber: pastRoundNum,
          playerCount: 0,
          boardCount: 0,
          winners: converted,
        });
      }
    }

    const safeRound = Math.max(1, Math.trunc(Number(currentRoundNumber) || 1));
    const safePlayers = Math.max(0, Math.trunc(Number(livePlayerCount) || 0));
    const safeBoards = Math.max(0, Math.trunc(Number(liveBoardCount) || 0));
    const existingCurrent = byRound.get(safeRound);
    const liveCurrentWinners = convertWinnerInfosToSummary(currentRoundWinners);
    const mergedCurrentWinners =
      liveCurrentWinners.length > 0
        ? liveCurrentWinners
        : (existingCurrent?.winners ?? []);

    if (
      safePlayers > 0 ||
      safeBoards > 0 ||
      safeRound > 1 ||
      Boolean(existingCurrent) ||
      mergedCurrentWinners.length > 0
    ) {
      byRound.set(safeRound, {
        roomCode: currentRoomCode,
        roundNumber: safeRound,
        playerCount: safePlayers,
        boardCount: safeBoards,
        winners: mergedCurrentWinners,
      });
    }
  }

  return Array.from(byRound.values()).sort((a, b) => a.roundNumber - b.roundNumber);
}

export function RoundRecordsModal({
  isOpen,
  currentRoomCode,
  currentRoundNumber,
  livePlayerCount,
  liveBoardCount,
  currentRoundWinners = [],
  pastRoundWinners = [],
  summaries,
  onClose,
}: RoundRecordsModalProps) {
  const [selectedRoom, setSelectedRoom] = useState<string>(currentRoomCode);
  const [detailTarget, setDetailTarget] = useState<{
    roomCode: string;
    roundNumber: number;
  } | null>(null);

  useEffect(() => {
    if (isOpen) {
      setSelectedRoom(currentRoomCode);
      setDetailTarget(null);
    } else {
      setDetailTarget(null);
    }
  }, [isOpen, currentRoomCode]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (detailTarget) {
          setDetailTarget(null);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, detailTarget, onClose]);

  const availableRooms = useMemo(() => {
    const roomSet = new Set<string>();
    if (currentRoomCode) {
      roomSet.add(currentRoomCode);
    }
    for (const item of summaries) {
      if (item.roomCode) {
        roomSet.add(item.roomCode);
      }
    }
    return Array.from(roomSet).sort((a, b) => {
      if (a === currentRoomCode) return -1;
      if (b === currentRoomCode) return 1;
      return a.localeCompare(b);
    });
  }, [currentRoomCode, summaries]);

  const activeRoom = availableRooms.includes(selectedRoom)
    ? selectedRoom
    : currentRoomCode;

  const displayRows = useMemo(
    () =>
      buildMergedRoundSummaryRows(
        activeRoom,
        currentRoomCode,
        currentRoundNumber,
        livePlayerCount,
        liveBoardCount,
        summaries,
        currentRoundWinners,
        pastRoundWinners,
      ),
    [
      activeRoom,
      currentRoomCode,
      currentRoundNumber,
      livePlayerCount,
      liveBoardCount,
      summaries,
      currentRoundWinners,
      pastRoundWinners,
    ],
  );

  const totals = useMemo(
    () => calculateRoundSummaryTotals(displayRows),
    [displayRows],
  );

  const selectedDetailRow = useMemo(() => {
    if (!detailTarget) return null;
    if (detailTarget.roomCode !== activeRoom) return null;
    return (
      displayRows.find((r) => r.roundNumber === detailTarget.roundNumber) ?? null
    );
  }, [detailTarget, activeRoom, displayRows]);

  if (!isOpen) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="round-records-modal-title"
      data-testid="round-records-modal"
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-3 sm:p-4 backdrop-blur-xs"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="animate-pop-in flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-4 py-4 sm:px-6">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-blue-50 text-blue-600">
                <TableProperties className="h-4 w-4" aria-hidden="true" />
              </span>
              <h2
                id="round-records-modal-title"
                className="font-display text-lg sm:text-xl font-extrabold text-slate-900"
              >
                บันทึกข้อมูลการเล่น
              </h2>
              <span className="rounded-md border border-slate-200 bg-slate-100 px-2 py-0.5 font-mono text-xs font-bold text-slate-800">
                ห้อง {activeRoom}
              </span>
            </div>
            <p className="mt-1 text-xs sm:text-sm text-slate-600">
              สรุปจำนวนผู้เล่นและจำนวนตารางแยกตามรอบการเล่นจากฐานข้อมูลห้อง
            </p>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="ปิดหน้าต่างบันทึกข้อมูล"
            data-testid="round-records-close-btn"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 hover:bg-slate-100 hover:text-slate-900 transition-colors cursor-pointer"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-4 py-4 sm:px-6 sm:py-5 space-y-5">
          {/* Room Filter (if multiple historical rooms exist) / Round Count */}
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            {availableRooms.length > 1 ? (
              <div className="flex items-center gap-2">
                <label
                  htmlFor="round-records-room-select"
                  className="text-xs font-bold text-slate-700 whitespace-nowrap"
                >
                  เลือกห้อง:
                </label>
                <select
                  id="round-records-room-select"
                  value={activeRoom}
                  onChange={(e) => {
                    setSelectedRoom(e.target.value);
                    setDetailTarget(null);
                  }}
                  data-testid="round-records-room-select"
                  className="h-9 rounded-lg border border-slate-200 bg-white px-2.5 font-mono text-xs font-bold text-slate-900 focus:border-blue-500 focus:outline-none"
                >
                  {availableRooms.map((code) => (
                    <option key={code} value={code}>
                      {code === currentRoomCode ? `${code} (ห้องปัจจุบัน)` : code}
                    </option>
                  ))}
                </select>
              </div>
            ) : null}

            <p className="text-xs font-semibold text-slate-600 tabular-nums">
              ทั้งหมด {displayRows.length} รอบ
            </p>
          </div>

          {/* Round Summary Table with Right-Side Eye Details Button */}
          <div className="overflow-x-auto rounded-xl border border-slate-200">
            <table
              data-testid="round-records-table"
              className="w-full min-w-[380px] border-collapse text-sm"
            >
              <thead>
                <tr className="bg-slate-100 text-slate-800 border-b border-slate-200">
                  <th
                    scope="col"
                    className="px-4 py-3 text-left font-bold whitespace-nowrap"
                  >
                    รอบ
                  </th>
                  <th
                    scope="col"
                    className="px-4 py-3 text-right font-bold whitespace-nowrap"
                  >
                    จำนวนผู้เล่น
                  </th>
                  <th
                    scope="col"
                    className="px-4 py-3 text-right font-bold whitespace-nowrap"
                  >
                    จำนวนตาราง
                  </th>
                  <th
                    scope="col"
                    className="w-16 px-3 py-3 text-center font-bold whitespace-nowrap"
                  >
                    ดูผล
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 bg-white">
                {displayRows.length === 0 ? (
                  <tr>
                    <td
                      colSpan={4}
                      className="px-4 py-8 text-center text-xs sm:text-sm font-medium text-slate-500"
                    >
                      ยังไม่มีบันทึกข้อมูลรอบการเล่นในห้องนี้
                    </td>
                  </tr>
                ) : (
                  displayRows.map((row) => {
                    const hasWinners = row.winners.length > 0;
                    return (
                      <tr
                        key={`${row.roomCode}-r${row.roundNumber}`}
                        className="hover:bg-slate-50/70 transition-colors"
                      >
                        <td className="px-4 py-3 font-semibold text-slate-900 whitespace-nowrap">
                          รอบที่ {row.roundNumber}
                        </td>
                        <td className="px-4 py-3 text-right font-mono font-semibold text-slate-800 tabular-nums whitespace-nowrap">
                          {row.playerCount} คน
                        </td>
                        <td className="px-4 py-3 text-right font-mono font-semibold text-slate-800 tabular-nums whitespace-nowrap">
                          {row.boardCount} ตาราง
                        </td>
                        <td className="px-3 py-2 text-center whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() =>
                              setDetailTarget({
                                roomCode: row.roomCode,
                                roundNumber: row.roundNumber,
                              })
                            }
                            aria-label={`ดูรายละเอียดผู้ชนะรอบที่ ${row.roundNumber}`}
                            title={
                              hasWinners
                                ? `ดูรายละเอียดผู้ชนะ (${row.winners.length} รายการ)`
                                : 'ดูรายละเอียดผู้ชนะรอบนี้'
                            }
                            data-testid={`round-records-view-details-btn-r${row.roundNumber}`}
                            className={`inline-flex h-8 w-8 items-center justify-center rounded-lg border transition-colors cursor-pointer ${
                              hasWinners
                                ? 'border-blue-200 bg-blue-50 text-blue-600 hover:bg-blue-100 hover:text-blue-700'
                                : 'border-slate-200 bg-white text-slate-500 hover:bg-slate-100 hover:text-slate-800'
                            }`}
                          >
                            <Eye className="h-4 w-4" aria-hidden="true" />
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
              <tfoot>
                <tr
                  data-testid="round-records-total-row"
                  className="border-t-2 border-blue-200 bg-blue-50/90 text-slate-950 font-extrabold"
                >
                  <td className="px-4 py-3.5 whitespace-nowrap">รวมทั้งหมด</td>
                  <td
                    aria-label="ไม่รวมผลรวมจำนวนผู้เล่น"
                    className="px-4 py-3.5 text-right font-mono text-slate-500 tabular-nums whitespace-nowrap"
                  >
                    -
                  </td>
                  <td className="px-4 py-3.5 text-right font-mono tabular-nums whitespace-nowrap">
                    {totals.totalBoards} ตาราง
                  </td>
                  <td aria-hidden="true" className="px-3 py-3.5" />
                </tr>
              </tfoot>
            </table>
          </div>

          {/* Summary Card Below the Table */}
          <div className="grid grid-cols-1 gap-3">
            <div
              data-testid="summary-card-total-boards"
              className="flex items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50/60 px-4 py-3.5"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-emerald-600 text-white">
                  <LayoutGrid className="h-4 w-4" aria-hidden="true" />
                </span>
                <span className="text-xs sm:text-sm font-bold text-slate-700">
                  จำนวนตารางรวมทั้งหมด
                </span>
              </div>
              <span className="font-mono text-lg sm:text-xl font-extrabold text-slate-950 tabular-nums whitespace-nowrap">
                {totals.totalBoards} ตาราง
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Round Winner Details Sub-Popup */}
      {selectedDetailRow && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="round-winner-detail-title"
          data-testid="round-winner-detail-modal"
          onClick={(e) => {
            e.stopPropagation();
            setDetailTarget(null);
          }}
          className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/60 p-3 sm:p-4 backdrop-blur-xs"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="animate-pop-in flex max-h-[85vh] w-full max-w-md flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl"
          >
            <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-4 py-3.5 sm:px-5">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-amber-100 text-amber-700">
                  <Trophy className="h-4 w-4" aria-hidden="true" />
                </span>
                <div className="min-w-0">
                  <h3
                    id="round-winner-detail-title"
                    className="font-display text-base font-extrabold text-slate-900 truncate"
                  >
                    รายละเอียดผู้ชนะ · รอบที่ {selectedDetailRow.roundNumber}
                  </h3>
                  <p className="text-xs text-slate-500">
                    ห้อง {selectedDetailRow.roomCode}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setDetailTarget(null)}
                aria-label="ปิดรายละเอียดผู้ชนะ"
                data-testid="round-winner-detail-close-btn"
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 hover:bg-slate-100 hover:text-slate-900 transition-colors cursor-pointer"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto px-4 py-4 sm:px-5 space-y-3">
              {selectedDetailRow.winners.length === 0 ? (
                <div
                  data-testid="round-winner-detail-empty"
                  className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-6 text-center"
                >
                  <Trophy
                    className="mx-auto h-7 w-7 text-slate-400"
                    aria-hidden="true"
                  />
                  <p className="mt-2 text-sm font-bold text-slate-700">
                    ยังไม่มีผู้ชนะในรอบนี้
                  </p>
                  <p className="mt-1 text-xs text-slate-500">
                    เมื่อมีผู้เล่นบิงโกในรอบที่ {selectedDetailRow.roundNumber} รายชื่อและรูปแบบที่ชนะจะแสดงที่นี่
                  </p>
                </div>
              ) : (
                <ul
                  data-testid="round-winner-detail-list"
                  className="space-y-2.5"
                >
                  {selectedDetailRow.winners.map((winner, idx) => {
                    const patterns = winner.patternLabel
                      .split(/\s*\+\s*/)
                      .map((p) => p.trim())
                      .filter(Boolean);
                    return (
                      <li
                        key={`${winner.playerName}-${winner.boardNumber}-${idx}`}
                        className="rounded-xl border border-amber-200 bg-amber-50/40 p-3.5"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <Award
                              className="h-4 w-4 shrink-0 text-amber-600"
                              aria-hidden="true"
                            />
                            <span className="font-display text-sm font-extrabold text-slate-900 truncate">
                              {winner.playerName}
                            </span>
                          </div>
                          <span className="rounded-md border border-slate-200 bg-white px-2 py-0.5 font-mono text-[11px] font-bold text-slate-700 shrink-0">
                            ตารางที่ {winner.boardNumber}
                          </span>
                        </div>

                        <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                          <span className="text-xs font-semibold text-slate-600">
                            รูปแบบบิงโก:
                          </span>
                          {(patterns.length > 0 ? patterns : [winner.patternLabel]).map(
                            (label, pIdx) => (
                              <span
                                key={`${label}-${pIdx}`}
                                className="inline-flex items-center rounded-md border border-amber-300 bg-amber-100/80 px-2 py-0.5 text-xs font-bold text-amber-950"
                              >
                                {label}
                              </span>
                            ),
                          )}
                        </div>

                        {(typeof winner.winningNumber === 'number' ||
                          typeof winner.wonAtDrawCount === 'number') && (
                          <p className="mt-2 text-[11px] font-medium text-slate-600 tabular-nums">
                            {typeof winner.winningNumber === 'number' && (
                              <span>
                                เลขที่ชนะ:{' '}
                                <strong className="font-mono text-blue-700">
                                  {formatBingoCall(winner.winningNumber)}
                                </strong>
                              </span>
                            )}
                            {typeof winner.winningNumber === 'number' &&
                              typeof winner.wonAtDrawCount === 'number' && (
                                <span aria-hidden="true" className="mx-1.5 text-slate-300">
                                  ·
                                </span>
                              )}
                            {typeof winner.wonAtDrawCount === 'number' && (
                              <span>สุ่มครั้งที่ {winner.wonAtDrawCount}/75</span>
                            )}
                          </p>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>

            <div className="border-t border-slate-200 bg-slate-50 px-4 py-3 sm:px-5 flex justify-end">
              <button
                type="button"
                onClick={() => setDetailTarget(null)}
                data-testid="round-winner-detail-back-btn"
                className="inline-flex items-center justify-center rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs sm:text-sm font-bold text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer"
              >
                ปิด
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

