// Kit out on the screen, seen from the island: tells Rust (src-tauri/src/pet) when Kit may go out and
// what's going on, and remembers what Kit's own right-click menu changes.
import { useEffect, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { companion, isOut, useCheering, useCompanion } from "./companion";
import type { Mood, Skin } from "./kit";

export function useKitOut(skin: Skin, mood: Mood, accent: string) {
  const { out } = useCompanion();
  const isIt = skin === "kit" && isOut({ out });
  const mode = isIt ? out.mode : "home";
  const first = useRef(true);
  useEffect(() => {
    // Only a Kit that stayed somewhere is back there when linnotch starts; otherwise it drops out of the notch.
    const at = first.current && mode === "stay" ? out.at : null;
    first.current = false;
    invoke("pet_set", { mode, at }).catch(() => {});
  }, [mode]);
  useEffect(() => {
    const off = listen<{ mode: "roam" | "stay" | "home" | "off"; at: number }>("kit-place", ({ payload: { mode, at } }) =>
      companion.out(mode === "off" ? { on: false, mode: "roam" } : { mode, at }));
    return () => void off.then((f) => f());
  }, []);
  const cheering = useCheering();
  useEffect(() => {
    if (isIt && cheering) invoke("pet_cheer").catch(() => {});
  }, [isIt, cheering]);
  const song = mood === "music" ? accent : null;
  useEffect(() => {
    if (isIt) invoke("pet_mood", { sleepy: mood === "sleep", busy: mood === "focus", song }).catch(() => {});
  }, [isIt, mood, song]);
}
