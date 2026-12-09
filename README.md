# AttendPulse — Multi-Tenant Smart Attendance Management System

A production-oriented, multi-tenant **Smart Attendance Management System** for educational institutions (**Schools, Colleges, Universities**) and corporate organizations (**Companies, Offices, Teams**), built with strict backend tenant isolation, role-based access control (RBAC), and three separated portals:

1. **Authentication Portal** (`/auth/*`): Workspace branding lookup, login, organization registration, member self-registration, admin invitation onboarding, email verification, password recovery, and TOTP MFA.
2. **Organization Administrator Portal** (`/admin/*`): Live DB-backed analytics dashboard, user directory with CSV/Excel bulk import & export, manual/verified attendance overrides with mandatory audit reasons, rotating HMAC-SHA256 QR sessions, geofence configuration, leave & correction approvals, holiday calendar, 9 report types with PDF/CSV/Excel exports, RBAC permission matrix, and immutable audit logs.
3. **User Portal** (`/portal/*`): Role- & org-type-adaptive dashboard for Students, Teachers, Employees, Staff, and Scoped Managers with Manual / QR / GPS check-in & check-out, attendance calendar, leave applications, correction requests, academic subject/class tracking, and TOTP MFA security settings.

## Tech Stack

- **Frontend:** React 19, TypeScript, Vite, Tailwind CSS v4, React Hook Form, Zod, Recharts, Lucide Icons
- **Backend:** Node.js 22, Express, TypeScript, Prisma ORM, Zod, Helmet, Rate Limiting, PDFKit, ExcelJS, csv-parse, Nodemailer
- **Database & Cache:** PostgreSQL 16 (plus zero-setup embedded PostgreSQL via PGlite for local dev/testing), Redis 7 (with automatic in-memory fallback)
- **Testing & Load Testing:** Vitest, Supertest, Testing Library, Playwright E2E, k6 load-test suite

## Quick Start (Local Development)

```bash
cp .env.example .env
npm install
npm --prefix backend install
npm --prefix frontend install
npm run db:generate
npm run dev
```

Open `http://localhost:5173/auth/login`.

### Seeded Demo Accounts (Password: `Password@123`)

- **Company (`vertex`):** `owner@vertex.io` (Owner), `hr@vertex.io` (HR Manager), `manager@vertex.io` (Dept Manager), `employee@vertex.io` (Employee)
- **School (`oakridge`):** `principal@oakridge.edu` (Principal), `teacher@oakridge.edu` (Teacher), `student@oakridge.edu` (Student)

## Docker Deployment (PostgreSQL 16 + Redis 7)

Replace the `dev-only-...` placeholder secrets in `.env` with strong random strings, then run:

```bash
docker compose up -d --build
```

## Testing & Documentation

- Run backend tests: `npm run test:backend`
- Run frontend unit tests: `npm run test:frontend`
- [REST API Documentation](docs/API.md)
- [Architecture, Database & DSA Decisions](docs/ARCHITECTURE_AND_DSA.md)
- [Deployment & Administrator Guide](docs/DEPLOYMENT_AND_USER_GUIDE.md)
- [Testing, Security & Bug-Fixing Report](docs/TESTING_AND_SECURITY_REPORT.md)
