import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { api, setWorkspaceId } from '../lib/api.js';
import { useAuth } from './AuthContext.jsx';

const WorkspaceContext = createContext(null);

export function WorkspaceProvider({ children }) {
  const { user } = useAuth();
  const [workspaces, setWorkspaces] = useState([]);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const list = await api('/workspaces');
      setWorkspaces(list.workspaces);

      let current;
      try {
        current = await api('/workspace');
      } catch {
        if (!list.workspaces.length) throw new Error('You do not belong to any workspace yet');
        setWorkspaceId(list.workspaces[0].id);
        current = await api('/workspace');
      }

      setData(current);
      if (current.workspace?.id) setWorkspaceId(current.workspace.id);
      setError('');
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (user?.id) refresh();
  }, [refresh, user?.id]);

  const select = useCallback(
    async (id) => {
      setWorkspaceId(id);
      await refresh();
    },
    [refresh],
  );

  async function createWorkspace(name) {
    const result = await api('/workspaces', { method: 'POST', body: { name } });
    await select(result.workspace.id);
    return result.workspace;
  }

  const value = {
    workspace: data?.workspace || null,
    workspaces,
    unreadCount: data?.unread_count || 0,
    loading,
    error,
    refresh,
    select,
    createWorkspace,
    can: (...roles) => Boolean(data?.workspace && roles.includes(data.workspace.role)),
  };

  return <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>;
}

export function useWorkspace() {
  const context = useContext(WorkspaceContext);
  if (!context) throw new Error('useWorkspace must be used inside WorkspaceProvider');
  return context;
}
