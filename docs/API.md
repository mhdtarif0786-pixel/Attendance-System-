# AttendPulse REST API Documentation

Base URL: `/api`

Authentication uses HttpOnly session cookies (`ap_session`) paired with a CSRF token header (`X-CSRF-Token`) on mutating requests (`POST`, `PUT`, `PATCH`, `DELETE`). All tenant-owned queries and mutations derive `organizationId` exclusively from the authenticated server-side session (`req.auth.organizationId`).

## 1. Authentication Portal Endpoints (`/api/auth`)

| Method | Path | Auth | Description |
|---|---|---|---|
| `GET` | `/api/auth/org-lookup/:slug` | Public | Returns public organization branding (`id`, `name`, `slug`, `type`, `logoUrl`). |
| `GET` | `/api/auth/organizations` | Public | Lists active workspace slugs and types. |
| `POST` | `/api/auth/register-organization` | Public | Creates a new Organization, default settings, RBAC roles, and `ORG_OWNER` user. |
| `POST` | `/api/auth/register` | Public | Self-registers a `STUDENT`, `EMPLOYEE`, or `STAFF` user. Admin/Manager roles are rejected (`403 PRIVILEGE_ESCALATION_BLOCKED`). |
| `POST` | `/api/auth/login` | Public | Authenticates email + password within org slug; sets HttpOnly session cookie. Enforces 5-attempt lockout (`423`). |
| `POST` | `/api/auth/logout` | Auth + CSRF | Revokes session in database and clears cookies. |
| `GET` | `/api/auth/me` | Auth | Returns user profile, organization metadata, roles, permissions, and `csrfToken`. |
| `POST` | `/api/auth/forgot-password` | Public | Generates password reset token hash (1h TTL) and queues recovery email. |
| `POST` | `/api/auth/reset-password` | Public | Resets password and revokes all active sessions. |
| `POST` | `/api/auth/verify-email` | Public | Verifies email verification token. |
| `GET` | `/api/auth/invitations/:token` | Public | Inspects invitation organization, email, and assigned role. |
| `POST` | `/api/auth/invitations/accept` | Public | Accepts admin/staff/teacher invitation and provisions account with invited role. |
| `POST` | `/api/auth/mfa/setup` | Auth + CSRF | Generates encrypted Base32 TOTP secret and `otpauth://` URI. |
| `POST` | `/api/auth/mfa/enable` | Auth + CSRF | Verifies initial 6-digit TOTP code and activates MFA. |
| `POST` | `/api/auth/mfa/verify` | Auth + CSRF | Completes pending MFA login challenge. |

## 2. Organization Administrator Portal Endpoints (`/api/admin`)

All `/api/admin/*` endpoints require authentication, completed MFA, CSRF validation, `isAdminPortalAllowed`, and granular RBAC permissions.

- **Dashboard & Analytics**:
  - `GET /api/admin/dashboard?date=YYYY-MM-DD&departmentId=...` — Live DB-aggregated KPIs, 7D/30D trends, department breakdown, and recent activity (cached 30s, invalidated on attendance/user mutations).
- **Organization & Structure**:
  - `GET /api/admin/organization`, `PATCH /api/admin/organization`, `PATCH /api/admin/organization/settings`
  - `GET /api/admin/structure`, `POST /api/admin/branches`, `POST /api/admin/departments`, `POST /api/admin/classes`, `POST /api/admin/sections`, `POST /api/admin/subjects`, `POST /api/admin/shifts`, `POST /api/admin/enrollments`
- **User Management**:
  - `GET /api/admin/users?page=1&pageSize=20&search=...&status=...&roleCode=...`
  - `POST /api/admin/users`, `GET /api/admin/users/:userId`, `PATCH /api/admin/users/:userId`
  - `POST /api/admin/users/:userId/initiate-recovery`
  - `POST /api/admin/users/import` (multipart `.csv` or `.xlsx` -> returns `202` + `jobId`), `GET /api/admin/users/import-jobs/:jobId`
  - `GET /api/admin/users/export?format=csv|xlsx`
- **Attendance, QR Sessions, Approvals, Holidays**:
  - `GET /api/admin/attendance`, `GET /api/admin/attendance/duplicates`
  - `POST /api/admin/attendance/manual` (requires mandatory `reason`)
  - `PATCH /api/admin/attendance/:recordId` (requires `attendance:edit:verified` + mandatory `reason`, logged to `AuditLog`)
  - `GET /api/admin/sessions`, `POST /api/admin/sessions`, `GET /api/admin/sessions/:id/qr`, `POST /api/admin/sessions/:id/close`
  - `GET /api/admin/corrections`, `POST /api/admin/corrections/:id/review`
  - `GET /api/admin/leaves`, `POST /api/admin/leaves/:id/review`
  - `GET /api/admin/holidays`, `POST /api/admin/holidays`, `DELETE /api/admin/holidays/:id`
- **Reports & Exports**:
  - `GET /api/admin/reports?type=daily|monthly|individual|class|department|late|absentee|leave|percentage&startDate=...&endDate=...&format=json|csv|xlsx|pdf`
- **Roles, Invitations, Audit & Announcements**:
  - `GET /api/admin/roles`, `GET /api/admin/invitations`, `POST /api/admin/invitations`, `POST /api/admin/invitations/:id/revoke`
  - `GET /api/admin/audit-logs`, `POST /api/admin/announcements`

## 3. User Portal Endpoints (`/api/portal`)

- `GET /api/portal/dashboard` — Adaptive dashboard payload (today status, monthly %, calendar, holidays, leave balances, pending requests, notifications, shift/academic info).
- `POST /api/portal/attendance/check-in` — Supports `MANUAL`, `QR` (HMAC-SHA256 rotating token verification), and `GPS` (server-side Haversine geofence verification).
- `POST /api/portal/attendance/check-out` — Computes `workDurationMinutes`, `earlyDepartureMinutes`, and half-day threshold.
- `GET /api/portal/attendance/history` — Server-paginated personal attendance records.
- `GET /api/portal/corrections`, `POST /api/portal/corrections`
- `GET /api/portal/leaves`, `POST /api/portal/leaves`
- `GET /api/portal/notifications`, `POST /api/portal/notifications/:id/read`, `POST /api/portal/notifications/read-all`
- `GET /api/portal/academics`, `POST /api/portal/academics/mark-class`, `GET /api/portal/academics/sessions/:sessionId/qr`
- `GET /api/portal/team`, `POST /api/portal/team/corrections/:id/review`, `POST /api/portal/team/leaves/:id/review`
- `PATCH /api/portal/profile`, `POST /api/portal/change-password`
