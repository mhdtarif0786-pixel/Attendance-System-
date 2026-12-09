import React from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import { LoginPage } from './pages/auth/LoginPage';
import { RegisterUserPage } from './pages/auth/RegisterUserPage';
import { RegisterOrgPage } from './pages/auth/RegisterOrgPage';
import { ForgotPasswordPage, ResetPasswordPage } from './pages/auth/RecoveryPages';
import { AcceptInvitePage } from './pages/auth/AcceptInvitePage';
import { AdminDashboardPage } from './pages/admin/AdminDashboardPage';
import { AdminUsersPage } from './pages/admin/AdminUsersPage';
import { AdminAttendancePage } from './pages/admin/AdminAttendancePage';
import { AdminApprovalsPage } from './pages/admin/AdminApprovalsPage';
import { AdminReportsPage } from './pages/admin/AdminReportsPage';
import { AdminOrganizationPage } from './pages/admin/AdminOrganizationPage';
import { AdminInvitationsPage } from './pages/admin/AdminInvitationsPage';
import { AdminAuditLogsPage } from './pages/admin/AdminAuditLogsPage';
import { UserDashboardPage } from './pages/portal/UserDashboardPage';
import { UserHistoryPage } from './pages/portal/UserHistoryPage';
import { UserRequestsPage } from './pages/portal/UserRequestsPage';
import { UserAcademicsPage } from './pages/portal/UserAcademicsPage';
import { UserTeamPage } from './pages/portal/UserTeamPage';
import { UserProfilePage } from './pages/portal/UserProfilePage';

function FullScreenSpinner() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 text-xs text-slate-500">
      Loading workspace...
    </div>
  );
}

function RequireAuth({ children }: { children: React.ReactNode }) {
  const { loading, user, mfaRequired } = useAuth();
  if (loading) return <FullScreenSpinner />;
  if (!user || mfaRequired) return <Navigate to="/auth/login" replace />;
  return <>{children}</>;
}

function RequireAdmin({ children }: { children: React.ReactNode }) {
  const { loading, user, mfaRequired } = useAuth();
  if (loading) return <FullScreenSpinner />;
  if (!user || mfaRequired) return <Navigate to="/auth/login" replace />;
  if (!user.isAdminPortalAllowed) return <Navigate to="/portal/dashboard" replace />;
  return <>{children}</>;
}

function RootRedirect() {
  const { loading, user, mfaRequired } = useAuth();
  if (loading) return <FullScreenSpinner />;
  if (!user || mfaRequired) return <Navigate to="/auth/login" replace />;
  return <Navigate to={user.isAdminPortalAllowed ? '/admin/dashboard' : '/portal/dashboard'} replace />;
}

export function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/" element={<RootRedirect />} />

          {/* Portal 1: Authentication Portal */}
          <Route path="/auth/login" element={<LoginPage />} />
          <Route path="/auth/register" element={<RegisterUserPage />} />
          <Route path="/auth/register-org" element={<RegisterOrgPage />} />
          <Route path="/auth/forgot-password" element={<ForgotPasswordPage />} />
          <Route path="/auth/reset-password" element={<ResetPasswordPage />} />
          <Route path="/auth/invite/:token" element={<AcceptInvitePage />} />

          {/* Portal 2: Organization Administrator Portal */}
          <Route
            path="/admin/dashboard"
            element={
              <RequireAdmin>
                <AdminDashboardPage />
              </RequireAdmin>
            }
          />
          <Route
            path="/admin/users"
            element={
              <RequireAdmin>
                <AdminUsersPage />
              </RequireAdmin>
            }
          />
          <Route
            path="/admin/attendance"
            element={
              <RequireAdmin>
                <AdminAttendancePage />
              </RequireAdmin>
            }
          />
          <Route
            path="/admin/approvals"
            element={
              <RequireAdmin>
                <AdminApprovalsPage />
              </RequireAdmin>
            }
          />
          <Route
            path="/admin/reports"
            element={
              <RequireAdmin>
                <AdminReportsPage />
              </RequireAdmin>
            }
          />
          <Route
            path="/admin/organization"
            element={
              <RequireAdmin>
                <AdminOrganizationPage />
              </RequireAdmin>
            }
          />
          <Route
            path="/admin/invitations"
            element={
              <RequireAdmin>
                <AdminInvitationsPage />
              </RequireAdmin>
            }
          />
          <Route
            path="/admin/audit-logs"
            element={
              <RequireAdmin>
                <AdminAuditLogsPage />
              </RequireAdmin>
            }
          />

          {/* Portal 3: User Portal (Students, Teachers, Employees, Staff) */}
          <Route
            path="/portal/dashboard"
            element={
              <RequireAuth>
                <UserDashboardPage />
              </RequireAuth>
            }
          />
          <Route
            path="/portal/history"
            element={
              <RequireAuth>
                <UserHistoryPage />
              </RequireAuth>
            }
          />
          <Route
            path="/portal/requests"
            element={
              <RequireAuth>
                <UserRequestsPage />
              </RequireAuth>
            }
          />
          <Route
            path="/portal/academics"
            element={
              <RequireAuth>
                <UserAcademicsPage />
              </RequireAuth>
            }
          />
          <Route
            path="/portal/team"
            element={
              <RequireAuth>
                <UserTeamPage />
              </RequireAuth>
            }
          />
          <Route
            path="/portal/profile"
            element={
              <RequireAuth>
                <UserProfilePage />
              </RequireAuth>
            }
          />

          <Route path="*" element={<RootRedirect />} />
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  );
}

export default App;
