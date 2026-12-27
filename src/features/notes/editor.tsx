// The text of a note. Checklist lines get real boxes: the text area's own letters are invisible, and
// the same text, laid out the same way, is drawn over it with a box in place of each "[ ]". So typing,
// selecting and undo are the text area's own.
import { useImperativeHandle, useMemo, useRef } from "react";
import { Icon } from "../../components/icons";
import { allDone, item, onEnter, tick, toggleList, type Edit } from "./checklist";

/** Longer notes, and files that aren't notes, are plain text: drawing them twice would be slow. */
const DRAWN_MAX = 20_000;
export type EditorHandle = { focus: () => void; toggleList: () => void };

export function Editor({ ref, text, plain, disabled, background, onChange, onDone }: {
  ref: React.Ref<EditorHandle>; text: string; plain: boolean; disabled: boolean; background?: string; onChange: (text: string) => void;
  /** The last box of a checklist was just ticked. */
  onDone: () => void;
}) {
  const area = useRef<HTMLTextAreaElement>(null);
  const drawn = !plain && text.length <= DRAWN_MAX;

  /** Changes the text the way typing would, so Ctrl+Z takes it back. */
  const apply = (e: Edit | null, keepCaret = false) => {
    const el = area.current;
    if (!e || !el) return;
    const [from, to] = [el.selectionStart, el.selectionEnd];
    el.focus({ preventScroll: true });
    el.setSelectionRange(e.start, e.end);
    if (e.insert) document.execCommand("insertText", false, e.insert);
    else if (e.end > e.start) document.execCommand("delete");
    if (keepCaret) el.setSelectionRange(from, to);
  };
  useImperativeHandle(ref, () => ({
    focus: () => {
      const el = area.current;
      // At the end, to add to it, but showing the note from the top.
      el?.focus({ preventScroll: true });
      el?.setSelectionRange(el.value.length, el.value.length);
    },
    toggleList: () => {
      const el = area.current;
      if (el) apply(toggleList(el.value, el.selectionStart, el.selectionEnd));
    },
  }));

  const lines = useMemo(() => {
    if (!drawn) return [];
    let start = 0;
    return text.split("\n").map((line) => {
      const at = start;
      start += line.length + 1;
      return { line, at, item: item(line) };
    });
  }, [text, drawn]);

  const shape = "px-3 py-2.5 leading-relaxed whitespace-pre-wrap wrap-break-word";
  const input = (
    <textarea ref={area} value={text} disabled={disabled} spellCheck={false} aria-label="Note" placeholder="Type anything: a phone number, a to-do, a snippet…"
      onChange={(e) => onChange(e.target.value)}
      onKeyDown={(e) => {
        if (e.key !== "Enter" || e.shiftKey || e.ctrlKey || e.nativeEvent.isComposing || plain) return;
        const el = e.currentTarget;
        const next = el.selectionStart === el.selectionEnd ? onEnter(el.value, el.selectionStart) : null;
        if (!next) return;
        e.preventDefault();
        apply(next);
      }}
      className={`resize-none bg-transparent caret-white outline-none placeholder:text-white/30 selection:bg-[#2f7df6]/50 ${shape} ${plain ? "font-mono text-[12px]" : "text-[13px]"} ${drawn ? "absolute inset-0 size-full overflow-hidden text-transparent selection:text-transparent" : "no-scrollbar size-full overflow-y-auto text-white/90"}`} />
  );
  return (
    <div className="no-scrollbar h-52 overflow-y-auto rounded-2xl bg-white/6 transition-colors" style={{ background }} onWheel={(e) => e.stopPropagation()}>
      {!drawn ? input : (
        <div className="relative min-h-full">
          {input}
          {/* Same text, same shape. The last letter keeps an empty last line tall. */}
          <div className={`pointer-events-none relative text-[13px] text-white/90 ${shape}`}>
            {lines.map(({ line, at, item: it }, i) => (
              <span key={i}>
                {it ? (
                  <>
                    <span className="relative text-transparent" aria-hidden={false}>
                      {it.marker}
                      <button role="checkbox" aria-checked={it.done} aria-label={it.text || "Empty item"} tabIndex={-1}
                        onPointerDown={(e) => e.preventDefault()} onMouseDown={(e) => e.preventDefault()} onClick={() => {
                          const e = tick(text, at);
                          apply(e, true);
                          if (e?.insert === "x" && allDone(text.slice(0, e.start) + e.insert + text.slice(e.end))) onDone();
                        }}
                        style={{ right: 3 }}
                        className={`pointer-events-auto absolute top-1/2 grid size-3.25 -translate-y-1/2 cursor-pointer place-items-center rounded-[4px] border transition-colors ${it.done ? "border-(--tint) bg-(--tint) text-black" : "border-white/45 bg-[#1c1c1e] hover:border-white"}`}>
                        {it.done && <Icon name="check" size={10} />}
                      </button>
                    </span>
                    <span className={it.done ? "text-white/40 line-through" : undefined}>{it.text}</span>
                  </>
                ) : line}
                {i < lines.length - 1 ? "\n" : "\u200b"}
              </span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
