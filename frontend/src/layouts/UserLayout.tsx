import React, { useState } from 'react';
import { NavLink, useNavigate } from 'react-router-dom';
import {
  Home,
  CalendarDays,
  FileCheck,
  GraduationCap,
  Users,
  UserCircle,
  LogOut,
  Shield,
  Menu,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';

export function UserLayout({ children }: { children: React.ReactNode }) {
  const { user, organization, logout } = useAuth();
  const navigate = useNavigate();
  const [mobileOpen, setMobileOpen] = useState(false);

  const isAcademicOrg =
    organization?.type === 'SCHOOL' ||
    organization?.type === 'COLLEGE' ||
    organization?.type === 'UNIVERSITY';
  const isStudent = user?.roles.includes('STUDENT');
  const isTeacher = user?.roles.includes('TEACHER');
  const isManager =
    user?.roles.includes('DEPT_MANAGER') ||
    user?.roles.includes('TEACHER') ||
    user?.roles.includes('HR_MANAGER');

  const navItems = [
    { to: '/portal/dashboard', label: 'My Dashboard', icon: Home, show: true },
    { to: '/portal/history', label: 'Attendance History', icon: CalendarDays, show: true },
    { to: '/portal/requests', label: 'Leaves & Corrections', icon: FileCheck, show: true },
    {
      to: '/portal/academics',
      label: isTeacher ? 'My Classes' : 'Academics',
      icon: GraduationCap,
      show: Boolean(isAcademicOrg && (isStudent || isTeacher)),
    },
    { to: '/portal/team', label: 'Team Attendance', icon: Users, show: Boolean(isManager) },
    { to: '/portal/profile', label: 'Profile & Security', icon: UserCircle, show: true },
  ].filter((item) => item.show);

  const handleLogout = async () => {
    await logout();
    navigate('/auth/login');
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      <header className="sticky top-0 z-20 border-b border-slate-200 bg-white">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between px-4 sm:px-6">
          <div className="flex items-center gap-6">
            <NavLink to="/portal/dashboard" className="flex items-center gap-2">
              <div className="flex h-7 w-7 items-center justify-center rounded-md bg-teal-700 text-xs font-bold text-white">
                AP
              </div>
              <div className="leading-tight">
                <span className="text-sm font-semibold text-slate-900">{organization?.name}</span>
                <span className="ml-2 hidden sm:inline rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
                  {organization?.type}
                </span>
              </div>
            </NavLink>

            <nav className="hidden md:flex items-center gap-1" aria-label="User Portal Navigation">
              {navItems.map((item) => {
                const Icon = item.icon;
                return (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    className={({ isActive }) =>
                      `inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                        isActive
                          ? 'bg-teal-50 text-teal-800'
                          : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                      }`
                    }
                  >
                    <Icon className="h-3.5 w-3.5" />
                    {item.label}
                  </NavLink>
                );
              })}
            </nav>
          </div>

          <div className="flex items-center gap-2">
            {user?.isAdminPortalAllowed && (
              <NavLink
                to="/admin/dashboard"
                className="hidden sm:inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <Shield className="h-3.5 w-3.5 text-blue-700" />
                Admin Console
              </NavLink>
            )}
            <button
              type="button"
              onClick={handleLogout}
              className="hidden md:inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-100"
            >
              <LogOut className="h-3.5 w-3.5" />
              Sign Out
            </button>
            <button
              type="button"
              onClick={() => setMobileOpen(!mobileOpen)}
              className="md:hidden rounded-md border border-slate-200 p-1.5 text-slate-600"
              aria-label="Toggle menu"
            >
              {mobileOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
            </button>
          </div>
        </div>

        {mobileOpen && (
          <div className="border-t border-slate-200 bg-white px-4 py-3 md:hidden space-y-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              return (
                <NavLink
                  key={item.to}
                  to={item.to}
                  onClick={() => setMobileOpen(false)}
                  className={({ isActive }) =>
                    `flex items-center gap-2 rounded-md px-3 py-2 text-xs font-medium ${
                      isActive ? 'bg-teal-50 text-teal-800' : 'text-slate-700'
                    }`
                  }
                >
                  <Icon className="h-4 w-4" />
                  {item.label}
                </NavLink>
              );
            })}
            <button
              type="button"
              onClick={handleLogout}
              className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-xs font-medium text-rose-700"
            >
              <LogOut className="h-4 w-4" />
              Sign Out
            </button>
          </div>
        )}
      </header>

      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6">{children}</main>
    </div>
  );
}
