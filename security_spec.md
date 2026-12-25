# Viewer Firestore Security Specification (Phase 0)

## 1. Data Invariants
1. **Strict Ownership**: Every document under `/users/{userId}` and `/users/{userId}/sync/{docId}` is readable and writable exclusively by the verified authenticated user whose `request.auth.uid == userId` and `request.auth.token.email_verified == true`.
2. **Master Gate**: Writes and reads on `/users/{userId}/sync/prefs` and `/users/{userId}/sync/stats` require the parent `/users/{userId}` document to exist with `ownerId == request.auth.uid`.
3. **Zero PII & Zero Enumeration**: No email, phone, or address fields exist in Firestore documents, and `allow list` is explicitly denied (`false`) on all paths.
4. **Strict Keys & Immutability**: Unknown/shadow fields are rejected via `hasOnly`; `ownerId` and `createdAt` are immutable after creation; `createdAt`/`updatedAt` must strictly equal `request.time`.
5. **Bounded Arrays & Maps**: All arrays (`customFeeds`, `readPostIds`, `searchHistory`, `savedFolders`, `followedUsers`, `mutedUsers`, `filterPresets`, `viewedMediaUrls`) and maps are strictly bounded in size to prevent resource exhaustion.

## 2. Dirty Dozen Attack Payloads (Must Return PERMISSION_DENIED)
1. **Unauthenticated read** on `/users/uid1/sync/prefs` -> denied (`request.auth == null`).
2. **Cross-user read** by `uid2` on `/users/uid1/sync/prefs` -> denied (`uid2 != uid1`).
3. **Unverified email write** (`email_verified: false`) on `/users/uid1` -> denied.
4. **Identity spoofing create** where `ownerId: "victim"` under `/users/uid1` -> denied (`ownerId != request.auth.uid`).
5. **Orphaned subcollection write** on `/users/uid1/sync/prefs` before `/users/uid1` exists -> denied (Master Gate).
6. **Shadow field injection** adding `isAdmin: true` to `/users/uid1/sync/prefs` -> denied (`hasOnly`).
7. **Immutable `ownerId` mutation** during update of `/users/uid1/sync/prefs` -> denied.
8. **Immutable `createdAt` mutation** during update of `/users/uid1/sync/stats` -> denied.
9. **Client-forged timestamp** (`updatedAt` != `request.time`) -> denied.
10. **Path ID poisoning** with invalid characters or >128-char `{userId}` -> denied (`isValidId`).
11. **Array overflow / DoW** passing `readPostIds` with >1500 entries or non-string element -> denied.
12. **Collection listing / scraping** `list` on `/users` or `/users/uid1/sync` -> denied (`allow list: if false`).
