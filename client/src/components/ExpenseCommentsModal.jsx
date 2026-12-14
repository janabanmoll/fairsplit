import { useCallback, useEffect, useState } from 'react';
import { MessageCircle, Send } from 'lucide-react';
import Modal from './Modal.jsx';
import { api } from '../lib/api.js';
import { useWorkspace } from '../context/WorkspaceContext.jsx';
import useAutoRefresh from '../hooks/useAutoRefresh.js';

function commentDate(value) {
  return new Date(`${value.replace(' ', 'T')}Z`).toLocaleString();
}

export default function ExpenseCommentsModal({ expense, onClose }) {
  const { can } = useWorkspace();
  const [comments, setComments] = useState([]);
  const [body, setBody] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const canComment = !can('viewer');

  const load = useCallback(async () => {
    try {
      const result = await api(`/expenses/${expense.id}/comments`);
      setComments(result.comments);
      setError('');
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setLoading(false);
    }
  }, [expense.id]);

  useEffect(() => {
    load();
  }, [load]);
  useAutoRefresh(load);

  async function submit(event) {
    event.preventDefault();
    const text = body.trim();
    if (!text || busy) return;

    setBusy(true);
    setError('');
    try {
      const result = await api(`/expenses/${expense.id}/comments`, {
        method: 'POST',
        body: { body: text },
      });
      setComments((current) => [...current, result.comment]);
      setBody('');
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      title={`Comments · ${expense.title}`}
      subtitle="Discuss this expense with the group. Comments are visible to group members."
      onClose={onClose}
      width={600}
    >
      <div className="expense-comments">
        <div className="expense-comments__list" aria-live="polite">
          {loading && comments.length === 0 ? <p className="muted">Loading comments…</p> : comments.length ? (
            comments.map((comment) => (
              <article className="expense-comments__comment" key={comment.id}>
                <header>
                  <strong>{comment.author_name}</strong>
                  <time dateTime={`${comment.created_at.replace(' ', 'T')}Z`}>{commentDate(comment.created_at)}</time>
                </header>
                <p>{comment.body}</p>
              </article>
            ))
          ) : (
            <div className="empty-state empty-state--small">
              <MessageCircle size={24} />
              <p>No comments yet. Start the conversation.</p>
            </div>
          )}
        </div>
        {error && <div className="form-error">{error}</div>}
        {canComment ? (
          <form className="expense-comments__form" onSubmit={submit}>
            <label className="field">
              <span>Add a comment</span>
              <textarea
                value={body}
                onChange={(event) => setBody(event.target.value)}
                maxLength={1000}
                rows={3}
                placeholder="Ask a question or share a detail…"
                disabled={busy}
              />
            </label>
            <div className="expense-comments__actions">
              <span className="muted">{body.length}/1000</span>
              <button type="submit" className="button button--primary" disabled={busy || !body.trim()}>
                <Send size={16} /> {busy ? 'Sending…' : 'Comment'}
              </button>
            </div>
          </form>
        ) : (
          <p className="hint">Workspace viewers can read comments but cannot post.</p>
        )}
      </div>
    </Modal>
  );
}
