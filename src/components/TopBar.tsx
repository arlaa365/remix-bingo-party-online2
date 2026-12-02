import { useEffect, useRef, useState } from 'react';
import {
  Volume2,
  VolumeX,
  LogOut,
  Eye,
  Trophy,
  History,
  TableProperties,
  Maximize2,
  Minimize2,
} from 'lucide-react';
import type { GameStatus } from '../types/bingo';
import { useFullscreen } from '../utils/useFullscreen';

interface TopBarProps {
  inRoom?: boolean;
  isHost?: boolean;
  isSpectator?: boolean;
  roomCode?: string;
  playerName?: string;
  playerCount?: number;
  competingCount?: number;
  totalBoards?: number;
  onlineSpectatorCount?: number;
  spectatorCount?: number;
  maxPlayers?: number;
  roundNumber?: number;
  status?: GameStatus;
  hasCurrentWinners?: boolean;
  hasPastWinners?: boolean;
  onOpenWinnerModal?: () => void;
  onOpenRoundRecords?: () => void;
  muted: boolean;
  onToggleMute: () => void;
  onLeaveRoom?: () => void;
  onScrollToSection?: (id: string) => void;
  firebaseUserName?: string | null;
  firebaseAuthReady?: boolean;
  onSignOut?: () => void;
}

const STATUS_LABELS: Record<GameStatus, string> = {
  waiting: 'รอเริ่มเกม',
  playing: 'กำลังเล่น',
  paused: 'หยุดชั่วคราว',
  finished: 'จบเกมแล้ว',
};

