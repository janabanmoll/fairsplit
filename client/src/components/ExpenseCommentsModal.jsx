import { useCallback, useEffect, useState } from 'react';
import { AtSign, MessageCircle, Send } from 'lucide-react';
import Modal from './Modal.jsx';
import { api } from '../lib/api.js';
import { useWorkspace } from '../context/WorkspaceContext.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import useAutoRefresh from '../hooks/useAutoRefresh.js';

function commentDate(value) {
  return new Date(`${value.replace(' ', 'T')}Z`).toLocaleString();
}

export default function ExpenseCommentsModal({ expense, members, readOnly = false, onClose }) {
  const { can } = useWorkspace();
  const { user } = useAuth();
  const [comments, setComments] = useState([]);
  const [body, setBody] = useState('');
  const [mentionIds, setMentionIds] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const canComment = !readOnly && !can('viewer');
  const mentionableMembers = members.filter((member) => member.user_id && member.user_id !== user?.id);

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
        body: { body: text, mentions: mentionIds },
      });
      setComments((current) => [...current, result.comment]);
      setBody('');
      setMentionIds([]);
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
                {comment.mentions?.length > 0 && (
                  <div className="expense-comments__mentions">
                    {comment.mentions.map((mention) => <span key={`${comment.id}-${mention.user_id || mention.name}`}>@{mention.name}</span>)}
                  </div>
                )}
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
            {mentionableMembers.length > 0 && (
              <details className="expense-comments__mention-picker">
                <summary><AtSign size={15} /> Mention members {mentionIds.length > 0 && `· ${mentionIds.length} selected`}</summary>
                <div>
                  {mentionableMembers.map((member) => (
                    <label key={member.user_id}>
                      <input
                        type="checkbox"
                        checked={mentionIds.includes(member.user_id)}
                        onChange={(event) => setMentionIds((current) => (
                          event.target.checked
                            ? [...current, member.user_id]
                            : current.filter((id) => id !== member.user_id)
                        ))}
                        disabled={busy || (!mentionIds.includes(member.user_id) && mentionIds.length >= 20)}
                      />
                      <span>@{member.name}</span>
                    </label>
                  ))}
                </div>
              </details>
            )}
            {mentionIds.length > 0 && (
              <div className="expense-comments__selected-mentions">
                {mentionableMembers.filter((member) => mentionIds.includes(member.user_id)).map((member) => (
                  <span key={member.user_id}>@{member.name}</span>
                ))}
              </div>
            )}
            <div className="expense-comments__actions">
              <span className="muted">{body.length}/1000</span>
              <button type="submit" className="button button--primary" disabled={busy || !body.trim()}>
                <Send size={16} /> {busy ? 'Sending…' : 'Comment'}
              </button>
            </div>
          </form>
        ) : (
          <p className="hint">{readOnly ? 'Archived groups are view-only; restore this group to comment.' : 'Workspace viewers can read comments but cannot post.'}</p>
        )}
      </div>
    </Modal>
  );
}
