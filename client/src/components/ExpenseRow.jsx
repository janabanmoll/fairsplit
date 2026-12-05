import { ReceiptText, Trash2 } from 'lucide-react';
import { categoryMeta, dateLabel, money } from '../lib/format.js';

export default function ExpenseRow({ expense, onDelete, onReceipt, showGroup = false, currency: groupCurrency }) {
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
      </div>
      <span className="chip chip--soft">{expense.splits?.length || 0} way split</span>
      <strong className="expense-row__amount">{money(expense.amount, { currency })}</strong>
      {onReceipt && (
        <button type="button" className="icon-button" onClick={() => onReceipt(expense)} title="View or add receipt" aria-label={`View or add receipt for ${expense.title}`}>
          <ReceiptText size={16} />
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
