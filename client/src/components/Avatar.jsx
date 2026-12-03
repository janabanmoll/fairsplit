import { avatarColor, initials } from '../lib/format.js';

export default function Avatar({ name = '', size = 'md', title }) {
  return (
    <span
      className={`avatar avatar--${size}`}
      style={{ backgroundColor: avatarColor(name) }}
      title={title || name}
      aria-label={name}
    >
      {initials(name)}
    </span>
  );
}

export function AvatarStack({ members = [], max = 4 }) {
  const shown = members.slice(0, max);
  const extra = members.length - shown.length;
  return (
    <div className="avatar-stack">
      {shown.map((member) => (
        <Avatar key={member.id} name={member.name} size="sm" />
      ))}
      {extra > 0 && <span className="avatar avatar--sm avatar--extra">+{extra}</span>}
    </div>
  );
}
