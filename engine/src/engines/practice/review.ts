/**
 * What an inventory may still be missing, found in code for its writer to
 * judge: a topic whose own idea is no concept, a word many concepts lean on
 * that is none either, a term the sources keep using that none covers, a concept
 * with no link and where the sources name it beside another, links that fall
 * into separate groups, a name that is long or joins two ideas. None of it
 * is an error and none of it refuses anything: code sees that a word comes
 * up, never whether it is an idea worth a concept. It compares words, so it
 * says less for a language written without spaces.
 */
import type { Passage } from "../../sources/passages";
import type { PracticeConcept, PracticeLink } from "./contract";

type Concept = Pick<PracticeConcept, "id" | "name" | "detail" | "group">;
type Link = Pick<PracticeLink, "from" | "to">;

/** A name with more words than this is pointed out. */
const NAME_WORDS = 4;
/** A word is a likely base idea from this many concepts on. */
const LEANING = 3;
/** The most base words said at once, those most leaned on first. */
const BASES_SHOWN = 24;
/** The most concepts with no link said at once; the rest are said the next time. */
const ALONE_SHOWN = 40;
/** A term of two words is one the sources keep using from this many passages on. */
const TERM_PASSAGES = 4;
const TERMS_SHOWN = 24;
const NEIGHBOURS_SHOWN = 4;
const GROUPS_SHOWN = 12;
/** Shorter words are mostly grammar ("the", "de"), and too short to compare by their start. */
const WORD_MIN = 4;
/** Words that join two things in a name, in the languages the screens speak and two near ones. */
const JOINING = new Set(["and", "y", "e", "et", "und", "&"]);

export interface Finding {
  /** What it is about, so that it is said once. */
  key: string;
  kind: "topic" | "base" | "term" | "alone" | "groups" | "name";
  text: string;
}

/** Each word as written, in small letters. */
function spelled(text: string): string[] {
  return text.toLowerCase().normalize("NFC").match(/[\p{L}\p{M}\p{N}_]+/gu) ?? [];
}

/** A word with its accents off, as words are compared. */
function plain(word: string): string {
  return word.normalize("NFD").replace(/\p{M}/gu, "");
}

function wordsOf(text: string): string[] {
  return spelled(text).map(plain);
}

/** The words long enough to tell something, or all of them when none is. */
function telling(words: readonly string[]): readonly string[] {
  const long = words.filter((word) => word.length >= WORD_MIN);
  return long.length > 0 ? long : words;
}

/** The same word, or one with a short ending more, as a plural has. */
function sameWord(a: string, b: string): boolean {
  if (a === b) return true;
  const [short, long] = a.length < b.length ? [a, b] : [b, a];
  return short.length >= WORD_MIN && long.length - short.length <= 2 && long.startsWith(short);
}

/** A name without what it says in brackets, such as its short form. */
function withoutBrackets(name: string): string {
  return name.replace(/\([^)]*\)/g, " ").trim();
}

/** What to know about a name: that it is long, or joins two ideas. */
export function nameNotes(name: string): string[] {
  const parts = withoutBrackets(name).split(/\s+/).filter(Boolean);
  const joins = parts.some((part) => JOINING.has(part.toLowerCase()) || /[,;]$/.test(part));
  return [
    ...(parts.length > NAME_WORDS ? [`the name has ${parts.length} words. Is there a shorter one the field uses? The sentence can say the rest.`] : []),
    ...(joins ? ["the name joins several things. If each can be asked about on its own, write each as its own concept."] : []),
  ];
}

/** The topics that no concept is named for, each with the words of its name: a concept whose every word is in the topic's name is named for it. */
export function topicsWithoutTheirIdea(concepts: readonly Concept[]): { group: string; words: string[] }[] {
  return [...new Set(concepts.map((concept) => concept.group))].flatMap((group) => {
    const words = spelled(withoutBrackets(group)).filter((word) => plain(word).length >= WORD_MIN);
    const named = concepts.some((concept) => {
      const name = telling(wordsOf(withoutBrackets(concept.name)));
      return name.length > 0 && name.every((word) => wordsOf(group).some((other) => sameWord(other, word)));
    });
    return named || words.length === 0 ? [] : [{ group, words }];
  });
}

