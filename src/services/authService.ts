/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Layanan autentikasi DATAKU (email & password) ke endpoint flat cPanel PHP:
 * - POST /auth.php?action=login
 * - POST /auth.php?action=activate
 * - GET  /auth.php?action=me
 * - POST /auth.php?action=logout
 */

import { apiClient, setAuthToken, clearLocalAuthSession, ApiError } from '../lib/apiClient';

export interface AuthUserProfile {
  id?: string;
  user_id?: string;
  mandor_id?: string;
  username?: string;
  full_name?: string;
  email?: string;
  phone?: string;
  avatar_url?: string;
  address?: string;
  company_name?: string;
  job_title?: string;
  role?: string;
  [key: string]: any;
}

export interface AuthSessionResult {
  token: string | null;
  user: AuthUserProfile | null;
  raw: any;
}

function extractToken(response: any): string | null {
  const token =
    response?.token ||
    response?.access_token ||
    response?.bearer_token ||
    response?.data?.token ||
    response?.data?.access_token ||
    null;
  return token ? String(token).trim() : null;
}

function extractUser(response: any): AuthUserProfile | null {
  const userObj =
    response?.user ||
    response?.mandor ||
    response?.profile ||
    response?.data?.user ||
    response?.data?.mandor ||
    response?.data?.profile ||
    null;
  return userObj && typeof userObj === 'object' ? (userObj as AuthUserProfile) : null;
}

export const authService = {
  /**
   * Login dengan payload { email, password },
   * simpan bearer token ke localStorage 'dataku_auth_token', lalu panggil /auth.php?action=me.
   */
  async login(emailRaw: string, passwordRaw: string): Promise<AuthSessionResult> {
    const email = emailRaw.trim().toLowerCase();
    const password = passwordRaw;

    const response = await apiClient.authLogin<any>({ email, password });

    const token = extractToken(response);
    let user = extractUser(response);

    if (!token && !user && response?.success !== true) {
      throw new ApiError(
        response?.message || response?.error || 'Email atau password salah.',
        401,
        'AUTH_FAILED',
        response
      );
    }

    if (token) {
      setAuthToken(token);
      try {
        const meRes = await apiClient.authMe<any>();
        const meUser = extractUser(meRes);
        if (meUser) {
          user = { ...(user || {}), ...meUser };
        }
      } catch (meErr: any) {
        if (meErr instanceof ApiError && meErr.status === 401) {
          clearLocalAuthSession();
          throw meErr;
        }
        console.warn('[authService] Gagal memuat /auth.php?action=me:', meErr?.message || meErr);
      }
    }

    return { token, user, raw: response };
  },

  /**
   * Aktivasi akun via POST /auth.php?action=activate dengan email & password.
   */
  async activate(params: {
    email: string;
    password: string;
    fullName?: string;
    activationCode?: string;
  }): Promise<AuthSessionResult> {
    const email = params.email.trim().toLowerCase();
    const password = params.password;

    const response = await apiClient.authActivate<any>({
      email,
      password,
      full_name: params.fullName?.trim() || undefined,
      activation_code: params.activationCode?.trim() || undefined
    });

    const token = extractToken(response);
    let user = extractUser(response);

    if (!token && !user && response?.success !== true) {
      throw new ApiError(
        response?.message || response?.error || 'Kode aktivasi atau kredensial tidak valid.',
        422,
        'ACTIVATE_FAILED',
        response
      );
    }

    if (token) {
      setAuthToken(token);
      try {
        const meRes = await apiClient.authMe<any>();
        const meUser = extractUser(meRes);
        if (meUser) {
          user = { ...(user || {}), ...meUser };
        }
      } catch (meErr: any) {
        if (meErr instanceof ApiError && meErr.status === 401) {
          clearLocalAuthSession();
          throw meErr;
        }
      }
    }

    return { token, user, raw: response };
  },

  async me(): Promise<AuthUserProfile | null> {
    const res = await apiClient.authMe<any>();
    return extractUser(res);
  },

  async logout(): Promise<void> {
    try {
      await apiClient.authLogout();
    } finally {
      clearLocalAuthSession();
    }
  }
};
