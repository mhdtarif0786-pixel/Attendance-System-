import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { apiRequest, setCsrfToken } from '../lib/api';

export interface AuthOrganization {
  id: string;
  name: string;
  slug: string;
  type: 'SCHOOL' | 'COLLEGE' | 'UNIVERSITY' | 'COMPANY';
  logoUrl?: string | null;
  timezone?: string;
}

export interface AuthUser {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  phone?: string | null;
  code?: string | null;
  emailVerified?: boolean;
  mfaEnabled?: boolean;
  departmentId?: string | null;
  branchId?: string | null;
  roles: string[];
  permissions: string[];
  isAdminPortalAllowed: boolean;
}

interface AuthState {
  loading: boolean;
  user: AuthUser | null;
  organization: AuthOrganization | null;
  mfaRequired: boolean;
  refreshAuth: () => Promise<void>;
  logout: () => Promise<void>;
  hasPermission: (perm: string) => boolean;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [loading, setLoading] = useState(true);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [organization, setOrganization] = useState<AuthOrganization | null>(null);
  const [mfaRequired, setMfaRequired] = useState(false);

  const refreshAuth = useCallback(async () => {
    try {
      const data = await apiRequest<{
        mfaRequired: boolean;
        csrfToken: string;
        organization: AuthOrganization;
        user: AuthUser;
      }>('/api/auth/me');
      if (data.csrfToken) setCsrfToken(data.csrfToken);
      setUser(data.user);
      setOrganization(data.organization);
      setMfaRequired(data.mfaRequired);
    } catch {
      setUser(null);
      setOrganization(null);
      setMfaRequired(false);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshAuth();
  }, [refreshAuth]);

  const logout = useCallback(async () => {
    try {
      await apiRequest('/api/auth/logout', { method: 'POST' });
    } finally {
      setUser(null);
      setOrganization(null);
      setMfaRequired(false);
      setCsrfToken('');
    }
  }, []);

  const hasPermission = useCallback(
    (perm: string) => Boolean(user?.permissions?.includes(perm)),
    [user],
  );

  return (
    <AuthContext.Provider
      value={{ loading, user, organization, mfaRequired, refreshAuth, logout, hasPermission }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
