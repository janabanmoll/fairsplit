import { categoryMeta, money } from '../lib/format.js';

export default function CategoryBars({ items = [], total = 0, currency = 'INR' }) {
  if (!items.length || !total) {
    return <div className="empty-state empty-state--small">Add an expense to see your spending breakdown.</div>;
  }

  let cursor = 0;
  const segments = items.map((item) => {
    const meta = categoryMeta(item.category);
    const start = (cursor / total) * 100;
    cursor += item.amount;
    const end = (cursor / total) * 100;
    return `${meta.color} ${start.toFixed(2)}% ${end.toFixed(2)}%`;
  });

  return (
    <div className="category-layout">
      <div className="donut" style={{ background: `conic-gradient(${segments.join(', ')})` }} role="img" aria-label="Spending by category">
        <div className="donut__hole">
          <span>Total</span>
          <strong>{money(total, { compact: true, currency })}</strong>
        </div>
      </div>
      <div className="category-list">
        {items.map((item) => {
          const meta = categoryMeta(item.category);
          return (
            <div className="category-item" key={item.category}>
              <div className="category-item__top">
                <span className="category-item__name"><i style={{ background: meta.color }} /> {meta.icon} {meta.label}</span>
                <strong>{money(item.amount, { currency })}</strong>
              </div>
              <div className="progress"><div style={{ width: `${Math.min(100, Math.round((item.amount / total) * 100))}%`, background: meta.color }} /></div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
