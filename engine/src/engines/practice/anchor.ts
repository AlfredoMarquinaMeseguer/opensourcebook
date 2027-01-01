/**
 * A spot in a practice in words (`FormatDefinition.describeAnchor`): the
 * concept or the link the person has open, as its player keeps it
 * (`{ concept }` or `{ link }`, an id).
 */
import type { AnchorWords, JsonValue } from "../../studio/types";
import type { PracticeCite, PracticeLink, PracticePayload } from "./contract";

export function practiceAnchor(practice: PracticePayload, at: JsonValue): AnchorWords | undefined {
  if (!at || typeof at !== "object" || Array.isArray(at)) return undefined;
  const concepts = Array.isArray(practice?.concepts) ? practice.concepts : [];
  const links = Array.isArray(practice?.links) ? practice.links : [];
  const name = (id: string) => concepts.find((concept) => concept.id === id)?.name ?? id;
  const says = (link: PracticeLink) => `${name(link.from)} ${practice.linkTypes?.find((type) => type.id === link.type)?.label ?? link.type} ${name(link.to)}`;
  const linkFact = (link: PracticeLink) => `${says(link)}: ${link.reason}${link.active ? "" : " The person rejected this link."}`;

  const link = links.find((entry) => entry.id === at.link);
  if (link) return { label: `at the link "${short(says(link))}"`, facts: [`The person is looking at this link between two concepts: ${linkFact(link)}`, ...quotes(link.cites)] };
  const concept = concepts.find((entry) => entry.id === at.concept);
  if (!concept) return undefined;
  return {
    label: `at "${short(concept.name)}"`,
    facts: [
      `The person is looking at this concept, in the group "${concept.group}": "${concept.name}: ${concept.detail}"${concept.active ? "" : " They turned it off."}${concept.made ? ` They changed its words; the maker wrote, in the group "${concept.made.group}": "${concept.made.name}: ${concept.made.detail}"` : ""}`,
      ...quotes([...concept.cites, ...(concept.method ?? [])]),
      ...links.filter((entry) => entry.from === concept.id || entry.to === concept.id).map((entry) => `A link here: ${linkFact(entry)}`),
    ],
  };
}

function quotes(cites: readonly PracticeCite[]): string[] {
  return cites.length > 0 ? [`It cites: ${cites.map((cite) => `"${cite.quote}"`).join("; ")}.`] : [];
}

function short(text: string): string {
  return text.length > 40 ? `${text.slice(0, 39).trimEnd()}…` : text;
}