/** Words that come up in several concepts and that no concept is named, those in most concepts first. */
export function baseWords(concepts: readonly Concept[]): { word: string; concepts: number }[] {
  const read = concepts.map((concept) => ({ name: wordsOf(withoutBrackets(concept.name)), group: wordsOf(concept.group), all: wordsOf(`${concept.name} ${concept.detail}`) }));
  const words: string[] = [];
  for (const word of concepts.flatMap((concept) => [...spelled(withoutBrackets(concept.name)), ...spelled(concept.group)])) {
    if (plain(word).length >= WORD_MIN && !/^\d/.test(word) && !words.some((known) => sameWord(plain(known), plain(word)))) words.push(word);
  }
  const having = (word: string, part: "name" | "group" | "all") => read.filter((concept) => concept[part].some((other) => sameWord(other, plain(word)))).length;
  return words
    .filter((word) => !read.some((concept) => concept.name.length === 1 && sameWord(concept.name[0]!, plain(word))))
    .filter((word) => having(word, "name") > 1 || having(word, "group") > 0)
    .map((word) => ({ word, concepts: having(word, "all") }))
    .filter((entry) => entry.concepts >= LEANING)
    .sort((a, b) => b.concepts - a.concepts);
}

/**
 * Two words the sources put side by side in passage after passage, one of them in a concept's name, that no concept's
 * name has both of: often the other half of a pair, or a kind nobody wrote down.
 */
export function repeatedTerms(concepts: readonly Pick<Concept, "name">[], passages: readonly Pick<Passage, "text">[]): { term: string; passages: number }[] {
  const names = concepts.map((concept) => wordsOf(concept.name));
  const inNames = [...new Set(names.flat())].filter((word) => word.length >= WORD_MIN);
  const found = new Map<string, { term: string; words: [string, string]; at: Set<number> }>();
  passages.forEach((passage, at) => {
    for (const run of passage.text.split(/[^\p{L}\p{M}\p{N}_ -]+/u)) {
      const words = spelled(run);
      for (let index = 0; index + 1 < words.length; index++) {
        const pair: [string, string] = [plain(words[index]!), plain(words[index + 1]!)];
        if (pair.some((word) => word.length < WORD_MIN || /\d/.test(word))) continue;
        const key = pair.join(" ");
        const entry = found.get(key) ?? { term: `${words[index]} ${words[index + 1]}`, words: pair, at: new Set<number>() };
        entry.at.add(at);
        found.set(key, entry);
      }
    }
  });
  return [...found.values()]
    .filter((entry) => entry.at.size >= TERM_PASSAGES)
    .filter((entry) => entry.words.some((word) => inNames.some((known) => sameWord(known, word))))
    .filter((entry) => !names.some((name) => entry.words.every((word) => name.some((other) => sameWord(other, word)))))
    .map((entry) => ({ term: entry.term, passages: entry.at.size }))
    .sort((a, b) => b.passages - a.passages);
}

/** The concepts each joined to the others of its group by links, biggest group first; one with no link is in none. */
export function linkedGroups<C extends Concept>(concepts: readonly C[], links: readonly Link[]): C[][] {
  const groups: C[][] = [];
  const seen = new Set<string>();
  for (const start of concepts) {
    if (seen.has(start.id)) continue;
    const ids = new Set([start.id]);
    for (const id of ids) {
      for (const link of links) {
        if (link.from === id) ids.add(link.to);
        if (link.to === id) ids.add(link.from);
      }
    }
    for (const id of ids) seen.add(id);
    if (ids.size > 1) groups.push(concepts.filter((concept) => ids.has(concept.id)));
  }
  return groups.sort((a, b) => b.length - a.length);
}

/** For each of `wanted`, the concepts the sources name in the same sentence, those most often beside it first, with a passage where they do. */
function neighbours(wanted: readonly Concept[], concepts: readonly Concept[], passages: readonly Passage[]): Map<string, { concept: Concept; label: string }[]> {
  const labels: string[] = [];
  const sentencesWith = new Map<string, number[]>();
  for (const passage of passages) {
    for (const sentence of passage.text.split(/(?<=[.!?:;])\s+|\n+/)) {
      const at = labels.push(passage.label) - 1;
      for (const word of new Set(wordsOf(sentence))) {
        const known = sentencesWith.get(word);
        if (known) known.push(at);
        else sentencesWith.set(word, [at]);
      }
    }
  }
  const vocabulary = [...sentencesWith.keys()];
  const naming = (concept: Concept): Set<number> => {
    const sets = telling(wordsOf(withoutBrackets(concept.name))).map((word) => new Set(vocabulary.filter((other) => sameWord(other, word)).flatMap((other) => sentencesWith.get(other)!)));
    return new Set([...(sets[0] ?? [])].filter((at) => sets.every((set) => set.has(at))));
  };
  const named = new Map(concepts.map((concept) => [concept.id, naming(concept)]));
  return new Map(
    wanted.map((concept) => {
      const own = named.get(concept.id)!;
      const beside = concepts
        .filter((other) => other.id !== concept.id)
        .map((other) => ({ concept: other, at: [...own].filter((place) => named.get(other.id)!.has(place)) }))
        .filter((entry) => entry.at.length > 0)
        .sort((a, b) => b.at.length - a.at.length)
        .slice(0, NEIGHBOURS_SHOWN);
      return [concept.id, beside.map((entry) => ({ concept: entry.concept, label: labels[entry.at[0]!]! }))];
    }),
  );
}

