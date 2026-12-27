// Settings → Kit: who lives in the notch, what Kit wears or which eyes it has (some of it earned),
// special days, and Kit beside the clock. The Kit at the top is the real one: click or stroke it.
import { useEffect } from "react";
import { Icon } from "../../components/icons";
import { Switch } from "../../components/controls";
import { useTip } from "../../components/tooltip";
import { EyePair, Fox, Kit, type Skin, type useSkin } from "../../island/kit";
import { GLOWS, companion, todayOf, useCompanion, type Glow, type OutMode } from "../../island/companion";
import { EYES, WARDROBE, has, type Count, type Counts, type Needs } from "../../island/outfit";
import { Choice, Row, Swatch } from "./look";

const SKINS: { id: Skin; label: string; hint: string }[] = [
  { id: "kit", label: "Kit", hint: "The fox, linnotch's own" },
  { id: "eyes", label: "Eyes", hint: "Just Kit's eyes, following your mouse" },
];
const PLACES: { id: OutMode; label: string; hint: string }[] = [
  { id: "roam", label: "Roam", hint: "Kit walks about. Click, stroke or pick Kit up;\nright-click for more" },
  { id: "stay", label: "Stay", hint: "Kit stays in one place. Drag Kit to another" },
  { id: "home", label: "In the notch", hint: "Kit comes back for now" },
];
const WHAT: Record<Count, string> = { focus: "focus sessions", lists: "checklists" };

/** Something to wear, or a pair of eyes. Until it's earned: grey, with how far you are. */
function Tile({ label, on, needs, counts, onClick, children }: {
  label: string; on: boolean; needs?: Needs; counts: Counts; onClick: () => void; children: React.ReactNode;
}) {
  const locked = !has({ needs }, counts);
  return (
    <button onClick={onClick} aria-label={label} aria-pressed={on} aria-disabled={locked}
      {...useTip(locked && needs ? `${label}: finish ${needs.count} ${WHAT[needs.of]}` : label)}
      className={`relative grid h-13 min-w-0 flex-1 place-items-center rounded-2xl transition-colors ${on ? "bg-white/16 ring-2 ring-(--tint)" : "bg-white/6"} ${locked ? "cursor-default" : "hover:bg-white/14"}`}>
      <span className={locked ? "mb-3 scale-80 opacity-30 grayscale" : ""}>{children}</span>
      {locked && needs && (
        <span className="absolute inset-x-0 bottom-1.5 flex items-center justify-center gap-0.5 text-[9.5px] font-medium text-white/55 tabular-nums">
          <Icon name="lock" size={9} />{counts[needs.of]}/{needs.count}
        </span>
      )}
    </button>
  );
}

function Toggle({ label, hint, on, onClick }: { label: string; hint: string; on: boolean; onClick: () => void }) {
  return (
    <div {...useTip(hint)} className="flex h-11 items-center gap-2 rounded-2xl bg-white/5 pr-2.5 pl-3.5">
      <div className="min-w-0 flex-1 truncate text-[12.5px] font-medium">{label}</div>
      <Switch on={on} onClick={onClick} label={label} />
    </div>
  );
}

const cap = (s: string) => s[0].toUpperCase() + s.slice(1);

export function KitPane({ skin }: { skin: ReturnType<typeof useSkin> }) {
  const kit = useCompanion();
  useEffect(() => void companion.seen(), []);
  const eyes = kit.eyes ?? "round";
  const fox = skin.skin === "kit", out = fox && kit.out.on;
  return (
    <div className="flex flex-col gap-2.5">
      <div className={`flex h-18 items-center rounded-2xl bg-white/5 ${fox ? "gap-3 pr-2.5 pl-3" : "justify-center gap-5"}`}>
        <Kit mood="idle" size={44} />
        {out ? (
          <div role="group" aria-label="Where Kit is" className="flex min-w-0 flex-1 gap-1.5">
            {PLACES.map((p) => <Choice key={p.id} label={p.label} hint={p.hint} on={kit.out.mode === p.id} onClick={() => companion.out({ mode: p.id })} />)}
          </div>
        ) : (
          <div className={`text-[11.5px] leading-snug text-white/50 ${fox ? "min-w-0 flex-1" : ""}`}>
            <div className="text-[12.5px] font-medium text-white/90">{todayOf(kit) ? "Dressed up for today" : fox ? "Let Kit out on the screen" : "Say hello"}</div>
            {fox ? "Kit walks along the taskbar and plays" : "Click, or stroke with the mouse"}
          </div>
        )}
        {fox && <Switch on={kit.out.on} onClick={() => companion.out({ on: !kit.out.on, mode: "roam" })} label="Let Kit out on the screen" />}
      </div>
      <Row label="Who lives in the notch">
        {SKINS.map((s) => <Choice key={s.id} label={s.label} hint={s.hint} on={skin.skin === s.id} onClick={() => skin.choose(s.id)} />)}
      </Row>
      {skin.skin === "kit" ? (
        <div role="group" aria-label="What Kit wears" className="flex gap-1.5">
          <Tile label="Nothing" on={!kit.wear} counts={kit.counts} onClick={() => companion.wear(null)}><Fox mood="idle" calm /></Tile>
          {WARDROBE.map((w) => (
            <Tile key={w.id} label={w.label} on={kit.wear === w.id} needs={w.needs} counts={kit.counts} onClick={() => companion.wear(w.id)}>
              <Fox mood="idle" outfit={w.id} calm />
            </Tile>
          ))}
        </div>
      ) : (
        <>
          <div role="group" aria-label="Which eyes" className="flex gap-1.5">
            {EYES.map((e) => (
              <Tile key={e.id} label={e.label} on={eyes === e.id} needs={e.needs} counts={kit.counts} onClick={() => companion.eyes(e.id)}>
                <EyePair style={e.id} glow={kit.glow} />
              </Tile>
            ))}
          </div>
          <Row label="Glow">
            {(Object.keys(GLOWS) as Glow[]).map((g) => <Swatch key={g} label={cap(g)} color={GLOWS[g]} on={kit.glow === g} onClick={() => companion.glow(g)} />)}
          </Row>
        </>
      )}
      <div className="grid grid-cols-2 gap-2.5">
        <Toggle label="Special days" hint={"Dresses up on Pongal, Diwali,\nChristmas and New Year"} on={kit.days} onClick={() => companion.days(!kit.days)} />
        <Toggle label="Beside the clock" hint="In the middle of every tab" on={kit.clock} onClick={() => companion.clock(!kit.clock)} />
      </div>
    </div>
  );
}
