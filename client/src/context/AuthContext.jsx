import { createContext, useContext, useEffect, useState } from 'react';
import { api, getToken, setToken, setWorkspaceId } from '../lib/api.js';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(Boolean(getToken()));

  useEffect(() => {
    if (!getToken()) {
      setLoading(false);
      return;
    }
    api('/auth/me')
      .then((data) => setUser(data.user))
      .catch(() => setUser(null))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    const signOut = () => setUser(null);
    window.addEventListener('fairsplit:unauthorized', signOut);
    return () => window.removeEventListener('fairsplit:unauthorized', signOut);
  }, []);

  async function login(email, password, totp) {
    const data = await api('/auth/login', {
      method: 'POST',
      body: { email, password, ...(totp ? { totp } : {}) },
    });
    setWorkspaceId(null);
    setToken(data.token);
    setUser(data.user);
    return data.user;
  }

  async function register(name, email, password) {
    const data = await api('/auth/register', { method: 'POST', body: { name, email, password } });
    if (data.token && data.user) {
      setWorkspaceId(null);
      setToken(data.token);
      setUser(data.user);
    }
    return data;
  }

  async function loginWithGoogle(credential, totp) {
    const data = await api('/auth/google', {
      method: 'POST',
      body: { credential, ...(totp ? { totp } : {}) },
    });
    setWorkspaceId(null);
    setToken(data.token);
    setUser(data.user);
    return data.user;
  }

  function logout() {
    setWorkspaceId(null);
    setToken(null);
    setUser(null);
  }

  return <AuthContext.Provider value={{ user, loading, login, loginWithGoogle, register, logout }}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used inside AuthProvider');
  return context;
}
