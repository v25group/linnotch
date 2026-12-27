// Do Not Disturb: linnotch's own. It silences the island's notification pop-ups; they still collect
// in the Notifications tab. Windows' own switch can't be flipped by another program: its
// FocusSessionManager crashes in a desktop app, and the registry value only counts after a sign-out.
import { useCallback, useState } from "react";
import { load, save } from "../../lib/storage";

const DND_KEY = "island.dnd";

export function useDnd() {
  const [dnd, setDnd] = useState(() => load(DND_KEY) === "1");
  const set = useCallback((on: boolean) => (save(DND_KEY, on ? "1" : "0"), setDnd(on)), []);
  const toggle = useCallback(() => {
    setDnd((on) => {
      save(DND_KEY, on ? "0" : "1");
      return !on;
    });
  }, []);
  return { dnd, set, toggle };
}
