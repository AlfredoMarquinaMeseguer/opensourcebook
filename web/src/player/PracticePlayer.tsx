import { useContext, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Ctx } from "../app/context";
import { OutlineButton, PrimaryButton } from "../design/Buttons";
import { findFormat } from "../design/formatLook";
import { Icon } from "../design/Icon";
import { t } from "../strings";
import { numberCites, type Cite } from "./blockData";
import { CiteNotes } from "./CiteMarks";
import { useStageTint } from "./look";
import type { Practising } from "../api/types";
import { Segmented } from "../design/ui";
import { ConceptMap } from "./ConceptMap";
import { LevelBar } from "./LevelBar";
import { levelName, levelTint, standingWords, type Stand } from "./levels";
import type { PlayerProps } from "./players";
import { PracticeSettings } from "./PracticeSettings";
import { Practise } from "./Practise";
import { asPractice, changeable, linkIsOn, type Concept, type ConceptLink } from "./practiceData";
import { useChrome } from "./useChrome";
import "./stage.css";
import "./practice.css";

type View = "practise" | "concepts" | "links" | "settings";
/** What can be said better about a concept. */
type Words = Pick<Concept, "name" | "detail" | "group">;
type Change = { concepts: Array<{ id: string; active?: boolean; putBack?: boolean } & Partial<Words>> } | { links: Array<{ id: string; active: boolean }> };

/**
 * A practice (engine/docs/practice.md, "Players"): questions on the concepts
 * the sources teach, one at a time (Practise.tsx), and beside them those
 * concepts, under their topics, and the links between them, each with why and
 * the words it rests on. A concept opens to its cites and its links; the
 * person turns it off when they do not need it, says it in better words, and
 * rejects a link that is wrong, and can take each back. Each change is kept at once.
 * Settings hold how this practice works (PracticeSettings.tsx).
 */
