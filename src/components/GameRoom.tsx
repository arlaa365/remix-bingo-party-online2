import { useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Eye,
  EyeOff,
  LayoutGrid,
  Clock,
  Lock,
} from 'lucide-react';
import {
  formatCountdownTime,
  type ClientGameState,
  type RoomSettings,
} from '../types/bingo';
import { useReadyCountdownSeconds } from '../utils/useReadyCountdown';
import { BingoBoard } from './BingoBoard';
import { CallerPanel } from './CallerPanel';
import { PlayerList } from './PlayerList';

export function resolveVerifiedPlayerName(
  gameState: ClientGameState,
  loadingPlayerName = false,
): string {
  if (loadingPlayerName) {
    return 'กำลังโหลดชื่อ…';
  }
  const me = gameState.me;
  if (!me || me.isHost || !me.id) {
    return 'ไม่พบชื่อผู้เล่น';
  }
  const matchedMember = gameState.players.find(
    (p) => p.id === me.id && !p.isHost,
  );
  const rawName =
    typeof matchedMember?.name === 'string' && matchedMember.name.trim()
      ? matchedMember.name.trim()
      : typeof me.name === 'string' && me.name.trim()
        ? me.name.trim()
        : '';
  return rawName || 'ไม่พบชื่อผู้เล่น';
}

