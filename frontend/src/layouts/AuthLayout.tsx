import React from 'react';
import { Link } from 'react-router-dom';
import { ShieldCheck, Building2, Clock } from 'lucide-react';

export function AuthLayout({
  title,
  subtitle,
  orgBranding,
  children,
}: {
  title: string;
  subtitle: string;
  orgBranding?: { name: string; type: string; logoUrl?: string | null } | null;
  children: React.ReactNode;
}) {
  return (
    <div className="min-h-screen bg-slate-50 flex flex-col lg:flex-row">
      {/* Left Brand / Trust Column */}
      <aside className="lg:w-[420px] xl:w-[460px] bg-slate-900 text-slate-100 p-8 lg:p-10 flex flex-col justify-between shrink-0 border-b lg:border-b-0 lg:border-r border-slate-800">
        <div>
          <Link to="/" className="inline-flex items-center gap-2.5 text-white">
            <div className="h-8 w-8 rounded-md bg-blue-600 flex items-center justify-center font-bold text-sm tracking-tight">
              AP
            </div>
            <span className="text-lg font-semibold tracking-tight">AttendPulse</span>
          </Link>

          <div className="mt-12 space-y-4">
            {orgBranding ? (
              <div className="rounded-md border border-slate-700 bg-slate-800/70 p-4">
                <p className="text-xs uppercase tracking-wider text-slate-400">Signing into</p>
                <p className="mt-1 text-base font-semibold text-white">{orgBranding.name}</p>
                <span className="mt-1.5 inline-block rounded bg-slate-700 px-2 py-0.5 text-xs text-slate-200">
                  {orgBranding.type}
                </span>
              </div>
            ) : (
              <>
                <h1 className="text-2xl font-semibold tracking-tight text-white leading-snug">
                  Multi-tenant attendance operations for schools &amp; enterprises.
                </h1>
                <p className="text-sm text-slate-300 leading-relaxed">
                  Isolated tenant workspaces, role-based access control, rotating QR &amp; geofenced
                  verification, and audit-ready reporting.
                </p>
              </>
            )}
          </div>

          <dl className="mt-10 space-y-5 text-sm">
            <div className="flex items-start gap-3">
              <ShieldCheck className="h-5 w-5 text-blue-400 shrink-0 mt-0.5" />
              <div>
                <dt className="font-medium text-white">Strict Tenant Isolation</dt>
                <dd className="text-xs text-slate-400 mt-0.5">
                  Every organization operates in an isolated permission and data boundary.
                </dd>
              </div>
            </div>
            <div className="flex items-start gap-3">
              <Building2 className="h-5 w-5 text-blue-400 shrink-0 mt-0.5" />
              <div>
                <dt className="font-medium text-white">Academic &amp; Corporate Ready</dt>
                <dd className="text-xs text-slate-400 mt-0.5">
                  Classes, sections, subjects, or shifts, branches, and working-hour policies.
                </dd>
              </div>
            </div>
            <div className="flex items-start gap-3">
              <Clock className="h-5 w-5 text-blue-400 shrink-0 mt-0.5" />
              <div>
                <dt className="font-medium text-white">Verified Check-In Controls</dt>
                <dd className="text-xs text-slate-400 mt-0.5">
                  Server-validated rotating QR tokens, GPS geofencing, and immutable audit logs.
                </dd>
              </div>
            </div>
          </dl>
        </div>

        <p className="mt-8 text-xs text-slate-500">
          Authentication Portal &bull; AttendPulse Platform
        </p>
      </aside>

      {/* Right Form Surface */}
      <main className="flex-1 flex items-center justify-center p-6 sm:p-10">
        <div className="w-full max-w-md">
          <div className="mb-6">
            <h2 className="text-xl font-semibold text-slate-900">{title}</h2>
            <p className="mt-1 text-sm text-slate-500">{subtitle}</p>
          </div>
          <div className="rounded-lg border border-slate-200 bg-white p-6 shadow-xs">
            {children}
          </div>
        </div>
      </main>
    </div>
  );
}