export function PracticePlayer({ output: given, sources, onOpenCite, here, aboutHere, active, complete }: PlayerProps) {
  const app = useContext(Ctx);
  // What was saved here shows until the output given is a new one (the plan reloaded it).
  const [saved, setSaved] = useState<{ from: PlayerProps["output"]; kept: PlayerProps["output"] }>();
  const output = saved?.from === given ? saved.kept : given;
  const practice = useMemo(() => asPractice(output.payload), [output.payload]);
  const names = useMemo(() => new Map(sources.map((s) => [s.id, s.name])), [sources]);
  const tint = useStageTint(output.type);
  const [view, setView] = useState<View>(app?.client ? "practise" : "concepts");
  const [open, setOpen] = useState<string>();
  const [shape, setShape] = useState<"list" | "map">("list");
  // How it stands as last heard: from practising, and asked again once the concepts change.
  const [standing, setStanding] = useState<Practising>();
  const [changing, setChanging] = useState<string>();
  // The concept whose Change button takes the focus back once its form is gone.
  const [left, setLeft] = useState<string>();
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
  const keep = async (send: () => Promise<PlayerProps["output"]>) => {
    setSaving(true);
    setProblem(undefined);
    try {
      setSaved({ from: given, kept: await send() });
      return true;
    } catch (error) {
      setProblem(error instanceof Error ? error.message : t("practicePlayer.notSaved"));
      return false;
    } finally {
      setSaving(false);
    }
  };
  const change = client
    ? async (body: Change) => {
        const kept = await keep(() => client.editOutput(output.id, body));
        if (kept) void client.practice(output.id).then(setStanding, () => undefined);
        return kept;
      }
    : undefined;
  const format = client ? changeable(findFormat(app.formats, output.type)) : undefined;

  const on = practice.concepts.filter((c) => c.active).length;
  const linksOn = practice.links.filter(linkIsOn).length;
  const views: Array<{ id: View; label: string }> = [
    // Practising is kept by the engine: with none to reach, the concepts are still here to read.
    ...(client ? [{ id: "practise" as const, label: t("practise.tab") }] : []),
    { id: "concepts", label: t("practicePlayer.concepts", { on, n: practice.concepts.length }) },
    { id: "links", label: t("practicePlayer.links", { on: linksOn, n: practice.links.length }) },
    ...(format ? [{ id: "settings" as const, label: t("practicePlayer.settings") }] : []),
  ];
  const show = (next: View) => {
    if (next === view) return;
    setChanging(undefined);
    setProblem(undefined);
    setView(next);
  };
  const roam = (e: KeyboardEvent) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    e.stopPropagation();
    const at = views.findIndex((entry) => entry.id === view) + (e.key === "ArrowRight" ? 1 : -1);
    const next = views[(at + views.length) % views.length]!.id;
    show(next);
    tabs.current[next]?.focus();
  };
  const startChanging = (id: string) => {
    setProblem(undefined);
    setChanging(id);
  };
  const stopChanging = () => {
    setProblem(undefined);
    setLeft(changing);
    setChanging(undefined);
  };
  /** Keeps a concept's new words; the form stays, with why, when they could not be kept. */
  const reword = async (id: string, words: Partial<Words> | { putBack: true }) => {
    if (Object.keys(words).length === 0 || (await change?.({ concepts: [{ id, ...words }] }))) stopChanging();
  };
  const linkRow = (link: ConceptLink, onGo?: (id: string) => void) => (
    <LinkRow key={link.id} onGo={onGo} link={link} marks={marksOf(link.cites)} names={names} onOpenCite={onOpenCite} saving={saving} onHere={here && (() => here({ link: link.id }))} onSwitch={change && ((active) => void change({ links: [{ id: link.id, active }] }))} />
  );

  /** What an open concept holds, the same in the list and under the map. `onGo` opens a concept it is linked to. */
  const inside = (concept: Concept, onGo?: (id: string) => void) => (
    <>
      {change &&
        (changing === concept.id ? (
          <ConceptForm concept={concept} topics={practice.groups.map((g) => g.name).filter(Boolean)} saving={saving} problem={problem} onSave={(words) => void reword(concept.id, words)} onCancel={stopChanging} />
        ) : (
          <p className="prc-change">
            <OutlineButton autoFocus={left === concept.id} onClick={() => startChanging(concept.id)} aria-label={t("practicePlayer.changeNamed", { name: concept.name })}>
              {t("practicePlayer.change")}
            </OutlineButton>
            {concept.made && <span>{t("practicePlayer.makerWrote", { name: concept.made.name, detail: concept.made.detail })}</span>}
          </p>
        ))}
      <CiteNotes marks={marksOf(concept.cites)} names={names} onOpen={onOpenCite} />
      {concept.method.length > 0 && (
        <>
          <h4>{t("practicePlayer.method")}</h4>
          <CiteNotes marks={marksOf(concept.method)} names={names} onOpen={onOpenCite} />
        </>
      )}
      <h4>{t("practicePlayer.connects")}</h4>
      {practice.links.some((l) => l.from === concept || l.to === concept) ? <ul className="prc-links">{practice.links.filter((l) => l.from === concept || l.to === concept).map((link) => linkRow(link, onGo))}</ul> : <p className="prc-quiet">{t("practicePlayer.alone")}</p>}
    </>
  );
  const stands = new Map((standing?.standings ?? []).map((entry) => [entry.concept, entry]));
  const levels = standing?.levels ?? [];
  const choose = (id: string | undefined) => {
    setOpen(id);
    setChanging(undefined);
    setLeft(undefined);
    setProblem(undefined);
    if (id) here?.({ concept: id });
  };
  const chosen = practice.concepts.find((concept) => concept.id === open);

  return (
    <div className="pstage prc-stage" style={tint}>
      <div className="pstage-in">
        <article className="prc-page" aria-label={practice.title || output.title}>
          <header>
            <h2>{practice.title || output.title}</h2>
            {practice.about && <p className="prc-quiet">{practice.about}</p>}
          </header>
          {standing && standing.state !== "new" && standing.standings.length > 0 && <LevelBar now={standing} />}
          <div className="prc-tabs" role="tablist" aria-label={t("practicePlayer.show")} onKeyDown={roam}>
            {views.map(({ id, label }) => (
              <button key={id} ref={(el) => void (tabs.current[id] = el)} type="button" role="tab" id={`${base}-${id}`} aria-controls={`${base}-panel`} aria-selected={view === id} tabIndex={view === id ? 0 : -1} onClick={() => show(id)}>
                {label}
              </button>
            ))}
          </div>
          {problem && !changing && view !== "settings" && (
            <p className="prc-problem" role="alert">
              {problem}
            </p>
          )}
          <div role="tabpanel" id={`${base}-panel`} aria-labelledby={`${base}-${view}`}>
            {view === "practise" ? (
              <Practise outputId={output.id} practice={practice} names={names} active={active} here={here} aboutHere={aboutHere} onOpenCite={onOpenCite} complete={complete} onNow={setStanding} />
            ) : view === "settings" && client && format ? (
              <PracticeSettings format={format} settings={output.settings ?? {}} saving={saving} problem={problem} onSave={(settings) => keep(() => client.practiceSettings(output.id, settings))} />
            ) : view === "concepts" ? (
              practice.groups.length === 0 ? (
                <p className="prc-quiet">{t("practicePlayer.noConcepts")}</p>
              ) : (
                <>
                  <div className="prc-shape">
                    <Segmented label={t("conceptMap.shownAs")} options={[{ value: "list", label: t("conceptMap.list") }, { value: "map", label: t("conceptMap.map") }]} value={shape} onChange={setShape} />
                  </div>
                  {shape === "map" ? (
                    <>
                      <ConceptMap practice={practice} levels={levels} stands={stands} open={open} onOpen={choose} />
                      {chosen ? (
                        <section className="prc-chosen" aria-label={chosen.name}>
                          <ConceptRow concept={chosen} open saving={saving} level={chosen.active && <LevelMark levels={levels} stand={stands.get(chosen.id)} />} onSwitch={change && ((active) => void change({ concepts: [{ id: chosen.id, active }] }))}>
                            {inside(chosen, choose)}
                          </ConceptRow>
                        </section>
                      ) : null}
                    </>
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
                              onOpen={() => choose(open === concept.id ? undefined : concept.id)}
                              level={concept.active && <LevelMark levels={levels} stand={stands.get(concept.id)} />}
                              saving={saving}
                              onSwitch={change && ((active) => void change({ concepts: [{ id: concept.id, active }] }))}
                            >
                              {inside(concept)}
                            </ConceptRow>
                          ))}
                        </ul>
                      </section>
                    ))
                  )}
                </>
              )
            ) : practice.links.length === 0 ? (
              <p className="prc-quiet">{t("practicePlayer.noLinks")}</p>
            ) : (
              <>
                <p className="prc-quiet">{t("practicePlayer.linksAbout")}</p>
                <ul className="prc-links">{practice.links.map((link) => linkRow(link))}</ul>
              </>
            )}
          </div>
        </article>
      </div>
    </div>
  );
}

