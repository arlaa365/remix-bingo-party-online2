import { memo, useEffect, useMemo, useRef, useState } from 'react';
import {
  Users,
  Trophy,
  LayoutGrid,
  Minus,
  Plus,
  Lock,
  AlertCircle,
  AlertTriangle,
  Search,
  X,
  Eye,
  UserPlus,
  UserMinus,
  UserX,
  CheckCircle2,
  Clock,
  GripVertical,
  ChevronUp,
  ChevronDown,
} from 'lucide-react';
import {
  MIN_BOARDS_PER_PLAYER,
  type GameStatus,
  type PublicPlayer,
  type PublicPlayerBoardSummary,
  type RoomSettings,
} from '../types/bingo';

interface PlayerListProps {
  players: PublicPlayer[];
  myId: string;
  isHost: boolean;
  maxPlayers: number;
  maxBoardsPerPlayer: number;
  status: GameStatus;
  hasDrawnNumbers?: boolean;
  defaultJoinRole?: 'player' | 'spectator';
  onSetPlayerBoards?: (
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
  onUpdateSettings?: (partial: Partial<RoomSettings>) => void;
}

interface PendingReductionState {
  player: PublicPlayer;
  targetCount: number;
  boardsToRemove: PublicPlayerBoardSummary[];
}

export const PlayerList = memo(function PlayerList({
  players,
  myId,
  isHost,
  maxPlayers,
  maxBoardsPerPlayer,
  status,
  hasDrawnNumbers = false,
  defaultJoinRole = 'player',
  onSetPlayerBoards,
  onSetMemberRole,
  onKickMember,
  onReorderMembers,
  onSetReady,
  onUpdateSettings,
}: PlayerListProps) {
  const [draftCounts, setDraftCounts] = useState<Record<string, string>>({});
  const [savingPlayerId, setSavingPlayerId] = useState<string | null>(null);
  const [boardManageError, setBoardManageError] = useState<string | null>(null);
  const [roleNotice, setRoleNotice] = useState<string | null>(null);
  const [pendingReduction, setPendingReduction] = useState<PendingReductionState | null>(null);
  const [pendingKickPlayer, setPendingKickPlayer] = useState<PublicPlayer | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [filterMode, setFilterMode] = useState<'all' | 'players' | 'spectators' | 'bingo'>('all');
  const [optimisticOrderIds, setOptimisticOrderIds] = useState<string[] | null>(null);
  const [isReordering, setIsReordering] = useState(false);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dragOverId, setDragOverId] = useState<string | null>(null);
  const rowRefs = useRef<Record<string, HTMLLIElement | null>>({});
  const lastServerBoardCountsRef = useRef<Record<string, number>>({});

  const serverAllMembers = useMemo(() => players.filter((p) => !p.isHost), [players]);
  const allMembers = useMemo(() => {
    if (!optimisticOrderIds) return serverAllMembers;
    const byId = new Map(serverAllMembers.map((p) => [p.id, p]));
    const seen = new Set<string>();
    const ordered: PublicPlayer[] = [];
    for (const id of optimisticOrderIds) {
      const m = byId.get(id);
      if (m && !seen.has(id)) {
        seen.add(id);
        ordered.push(m);
      }
    }
    for (const m of serverAllMembers) {
      if (!seen.has(m.id)) {
        seen.add(m.id);
        ordered.push(m);
      }
    }
    return ordered;
  }, [serverAllMembers, optimisticOrderIds]);

  const orderNumberById = useMemo(
    () => new Map(allMembers.map((p, idx) => [p.id, idx + 1])),
    [allMembers],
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
  const totalBoards = useMemo(
    () => competingPlayers.reduce((sum, p) => sum + (p.boardCount || 0), 0),
    [competingPlayers],
  );
  const bingoWinnersCount = useMemo(
    () => competingPlayers.filter((p) => p.hasBingo).length,
    [competingPlayers],
  );
  const readyCompetingCount = useMemo(
    () => competingPlayers.filter((p) => p.isReady).length,
    [competingPlayers],
  );
  const canEditBoards = isHost && (status === 'waiting' || status === 'finished');

  useEffect(() => {
    if (bingoWinnersCount === 0 && filterMode === 'bingo') {
      setFilterMode('all');
    }
  }, [bingoWinnersCount, filterMode]);

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const filteredMembers = useMemo(() => {
    return allMembers.filter((p) => {
      if (filterMode === 'players' && p.role === 'spectator') return false;
      if (filterMode === 'spectators' && p.role !== 'spectator') return false;
      if (filterMode === 'bingo' && (!p.hasBingo || p.role === 'spectator')) return false;
      if (normalizedQuery && !p.name.toLowerCase().includes(normalizedQuery)) return false;
      return true;
    });
  }, [allMembers, filterMode, normalizedQuery]);

  // Synchronize draftCounts only when a player's server boardCount changes or players join/leave,
  // preserving in-progress numeric typing when unrelated fields (connected, markedCount) update.
  useEffect(() => {
    const prevServerCounts = lastServerBoardCountsRef.current;
    const nextServerCounts: Record<string, number> = {};
    for (const p of competingPlayers) {
      nextServerCounts[p.id] = p.boardCount;
    }

    setDraftCounts((prev) => {
      let changed = false;
      const next: Record<string, string> = {};

      for (const p of competingPlayers) {
        const hadPrevDraft = Object.prototype.hasOwnProperty.call(prev, p.id);
        const prevServerCount = prevServerCounts[p.id];
        if (!hadPrevDraft || prevServerCount !== p.boardCount) {
          next[p.id] = String(p.boardCount);
          if (!hadPrevDraft || prev[p.id] !== next[p.id]) {
            changed = true;
          }
        } else {
          next[p.id] = prev[p.id];
        }
      }

      if (!changed && Object.keys(prev).length !== Object.keys(next).length) {
        changed = true;
      }

      return changed ? next : prev;
    });

    lastServerBoardCountsRef.current = nextServerCounts;
  }, [competingPlayers]);

  const resetDraftForPlayer = (player: PublicPlayer) => {
    setDraftCounts((prev) => ({
      ...prev,
      [player.id]: String(player.boardCount),
    }));
  };

  const applyBoardCount = async (player: PublicPlayer, nextCount: number) => {
    if (!onSetPlayerBoards || !canEditBoards || savingPlayerId) {
      resetDraftForPlayer(player);
      return;
    }

    if (
      !Number.isInteger(nextCount) ||
      nextCount < MIN_BOARDS_PER_PLAYER ||
      nextCount > maxBoardsPerPlayer
    ) {
      setBoardManageError(
        `จำนวนตารางของ ${player.name} ต้องอยู่ระหว่าง ${MIN_BOARDS_PER_PLAYER} ถึง ${maxBoardsPerPlayer} ตาราง`,
      );
      resetDraftForPlayer(player);
      return;
    }

    if (nextCount === player.boardCount) {
      resetDraftForPlayer(player);
      return;
    }

    // Decreasing requires explicit host confirmation showing which tail-end boards will be removed
    if (nextCount < player.boardCount) {
      const tailBoards = (player.boards ?? []).slice(nextCount);
      const fallbackTail: PublicPlayerBoardSummary[] =
        tailBoards.length > 0
          ? tailBoards
          : Array.from({ length: player.boardCount - nextCount }, (_, idx) => ({
              id: `${player.id}-tail-${nextCount + idx + 1}`,
              boardNumber: nextCount + idx + 1,
              markedCount: 0,
              hasBingo: false,
            }));
      setBoardManageError(null);
      setPendingReduction({
        player,
        targetCount: nextCount,
        boardsToRemove: fallbackTail,
      });
      return;
    }

    setBoardManageError(null);
    setSavingPlayerId(player.id);
    const res = await onSetPlayerBoards(player.id, nextCount);
    setSavingPlayerId(null);

    if (!res.ok) {
      setBoardManageError(res.error ?? 'ไม่สามารถบันทึกจำนวนตารางได้');
      resetDraftForPlayer(player);
    }
  };

  const handleConfirmReduction = async () => {
    if (!pendingReduction || !onSetPlayerBoards || savingPlayerId) return;
    const { player, targetCount } = pendingReduction;
    setBoardManageError(null);
    setSavingPlayerId(player.id);
    const res = await onSetPlayerBoards(player.id, targetCount);
    setSavingPlayerId(null);

    if (!res.ok) {
      setBoardManageError(res.error ?? 'ไม่สามารถลดจำนวนตารางได้');
      resetDraftForPlayer(player);
      setPendingReduction(null);
      return;
    }

    setPendingReduction(null);
  };

  const handleCancelReduction = () => {
    if (pendingReduction) {
      resetDraftForPlayer(pendingReduction.player);
    }
    setPendingReduction(null);
  };

  const handleInputCommit = (player: PublicPlayer) => {
    const raw = (draftCounts[player.id] ?? '').trim();
    if (!raw) {
      resetDraftForPlayer(player);
      return;
    }
    const parsed = Number(raw);
    if (!Number.isFinite(parsed) || !Number.isInteger(parsed)) {
      setBoardManageError('กรุณากรอกจำนวนตารางเป็นตัวเลขจำนวนเต็ม');
      resetDraftForPlayer(player);
      return;
    }
    void applyBoardCount(player, parsed);
  };

  const handleToggleMemberRole = async (
    member: PublicPlayer,
    nextRole: 'player' | 'spectator',
  ) => {
    if (!onSetMemberRole || !isHost || savingPlayerId) return;
    setBoardManageError(null);
    setRoleNotice(null);
    setSavingPlayerId(member.id);
    const res = await onSetMemberRole(member.id, nextRole);
    setSavingPlayerId(null);

    if (!res.ok) {
      setBoardManageError(res.error ?? 'ไม่สามารถเปลี่ยนสถานะสมาชิกได้');
      return;
    }

    if (nextRole === 'player') {
      setRoleNotice(
        res.activationMode === 'next_round'
          ? `อนุมัติ ${member.name} เป็นผู้เล่นแข่งขันแล้ว (ตาราง BINGO จะเริ่มใช้งานในรอบถัดไป)`
          : `อนุมัติ ${member.name} เป็นผู้เล่นแข่งขันและสร้างตาราง BINGO ให้เรียบร้อยแล้ว`,
      );
    } else {
      setRoleNotice(`ย้าย ${member.name} ไปยังกลุ่มผู้ชมแล้ว`);
    }
  };

  const handleConfirmKick = async () => {
    if (!pendingKickPlayer || !onKickMember || !isHost || savingPlayerId) return;
    const target = pendingKickPlayer;
    setBoardManageError(null);
    setRoleNotice(null);
    setSavingPlayerId(target.id);
    const res = await onKickMember(target.id);
    setSavingPlayerId(null);
    setPendingKickPlayer(null);

    if (!res.ok) {
      setBoardManageError(res.error ?? 'ไม่สามารถนำสมาชิกออกจากห้องได้');
      return;
    }

    setRoleNotice(`นำ ${target.name} ออกจากห้องเรียบร้อยแล้ว`);
  };

  const handleCancelKick = () => {
    if (savingPlayerId) return;
    setPendingKickPlayer(null);
  };

  const handleTogglePlayerReady = async (player: PublicPlayer) => {
    if (!onSetReady || !isHost || !canEditBoards || savingPlayerId || player.role === 'spectator') {
      return;
    }
    setBoardManageError(null);
    setRoleNotice(null);
    setSavingPlayerId(player.id);
    const res = await onSetReady(!player.isReady, player.id);
    setSavingPlayerId(null);

    if (!res.ok) {
      setBoardManageError(res.error ?? 'ไม่สามารถเปลี่ยนสถานะความพร้อมได้');
    }
  };

  const canReorderMembers = isHost && Boolean(onReorderMembers) && allMembers.length > 1;

  const commitReorder = async (nextMembers: PublicPlayer[], movingPlayerId: string) => {
    if (!isHost || !onReorderMembers || isReordering) return;
    const nextIds = nextMembers.map((p) => p.id);
    setBoardManageError(null);
    setRoleNotice(null);
    setOptimisticOrderIds(nextIds);
    setIsReordering(true);
    const res = await onReorderMembers(nextIds, movingPlayerId);
    setIsReordering(false);
    setOptimisticOrderIds(null);

    if (!res.ok) {
      setBoardManageError(res.error ?? 'ไม่สามารถบันทึกลำดับผู้เล่นได้ ระบบได้คืนลำดับเดิมแล้ว');
    }
  };

  const insertMemberAt = (sourceId: string, targetId: string) => {
    if (sourceId === targetId) return;
    const fromIdx = allMembers.findIndex((p) => p.id === sourceId);
    const toIdx = allMembers.findIndex((p) => p.id === targetId);
    if (fromIdx < 0 || toIdx < 0 || fromIdx === toIdx) return;

    const next = [...allMembers];
    const [moved] = next.splice(fromIdx, 1);
    next.splice(toIdx, 0, moved);
    void commitReorder(next, sourceId);
  };

  const handleMoveRelative = (playerId: string, delta: -1 | 1) => {
    const filteredIdx = filteredMembers.findIndex((p) => p.id === playerId);
    const targetFilteredIdx = filteredIdx + delta;
    if (
      filteredIdx < 0 ||
      targetFilteredIdx < 0 ||
      targetFilteredIdx >= filteredMembers.length
    ) {
      return;
    }
    const targetId = filteredMembers[targetFilteredIdx].id;
    insertMemberAt(playerId, targetId);
  };

  return (
    <div className="space-y-4">
      {/* Members, Board Manager & Competing Players Card */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="mb-2 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Users className="h-4 w-4 text-slate-500" aria-hidden="true" />
            <h3 className="font-display text-sm font-bold text-slate-900">
              สมาชิกในห้อง
            </h3>
          </div>
          <span className="font-mono text-xs font-bold text-slate-600 tabular-nums">
            {allMembers.length} / {maxPlayers} คน
          </span>
        </div>

        {/* Clear Role Summary: Competing Players (with total boards) vs Spectators Online */}
        <div className="mb-3 grid grid-cols-1 sm:grid-cols-2 gap-2">
          <div className="rounded-xl border border-blue-100 bg-blue-50/60 px-3 py-2 text-xs text-slate-700">
            <div className="flex items-center justify-between gap-1.5">
              <span className="font-semibold text-blue-900">ผู้เล่นแข่งขัน</span>
              <span className="font-mono font-bold text-blue-700 tabular-nums">
                {competingPlayers.length} คน
              </span>
            </div>
            <p className="mt-0.5 text-[11px] text-slate-600 tabular-nums">
              รวม <strong className="font-mono text-slate-900">{totalBoards}</strong> ตาราง · ออนไลน์ {onlineCompetingCount}
            </p>
            <p
              data-testid="ready-summary-count"
              className="mt-1 inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 tabular-nums"
            >
              <CheckCircle2 className="h-3 w-3 shrink-0" aria-hidden="true" />
              <span>
                พร้อมแล้ว {readyCompetingCount} / {competingPlayers.length} คน
              </span>
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700">
            <div className="flex items-center justify-between gap-1.5">
              <span className="inline-flex items-center gap-1 font-semibold text-slate-800">
                <Eye className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
                <span>ผู้ชมออนไลน์</span>
              </span>
              <span className="font-mono font-bold text-slate-900 tabular-nums">
                {onlineSpectatorsCount} คน
              </span>
            </div>
            <p className="mt-0.5 text-[11px] text-slate-500 tabular-nums">
              ผู้ชมทั้งหมด {spectators.length} คน (ไม่มีตาราง)
            </p>
          </div>
        </div>

        {/* Search & Role Filter Tabs */}
        {allMembers.length > 0 && (
          <div className="mb-3 space-y-2">
            {allMembers.length > 6 && (
              <div className="relative">
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="ค้นหาชื่อผู้เล่นหรือผู้ชม..."
                  aria-label="ค้นหาชื่อสมาชิก"
                  className="h-9 w-full rounded-xl border border-slate-200 bg-slate-50 pl-8 pr-8 text-xs font-medium text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:bg-white focus:outline-none"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    aria-label="ล้างคำค้นหา"
                    className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1 text-slate-400 hover:bg-slate-200/70 hover:text-slate-700 cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setFilterMode('all')}
                className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold transition-colors cursor-pointer ${
                  filterMode === 'all'
                    ? 'bg-slate-900 text-white'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                ทั้งหมด ({allMembers.length})
              </button>
              <button
                type="button"
                onClick={() => setFilterMode('players')}
                className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold transition-colors cursor-pointer ${
                  filterMode === 'players'
                    ? 'bg-blue-600 text-white'
                    : 'bg-blue-50 text-blue-700 hover:bg-blue-100'
                }`}
              >
                ผู้เล่นแข่งขัน ({competingPlayers.length})
              </button>
              <button
                type="button"
                onClick={() => setFilterMode('spectators')}
                className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold transition-colors cursor-pointer ${
                  filterMode === 'spectators'
                    ? 'bg-slate-700 text-white'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                ผู้ชม ({spectators.length})
              </button>
              {bingoWinnersCount > 0 && (
                <button
                  type="button"
                  onClick={() => setFilterMode('bingo')}
                  className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold transition-colors cursor-pointer ${
                    filterMode === 'bingo'
                      ? 'bg-amber-500 text-slate-950'
                      : 'bg-amber-50 text-amber-800 hover:bg-amber-100'
                  }`}
                >
                  <Trophy className="h-3 w-3" aria-hidden="true" />
                  <span>เฉพาะ BINGO ({bingoWinnersCount})</span>
                </button>
              )}
            </div>
          </div>
        )}

        {/* Host-only Entry Policy & Board Count Management */}
        {isHost && (
          <div className="mb-3 space-y-2 rounded-xl border border-slate-200 bg-slate-50/70 p-3">
            {onUpdateSettings && (
              <div className="pb-2 border-b border-slate-200/80">
                <p className="text-[11px] font-bold text-slate-800 mb-1.5">
                  สถานะเริ่มต้นเมื่อมีคนเข้าห้องใหม่
                </p>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => onUpdateSettings({ defaultJoinRole: 'player' })}
                    aria-pressed={defaultJoinRole !== 'spectator'}
                    className={`rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold transition-colors cursor-pointer ${
                      defaultJoinRole !== 'spectator'
                        ? 'border-blue-600 bg-blue-600 text-white'
                        : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    เป็นผู้เล่นทันที
                  </button>
                  <button
                    type="button"
                    onClick={() => onUpdateSettings({ defaultJoinRole: 'spectator' })}
                    aria-pressed={defaultJoinRole === 'spectator'}
                    className={`rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold transition-colors cursor-pointer ${
                      defaultJoinRole === 'spectator'
                        ? 'border-slate-900 bg-slate-900 text-white'
                        : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    เป็นผู้ชมก่อน (รออนุมัติ)
                  </button>
                </div>
              </div>
            )}

            <div>
              <div className="flex items-center justify-between gap-2">
                <h4 className="font-display text-xs font-bold text-slate-900">
                  จัดการตารางและบทบาทสมาชิก
                </h4>
                <span className="text-[11px] font-medium text-slate-500 tabular-nums">
                  {MIN_BOARDS_PER_PLAYER}–{maxBoardsPerPlayer} ตาราง/คน
                </span>
              </div>
              {!canEditBoards ? (
                <p className="mt-1 flex items-center gap-1.5 text-[11px] font-semibold text-amber-700">
                  <Lock className="h-3 w-3 shrink-0" aria-hidden="true" />
                  <span>ล็อกการปรับตารางระหว่างเล่น (อนุมัติผู้ชมสำหรับรอบถัดไปได้)</span>
                </p>
              ) : (
                <p className="mt-1 text-[11px] text-slate-500">
                  {status === 'finished'
                    ? 'สลับผู้เล่น/ผู้ชม หรือปรับจำนวนตารางสำหรับรอบถัดไปได้'
                    : 'อนุมัติผู้ชมเข้าเล่น หรือปรับจำนวนตารางของแต่ละคนได้ก่อนเริ่มเกม'}
                </p>
              )}
            </div>
          </div>
        )}

        {roleNotice && (
          <div
            role="status"
            aria-live="polite"
            className="mb-3 flex items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-800"
          >
            <span>{roleNotice}</span>
            <button
              type="button"
              onClick={() => setRoleNotice(null)}
              aria-label="ปิดข้อความ"
              className="rounded p-0.5 text-emerald-700 hover:bg-emerald-100 cursor-pointer"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        )}

        {boardManageError && (
          <div
            role="alert"
            className="mb-3 flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700"
          >
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{boardManageError}</span>
          </div>
        )}

        {allMembers.length === 0 ? (
          <p className="rounded-xl bg-slate-50 px-3 py-4 text-center text-xs text-slate-500">
            ยังไม่มีผู้เล่นหรือผู้ชมเข้าร่วมห้อง ส่งรหัสหรือลิงก์ให้เพื่อนได้เลย
          </p>
        ) : filteredMembers.length === 0 ? (
          <p className="rounded-xl bg-slate-50 px-3 py-4 text-center text-xs text-slate-500">
            {normalizedQuery
              ? `ไม่พบสมาชิกที่ตรงกับ "${searchQuery.trim()}"`
              : filterMode === 'spectators'
                ? 'ยังไม่มีผู้ชมในห้องขณะนี้'
                : filterMode === 'players'
                  ? 'ยังไม่มีผู้เล่นที่ร่วมแข่งขัน (ผู้ควบคุมสามารถอนุมัติจากกลุ่มผู้ชมได้)'
                  : 'ยังไม่มีผู้เล่นที่ได้ BINGO ในรอบนี้'}
          </p>
        ) : (
          <ul className="divide-y divide-slate-100 max-h-[360px] sm:max-h-[440px] overflow-y-auto overscroll-contain pr-1">
            {filteredMembers.map((p, filteredIdx) => {
              const isMe = p.id === myId;
              const isSpectator = p.role === 'spectator';
              const isSavingThis = savingPlayerId === p.id;
              const draftVal = draftCounts[p.id] ?? String(p.boardCount);
              const canDemoteThisPlayer =
                canEditBoards || !hasDrawnNumbers || Boolean(p.hasPreparedNextBoard);
              const winningBoards =
                !isSpectator && p.hasBingo && p.boards
                  ? p.boards.filter((b) => b.hasBingo)
                  : [];
              const orderNumber = orderNumberById.get(p.id) ?? filteredIdx + 1;
              const isDraggingThis = draggingId === p.id;
              const isDragTarget = dragOverId === p.id && draggingId !== p.id;

              if (isHost) {
                return (
                  <li
                    key={p.id}
                    ref={(el) => {
                      rowRefs.current[p.id] = el;
                    }}
                    data-testid={`member-row-${p.id}`}
                    onDragOver={(e) => {
                      if (!canReorderMembers || !draggingId || draggingId === p.id) return;
                      e.preventDefault();
                      e.dataTransfer.dropEffect = 'move';
                      if (dragOverId !== p.id) {
                        setDragOverId(p.id);
                      }
                    }}
                    onDragLeave={() => {
                      if (dragOverId === p.id) {
                        setDragOverId(null);
                      }
                    }}
                    onDrop={(e) => {
                      if (!canReorderMembers) return;
                      e.preventDefault();
                      const sourceId = draggingId || e.dataTransfer.getData('text/plain');
                      setDraggingId(null);
                      setDragOverId(null);
                      if (sourceId && sourceId !== p.id) {
                        insertMemberAt(sourceId, p.id);
                      }
                    }}
                    className={`py-3 first:pt-1.5 last:pb-1.5 text-sm transition-colors ${
                      isDraggingThis
                        ? 'opacity-50 bg-slate-50 rounded-lg'
                        : isDragTarget
                          ? 'bg-blue-50/70 ring-2 ring-inset ring-blue-400 rounded-lg'
                          : ''
                    }`}
                  >
                    <div className="flex flex-col gap-2">
                      {/* Row 1: Reorder handle, order number, member name, ready badge, move controls & role badge */}
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1 flex flex-wrap items-center gap-1.5">
                          {canReorderMembers && (
                            <span
                              role="button"
                              tabIndex={-1}
                              draggable={!isReordering}
                              data-testid={`drag-handle-${p.id}`}
                              title="ลากเพื่อจัดลำดับ"
                              aria-label={`ลากเพื่อจัดลำดับ ${p.name}`}
                              onDragStart={(e) => {
                                setDraggingId(p.id);
                                setDragOverId(null);
                                e.dataTransfer.effectAllowed = 'move';
                                e.dataTransfer.setData('text/plain', p.id);
                                const rowEl = rowRefs.current[p.id];
                                if (rowEl && typeof e.dataTransfer.setDragImage === 'function') {
                                  e.dataTransfer.setDragImage(rowEl, 20, 20);
                                }
                              }}
                              onDragEnd={() => {
                                setDraggingId(null);
                                setDragOverId(null);
                              }}
                              className="inline-flex h-6 w-5 items-center justify-center rounded text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-grab active:cursor-grabbing shrink-0 touch-none"
                            >
                              <GripVertical className="h-3.5 w-3.5" aria-hidden="true" />
                            </span>
                          )}
                          <span
                            data-testid={`member-order-${p.id}`}
                            className="inline-flex h-5 min-w-[20px] items-center justify-center rounded-md bg-slate-100 px-1.5 font-mono text-[11px] font-bold text-slate-700 tabular-nums shrink-0"
                          >
                            {orderNumber}
                          </span>
                          <span
                            className={`truncate font-semibold ${
                              isMe ? 'text-blue-700' : 'text-slate-900'
                            }`}
                          >
                            {p.name}
                          </span>
                          {isMe && (
                            <span className="text-xs font-medium text-blue-600 shrink-0">
                              (คุณ)
                            </span>
                          )}
                          {!isSpectator && (
                            <span
                              data-testid={`member-ready-badge-${p.id}`}
                              className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[11px] font-bold shrink-0 whitespace-nowrap ${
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
                          )}
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          {canReorderMembers && (
                            <div className="inline-flex items-center gap-0.5 shrink-0">
                              <button
                                type="button"
                                onClick={() => handleMoveRelative(p.id, -1)}
                                disabled={filteredIdx === 0 || isReordering}
                                data-testid={`move-up-${p.id}`}
                                title={`เลื่อน ${p.name} ขึ้น`}
                                aria-label={`เลื่อน ${p.name} ขึ้น`}
                                className="inline-flex h-6 w-6 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 hover:text-slate-900 disabled:cursor-not-allowed disabled:bg-slate-50 disabled:text-slate-300 cursor-pointer"
                              >
                                <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleMoveRelative(p.id, 1)}
                                disabled={filteredIdx === filteredMembers.length - 1 || isReordering}
                                data-testid={`move-down-${p.id}`}
                                title={`เลื่อน ${p.name} ลง`}
                                aria-label={`เลื่อน ${p.name} ลง`}
                                className="inline-flex h-6 w-6 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 hover:text-slate-900 disabled:cursor-not-allowed disabled:bg-slate-50 disabled:text-slate-300 cursor-pointer"
                              >
                                <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                              </button>
                            </div>
                          )}
                          {isSpectator ? (
                            <span className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-600 shrink-0 whitespace-nowrap">
                              <Eye className="h-3 w-3" aria-hidden="true" />
                              <span>ผู้ชม</span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 rounded-md bg-blue-50 px-2 py-0.5 text-[11px] font-semibold text-blue-700 shrink-0 whitespace-nowrap">
                              <LayoutGrid className="h-3 w-3" aria-hidden="true" />
                              <span>ผู้เล่นแข่งขัน</span>
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Row 2: Online status & board count */}
                      <p className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-slate-500 tabular-nums leading-relaxed">
                        <span
                          className={`inline-block h-1.5 w-1.5 rounded-full shrink-0 ${
                            p.connected ? 'bg-emerald-500' : 'bg-slate-300'
                          }`}
                          aria-hidden="true"
                        />
                        <span>{p.connected ? 'ออนไลน์' : 'หลุดการเชื่อมต่อ'}</span>
                        <span aria-hidden="true">·</span>
                        {isSpectator ? (
                          <span>รับชมเกม (ไม่มีตาราง)</span>
                        ) : (
                          <>
                            <span className="font-medium text-slate-700">
                              {p.boardCount} ตาราง
                            </span>
                            {p.hasPreparedNextBoard && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="text-blue-600 font-medium">
                                  {status === 'finished' ? 'เตรียมรอบใหม่แล้ว' : 'เริ่มแข่งรอบถัดไป'}
                                </span>
                              </>
                            )}
                          </>
                        )}
                      </p>

                      {/* Row 3: Dedicated BINGO Status Banner (prevents overlap with controls & multi-board labels) */}
                      {!isSpectator && p.hasBingo && (
                        <div
                          data-testid={`member-bingo-status-${p.id}`}
                          className="flex flex-wrap items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50/90 px-2.5 py-1.5"
                        >
                          <span className="inline-flex items-center gap-1 font-display text-[11px] font-extrabold text-amber-800 shrink-0">
                            <Trophy className="h-3.5 w-3.5 text-amber-600 shrink-0" aria-hidden="true" />
                            <span>BINGO!</span>
                          </span>
                          {winningBoards.length > 0 && (
                            <div className="flex flex-wrap items-center gap-1">
                              {winningBoards.map((b) => (
                                <span
                                  key={b.id}
                                  className="inline-flex items-center rounded-md border border-amber-300/80 bg-amber-100 px-1.5 py-0.5 text-[11px] font-bold text-amber-900 tabular-nums"
                                >
                                  ตารางที่ {b.boardNumber}
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                      )}

                      {/* Row 4: Host Action Controls */}
                      {isSpectator ? (
                        <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                          <button
                            type="button"
                            onClick={() => void handleToggleMemberRole(p, 'player')}
                            disabled={isSavingThis}
                            className="inline-flex h-8 items-center gap-1 rounded-lg border border-blue-200 bg-blue-50 px-2.5 text-xs font-bold text-blue-700 hover:bg-blue-100 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                          >
                            <UserPlus className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>ให้เข้าแข่งขัน</span>
                          </button>
                          {onKickMember && (
                            <button
                              type="button"
                              onClick={() => setPendingKickPlayer(p)}
                              disabled={isSavingThis}
                              data-testid={`kick-member-${p.id}`}
                              title={`นำ ${p.name} ออกจากห้อง`}
                              aria-label={`นำ ${p.name} ออกจากห้อง`}
                              className="inline-flex h-8 items-center gap-1 rounded-lg border border-rose-200 bg-white px-2.5 text-[11px] font-semibold text-rose-600 hover:bg-rose-50 hover:border-rose-300 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                            >
                              <UserX className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>นำออก</span>
                            </button>
                          )}
                        </div>
                      ) : (
                        <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => void applyBoardCount(p, p.boardCount - 1)}
                              disabled={!canEditBoards || p.boardCount <= MIN_BOARDS_PER_PLAYER || isSavingThis}
                              aria-label={`ลดจำนวนตารางของ ${p.name}`}
                              className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-400 cursor-pointer"
                            >
                              <Minus className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                            <input
                              type="number"
                              min={MIN_BOARDS_PER_PLAYER}
                              max={maxBoardsPerPlayer}
                              step={1}
                              value={draftVal}
                              disabled={!canEditBoards || isSavingThis}
                              aria-label={`จำนวนตารางของ ${p.name}`}
                              onChange={(e) => {
                                const val = e.target.value;
                                setDraftCounts((prev) => ({ ...prev, [p.id]: val }));
                              }}
                              onBlur={() => handleInputCommit(p)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.currentTarget.blur();
                                } else if (e.key === 'Escape') {
                                  resetDraftForPlayer(p);
                                  e.currentTarget.blur();
                                }
                              }}
                              className="h-8 w-11 rounded-lg border border-slate-200 bg-white text-center font-mono text-xs font-bold text-slate-900 tabular-nums focus:border-blue-500 focus:outline-none disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-400"
                            />
                            <button
                              type="button"
                              onClick={() => void applyBoardCount(p, p.boardCount + 1)}
                              disabled={!canEditBoards || p.boardCount >= maxBoardsPerPlayer || isSavingThis}
                              aria-label={`เพิ่มจำนวนตารางของ ${p.name}`}
                              className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-400 cursor-pointer"
                            >
                              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                          </div>

                          <div className="flex flex-wrap items-center justify-end gap-1.5">
                            {onSetReady && (
                              <button
                                type="button"
                                onClick={() => void handleTogglePlayerReady(p)}
                                disabled={!canEditBoards || isSavingThis}
                                data-testid={`toggle-ready-${p.id}`}
                                title={
                                  canEditBoards
                                    ? p.isReady
                                      ? `ยกเลิกสถานะพร้อมของ ${p.name}`
                                      : `ตั้งให้ ${p.name} พร้อมแล้ว`
                                    : 'ไม่สามารถเปลี่ยนสถานะพร้อมระหว่างเล่นได้'
                                }
                                className={`inline-flex h-8 items-center gap-1 rounded-lg border px-2.5 text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 disabled:cursor-not-allowed disabled:border-slate-200 disabled:bg-slate-100 disabled:text-slate-400 ${
                                  p.isReady
                                    ? 'border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100'
                                    : 'border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                                }`}
                              >
                                {p.isReady ? (
                                  <>
                                    <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                                    <span>ยกเลิกพร้อม</span>
                                  </>
                                ) : (
                                  <>
                                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                                    <span>ตั้งให้พร้อม</span>
                                  </>
                                )}
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => void handleToggleMemberRole(p, 'spectator')}
                              disabled={!canDemoteThisPlayer || isSavingThis}
                              title={
                                canDemoteThisPlayer
                                  ? `ย้าย ${p.name} เป็นผู้ชม`
                                  : 'ย้ายเป็นผู้ชมได้หลังจบรอบนี้'
                              }
                              aria-label={`ย้าย ${p.name} เป็นผู้ชม`}
                              className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-[11px] font-semibold text-slate-600 hover:bg-slate-100 hover:text-slate-900 disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-400 cursor-pointer whitespace-nowrap"
                            >
                              <UserMinus className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>ผู้ชม</span>
                            </button>
                            {onKickMember && (
                              <button
                                type="button"
                                onClick={() => setPendingKickPlayer(p)}
                                disabled={isSavingThis}
                                data-testid={`kick-member-${p.id}`}
                                title={`นำ ${p.name} ออกจากห้อง`}
                                aria-label={`นำ ${p.name} ออกจากห้อง`}
                                className="inline-flex h-8 items-center gap-1 rounded-lg border border-rose-200 bg-white px-2.5 text-[11px] font-semibold text-rose-600 hover:bg-rose-50 hover:border-rose-300 disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                              >
                                <UserX className="h-3.5 w-3.5" aria-hidden="true" />
                                <span>นำออก</span>
                              </button>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  </li>
                );
              }

              return (
                <li
                  key={p.id}
                  data-testid={`member-row-${p.id}`}
                  className="py-2.5 text-sm"
                >
                  <div className="flex items-start justify-between gap-2.5">
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          data-testid={`member-order-${p.id}`}
                          className="inline-flex h-5 min-w-[20px] items-center justify-center rounded-md bg-slate-100 px-1.5 font-mono text-[11px] font-bold text-slate-600 tabular-nums shrink-0"
                        >
                          {orderNumber}
                        </span>
                        <span
                          className={`truncate font-semibold ${
                            isMe ? 'text-blue-700' : 'text-slate-900'
                          }`}
                        >
                          {p.name}
                        </span>
                        {isMe && (
                          <span className="text-xs font-medium text-blue-600 shrink-0">
                            (คุณ)
                          </span>
                        )}
                        {isSpectator ? (
                          <span className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-1.5 py-0.5 text-[11px] font-semibold text-slate-600 shrink-0">
                            <Eye className="h-3 w-3" aria-hidden="true" />
                            <span>ผู้ชม</span>
                          </span>
                        ) : (
                          <>
                            <span className="inline-flex items-center gap-1 rounded-md bg-blue-50 px-1.5 py-0.5 text-[11px] font-semibold text-blue-700 shrink-0">
                              <LayoutGrid className="h-3 w-3" aria-hidden="true" />
                              <span>ผู้เล่นแข่งขัน</span>
                            </span>
                            <span
                              data-testid={`member-ready-badge-${p.id}`}
                              className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[11px] font-bold shrink-0 whitespace-nowrap ${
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
                          </>
                        )}
                      </div>
                      <p className="text-xs text-slate-500 tabular-nums">
                        {p.connected ? 'ออนไลน์' : 'หลุดการเชื่อมต่อ'}
                        <span aria-hidden="true" className="mx-1">·</span>
                        {isSpectator ? (
                          <span>รับชมเกม (ไม่มีตาราง)</span>
                        ) : (
                          <>
                            <span className="font-medium text-slate-700">
                              {p.boardCount} ตาราง
                            </span>
                            {p.hasPreparedNextBoard && (
                              <>
                                <span aria-hidden="true" className="mx-1">·</span>
                                <span className="text-blue-600 font-medium">
                                  {status === 'finished' ? 'เตรียมรอบใหม่แล้ว' : 'เริ่มแข่งรอบถัดไป'}
                                </span>
                              </>
                            )}
                          </>
                        )}
                      </p>
                      {!isSpectator && p.hasBingo && (
                        <div className="flex flex-wrap items-center gap-1 pt-0.5">
                          <span className="inline-flex items-center gap-1 rounded-md bg-amber-100 px-1.5 py-0.5 font-display text-[11px] font-extrabold text-amber-800">
                            <Trophy className="h-3 w-3 shrink-0" aria-hidden="true" />
                            <span>BINGO!</span>
                          </span>
                          {winningBoards.map((b) => (
                            <span
                              key={b.id}
                              className="inline-flex items-center rounded-md border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[11px] font-bold text-amber-900 tabular-nums"
                            >
                              ตารางที่ {b.boardNumber}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="text-right shrink-0 pt-0.5">
                      {isSpectator ? (
                        <span className="text-xs font-medium text-slate-500">
                          ผู้ชม
                        </span>
                      ) : p.hasBingo ? (
                        <span className="inline-flex items-center gap-1 font-display text-xs font-extrabold text-amber-600">
                          <Trophy className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>BINGO!</span>
                        </span>
                      ) : (
                        <span className="font-mono text-xs font-semibold text-slate-600 tabular-nums">
                          {p.markedCount}/25
                        </span>
                      )}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* Confirmation Modal for Reducing Tail-End Player Boards */}
      {pendingReduction && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="confirm-reduce-boards-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
        >
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 shadow-2xl">
            <div className="mb-3 flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-100 text-amber-700">
                <AlertTriangle className="h-5 w-5" aria-hidden="true" />
              </div>
              <div>
                <h3
                  id="confirm-reduce-boards-title"
                  className="font-display text-lg font-bold text-slate-900"
                >
                  ยืนยันการลดจำนวนตาราง
                </h3>
                <p className="mt-0.5 text-xs sm:text-sm text-slate-600">
                  ลดตารางของ <strong className="text-slate-900">{pendingReduction.player.name}</strong>{' '}
                  จาก {pendingReduction.player.boardCount} ตาราง เป็น {pendingReduction.targetCount} ตาราง
                </p>
              </div>
            </div>

            <p className="mb-2 text-xs font-semibold text-slate-700">
              ระบบจะลบตารางลำดับท้ายออก (ตารางที่ 1–{pendingReduction.targetCount} จะยังอยู่เหมือนเดิม):
            </p>

            <div className="mb-4 max-h-64 space-y-2.5 overflow-y-auto pr-1">
              {pendingReduction.boardsToRemove.map((b) => (
                <div
                  key={b.id}
                  className="rounded-xl border border-rose-200 bg-rose-50/50 p-3"
                >
                  <div className="mb-2 flex items-center justify-between text-xs">
                    <span className="font-bold text-rose-800">
                      ตารางที่ {b.boardNumber}
                    </span>
                    <span className="text-rose-700 font-medium">จะถูกลบออก</span>
                  </div>

                  {b.boardPreview && (
                    <div className="grid grid-cols-5 gap-1 text-center font-mono text-[10px] font-semibold text-slate-700">
                      {b.boardPreview.flatMap((row, rIdx) =>
                        row.map((cell, cIdx) => (
                          <span
                            key={`${rIdx}-${cIdx}`}
                            className={`rounded border py-0.5 tabular-nums ${
                              cell === 'FREE'
                                ? 'border-amber-300 bg-amber-100 text-amber-900'
                                : 'border-slate-200 bg-white'
                            }`}
                          >
                            {cell === 'FREE' ? 'FREE' : cell}
                          </span>
                        )),
                      )}
                    </div>
                  )}
                </div>
              ))}
            </div>

            <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
              <button
                type="button"
                onClick={handleCancelReduction}
                disabled={savingPlayerId === pendingReduction.player.id}
                className="rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-xs sm:text-sm font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                ยกเลิก
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmReduction()}
                disabled={savingPlayerId === pendingReduction.player.id}
                className="rounded-xl bg-rose-600 px-4 py-2.5 text-xs sm:text-sm font-bold text-white hover:bg-rose-700 disabled:opacity-60 cursor-pointer"
              >
                {savingPlayerId === pendingReduction.player.id
                  ? 'กำลังบันทึก…'
                  : `ยืนยันลบ ${pendingReduction.boardsToRemove.length} ตาราง`}
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Confirmation Modal for Kicking Member */}
      {pendingKickPlayer && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="confirm-kick-member-title"
          data-testid="confirm-kick-modal"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
        >
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 shadow-2xl">
            <div className="mb-3 flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-rose-100 text-rose-700">
                <UserX className="h-5 w-5" aria-hidden="true" />
              </div>
              <div>
                <h3
                  id="confirm-kick-member-title"
                  className="font-display text-lg font-bold text-slate-900"
                >
                  ยืนยันการนำสมาชิกออกจากห้อง
                </h3>
                <p className="mt-1 text-xs sm:text-sm text-slate-700">
                  คุณต้องการนำ <strong className="text-slate-900">{pendingKickPlayer.name}</strong> ออกจากห้องใช่หรือไม่?
                </p>
              </div>
            </div>

            <p className="mb-4 rounded-xl border border-rose-200 bg-rose-50/70 px-3.5 py-2.5 text-xs text-rose-800 leading-relaxed">
              {pendingKickPlayer.role === 'spectator'
                ? 'ผู้ชมรายนี้จะถูกตัดการเชื่อมต่อและนำออกจากห้องทันที โดยไม่กระทบผู้เล่นคนอื่นในห้อง'
                : `ตาราง BINGO ทั้ง ${pendingKickPlayer.boardCount} ตารางของผู้เล่นรายนี้จะถูกลบออกจากรอบปัจจุบันทันที และผู้เล่นจะถูกตัดการเชื่อมต่อจากห้อง`}
            </p>

            <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
              <button
                type="button"
                onClick={handleCancelKick}
                disabled={savingPlayerId === pendingKickPlayer.id}
                className="rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-xs sm:text-sm font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                ยกเลิก
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmKick()}
                disabled={savingPlayerId === pendingKickPlayer.id}
                data-testid="confirm-kick-submit"
                className="rounded-xl bg-rose-600 px-4 py-2.5 text-xs sm:text-sm font-bold text-white hover:bg-rose-700 disabled:opacity-60 cursor-pointer"
              >
                {savingPlayerId === pendingKickPlayer.id ? 'กำลังนำออก…' : 'ยืนยันนำออก'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
});
