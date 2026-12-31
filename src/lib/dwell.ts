import { useEffect, useRef } from "react";

/** Runs `then` once the mouse has rested on something for `ms`: long enough that passing over it does nothing. */
export function useDwell(ms: number) {
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const cancel = () => clearTimeout(timer.current);
  return { cancel, start: (then: () => void) => (cancel(), (timer.current = setTimeout(then, ms))) };
}