/** A concept's level, its number in the level's colour beside its name, and where it stands past climbing. */
function LevelMark({ levels, stand }: { levels: Practising["levels"]; stand: Stand | undefined }) {
  if (!stand) return null;
  const standing = standingWords(stand);
  return (
    <small className="prc-lv">
      <span className="lv-n" style={levelTint(levels, stand.level)}>
        {stand.level}
      </span>
      {levelName(levels, stand.level)}
      {standing && ` · ${standing}`}
    </small>
  );
}

/** One concept: its name, where it stands and what it is, and its insides while open. With no `onOpen` it stays open. */
function ConceptRow({ concept, open, onOpen, level, saving, onSwitch, children }: { concept: Concept; open: boolean; onOpen?: () => void; level?: ReactNode; saving: boolean; onSwitch: ((active: boolean) => void) | undefined; children: ReactNode }) {
  const Row = onOpen ? "li" : "div";
  const says = (
    <span>
      <b>{concept.name}</b>
      {!concept.active && <small>{t("practicePlayer.off")}</small>}
      {concept.made && <small>{t("practicePlayer.changedByYou")}</small>}
      {level}
      <span className="prc-detail">{concept.detail}</span>
    </span>
  );
  return (
    <Row className={`prc-concept${concept.active ? "" : " off"}`}>
      <div className="prc-row">
        {onOpen ? (
          <button type="button" className="prc-open" aria-expanded={open} onClick={onOpen}>
            <Icon name={open ? "down" : "chev-r"} />
            {says}
          </button>
        ) : (
          says
        )}
        {onSwitch && (
          <OutlineButton disabled={saving} aria-label={t(concept.active ? "practicePlayer.turnOffNamed" : "practicePlayer.turnOnNamed", { name: concept.name })} onClick={() => onSwitch(!concept.active)}>
            {t(concept.active ? "practicePlayer.turnOff" : "practicePlayer.turnOn")}
          </OutlineButton>
        )}
      </div>
      {open && <div className="prc-more">{children}</div>}
    </Row>
  );
}

