// The volume of each app that has sound, as in Windows' volume mixer (src-tauri/src/mixer.rs).
import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { BLUE } from "../../components/dial";
import { Icon } from "../../components/icons";
import { GREY, Slider, useLevel } from "./level";

type App = { id: string; name: string; icon: string | null; percent: number; muted: boolean; playing: boolean };

export function Mixer({ onError }: { onError: (e: string) => void }) {
  const [apps, setApps] = useState<App[] | null>(null);
  // An app that starts or stops playing doesn't change places while the list is open: a slider would move away from the mouse.
  const order = useRef<string[]>([]);
  const refresh = useCallback(() => invoke<App[]>("mixer_now").then((now) => {
    order.current.push(...now.filter((a) => !order.current.includes(a.id)).map((a) => a.id));
    setApps(now.sort((a, b) => order.current.indexOf(a.id) - order.current.indexOf(b.id)));
  }, (e) => (setApps((was) => was ?? []), onError(String(e)))), [onError]);
  useEffect(() => {
    void refresh();
    const id = setInterval(refresh, 1500);
    return () => clearInterval(id);
  }, [refresh]);

  if (!apps?.length) {
    return <div role="status" className="grid h-13 place-items-center text-[11.5px] text-white/50">{apps ? "No app has played a sound yet. Start one and it shows up here." : ""}</div>;
  }
  return (
    <div className="no-scrollbar flex max-h-40 flex-col gap-1.5 overflow-y-auto" role="group" aria-label="Volume of each app">
      {apps.map((a) => <Row key={a.id} app={a} onError={onError} refresh={refresh} />)}
    </div>
  );
}

function Row({ app, onError, refresh }: { app: App; onError: (e: string) => void; refresh: () => void }) {
  const [percent, setPercent] = useLevel(app.percent, (v) => invoke("mixer_set", { id: app.id, percent: v }).then(refresh), onError);
  const { muted } = app;
  return (
    <div className="flex shrink-0 items-center gap-2 rounded-full bg-white/4 pl-2">
      <span className="grid size-5 shrink-0 place-items-center text-white/70">{app.icon ? <img src={app.icon} alt="" className="size-5 object-contain" /> : <Icon name={app.id === "system" ? "bell" : "audio"} size={15} />}</span>
      <span className={`w-26 shrink-0 truncate text-[11.5px] font-medium ${app.playing ? "" : "text-white/55"}`}>{app.name}</span>
      <div className="min-w-0 flex-1">
        <Slider label={`${app.name} volume`} icon={muted || !percent ? "volumeOff" : percent < 50 ? "volumeLow" : "volumeHigh"} value={percent} tone={muted ? GREY : BLUE} onChange={setPercent} wheel={false}
          button={{ label: `${muted ? "Unmute" : "Mute"} ${app.name}`, onClick: () => void invoke("mixer_mute", { id: app.id, on: !muted }).then(refresh, (e) => onError(String(e))) }} />
      </div>
    </div>
  );
}
