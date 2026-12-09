# Deployment Instructions & Administrator User Guide

## 1. Quick Start (Local Development)

1. Copy `.env.example` to `.env`.
2. Install dependencies:
   ```bash
   npm install
   npm --prefix backend install
   npm --prefix frontend install
   ```
3. Generate Prisma client & run development servers:
   ```bash
   npm run db:generate
   npm run dev
   ```
   When `USE_EMBEDDED_POSTGRES=true`, the backend automatically starts an embedded PostgreSQL engine (PGlite + wire-protocol socket server), applies `prisma/migrations/0001_init/migration.sql`, and seeds two demo tenants (`vertex` Company and `oakridge` School).

## 2. Production Deployment (Docker Compose + PostgreSQL + Redis)

1. Configure strong random secrets in `.env` (`SESSION_SECRET`, `QR_SIGNING_SECRET`, `MFA_ENCRYPTION_KEY`) and set `COOKIE_SECURE=true` behind HTTPS/TLS.
2. Start PostgreSQL 16, Redis 7, Backend API, and Nginx Frontend:
   ```bash
   docker compose up -d --build
   ```
3. Execute database migrations inside the backend container:
   ```bash
   docker compose exec backend npx prisma migrate deploy
   ```

## 3. Administrator User Guide

1. **Workspace Registration**: Open `/auth/register-org`, choose Organization Type (`School`, `College`, `University`, or `Company`), and create the `ORG_OWNER` account.
2. **Configure Policies**: In the Admin Console (`/admin/organization`), set work hours, grace period, late threshold, minimum attendance %, and toggle Manual, Rotating QR, or GPS Geofencing check-in methods.
3. **Structure Setup**: Create Branches, Departments, Classes, Sections, Subjects, or Shifts.
4. **Onboard Users & Admins**:
   - Add users individually or bulk import via `.csv`/`.xlsx` in `/admin/users`.
   - Invite additional Admins, Principals, HR Managers, or Teachers from `/admin/invitations`.
5. **Run Attendance & Reports**:
   - Project rotating QR codes from `/admin/attendance` -> `QR / GPS Sessions`.
   - Review pending attendance corrections and leave requests in `/admin/approvals`.
   - Export PDF, CSV, and Excel reports from `/admin/reports`.