/** What to look at again in an inventory, leaving out what its writer was already told. */
export function reviewInventory(inventory: { concepts: readonly Concept[]; links: readonly Link[] }, passages: readonly Passage[], told: readonly string[] = []): Finding[] {
  const { concepts, links } = inventory;
  const known = new Set(told);
  const topics = topicsWithoutTheirIdea(concepts)
    .filter(({ group }) => !known.has(`topic:${group}`))
    .map(({ group, words }): Finding => ({ key: `topic:${group}`, kind: "topic", text: `"${group}" (${words.join(", ")})` }));
  const bases = known.has("base") ? [] : baseWords(concepts).slice(0, BASES_SHOWN);
  const terms = known.has("term") ? [] : repeatedTerms(concepts, passages).slice(0, TERMS_SHOWN);
  const names = known.has("name") ? [] : concepts.filter((concept) => nameNotes(concept.name).length > 0);
  const alone = concepts.filter((concept) => !known.has(`alone:${concept.id}`) && !links.some((link) => link.from === concept.id || link.to === concept.id)).slice(0, ALONE_SHOWN);
  const beside = alone.length > 0 ? neighbours(alone, concepts, passages) : new Map<string, never[]>();
  const groups = known.has("groups") ? [] : linkedGroups(concepts, links);
  const linksOf = (concept: Concept) => links.filter((link) => link.from === concept.id || link.to === concept.id).length;
  const middle = (group: readonly Concept[]) => [...group].sort((a, b) => linksOf(b) - linksOf(a))[0]!;
  return [
    ...topics,
    ...(bases.length > 0 ? [{ key: "base", kind: "base" as const, text: bases.map(({ word, concepts: count }) => `"${word}" (in ${count})`).join(", ") }] : []),
    ...(terms.length > 0 ? [{ key: "term", kind: "term" as const, text: terms.map(({ term, passages: count }) => `"${term}" (in ${count} passages)`).join(", ") }] : []),
    ...(names.length > 0 ? [{ key: "name", kind: "name" as const, text: names.map((concept) => `${concept.id} "${concept.name}"`).join(", ") }] : []),
    ...alone.map((concept): Finding => {
      const near = beside.get(concept.id) ?? [];
      return { key: `alone:${concept.id}`, kind: "alone", text: `${concept.id} "${concept.name}"${near.length > 0 ? `: in one sentence with ${near.map((entry) => `${entry.concept.id} "${entry.concept.name}" (${entry.label})`).join(", ")}` : ""}` };
    }),
    ...(groups.length > 1
      ? [{ key: "groups", kind: "groups" as const, text: groups.slice(0, GROUPS_SHOWN).map((group) => `${group.length} around ${middle(group).id} "${middle(group).name}"`).join("; ") + (groups.length > GROUPS_SHOWN ? `; and ${groups.length - GROUPS_SHOWN} smaller` : "") }]
      : []),
  ];
}

/** The findings as the writer reads them. */
export function renderFindings(findings: readonly Finding[]): string {
  const of = (kind: Finding["kind"]) => findings.filter((finding) => finding.kind === kind).map((finding) => finding.text);
  const [topics, bases, terms, names, alone, groups] = [of("topic"), of("base"), of("term"), of("name"), of("alone"), of("groups")];
  return [
    ...(topics.length > 0
      ? [`These topics have no concept for what they are named after: ${topics.join("; ")}. When the name is an idea the sources teach, it is the first concept of its topic.`]
      : []),
    ...(bases.length > 0
      ? [`These words come up in several of your concepts, and no concept is named just that: ${bases.join("; ")}. Some are ordinary words; leave those. Where one is a base idea the others stand on, write it as its own concept, even when others mention it or join it to something else, and link the others to it.`]
      : []),
    ...(terms.length > 0
      ? [`The sources keep using these terms, and no concept's name has them: ${terms.join("; ")}. Some are only words that fall together, or a concept you have under another name; leave those. Where one is an idea of its own, and above all the other half of a pair you have one half of, write it.`]
      : []),
    ...(names.length > 0
      ? [`These names are long or join several things: ${names.join("; ")}. Read each with nothing beside it: would someone who knows the subject know what it is? If not, use the name the field gives it, or say what it belongs to; if it is two ideas, write two.`]
      : []),
    ...(alone.length > 0
      ? [`These concepts have no link. Read their own quotes and the passages named here again: a definition often says what a thing is a kind of, a part of or needed for, and that is a link.\n${alone.map((line) => `- ${line}`).join("\n")}`]
      : []),
    ...(groups.length > 0 ? [`The links fall into separate groups: ${groups.join("; ")}. Look for where the sources join one to another, often through a base idea.`] : []),
  ].join("\n\n");
}
