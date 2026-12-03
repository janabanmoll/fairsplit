import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { LoaderCircle } from 'lucide-react';
import { useAuth } from '../context/AuthContext.jsx';

export default function ProtectedRoute() {
  const { user, loading } = useAuth();
  const location = useLocation();

  if (loading) {
    return (
      <div className="full-loader">
        <LoaderCircle className="spin" size={28} />
        <span>Loading your workspace…</span>
      </div>
    );
  }

  if (!user) return <Navigate to="/login" replace state={{ from: location }} />;
  return <Outlet />;
}

export function PublicOnly({ children }) {
  const { user, loading } = useAuth();
  if (loading) return <div className="full-loader"><LoaderCircle className="spin" size={28} /></div>;
  if (user) return <Navigate to="/" replace />;
  return children;
}
