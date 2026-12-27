// Settings → Kit: who lives in the notch, what Kit wears (some of it earned), special days, and Kit
// beside the clock. The Kit at the top is the real one: click or stroke it.
import { useEffect } from "react";
import { Icon } from "../../components/icons";
import { Switch } from "../../components/controls";
import { useTip } from "../../components/tooltip";
import { Fox, Kit, type Skin, type useSkin } from "../../island/kit";
import { companion, outfitOf, useCompanion } from "../../island/companion";
import { WARDROBE, has, type Count, type Wear } from "../../island/outfit";
import { Choice, Row } from "./look";

const SKINS: { id: Skin; label: string; hint: string }[] = [
  { id: "kit", label: "Kit", hint: "The fox, linnotch's own" },
  { id: "eyes", label: "Eyes", hint: "Just Kit's eyes, following your mouse" },
];
const WHAT: Record<Count, string> = { focus: "focus sessions", lists: "checklists" };

function Tile({ id, label, on, count, needs }: { id: Wear | null; label: string; on: boolean; count: number; needs?: number }) {
  const locked = needs !== undefined && count < needs;
  const of = WARDROBE.find((w) => w.id === id)?.needs?.of;
  return (
    <button onClick={() => companion.wear(id)} aria-label={label} aria-pressed={on} aria-disabled={locked}
      {...useTip(locked && of ? `${label}: finish ${needs} ${WHAT[of]}` : label)}
      className={`relative grid h-13 min-w-0 flex-1 place-items-center rounded-2xl transition-colors ${on ? "bg-white/16 ring-2 ring-(--tint)" : "bg-white/6"} ${locked ? "cursor-default" : "hover:bg-white/14"}`}>
      <span className={locked ? "mb-2.5 opacity-30 grayscale" : "mt-1"}><Fox mood="idle" size={locked ? 20 : 25} outfit={id} calm /></span>
      {locked && (
        <span className="absolute inset-x-0 bottom-1.5 flex items-center justify-center gap-0.5 text-[9.5px] font-medium text-white/55 tabular-nums">
          <Icon name="lock" size={9} />{count}/{needs}
        </span>
      )}
    </button>
  );
}

export function KitPane({ skin }: { skin: ReturnType<typeof useSkin> }) {
  const kit = useCompanion();
  useEffect(() => void companion.seen(), []);
  const today = outfitOf(kit);
  const dressed = today !== (kit.wear ?? null);
  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex h-18 items-center justify-center gap-5 rounded-2xl bg-white/5">
        <Kit mood="idle" size={44} />
        <div className="text-[11.5px] leading-snug text-white/50">
          <div className="text-[12.5px] font-medium text-white/90">{dressed ? "Dressed up for today" : "Say hello"}</div>
          Click Kit, or stroke with the mouse
        </div>
      </div>
      <Row label="Who lives in the notch">
        {SKINS.map((s) => <Choice key={s.id} label={s.label} hint={s.hint} on={skin.skin === s.id} onClick={() => skin.choose(s.id)} />)}
      </Row>
      {skin.skin === "kit" && (
        <div role="group" aria-label="What Kit wears" className="flex gap-1.5">
          <Tile id={null} label="Nothing" on={!kit.wear} count={0} />
          {WARDROBE.map((w) => (
            <Tile key={w.id} id={w.id} label={w.label} on={kit.wear === w.id && has(w.id, kit.counts)} count={w.needs ? kit.counts[w.needs.of] : 0} needs={w.needs?.count} />
          ))}
        </div>
      )}
      {skin.skin === "kit" && (
        <Row label="Dress up on special days" hint="Pongal, Diwali, Christmas and New Year">
          <Switch on={kit.days} onClick={() => companion.days(!kit.days)} label="Dress up on special days" />
        </Row>
      )}
      <Row label="Show beside the clock" hint="In the middle of every tab">
        <Switch on={kit.clock} onClick={() => companion.clock(!kit.clock)} label="Show beside the clock" />
      </Row>
    </div>
  );
}
