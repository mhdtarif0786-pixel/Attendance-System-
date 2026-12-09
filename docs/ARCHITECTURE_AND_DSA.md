# Technical Architecture, Database Design & DSA Decisions

## 1. Multi-Tenant Architecture

AttendPulse enforces strict tenant isolation at every layer:
1. **Authentication Layer**: Every user and session is bound to an `organizationId`. Sessions store only SHA-256 token hashes (`Session.tokenHash`) inside `HttpOnly`, `SameSite=Lax` cookies paired with `X-CSRF-Token`.
2. **Authorization Layer (RBAC)**: Roles (`ORG_OWNER`, `SUPER_ADMIN`, `ORG_ADMIN`, `HR_MANAGER`, `PRINCIPAL`, `DEPT_MANAGER`, `TEACHER`, `EMPLOYEE`, `STUDENT`, `STAFF`) map to fine-grained `Permission` codes via `RolePermission`.
3. **Database Layer**: Every tenant-owned table carries `organizationId` with composite indexes (`[organizationId, date, status]`, `[organizationId, userId, date]`) and database-level unique constraints (`@@unique([organizationId, userId, sessionKey])`).
4. **Preventing PostgreSQL NULL Unique-Constraint Bypass**: `AttendanceRecord.sessionKey` stores a non-null canonical key (`DAILY:YYYY-MM-DD` or `SESSION:<sessionId>`), guaranteeing PostgreSQL enforces uniqueness atomically even under concurrent double-taps.

## 2. Meaningful Data Structures & Algorithms (DSA)

Implemented in `backend/src/infrastructure/dsa.ts` and `backend/src/infrastructure/cache.ts`:

| Structure / Algorithm | Where Used | Complexity & Benefit |
|---|---|---|
| `HashIndex<K, V>` (Map) | Bulk CSV/XLSX user import (`adminUsersRoutes.ts`) | Pre-indexes roles, departments, and classes in O(R + D + C) so N imported rows resolve foreign keys in O(1) instead of O(N * D) DB queries. |
| `DuplicateGuardSet<T>` (Set) | Bulk import deduplication & attendance duplicate checks | O(1) membership test prevents duplicate emails/codes inside both existing DB records and the uploaded spreadsheet. |
| `FifoQueue<T>` (Head-pointer queue) | `BackgroundJobManager` (`queue.ts`) | O(1) amortized enqueue/dequeue (unlike `Array.shift()` which is O(N)) for async emails and bulk imports so HTTP requests return immediately. |
| `binarySearchByKey` | Sorted in-memory holiday/code lookups | O(log N) search over pre-sorted collections without linear scanning. |
| `mergeSortBy` | Deterministic multi-key sorting for analytics/exports | Stable O(N log N) ordering when combining bounded working sets. |
| Distributed / In-Memory TTL Cache | `cache.ts` (Redis / fallback memory) | Caches `/api/admin/dashboard` aggregations (30s TTL) and guards rapid check-in replays; invalidated automatically on attendance/user mutations. |
| Server-Side Pagination & Aggregations | All list endpoints (`skip`/`take`, `count`, `groupBy`) | Prevents fetching full tables for dashboards or reports. |