export function TopBar({
  inRoom = false,
  isHost = false,
  isSpectator = false,
  roomCode,
  playerName,
  playerCount,
  competingCount,
  totalBoards,
  onlineSpectatorCount,
  spectatorCount,
  roundNumber,
  status,
  hasCurrentWinners = false,
  hasPastWinners = false,
  onOpenWinnerModal,
  onOpenRoundRecords,
  muted,
  onToggleMute,
  onLeaveRoom,
  onScrollToSection,
  firebaseUserName,
  firebaseAuthReady = false,
  onSignOut,
}: TopBarProps) {
  const showHostRoomCode = Boolean(inRoom && isHost && roomCode);
  const showPlayerName = Boolean(inRoom && !isHost && playerName);
  const showPlayerFullscreen = Boolean(inRoom && !isHost && !isSpectator);
  const {
    supported: fullscreenSupported,
    isFullscreen,
    toggleFullscreen,
  } = useFullscreen();
  const [showFullName, setShowFullName] = useState(false);
  const nameWrapperRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!showPlayerName) {
      setShowFullName(false);
    }
  }, [showPlayerName, playerName]);

  useEffect(() => {
    if (!showFullName) return;
    const handlePointerDown = (e: PointerEvent) => {
      if (nameWrapperRef.current && !nameWrapperRef.current.contains(e.target as Node)) {
        setShowFullName(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowFullName(false);
      }
    };
    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [showFullName]);

  const resolvedCompetingCount = competingCount ?? playerCount ?? 0;
  const resolvedTotalBoards = totalBoards ?? 0;
  const resolvedOnlineSpectators = onlineSpectatorCount ?? spectatorCount ?? 0;

  return (
    <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur-sm">
      {inRoom ? (
        <div
          data-testid="room-single-topbar"
          className="mx-auto flex max-w-7xl flex-nowrap items-center justify-between gap-2.5 sm:gap-4 px-3 sm:px-6 py-2.5"
        >
          {/* Left + Middle: Single-line horizontally scrollable on narrow screens, never wraps */}
          <div className="min-w-0 flex-1 flex flex-nowrap items-center gap-2 sm:gap-2.5 overflow-x-auto whitespace-nowrap [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {/* 1. Logo & Brand Name */}
            <a
              href="/"
              onClick={(e) => {
                if (onLeaveRoom) {
                  e.preventDefault();
                }
              }}
              className="font-display flex items-center gap-2 text-base sm:text-[17px] font-extrabold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
            >
              <span
                aria-hidden="true"
                className="grid h-7 w-7 sm:h-8 sm:w-8 grid-cols-2 gap-0.5 rounded-lg bg-slate-900 p-1"
              >
                <span className="rounded-[2px] bg-blue-500" />
                <span className="rounded-[2px] bg-rose-500" />
                <span className="rounded-[2px] bg-amber-400" />
                <span className="rounded-[2px] bg-emerald-500" />
              </span>
              <span>BINGO Party</span>
            </a>

            <span aria-hidden="true" className="h-4 w-px bg-slate-200 shrink-0" />

            {/* 2. Room Name / Code */}
            <span
              data-testid="topbar-room-code"
              className="font-display text-xs sm:text-sm font-extrabold text-slate-900 shrink-0"
            >
              {showHostRoomCode ? (
                <>
                  ห้อง <span className="font-mono tracking-wider">{roomCode}</span>
                </>
              ) : (
                'ห้องเกม BINGO'
              )}
            </span>

            {/* 3. Member Role Status */}
            <span aria-hidden="true" className="text-slate-300 shrink-0">·</span>
            {isHost ? (
              <span
                data-testid="topbar-role-label"
                className="text-xs sm:text-sm font-semibold text-amber-700 shrink-0"
              >
                ผู้ควบคุมเกม
              </span>
            ) : isSpectator ? (
              <span
                data-testid="topbar-role-label"
                className="inline-flex items-center gap-1 text-xs sm:text-sm font-semibold text-slate-700 shrink-0"
              >
                <Eye className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
                <span>โหมดผู้ชม</span>
              </span>
            ) : (
              <span
                data-testid="topbar-role-label"
                className="text-xs sm:text-sm font-semibold text-blue-700 shrink-0"
              >
                ผู้เล่นแข่งขัน
              </span>
            )}

            {/* 4. Competing Players & Total Boards */}
            <span aria-hidden="true" className="text-slate-300 shrink-0">·</span>
            <span
              data-testid="topbar-players-boards"
              className="text-xs sm:text-sm text-slate-700 tabular-nums shrink-0"
            >
              ผู้เล่น {resolvedCompetingCount} คน (รวม {resolvedTotalBoards} ตาราง)
            </span>

            {/* 5. Online Spectators */}
            <span aria-hidden="true" className="text-slate-300 shrink-0">·</span>
            <span
              data-testid="topbar-spectators"
              className="text-xs sm:text-sm text-slate-600 tabular-nums shrink-0"
            >
              ผู้ชมออนไลน์ {resolvedOnlineSpectators} คน
            </span>

            {/* 6. Game Status & Round Number */}
            <span aria-hidden="true" className="text-slate-300 shrink-0">·</span>
            <span
              data-testid="topbar-status-round"
              className="inline-flex items-center gap-1.5 text-xs sm:text-sm shrink-0 tabular-nums"
            >
              <span className="font-semibold text-slate-900">
                {status ? STATUS_LABELS[status] : 'รอเริ่มเกม'}
              </span>
              <span aria-hidden="true" className="text-slate-300">·</span>
              <span className="text-slate-500">รอบที่ {roundNumber ?? 1}</span>
            </span>
          </div>

          {/* 7. Right Actions: Winner modal (if available), Player Name (non-host), Mute Toggle, Leave Room */}
          <div className="flex flex-nowrap items-center gap-1.5 sm:gap-2 shrink-0">
            {isHost && onOpenRoundRecords && (
              <button
                type="button"
                onClick={onOpenRoundRecords}
                data-testid="topbar-round-records-button"
                className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-2.5 sm:px-3 py-1.5 sm:py-2 text-xs font-bold text-blue-700 hover:bg-blue-100 transition-colors cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
              >
                <TableProperties className="h-3.5 w-3.5 sm:h-4 sm:w-4" aria-hidden="true" />
                <span>ดูบันทึกข้อมูล</span>
              </button>
            )}

            {onOpenWinnerModal && hasCurrentWinners ? (
              <button
                type="button"
                onClick={onOpenWinnerModal}
                className="inline-flex items-center gap-1 rounded-lg bg-amber-400 px-2.5 py-1.5 text-xs font-bold text-slate-950 hover:bg-amber-500 transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <Trophy className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">ดูผลผู้ชนะ</span>
              </button>
            ) : onOpenWinnerModal && hasPastWinners ? (
              <button
                type="button"
                onClick={onOpenWinnerModal}
                className="inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-xs font-bold text-amber-900 hover:bg-amber-100 transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <History className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">ประวัติผู้ชนะ</span>
              </button>
            ) : null}

            {showPlayerName && playerName && (
              <div ref={nameWrapperRef} className="relative shrink-0">
                <button
                  type="button"
                  onClick={() => setShowFullName((prev) => !prev)}
                  title={playerName}
                  aria-expanded={showFullName}
                  aria-label={`ชื่อผู้เล่น ${playerName} กดเพื่อดูชื่อเต็ม`}
                  data-testid="topbar-player-name"
                  className="block max-w-[90px] sm:max-w-[150px] lg:max-w-[190px] truncate rounded-md px-1.5 py-1 text-right text-xs sm:text-sm font-semibold text-slate-800 hover:bg-slate-100 hover:text-slate-950 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
                >
                  {playerName}
                </button>
                {showFullName && (
                  <div
                    role="tooltip"
                    data-testid="topbar-player-fullname-popover"
                    className="absolute right-0 top-full z-50 mt-1.5 max-w-[min(85vw,300px)] rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs sm:text-sm font-semibold text-slate-900 shadow-lg break-words whitespace-normal"
                  >
                    {playerName}
                  </div>
                )}
              </div>
            )}

            {showPlayerFullscreen && fullscreenSupported && (
              <button
                type="button"
                onClick={() => void toggleFullscreen()}
                aria-pressed={isFullscreen}
                aria-label={isFullscreen ? 'ออกจากโหมดเต็มหน้าจอ' : 'ขยายเต็มหน้าจอ'}
                data-testid="topbar-fullscreen-btn"
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 sm:px-3 py-1.5 sm:py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 ${
                  isFullscreen
                    ? 'border-blue-200 bg-blue-50 text-blue-700 hover:bg-blue-100'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                {isFullscreen ? (
                  <>
                    <Minimize2 className="h-3.5 w-3.5 sm:h-4 sm:w-4 text-blue-600" aria-hidden="true" />
                    <span>ออกเต็มหน้าจอ</span>
                  </>
                ) : (
                  <>
                    <Maximize2 className="h-3.5 w-3.5 sm:h-4 sm:w-4 text-slate-600" aria-hidden="true" />
                    <span>เต็มหน้าจอ</span>
                  </>
                )}
              </button>
            )}

            <button
              type="button"
              onClick={onToggleMute}
              aria-label={muted ? 'เปิดเสียงเอฟเฟกต์' : 'ปิดเสียงเอฟเฟกต์'}
              data-testid="topbar-mute-button"
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 sm:px-3 py-1.5 sm:py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
            >
              {muted ? (
                <VolumeX className="h-3.5 w-3.5 sm:h-4 sm:w-4 text-slate-500" aria-hidden="true" />
              ) : (
                <Volume2 className="h-3.5 w-3.5 sm:h-4 sm:w-4 text-blue-600" aria-hidden="true" />
              )}
              <span>{muted ? 'ปิดเสียง' : 'เปิดเสียง'}</span>
            </button>

            {onLeaveRoom && (
              <button
                type="button"
                onClick={onLeaveRoom}
                data-testid="topbar-leave-button"
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 sm:px-3 py-1.5 sm:py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 hover:text-rose-600 transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
              >
                <LogOut className="h-3.5 w-3.5 sm:h-4 sm:w-4" aria-hidden="true" />
                <span>ออกจากห้อง</span>
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 sm:gap-5 px-4 py-3 sm:px-6">
          {/* Zone 1: Brand Wordmark */}
          <a
            href="/"
            className="font-display flex items-center gap-2.5 text-lg font-extrabold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
          >
            <span
              aria-hidden="true"
              className="grid h-8 w-8 grid-cols-2 gap-0.5 rounded-lg bg-slate-900 p-1"
            >
              <span className="rounded-[2px] bg-blue-500" />
              <span className="rounded-[2px] bg-rose-500" />
              <span className="rounded-[2px] bg-amber-400" />
              <span className="rounded-[2px] bg-emerald-500" />
            </span>
            <span>BINGO Party</span>
          </a>

          {/* Zone 2: Lobby Navigation */}
          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600">
            <button
              type="button"
              onClick={() => onScrollToSection?.('how-to-play')}
              className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              วิธีเล่น
            </button>
            <button
              type="button"
              onClick={() => onScrollToSection?.('win-patterns')}
              className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              รูปแบบชนะ
            </button>
            <button
              type="button"
              onClick={() => onScrollToSection?.('room-entry')}
              className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              เข้าห้องเกม
            </button>
          </nav>

          {/* Zone 3: Signed-in Account & Mute Toggle */}
          <div className="flex items-center gap-2 shrink-0">
            {firebaseAuthReady && firebaseUserName && (
              <div className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-slate-700">
                <span className="max-w-[140px] truncate">{firebaseUserName}</span>
                {onSignOut && (
                  <button
                    type="button"
                    onClick={onSignOut}
                    data-testid="topbar-signout-button"
                    className="rounded px-1.5 py-0.5 text-[11px] font-semibold text-rose-600 hover:bg-rose-50 hover:text-rose-700 transition-colors cursor-pointer"
                  >
                    ออกจากระบบ
                  </button>
                )}
              </div>
            )}

            <button
              type="button"
              onClick={onToggleMute}
              aria-label={muted ? 'เปิดเสียงเอฟเฟกต์' : 'ปิดเสียงเอฟเฟกต์'}
              className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs sm:text-sm font-semibold text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
            >
              {muted ? (
                <VolumeX className="h-4 w-4 text-slate-500" aria-hidden="true" />
              ) : (
                <Volume2 className="h-4 w-4 text-blue-600" aria-hidden="true" />
              )}
              <span>{muted ? 'ปิดเสียง' : 'เปิดเสียง'}</span>
            </button>
          </div>
        </div>
      )}
    </header>
  );
}
