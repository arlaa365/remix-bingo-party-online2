# Firestore Security Specification — Bingo Party

## 1. Data Invariants
1. A `UserProfile` document at `/users/{userId}` can only be read, created, or updated by the verified authenticated user whose `request.auth.uid == userId` and `uid == request.auth.uid`.
2. A `MatchRecord` document at `/users/{userId}/matchRecords/{recordId}` cannot exist without a valid parent `/users/{userId}` document belonging to `request.auth.uid` (enforced via Master Gate `exists` + `get` on create, update, and delete).
3. All document IDs (`userId`, `recordId`) must satisfy `^[a-zA-Z0-9_\-]+$` with length 1–128 to prevent ID poisoning.
4. Client timestamps are never trusted: `createdAt == request.time` on create, `createdAt` is immutable on update, and `updatedAt == request.time` on both create and update.
5. No shadow/ghost fields, unverified email auth, cross-user profile reads, or collection-wide `allow list` without `resource.data.ownerId == request.auth.uid` are permitted.

## 2. The "Dirty Dozen" Adversarial Payloads (Must All Return PERMISSION_DENIED)
1. **Unauthenticated read/write**: Any read or write to `/users/{uid}` or `/users/{uid}/matchRecords/{id}` with `request.auth == null`.
2. **Unverified email spoof**: Authenticated request with `email_verified: false` attempting to create/update `/users/{uid}`.
3. **UID spoofing on create**: Writing `/users/userA` with `uid: "userB"`.
4. **Cross-user profile read**: `userB` calling `get` on `/users/userA` or `list` on `/users`.
5. **Shadow/ghost field injection**: Creating `/users/userA` or `matchRecords/rec1` with an extra key such as `isAdmin: true`.
6. **Orphaned matchRecord creation**: Creating `/users/userA/matchRecords/rec1` when parent `/users/userA` does not exist.
7. **ID poisoning**: Creating `/users/userA/matchRecords/<1500-char string>` or with invalid characters like `rec$1`.
8. **Client timestamp forgery**: Creating `matchRecords/rec1` with a backdated `createdAt` (`createdAt != request.time`).
9. **Immutable field tampering on update**: Updating `ownerId`, `roomCode`, `roundNumber`, or `createdAt` on an existing `MatchRecord`.
10. **Value type/bounds poisoning**: Updating `drawnCount` to `999` (out of `0..75` range) or setting `playerName` to a 500-character string.
11. **Invalid enum injection**: Creating a `MatchRecord` with `role: "superadmin"` instead of `host | player | spectator`.
12. **Cross-user list scraping**: `userB` attempting `list` on `/users/userA/matchRecords` without matching `resource.data.ownerId == request.auth.uid`.

## 3. RoomRoundLog Security Invariants (`/rooms/{roomCode}/roundLogs/{roundId}`)
1. Only the authenticated room host (`isRoomHost(roomCode)` on get/create/update and `resource.data.hostUid == request.auth.uid` on list) may read, list, or write round log summaries.
2. Strict schema allow-list: `id`, `roomCode`, `hostUid`, `roundNumber`, `playerCount`, `boardCount`, `createdAt`, `updatedAt`. No player PII (`playerName`, `email`) and no financial fields are permitted in Firestore rules.
3. Deterministic round log identity (`id == roundId`) and parent room existence (`hasParentRoom(roomCode)`), with immutable `id`, `roomCode`, `hostUid`, `roundNumber`, `createdAt`, and server-enforced `request.time` timestamps. Deletes are disabled (`allow delete: if false`).

