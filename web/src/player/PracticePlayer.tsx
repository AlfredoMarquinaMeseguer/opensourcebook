import { useContext, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Ctx } from "../app/context";
import { OutlineButton } from "../design/Buttons";
import { Icon } from "../design/Icon";
import { t } from "../strings";
import { numberCites, type Cite } from "./blockData";
import { CiteNotes } from "./CiteMarks";
import { useStageTint } from "./look";
import type { PlayerProps } from "./players";
import { asPractice, linkIsOn, type Concept, type ConceptLink } from "./practiceData";
import { useChrome } from "./useChrome";
import "./stage.css";
import "./practice.css";

type View = "concepts" | "links";
type Change = { concepts: Array<{ id: string; active: boolean }> } | { links: Array<{ id: string; active: boolean }> };

/**
 * A practice (engine/docs/practice.md, "Players"): the concepts the sources
 * teach, under their topics, and the links between them, each with why and
 * the words it rests on. A concept opens to its cites and its links; the
 * person turns it off when they do not need it, and rejects a link that is
 * wrong, and can take either back. Each change is kept at once.
 */
export function PracticePlayer({ output: given, sources, onOpenCite, here }: PlayerProps) {
  const app = useContext(Ctx);
  // What was saved here shows until the output given is a new one (the plan reloaded it).
  const [saved, setSaved] = useState<{ from: PlayerProps["output"]; kept: PlayerProps["output"] }>();
  const output = saved?.from === given ? saved.kept : given;
  const practice = useMemo(() => asPractice(output.payload), [output.payload]);
  const names = useMemo(() => new Map(sources.map((s) => [s.id, s.name])), [sources]);
  const tint = useStageTint(output.type);
  const [view, setView] = useState<View>("concepts");
  const [open, setOpen] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string>();
  const base = useId();
  const tabs = useRef<Partial<Record<View, HTMLButtonElement | null>>>({});
  useChrome({});

  // Every cite numbered once over the whole practice, so the same words carry the same number everywhere.
  const marksOf = useMemo(() => {
    const all = numberCites([...practice.concepts.flatMap((c) => [...c.cites, ...c.method]), ...practice.links.flatMap((l) => l.cites)]);
    const byKey = new Map(all.map((m) => [citeKey(m.cite), m.n]));
    return (cites: readonly Cite[]) => cites.map((cite) => ({ cite, n: byKey.get(citeKey(cite)) ?? 0 }));
  }, [practice]);

  const client = app?.client;
  const change = client
    ? async (body: Change) => {
        setSaving(true);
        setProblem(undefined);
        try {
          setSaved({ from: given, kept: await client.editOutput(output.id, body) });
        } catch (error) {
          setProblem(error instanceof Error ? error.message : t("practicePlayer.notSaved"));
        } finally {
          setSaving(false);
        }
      }
    : undefined;

  const on = practice.concepts.filter((c) => c.active).length;
  const linksOn = practice.links.filter(linkIsOn).length;
  const views: Array<{ id: View; label: string }> = [
    { id: "concepts", label: t("practicePlayer.concepts", { on, n: practice.concepts.length }) },
    { id: "links", label: t("practicePlayer.links", { on: linksOn, n: practice.links.length }) },
  ];
  const roam = (e: KeyboardEvent) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    e.stopPropagation();
    const next: View = view === "concepts" ? "links" : "concepts";
    setView(next);
    tabs.current[next]?.focus();
  };
  const linkRow = (link: ConceptLink) => (
    <LinkRow key={link.id} link={link} marks={marksOf(link.cites)} names={names} onOpenCite={onOpenCite} saving={saving} onHere={here && (() => here({ link: link.id }))} onSwitch={change && ((active) => void change({ links: [{ id: link.id, active }] }))} />
  );

  return (
    <div className="pstage prc-stage" style={tint}>
      <div className="pstage-in">
        <article className="prc-page" aria-label={practice.title || output.title}>
          <header>
            <h2>{practice.title || output.title}</h2>
            {practice.about && <p className="prc-quiet">{practice.about}</p>}
          </header>
          <div className="prc-tabs" role="tablist" aria-label={t("practicePlayer.show")} onKeyDown={roam}>
            {views.map(({ id, label }) => (
              <button key={id} ref={(el) => void (tabs.current[id] = el)} type="button" role="tab" id={`${base}-${id}`} aria-controls={`${base}-panel`} aria-selected={view === id} tabIndex={view === id ? 0 : -1} onClick={() => setView(id)}>
                {label}
              </button>
            ))}
          </div>
          {problem && (
            <p className="prc-problem" role="alert">
              {problem}
            </p>
          )}
          <div role="tabpanel" id={`${base}-panel`} aria-labelledby={`${base}-${view}`}>
            {view === "concepts" ? (
              practice.groups.length === 0 ? (
                <p className="prc-quiet">{t("practicePlayer.noConcepts")}</p>
              ) : (
                practice.groups.map((group) => (
                  <section key={group.name} className="prc-group" aria-label={group.name || t("practicePlayer.group")}>
                    {group.name && <h3>{group.name}</h3>}
                    <ul>
                      {group.concepts.map((concept) => (
                        <ConceptRow
                          key={concept.id}
                          concept={concept}
                          open={open === concept.id}
                          onOpen={() => {
                            const opens = open !== concept.id;
                            setOpen(opens ? concept.id : undefined);
                            if (opens) here?.({ concept: concept.id });
                          }}
                          saving={saving}
                          onSwitch={change && ((active) => void change({ concepts: [{ id: concept.id, active }] }))}
                        >
                          <CiteNotes marks={marksOf(concept.cites)} names={names} onOpen={onOpenCite} />
                          {concept.method.length > 0 && (
                            <>
                              <h4>{t("practicePlayer.method")}</h4>
                              <CiteNotes marks={marksOf(concept.method)} names={names} onOpen={onOpenCite} />
                            </>
                          )}
                          <h4>{t("practicePlayer.connects")}</h4>
                          {practice.links.some((l) => l.from === concept || l.to === concept) ? <ul className="prc-links">{practice.links.filter((l) => l.from === concept || l.to === concept).map(linkRow)}</ul> : <p className="prc-quiet">{t("practicePlayer.alone")}</p>}
                        </ConceptRow>
                      ))}
                    </ul>
                  </section>
                ))
              )
            ) : practice.links.length === 0 ? (
              <p className="prc-quiet">{t("practicePlayer.noLinks")}</p>
            ) : (
              <>
                <p className="prc-quiet">{t("practicePlayer.linksAbout")}</p>
                <ul className="prc-links">{practice.links.map(linkRow)}</ul>
              </>
            )}
          </div>
        </article>
      </div>
    </div>
  );
}

