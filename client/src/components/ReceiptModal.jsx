import { useEffect, useState } from 'react';
import { Camera, Trash2 } from 'lucide-react';
import Modal from './Modal.jsx';
import { api } from '../lib/api.js';
import { compressReceiptImage } from '../lib/receiptImage.js';
import { useToast } from '../context/ToastContext.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { useWorkspace } from '../context/WorkspaceContext.jsx';

export default function ReceiptModal({ expense, group, readOnly = false, onClose, onUpdated }) {
  const toast = useToast();
  const { user } = useAuth();
  const { can } = useWorkspace();
  const [receipt, setReceipt] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const canEdit = !readOnly && !can('viewer')
    && (expense.created_by === user?.id || group.owner_id === user?.id || can('owner', 'admin'));

  useEffect(() => {
    let active = true;
    api(`/expenses/${expense.id}/receipt`)
      .then((result) => {
        if (active) setReceipt(result.receipt);
      })
      .catch((requestError) => {
        if (active) setError(requestError.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [expense.id]);

  async function upload(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setBusy(true);
    setError('');
    try {
      const imageBase64 = await compressReceiptImage(file);
      await api(`/expenses/${expense.id}/receipt`, { method: 'PUT', body: { image_base64: imageBase64 } });
      const result = await api(`/expenses/${expense.id}/receipt`);
      setReceipt(result.receipt);
      toast('Receipt attached');
      onUpdated();
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    setBusy(true);
    setError('');
    try {
      await api(`/expenses/${expense.id}/receipt`, { method: 'DELETE' });
      setReceipt(null);
      toast('Receipt removed');
      onUpdated();
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title={`Receipt · ${expense.title}`} subtitle="One compressed JPEG, up to 900 KB per expense, is stored with a 20 MB limit per group." onClose={onClose} width={600}>
      <div className="receipt-viewer">
        {loading ? <p className="muted">Loading receipt…</p> : receipt ? (
          <img src={`data:image/jpeg;base64,${receipt.image_base64}`} alt={`Receipt for ${expense.title}`} />
        ) : (
          <div className="empty-state empty-state--small"><Camera size={24} /><p>No receipt attached yet.</p></div>
        )}
      </div>
      {error && <div className="form-error">{error}</div>}
      {canEdit && (
        <div className="form-actions">
          {receipt && (
            <button type="button" className="button button--ghost" onClick={remove} disabled={busy}>
              <Trash2 size={16} /> Remove
            </button>
          )}
          <label className="button button--primary">
            <Camera size={16} /> {busy ? 'Saving…' : receipt ? 'Replace image' : 'Attach image'}
            <input type="file" accept="image/*" capture="environment" onChange={upload} disabled={busy} hidden />
          </label>
        </div>
      )}
    </Modal>
  );
}