interface GameRoomProps {
  gameState: ClientGameState;
  highlightDrawn: boolean;
  shakeCell: string | null;
  actionError: string | null;
  wsConnected: boolean;
  rerollingBoardId: string | null;
  rerollSuccess: { boardId: string; message: string } | null;
  rerollError: { boardId: string; message: string } | null;
  onToggleHighlight: () => void;
  onRerollBoard: (boardId: string) => void;
  onCellClick: (boardId: string, row: number, col: number) => void;
  onSetPlayerBoards: (
    targetPlayerId: string,
    boardCount: number,
  ) => Promise<{ ok: boolean; error?: string }>;
  onSetMemberRole?: (
    targetPlayerId: string,
    role: 'player' | 'spectator',
  ) => Promise<{ ok: boolean; activationMode?: 'immediate' | 'next_round' | 'spectator'; error?: string }>;
  onKickMember?: (
    targetPlayerId: string,
  ) => Promise<{ ok: boolean; error?: string }>;
  onReorderMembers?: (
    orderedPlayerIds: string[],
    movingPlayerId?: string,
  ) => Promise<{ ok: boolean; error?: string }>;
  onSetReady?: (
    isReady: boolean,
    targetPlayerId?: string,
  ) => Promise<{ ok: boolean; error?: string }>;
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

export function GameRoom({
  gameState,
  highlightDrawn,
  shakeCell,
  actionError,
  wsConnected,
  rerollingBoardId,
  rerollSuccess,
  rerollError,
  onToggleHighlight,
  onRerollBoard,
  onCellClick,
  onSetPlayerBoards,
  onSetMemberRole,
  onKickMember,
  onReorderMembers,
  onSetReady,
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
}: GameRoomProps) {
  const [readyUpdating, setReadyUpdating] = useState(false);
  const isControllerOnly = gameState.me.isHost;
  const isSpectator = !isControllerOnly && gameState.me.role === 'spectator';
  const myBoards = !isControllerOnly && !isSpectator ? gameState.me.boards : [];
  const isWaitingNextRoundBoard =
    !isControllerOnly &&
    !isSpectator &&
    (gameState.status === 'playing' || gameState.status === 'paused') &&
    myBoards.length > 0 &&
    myBoards.every((b) => b.hasPreparedNextBoard);
  const hasMultipleBoards = myBoards.length >= 2;
  const autoMarkEnabled = gameState.settings.autoMarkEnabled !== false;
  const highlightOneAwayEnabled = gameState.settings.highlightOneAwayEnabled !== false;
  const isReadyEditableStatus =
    gameState.status === 'waiting' || gameState.status === 'finished';
  const readyRemainingSec = useReadyCountdownSeconds(
    gameState.readyCountdown,
    gameState.status,
  );

  const handleToggleMyReady = async () => {
    if (!onSetReady || readyUpdating || !isReadyEditableStatus || gameState.me.isReady) return;
    setReadyUpdating(true);
    try {
      await onSetReady(true);
    } finally {
      setReadyUpdating(false);
    }
  };

  return (
    <main className="mx-auto max-w-7xl px-4 py-5 sm:px-6 sm:py-6">
      {!wsConnected && (
        <div
          role="status"
          className="mb-4 flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs sm:text-sm font-semibold text-amber-800"
        >
          <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>กำลังเชื่อมต่อเซิร์ฟเวอร์ใหม่...</span>
        </div>
      )}

      {/* Action / Validation Feedback Banner */}
      {actionError && (
        <div
          role="alert"
          className="mb-5 flex items-center gap-2.5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-medium text-rose-700"
        >
          <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{actionError}</span>
        </div>
      )}

      {isControllerOnly ? (
        /* Host Game Controller Layout (no personal board, member role & board-count management sidebar) */
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
          <div className="lg:col-span-7 xl:col-span-8">
            <CallerPanel
              status={gameState.status}
              currentNumber={gameState.currentNumber}
              drawnNumbers={gameState.drawnNumbers}
              isHost={gameState.me.isHost}
              roomCode={gameState.roomCode}
              roundNumber={gameState.roundNumber}
              players={gameState.players}
              settings={gameState.settings}
              autoDraw={gameState.autoDraw}
              readyCountdown={gameState.readyCountdown}
              onStartGame={onStartGame}
              onPauseGame={onPauseGame}
              onResumeGame={onResumeGame}
              onDrawNumber={onDrawNumber}
              onSetAutoDraw={onSetAutoDraw}
              onStartReadyCountdown={onStartReadyCountdown}
              onSetReadyCountdownDuration={onSetReadyCountdownDuration}
              onRestartGame={onRestartGame}
              onEndGame={onEndGame}
              onUpdateSettings={onUpdateSettings}
              onOpenRoundRecords={onOpenRoundRecords}
            />
          </div>

          <div className="lg:col-span-5 xl:col-span-4">
            <PlayerList
              players={gameState.players}
              myId={gameState.me.id}
              isHost={true}
              maxPlayers={gameState.maxPlayers}
              maxBoardsPerPlayer={gameState.maxBoardsPerPlayer}
              status={gameState.status}
              hasDrawnNumbers={gameState.drawnNumbers.length > 0}
              defaultJoinRole={gameState.settings.defaultJoinRole ?? 'player'}
              onSetPlayerBoards={onSetPlayerBoards}
              onSetMemberRole={onSetMemberRole}
              onKickMember={onKickMember}
              onReorderMembers={onReorderMembers}
              onSetReady={onSetReady}
              onUpdateSettings={onUpdateSettings}
            />
          </div>
        </div>
      ) : isSpectator || isWaitingNextRoundBoard ? (
        /* Spectator / Promoted-for-Next-Round Live Viewer Layout (NO personal BINGO board) */
        <div className="space-y-5">
          {isSpectator ? (
            <section
              aria-label="สถานะโหมดผู้ชม"
              className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white px-4 py-3.5 shadow-xs"
            >
              <div className="flex items-start sm:items-center gap-3">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-slate-100 text-slate-700">
                  <Eye className="h-5 w-5" aria-hidden="true" />
                </div>
                <div>
                  <p className="font-display text-sm sm:text-base font-bold text-slate-900">
                    คุณกำลังอยู่ในโหมดผู้ชม (Spectator)
                  </p>
                  <p className="text-xs text-slate-600">
                    รับชมตัวเลขที่ออกและผลผู้ชนะได้แบบเรียลไทม์ — ไม่มีตาราง BINGO ส่วนตัวและไม่ร่วมคำนวณผลแพ้ชนะ
                  </p>
                </div>
              </div>
              <span className="rounded-lg bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-700 whitespace-nowrap">
                รอผู้ควบคุมอนุมัติหากต้องการลงแข่ง
              </span>
            </section>
          ) : (
            <section
              aria-label="เตรียมตารางสำหรับรอบถัดไป"
              className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-blue-200 bg-blue-50/80 px-4 py-3.5 shadow-xs"
            >
              <div className="flex items-start sm:items-center gap-3">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-blue-600 text-white">
                  <Clock className="h-5 w-5" aria-hidden="true" />
                </div>
                <div>
                  <p className="font-display text-sm sm:text-base font-bold text-blue-950">
                    ได้รับสิทธิ์เป็นผู้เล่นแข่งขันแล้ว ({myBoards.length} ตาราง)
                  </p>
                  <p className="text-xs text-blue-800">
                    รอบปัจจุบันกำลังดำเนินอยู่ — ตาราง BINGO ของคุณจะเริ่มเปิดใช้งานอัตโนมัติในรอบถัดไป (รอบที่ {gameState.roundNumber + 1})
                  </p>
                </div>
              </div>
            </section>
          )}

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
            <div className="lg:col-span-7 xl:col-span-8">
              <CallerPanel
                status={gameState.status}
                currentNumber={gameState.currentNumber}
                drawnNumbers={gameState.drawnNumbers}
                isHost={false}
                roundNumber={gameState.roundNumber}
                players={gameState.players}
                settings={gameState.settings}
                autoDraw={gameState.autoDraw}
                readyCountdown={gameState.readyCountdown}
                onStartGame={onStartGame}
                onPauseGame={onPauseGame}
                onResumeGame={onResumeGame}
                onDrawNumber={onDrawNumber}
                onSetAutoDraw={onSetAutoDraw}
                onRestartGame={onRestartGame}
                onEndGame={onEndGame}
                onUpdateSettings={onUpdateSettings}
              />
            </div>

            <div className="lg:col-span-5 xl:col-span-4">
              <PlayerList
                players={gameState.players}
                myId={gameState.me.id}
                isHost={false}
                maxPlayers={gameState.maxPlayers}
                maxBoardsPerPlayer={gameState.maxBoardsPerPlayer}
                status={gameState.status}
              />
            </div>
          </div>
        </div>
      ) : hasMultipleBoards ? (
        /* Multi-Board Player Layout (2+ boards arranged clearly in responsive grid) */
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
          <div className="lg:col-span-7 xl:col-span-8 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white px-4 py-3 shadow-xs">
              <div className="flex flex-wrap items-center gap-2">
                <LayoutGrid className="h-4 w-4 text-blue-600" aria-hidden="true" />
                <h2 className="font-display text-base sm:text-lg font-bold text-slate-900">
                  ตาราง BINGO ของคุณ ({myBoards.length} ตาราง)
                </h2>
                <span
                  data-testid="player-ready-status"
                  className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-bold ${
                    gameState.me.isReady
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                      : 'border-amber-200 bg-amber-50 text-amber-800'
                  }`}
                >
                  {gameState.me.isReady ? (
                    <CheckCircle2 className="h-3 w-3 shrink-0" aria-hidden="true" />
                  ) : (
                    <Clock className="h-3 w-3 shrink-0" aria-hidden="true" />
                  )}
                  <span>{gameState.me.isReady ? 'พร้อมแล้ว' : 'ยังไม่พร้อม'}</span>
                </span>
                <span
                  className={`rounded-md px-2 py-0.5 text-[11px] font-bold ${
                    autoMarkEnabled
                      ? 'bg-emerald-50 text-emerald-700'
                      : 'bg-amber-50 text-amber-800'
                  }`}
                >
                  {autoMarkEnabled ? 'ติ๊กอัตโนมัติ' : 'กดติ๊กเอง'}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {isReadyEditableStatus &&
                  (gameState.readyCountdown.status === 'running' ||
                    gameState.readyCountdown.status === 'expired') && (
                    <span
                      data-testid="player-ready-countdown"
                      role="status"
                      aria-live="polite"
                      className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 font-mono text-xs font-bold tabular-nums whitespace-nowrap shrink-0 ${
                        gameState.readyCountdown.status === 'running'
                          ? (readyRemainingSec ?? 0) <= 5
                            ? 'border-rose-200 bg-rose-50 text-rose-700'
                            : 'border-blue-200 bg-blue-50 text-blue-800'
                          : 'border-amber-200 bg-amber-50 text-amber-800'
                      }`}
                    >
                      <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>
                        {gameState.readyCountdown.status === 'running'
                          ? `เวลาเลือกตาราง ${formatCountdownTime(readyRemainingSec ?? 0)}`
                          : 'หมดเวลาเลือกตาราง 00:00'}
                      </span>
                    </span>
                  )}

                {onSetReady && (
                  <button
                    type="button"
                    onClick={() => void handleToggleMyReady()}
                    disabled={!isReadyEditableStatus || gameState.me.isReady || readyUpdating}
                    data-testid="player-ready-toggle"
                    aria-pressed={gameState.me.isReady}
                    title={
                      !isReadyEditableStatus
                        ? 'ปิดการเปลี่ยนสถานะพร้อมระหว่างเล่นเกม'
                        : gameState.me.isReady
                          ? 'ยืนยันพร้อมแล้ว หากต้องการแก้ไขตาราง กรุณาแจ้งผู้ควบคุมห้อง'
                          : 'กดยืนยันว่าเลือกตารางเรียบร้อยแล้ว'
                    }
                    className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-bold transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 ${
                      readyUpdating
                        ? 'border-slate-200 bg-slate-100 text-slate-500 cursor-wait'
                        : gameState.me.isReady
                          ? 'border-red-600 bg-red-600 text-white opacity-100 disabled:opacity-100 cursor-not-allowed focus-visible:outline-red-600'
                          : !isReadyEditableStatus
                            ? 'border-slate-200 bg-slate-100 text-slate-400 cursor-not-allowed focus-visible:outline-slate-400'
                            : 'border-emerald-600 bg-emerald-600 text-white hover:bg-emerald-700 cursor-pointer focus-visible:outline-emerald-600'
                    }`}
                  >
                    {!isReadyEditableStatus && !gameState.me.isReady ? (
                      <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                    ) : (
                      <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    <span>
                      {readyUpdating
                        ? 'กำลังบันทึก…'
                        : gameState.me.isReady
                          ? 'พร้อมแล้ว'
                          : 'พร้อม'}
                    </span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={onToggleHighlight}
                  aria-pressed={highlightDrawn}
                  title={
                    highlightDrawn
                      ? 'กำลังช่วยชี้เลขที่ออกอยู่ทุกตาราง (กดเพื่อปิด)'
                      : 'ปิดช่วยชี้เลขที่ออกอยู่ (กดเพื่อเปิด)'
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
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-start">
              {myBoards.map((boardItem) => (
                <BingoBoard
                  key={boardItem.id}
                  boardId={boardItem.id}
                  boardNumber={boardItem.boardNumber}
                  board={boardItem.board}
                  marked={boardItem.marked}
                  drawnNumbers={gameState.drawnNumbers}
                  currentNumber={gameState.currentNumber}
                  winningCells={boardItem.winningCells}
                  status={gameState.status}
                  allowFourCorners={gameState.settings.allowFourCorners}
                  allowUnmark={gameState.settings.allowUnmark}
                  autoMarkEnabled={autoMarkEnabled}
                  highlightOneAwayEnabled={highlightOneAwayEnabled}
                  hasPreparedNextBoard={boardItem.hasPreparedNextBoard}
                  oneAwayCleared={Boolean(boardItem.oneAwayCleared)}
                  highlightDrawn={highlightDrawn}
                  isRerolling={rerollingBoardId === boardItem.id}
                  rerollDisabled={
                    gameState.me.isReady ||
                    Boolean(rerollingBoardId && rerollingBoardId !== boardItem.id)
                  }
                  isPlayerReady={gameState.me.isReady}
                  rerollSuccess={
                    rerollSuccess?.boardId === boardItem.id ? rerollSuccess.message : null
                  }
                  rerollError={
                    rerollError?.boardId === boardItem.id ? rerollError.message : null
                  }
                  showHighlightToggle={false}
                  compact
                  onToggleHighlight={onToggleHighlight}
                  onRerollBoard={onRerollBoard}
                  onCellClick={onCellClick}
                  shakeCell={shakeCell}
                />
              ))}
            </div>
          </div>

          <div className="lg:col-span-5 xl:col-span-4 space-y-6">
            <CallerPanel
              status={gameState.status}
              currentNumber={gameState.currentNumber}
              drawnNumbers={gameState.drawnNumbers}
              isHost={gameState.me.isHost}
              roundNumber={gameState.roundNumber}
              players={gameState.players}
              settings={gameState.settings}
              autoDraw={gameState.autoDraw}
              readyCountdown={gameState.readyCountdown}
              onStartGame={onStartGame}
              onPauseGame={onPauseGame}
              onResumeGame={onResumeGame}
              onDrawNumber={onDrawNumber}
              onSetAutoDraw={onSetAutoDraw}
              onRestartGame={onRestartGame}
              onEndGame={onEndGame}
              onUpdateSettings={onUpdateSettings}
            />

            <PlayerList
              players={gameState.players}
              myId={gameState.me.id}
              isHost={false}
              maxPlayers={gameState.maxPlayers}
              maxBoardsPerPlayer={gameState.maxBoardsPerPlayer}
              status={gameState.status}
            />
          </div>
        </div>
      ) : (
        /* Single-Board Player 3-Zone Responsive Game Grid */
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
          {myBoards[0] && (
            <div className="lg:col-span-6 xl:col-span-5">
              <BingoBoard
                boardId={myBoards[0].id}
                boardNumber={myBoards[0].boardNumber}
                board={myBoards[0].board}
                marked={myBoards[0].marked}
                drawnNumbers={gameState.drawnNumbers}
                currentNumber={gameState.currentNumber}
                winningCells={myBoards[0].winningCells}
                status={gameState.status}
                allowFourCorners={gameState.settings.allowFourCorners}
                allowUnmark={gameState.settings.allowUnmark}
                autoMarkEnabled={autoMarkEnabled}
                highlightOneAwayEnabled={highlightOneAwayEnabled}
                hasPreparedNextBoard={myBoards[0].hasPreparedNextBoard}
                oneAwayCleared={Boolean(myBoards[0].oneAwayCleared)}
                highlightDrawn={highlightDrawn}
                isRerolling={rerollingBoardId === myBoards[0].id}
                rerollSuccess={
                  rerollSuccess?.boardId === myBoards[0].id ? rerollSuccess.message : null
                }
                rerollError={
                  rerollError?.boardId === myBoards[0].id ? rerollError.message : null
                }
                showHighlightToggle={true}
                showReadyControl={Boolean(onSetReady)}
                isPlayerReady={gameState.me.isReady}
                readyUpdating={readyUpdating}
                readyCountdown={gameState.readyCountdown}
                onToggleHighlight={onToggleHighlight}
                onRerollBoard={onRerollBoard}
                onToggleReady={() => void handleToggleMyReady()}
                onCellClick={onCellClick}
                shakeCell={shakeCell}
              />
            </div>
          )}

          <div className="lg:col-span-6 xl:col-span-4">
            <CallerPanel
              status={gameState.status}
              currentNumber={gameState.currentNumber}
              drawnNumbers={gameState.drawnNumbers}
              isHost={gameState.me.isHost}
              roundNumber={gameState.roundNumber}
              players={gameState.players}
              settings={gameState.settings}
              autoDraw={gameState.autoDraw}
              readyCountdown={gameState.readyCountdown}
              onStartGame={onStartGame}
              onPauseGame={onPauseGame}
              onResumeGame={onResumeGame}
              onDrawNumber={onDrawNumber}
              onSetAutoDraw={onSetAutoDraw}
              onRestartGame={onRestartGame}
              onEndGame={onEndGame}
              onUpdateSettings={onUpdateSettings}
            />
          </div>

          <div className="lg:col-span-12 xl:col-span-3">
            <PlayerList
              players={gameState.players}
              myId={gameState.me.id}
              isHost={false}
              maxPlayers={gameState.maxPlayers}
              maxBoardsPerPlayer={gameState.maxBoardsPerPlayer}
              status={gameState.status}
            />
          </div>
        </div>
      )}
    </main>
  );
}