function ConceptRow({ concept, open, onOpen, saving, onSwitch, children }: { concept: Concept; open: boolean; onOpen: () => void; saving: boolean; onSwitch: ((active: boolean) => void) | undefined; children: ReactNode }) {
  return (
    <li className={`prc-concept${concept.active ? "" : " off"}`}>
      <div className="prc-row">
        <button type="button" className="prc-open" aria-expanded={open} onClick={onOpen}>
          <Icon name={open ? "down" : "chev-r"} />
          <span>
            <b>{concept.name}</b>
            {!concept.active && <small>{t("practicePlayer.off")}</small>}
            <span className="prc-detail">{concept.detail}</span>
          </span>
        </button>
        {onSwitch && (
          <OutlineButton disabled={saving} aria-label={t(concept.active ? "practicePlayer.turnOffNamed" : "practicePlayer.turnOnNamed", { name: concept.name })} onClick={() => onSwitch(!concept.active)}>
            {t(concept.active ? "practicePlayer.turnOff" : "practicePlayer.turnOn")}
          </OutlineButton>
        )}
      </div>
      {open && <div className="prc-more">{children}</div>}
    </li>
  );
}

/** A link read as a sentence, why it is there, and the words it rests on, so the person can judge it. */
function LinkRow({ link, marks, names, onOpenCite, saving, onHere, onSwitch }: { link: ConceptLink; marks: Array<{ cite: Cite; n: number }>; names: Map<string, string>; onOpenCite: PlayerProps["onOpenCite"]; saving: boolean; onHere: (() => void) | undefined; onSwitch: ((active: boolean) => void) | undefined }) {
  const says = `${link.from.name} ${link.label} ${link.to.name}`;
  const why = !link.active ? t("practicePlayer.rejected") : !linkIsOn(link) ? t("practicePlayer.offWith", { name: (link.from.active ? link.to : link.from).name }) : undefined;
  return (
    <li className={`prc-link${linkIsOn(link) ? "" : " off"}`} onPointerDown={onHere} onFocus={onHere}>
      <div className="prc-row">
        <p>
          <b>{link.from.name}</b> {link.label} <b>{link.to.name}</b>
          {why && <small>{why}</small>}
        </p>
        {onSwitch && (
          <OutlineButton disabled={saving} aria-label={t(link.active ? "practicePlayer.rejectNamed" : "practicePlayer.takeBackNamed", { link: says })} onClick={() => onSwitch(!link.active)}>
            {t(link.active ? "practicePlayer.reject" : "practicePlayer.takeBack")}
          </OutlineButton>
        )}
      </div>
      <p className="prc-reason">{link.reason}</p>
      <CiteNotes marks={marks} names={names} onOpen={onOpenCite} />
    </li>
  );
}

/** The key `numberCites` counts a cite by. */
function citeKey(cite: Cite): string {
  return `${cite.sourceId}|${cite.locator?.charStart ?? ""}|${cite.quote ?? ""}`;
}
