import { Copy, History, MessageCircle, Pencil, ReceiptText, Trash2 } from 'lucide-react';
import { categoryMeta, dateLabel, money } from '../lib/format.js';

export default function ExpenseRow({ expense, onEdit, onDuplicate, onDelete, onReceipt, onComments, onHistory, showGroup = false, currency: groupCurrency }) {
  const meta = categoryMeta(expense.category);
  const currency = groupCurrency || expense.currency || 'INR';
  return (
    <div className="expense-row">
      <div className="expense-row__icon" style={{ background: `${meta.color}1f`, color: meta.color }}>{meta.icon}</div>
      <div className="expense-row__main">
        <strong>{expense.title}</strong>
        <span>
          {expense.payer_name} paid · {dateLabel(expense.expense_date)}
          {showGroup && expense.group_name ? ` · ${expense.group_name}` : ''}
        </span>
        {expense.note && <em>{expense.note}</em>}
        {expense.items?.length > 0 && (
          <details className="expense-row__itemized">
            <summary>{expense.items.length} items · View breakdown</summary>
            <div className="expense-row__itemized-body">
              {expense.items.map((item) => (
                <div className="expense-row__itemized-line" key={item.id}>
                  <span>
                    <strong>{item.description}</strong>
                    <small>{item.shares.map((share) => `${share.member_name} · ${money(share.amount, { currency })}`).join(', ')}</small>
                  </span>
                  <strong>{money(item.amount, { currency })}</strong>
                </div>
              ))}
              {(expense.tax_amount > 0 || expense.tip_amount > 0) && (
                <p className="expense-row__itemized-extras">
                  {expense.tax_amount > 0 ? `Tax ${money(expense.tax_amount, { currency })}` : ''}
                  {expense.tax_amount > 0 && expense.tip_amount > 0 ? ' · ' : ''}
                  {expense.tip_amount > 0 ? `Tip ${money(expense.tip_amount, { currency })}` : ''}
                  {' · allocated by item subtotal'}
                </p>
              )}
              <div className="expense-row__itemized-shares">
                <span>Final shares</span>
                {expense.splits.map((split) => (
                  <strong key={split.member_id}>{split.member_name}: {money(split.amount, { currency })}</strong>
                ))}
              </div>
            </div>
          </details>
        )}
      </div>
      <span className="chip chip--soft">{expense.splits?.length || 0} way split</span>
      <strong className="expense-row__amount">{money(expense.amount, { currency })}</strong>
      {onDuplicate && (
        <button type="button" className="icon-button" onClick={() => onDuplicate(expense)} title="Duplicate expense" aria-label={`Duplicate expense ${expense.title}`}>
          <Copy size={16} />
        </button>
      )}
      {onEdit && (
        <button type="button" className="icon-button" onClick={() => onEdit(expense)} title="Edit expense" aria-label={`Edit expense ${expense.title}`}>
          <Pencil size={16} />
        </button>
      )}
      {onReceipt && (
        <button type="button" className="icon-button" onClick={() => onReceipt(expense)} title="View or add receipt" aria-label={`View or add receipt for ${expense.title}`}>
          <ReceiptText size={16} />
        </button>
      )}
      {onComments && (
        <button type="button" className="icon-button" onClick={() => onComments(expense)} title="View or add comments" aria-label={`View or add comments for ${expense.title}`}>
          <MessageCircle size={16} />
        </button>
      )}
      {onHistory && (
        <button type="button" className="icon-button" onClick={() => onHistory(expense)} title="View edit history" aria-label={`View edit history for ${expense.title}`}>
          <History size={16} />
        </button>
      )}
      {onDelete && (
        <button type="button" className="icon-button icon-button--danger" onClick={() => onDelete(expense)} title="Delete expense" aria-label="Delete expense">
          <Trash2 size={17} />
        </button>
      )}
    </div>
  );
}
