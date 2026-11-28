# Security Specification: DailyWalkWeb Cloud Firestore

## 1. Data Invariants
1. **Strict Ownership**: Every `/users/{userId}` document and `/users/{userId}/entries/{entryId}` subdocument is strictly private to the verified Firebase user whose `request.auth.uid == userId` and `request.auth.token.email_verified == true`.
2. **Parent Existence Gate**: A `DiaryEntry` under `/users/{userId}/entries/{entryId}` cannot be created, read, updated, or deleted unless the parent `/users/{userId}` document exists with `uid == request.auth.uid`.
3. **Immutable Ownership & Creation Time**: `uid` and `createdAt` are immutable after document creation.
4. **Server-Authoritative Timestamps**: `createdAt` (on create) and `updatedAt` (on create and update) MUST equal `request.time`.
5. **Bounded Payloads**: All IDs match `^[a-zA-Z0-9_\\-]+$` (`<= 128` chars), `title <= 200`, `date` matches `^(\\d{4}-\\d{2}-\\d{2})?$` (`<= 10`), `label <= 100`, `note <= 200`, `blocks` is a `list` with `size() <= 500` whose first element (when non-empty) is a `map`.
6. **Secure List Queries**: `allow list` on `/users/{userId}/entries/{entryId}` explicitly evaluates `resource.data.uid == request.auth.uid` without using `get()`/`exists()` inside `list`.

## 2. "Dirty Dozen" Attack Payloads (Expected: PERMISSION_DENIED)
1. **Unauthenticated Read**: `get(/users/alice/entries/e1)` with `request.auth == null`.
2. **Cross-User Read**: `get(/users/alice/entries/e1)` while signed in as `bob`.
3. **Unverified Email Write**: `create(/users/alice/entries/e1)` with `email_verified: false`.
4. **Identity Spoofing on Create**: `create(/users/alice/entries/e1)` signed in as `alice`, payload `{ uid: "bob", ... }`.
5. **Orphaned Entry Create**: `create(/users/alice/entries/e1)` when parent `/users/alice` does not exist.
6. **Shadow / Ghost Field Injection**: `create` or `update` adding `{ isAdmin: true }` or `{ role: "admin" }`.
7. **ID Poisoning**: `create(/users/alice/entries/../../other)` or `1.5KB` document ID failing `isValidId(entryId)`.
8. **Title Overflow / Type Poisoning**: `update` setting `title: 12345` or a 10,000-character string (`> 200`).
9. **Client Timestamp Forgery**: `create` or `update` passing `createdAt` or `updatedAt` != `request.time`.
10. **Immutable Field Mutation**: `update` attempting to change `uid` or `createdAt` or `created`.
11. **Unbounded Blocks Array / Invalid Element**: `update` with `blocks: ["not-a-map"]` or `blocks.size() > 500`.
12. **Unfiltered List / Cross-Tenant Query**: `list(/users/alice/entries)` signed in as `bob` or without `where('uid', '==', auth.uid)`.
