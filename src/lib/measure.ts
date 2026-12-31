import { useCallback, useState } from "react";

/** Height (or width) of the element the returned ref is attached to, kept up to date. */
export function useMeasured(side: "offsetHeight" | "offsetWidth" = "offsetHeight"): [(el: HTMLElement | null) => void, number] {
  const [value, setValue] = useState(0);
  const ref = useCallback((el: HTMLElement | null) => {
    if (!el) return;
    // An element leaving the DOM reports 0; ignore it so the outgoing view can't shrink the pill.
    const update = () => el[side] > 0 && setValue(el[side]);
    const observer = new ResizeObserver(update);
    observer.observe(el);
    update();
    return () => observer.disconnect();
  }, [side]);
  return [ref, value];
}
