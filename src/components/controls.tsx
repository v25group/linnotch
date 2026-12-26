// Small controls the tabs share.
import { useEffect, useState } from "react";
import { Icon, type IconName } from "./icons";
import { useTip } from "./tooltip";

/** A small round button with a tooltip, next to a search box or in a row. */
export function Round({ icon, label, onClick, className = "bg-white/8 text-white/70 hover:bg-white/14 hover:text-white size-8", size = 14 }: {
  icon: IconName; label: string; onClick: () => void; className?: string; size?: number;
}) {
  return (
    <button onClick={onClick} aria-label={label} {...useTip(label)}
      className={`grid shrink-0 place-items-center rounded-full transition-[color,opacity,background-color] active:scale-[0.94] ${className}`}>
      <Icon name={icon} size={size} />
    </button>
  );
}

export function SearchBox({ value, onChange, placeholder, onEnter }: { value: string; onChange: (v: string) => void; placeholder: string; onEnter?: () => void }) {
  return (
    <label className="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-full bg-white/8 px-3 text-white/45 focus-within:bg-white/12">
      <Icon name="search" size={14} />
      <input value={value} onChange={(e) => onChange(e.target.value)} onKeyDown={(e) => e.key === "Enter" && onEnter?.()} placeholder={placeholder}
        className="min-w-0 flex-1 bg-transparent text-[12.5px] text-white outline-none placeholder:text-white/35" />
      {value && (
        <button onClick={() => onChange("")} aria-label="Clear search" className="grid text-white/45 hover:text-white">
          <Icon name="close" size={13} />
        </button>
      )}
    </label>
  );
}

/** A round button that asks once more before doing something that can't be undone. The question goes
    away by itself. */
export function Sure({ label, question, onClick }: { label: string; question: string; onClick: () => void }) {
  const [asking, setAsking] = useState(false);
  useEffect(() => {
    if (!asking) return;
    const id = setTimeout(() => setAsking(false), 3000);
    return () => clearTimeout(id);
  }, [asking]);
  return asking ? (
    <button onClick={() => (setAsking(false), onClick())} className="h-8 shrink-0 rounded-full bg-[#ff453a]/20 px-3 text-[12px] font-medium text-[#ff8a80] hover:bg-[#ff453a]/30">{question}</button>
  ) : <Round icon="trash" label={label} onClick={() => setAsking(true)} />;
}
