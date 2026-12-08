import { BrowserRouter, HashRouter, Link, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider } from './context/AuthContext.jsx';
import { ToastProvider } from './context/ToastContext.jsx';
import { WorkspaceProvider } from './context/WorkspaceContext.jsx';
import ProtectedRoute, { PublicOnly } from './components/ProtectedRoute.jsx';
import Layout from './components/Layout.jsx';
import Auth from './pages/Auth.jsx';
import Dashboard from './pages/Dashboard.jsx';
import Groups from './pages/Groups.jsx';
import GroupDetail from './pages/GroupDetail.jsx';
import Settings from './pages/Settings.jsx';
import Analytics from './pages/Analytics.jsx';
import AccountAction from './pages/AccountAction.jsx';
import { isNativeApp } from './lib/runtime.js';
import NativeUpdateCheck from './components/NativeUpdateCheck.jsx';

function NotFound() {
  return (
    <div className="full-loader">
      <span style={{ fontSize: 44 }}>🧭</span>
      <h2>Page not found</h2>
      <p>This page doesn't exist.</p>
      <Link className="button button--primary" to="/">Back to overview</Link>
    </div>
  );
}

export default function App() {
  const Router = isNativeApp() ? HashRouter : BrowserRouter;

  return (
    <Router>
      <AuthProvider>
        <ToastProvider>
          <NativeUpdateCheck />
          <Routes>
            <Route path="/login" element={<PublicOnly><Auth key="login" mode="login" /></PublicOnly>} />
            <Route path="/register" element={<PublicOnly><Auth key="register" mode="register" /></PublicOnly>} />
            <Route path="/verify-email" element={<AccountAction mode="verify" />} />
            <Route path="/forgot-password" element={<AccountAction mode="forgot" />} />
            <Route path="/resend-verification" element={<AccountAction mode="resend" />} />
            <Route path="/reset-password" element={<AccountAction mode="reset" />} />
            <Route path="/downloads" element={<Navigate to="/" replace />} />
            <Route element={<ProtectedRoute />}>
              <Route element={<WorkspaceProvider><Layout /></WorkspaceProvider>}>
                <Route index element={<Dashboard />} />
                <Route path="groups" element={<Groups />} />
                <Route path="groups/:id" element={<GroupDetail />} />
                <Route path="groups/:id/analytics" element={<Analytics />} />
                <Route path="settings" element={<Settings />} />
              </Route>
            </Route>
            <Route path="*" element={<NotFound />} />
          </Routes>
        </ToastProvider>
      </AuthProvider>
    </Router>
  );
}
