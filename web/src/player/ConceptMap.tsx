import { useId, useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import type { Practising } from "../api/types";
import { useBoxSize } from "../design/useBoxSize";
import { t } from "../strings";
import { levelTint, levelWords, standingWords, type Stand } from "./levels";
import { linkIsOn, type Practice } from "./practiceData";
import { edgeOf, layoutPractice, LEAST_SCALE, type Rect } from "./practiceMap";

/** Under this scale the names of concepts cannot be read, so the topics' names stand in their place. */
const TOPICS_UNDER = 0.62;
const MOST = 1.6;
const STEP = 1.3;
/** Room kept for a scroll bar, in pixels. */
const SCROLLBAR = 16;

/**
 * Every concept on one map, each topic an area of its own, coloured and
 * numbered by the level it has reached. Far out the topics are named, and
 * pressing one goes to it; near, the concepts are, and pressing one opens
 * it under the map (the caller's). Lines between topics stay faint until a
 * concept they touch is open.
 */
export function ConceptMap({ practice, levels, stands, open, onOpen }: { practice: Practice; levels: Practising["levels"]; stands: Map<string, Stand>; open: string | undefined; onOpen: (id: string) => void }) {
  const [box, setBox] = useState<HTMLDivElement | null>(null);
  // The frame is measured, not the window in it: a scroll bar coming and going must not lay the map out again.
  const [frame, setFrame] = useState<HTMLDivElement | null>(null);
  const framed = useBoxSize(frame);
  const size = useMemo(() => framed && { w: Math.max(1, framed.w - SCROLLBAR), h: framed.h }, [framed]);
  const map = useMemo(() => layoutPractice(practice, size), [practice, size]);
  const arrow = useId();
  // Undefined: the whole map fitted to the window.
  const [zoom, setZoom] = useState<number>();
  const fitted = size && map.w > 0 ? Math.min(1, size.w / map.w, size.h > 0 ? Math.max(LEAST_SCALE, size.h / map.h) : 1) : 1;
  const scale = zoom ?? fitted;
  /** The spot of the map to have in the middle once the new scale is drawn. */
  const middle = useRef<{ x: number; y: number }>(undefined);
  useLayoutEffect(() => {
    if (!box || !middle.current) return;
    box.scrollTo?.({ left: middle.current.x * scale - box.clientWidth / 2, top: middle.current.y * scale - box.clientHeight / 2 });
    middle.current = undefined;
  });

  const by = (factor: number) => {
    if (box) middle.current = { x: (box.scrollLeft + box.clientWidth / 2) / scale, y: (box.scrollTop + box.clientHeight / 2) / scale };
    setZoom(Math.min(MOST, Math.max(fitted, scale * factor)));
  };
  const goTo = (area: Rect) => {
    middle.current = { x: area.x + area.w / 2, y: area.y + area.h / 2 };
    setZoom(Math.max(TOPICS_UNDER + 0.03, size ? Math.min(1.1, size.w / (area.w + 24), size.h > 0 ? size.h / (area.h + 24) : 1.1) : 1));
  };
  // A concept opened from elsewhere (a link in its details) is brought into view.
  const seen = useRef(open);
  useLayoutEffect(() => {
    if (seen.current === open) return;
    seen.current = open;
    const spot = open ? map.spots.get(open) : undefined;
    if (!box || !spot) return;
    const at = { x: spot.x * scale - box.scrollLeft, y: spot.y * scale - box.scrollTop };
    if (at.x < 40 || at.y < 20 || at.x > box.clientWidth - 40 || at.y > box.clientHeight - 20) box.scrollTo?.({ left: spot.x * scale - box.clientWidth / 2, top: spot.y * scale - box.clientHeight / 2, behavior: "smooth" });
  }, [open, box, map, scale]);

  // Dragging the ground moves the map, as a wheel or a finger does.
  const held = useRef<{ x: number; y: number; left: number; top: number }>(undefined);
  const onDown = (e: PointerEvent) => {
    if (!box || e.pointerType !== "mouse" || e.button !== 0 || (e.target as Element).closest("button")) return;
    held.current = { x: e.clientX, y: e.clientY, left: box.scrollLeft, top: box.scrollTop };
    box.setPointerCapture(e.pointerId);
  };
  const onMove = (e: PointerEvent) => {
    if (!box || !held.current) return;
    box.scrollTo?.({ left: held.current.left - (e.clientX - held.current.x), top: held.current.top - (e.clientY - held.current.y) });
  };
  const letGo = () => {
    held.current = undefined;
  };

  const far = scale < TOPICS_UNDER;
  return (
    <div className="cmap">
      <div className="cmap-bar">
        <small>{far ? t("conceptMap.pickTopic") : t("conceptMap.pickConcept")}</small>
        <button type="button" className="mm-btn" onClick={() => setZoom(undefined)}>
          {t("mindMap.fit")}
        </button>
        <button type="button" className="mm-btn ic" aria-label={t("mindMap.zoomOut")} disabled={scale <= fitted} onClick={() => by(1 / STEP)}>
          −
        </button>
        <button type="button" className="mm-btn ic" aria-label={t("mindMap.zoomIn")} disabled={scale >= MOST} onClick={() => by(STEP)}>
          +
        </button>
      </div>
      <div className="cmap-frame" ref={setFrame}>
        <div className="cmap-window" role="region" aria-label={t("mindMap.theMap")} tabIndex={0} ref={setBox} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={letGo} onPointerCancel={letGo}>
          <div className="cmap-size" style={{ width: map.w * scale, height: map.h * scale }}>
            <div className={`cmap-ground${far ? " far" : ""}`} style={{ width: map.w, height: map.h, transform: `scale(${scale})` }}>
              {map.topics.map((area) => (
                <div key={area.name} className="cmap-topic" style={{ left: area.x, top: area.y, width: area.w, height: area.h }}>
                  {!far && <b>{area.name || t("practicePlayer.group")}</b>}
                </div>
              ))}
              <svg width={map.w} height={map.h} aria-hidden="true">
                <defs>
                  {["", "lit"].map((look) => (
                    <marker key={look} id={`${arrow}${look}`} className={look} viewBox="0 0 8 8" refX="7" refY="4" markerWidth="8" markerHeight="8" markerUnits="userSpaceOnUse" orient="auto">
                      <path d="M0 0.5 L8 4 L0 7.5 z" />
                    </marker>
                  ))}
                </defs>
                {practice.links.filter(linkIsOn).map((link) => {
                  const from = map.spots.get(link.from.id)!;
                  const to = map.spots.get(link.to.id)!;
                  const end = edgeOf(from, to);
                  const lit = open === link.from.id || open === link.to.id;
                  return <line key={link.id} className={lit ? "lit" : from.topic === to.topic ? undefined : "across"} x1={from.x} y1={from.y} x2={end.x} y2={end.y} markerEnd={link.directed ? `url(#${arrow}${lit ? "lit" : ""})` : undefined} />;
                })}
              </svg>
              {[...map.spots.values()].map(({ concept, x, y, w, h }) => {
                const stand = concept.active ? stands.get(concept.id) : undefined;
                const says = [concept.name, !concept.active ? t("practicePlayer.off") : stand && levelWords(levels, stand.level), stand && standingWords(stand)].filter(Boolean).join(", ");
                return (
                  <button key={concept.id} type="button" className={`cmap-spot${concept.active ? "" : " off"}${stand?.standing === "learned" ? " learned" : ""}`} style={{ ...(stand ? levelTint(levels, stand.level) : {}), left: x, top: y, width: w, minHeight: h }} aria-label={says} title={says} aria-pressed={open === concept.id} tabIndex={far ? -1 : 0} aria-hidden={far || undefined} onClick={() => onOpen(concept.id)}>
                    {stand && <i>{stand.standing === "learned" ? "✓" : stand.level}</i>}
                    <span>{concept.name}</span>
                  </button>
                );
              })}
              {far &&
                map.topics.map((area) => (
                  <button key={area.name} type="button" className="cmap-go" style={{ left: area.x, top: area.y, width: area.w, height: area.h, fontSize: 12.5 / scale }} onClick={() => goTo(area)}>
                    <span>
                      {area.name || t("practicePlayer.group")} <small>{area.concepts}</small>
                    </span>
                  </button>
                ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