/** A concept's name, description and topic to change. Only what differs is sent, and its quotes stay as they are. */
function ConceptForm({ concept, topics, saving, problem, onSave, onCancel }: { concept: Concept; topics: string[]; saving: boolean; problem: string | undefined; onSave: (words: Partial<Words> | { putBack: true }) => void; onCancel: () => void }) {
  const [words, setWords] = useState<Words>({ name: concept.name, detail: concept.detail, group: concept.group });
  const list = useId();
  const set = (key: keyof Words) => (e: { target: { value: string } }) => setWords({ ...words, [key]: e.target.value });
  const differs = Object.fromEntries((["name", "detail", "group"] as const).filter((key) => words[key].trim() !== concept[key]).map((key) => [key, words[key]])) as Partial<Words>;
  return (
    <form
      className="prc-form"
      aria-label={t("practicePlayer.changeNamed", { name: concept.name })}
      onSubmit={(e) => {
        e.preventDefault();
        if (!saving) onSave(differs);
      }}
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.stopPropagation();
        onCancel();
      }}
    >
      <label>
        {t("practicePlayer.name")}
        <input value={words.name} autoFocus onChange={set("name")} />
      </label>
      <label>
        {t("practicePlayer.detail")}
        <textarea rows={3} value={words.detail} onChange={set("detail")} />
      </label>
      <label>
        {t("practicePlayer.group")}
        <input value={words.group} list={list} onChange={set("group")} />
      </label>
      <datalist id={list}>
        {topics.map((topic) => (
          <option key={topic} value={topic} />
        ))}
      </datalist>
      <p className="prc-quiet">{t("practicePlayer.quotesStay")}</p>
      {problem && (
        <p className="prc-problem" role="alert">
          {problem}
        </p>
      )}
      <div className="prc-formend">
        <PrimaryButton type="submit" disabled={saving || (["name", "detail", "group"] as const).some((key) => !words[key].trim())}>
          {t("practicePlayer.save")}
        </PrimaryButton>
        <OutlineButton onClick={onCancel}>{t("practicePlayer.cancel")}</OutlineButton>
        {concept.made && (
          <OutlineButton disabled={saving} onClick={() => onSave({ putBack: true })}>
            {t("practicePlayer.putBack")}
          </OutlineButton>
        )}
      </div>
    </form>
  );
}

/** A link read as a sentence, why it is there, and the words it rests on, so the person can judge it. */
function LinkRow({ link, onGo, marks, names, onOpenCite, saving, onHere, onSwitch }: { link: ConceptLink; onGo?: (id: string) => void; marks: Array<{ cite: Cite; n: number }>; names: Map<string, string>; onOpenCite: PlayerProps["onOpenCite"]; saving: boolean; onHere: (() => void) | undefined; onSwitch: ((active: boolean) => void) | undefined }) {
  const says = `${link.from.name} ${link.label} ${link.to.name}`;
  const end = (concept: Concept) =>
    onGo ? (
      <button type="button" className="prc-go" onClick={() => onGo(concept.id)}>
        {concept.name}
      </button>
    ) : (
      <b>{concept.name}</b>
    );
  const why = !link.active ? t("practicePlayer.rejected") : !linkIsOn(link) ? t("practicePlayer.offWith", { name: (link.from.active ? link.to : link.from).name }) : undefined;
  return (
    <li className={`prc-link${linkIsOn(link) ? "" : " off"}`} onPointerDown={onHere} onFocus={onHere}>
      <div className="prc-row">
        <p>
          {end(link.from)} {link.label} {end(link.to)}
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
