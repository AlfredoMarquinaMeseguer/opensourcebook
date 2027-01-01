# Practice payload

**This file is the contract.** It is the shape of `payload` for an output of
format `practice`, schema version 1, and of the change a person sends when
they turn something off or on. The engine writes it, its checks run over it,
and the web draws it. A change here is a change for every client; it gets a
new schema version, never a silent edit.

## In one paragraph

A practice is the sixth thing Open Sourcebook makes. It holds the
**inventory** of what the person's sources teach: **concepts**, each a name,
a sentence, a topic and the passages that teach it, and typed **links**
between them, each with why it is there and the passages that make it. Every
quote is checked word for word. The person's own agent writes it in one turn.
How many concepts there are comes from the sources, never from a count in
code. Once made it is fixed, except that the person can turn a concept off
and on, give it a better name, sentence or topic, and reject a link and take
that back. It asks no questions yet: the
inventory is what questions will be built on.

## Where it appears

| Where | What |
|---|---|
| `GET /v1/outputs/:id` | `output.type` is `"practice"`, `output.schemaVersion` is `1`, `output.payload` is a Practice. |
| `PUT /v1/outputs/:id/payload` | What the person turned off or on (below). Answers the output as kept. |
| `GET /v1/formats` | `practice` is `ready: true` when the person's agent is connected, else `ready: false` with `problem`. |
| A thread's spot | `{ "concept": "c2" }` or `{ "link": "l5" }`: the one the person has open. |

## Practice

```json
{
  "schemaVersion": 1,
  "title": "Motion",
  "about": "Speed, acceleration and how they are measured.",
  "concepts": [ /* Concept */ ],
  "links": [ /* Link */ ],
  "linkTypes": [ { "id": "prerequisite-of", "label": "is needed for", "directed": true } ],
  "editedAt": "2026-12-31T10:00:00.000Z"
}
```

- `concepts` are in the order the sources teach them.
- `linkTypes` holds the types its links use and how each reads from the first
  concept to the second, so a client needs no list of its own. `directed` is
  false when it reads the same both ways.
- `editedAt`, when present, is when the person last turned something off or on.

## Concept

| Field | What |
|---|---|
| `id` | `c1`, `c2`, …: never changes, and says nothing about order. |
| `name`, `detail` | The shortest name people know it by, and a sentence saying what it is. No two concepts share a name. |
| `group` | The topic it belongs to, one spelling for all of a topic. |
| `tracks` | `["theory"]`, or `["theory", "exercises"]` when the sources teach a method for it. |
| `cites` | The passages that teach it, 1 to 4, each with its `quote`. |
| `method` | The passages that teach how to do it: there exactly when `tracks` has `exercises`. |
| `active` | False once the person turned it off. |
| `position` | Its place in the order the sources teach it, from 1. |
| `made` | There exactly while the person's words differ from the maker's: the maker's `name`, `detail` and `group`, and in `support` what was judged of `cites` then `method` while the person's `detail` differs. |

## Link

| Field | What |
|---|---|
| `id` | `l1`, `l2`, … |
| `from`, `to` | Two different concepts, read from the first to the second. |
| `type` | An `id` in `linkTypes`. The types are one registry, `engine/src/engines/practice/graph/link-types.ts`. |
| `reason` | Why the two are connected, in a sentence, as the sources say it. |
| `cites` | The passages that make the connection, 1 to 4, each with its `quote`. |
| `active` | False once the person rejected it. |

A link counts as off when it was rejected **or** when either of its concepts
is off; `active` holds only what the person said about the link itself, so a
concept turned back on brings its links back as they were. A concept with no
link is right only when the sources leave it on its own.

## What the checks refuse

The writing tools answer each of these, and the whole is checked again before
it is kept: a quote not word for word in its passage; the same concept name
twice; a link to a concept that is not there, to itself, of no known type, or
that is there already (either way round, for a type with no direction); a loop
of `prerequisite-of`; words that point at what only the writer saw; anything
past a limit (`PRACTICE_LIMITS`). What is past a limit is said, never dropped.

Told to the writer and never refused: numbers the sources do not contain,
sources no concept cites, concepts with no link, and more than a quarter of
the links being of the type that says least (`MAX_RELATED_SHARE`).

Before it is finished, the writer is also shown what may be missing
(`engine/src/engines/practice/review.ts`): topics with no concept for the idea
they are named after, words several concepts use that no concept is named,
terms the sources repeat that no concept covers, names that are long or join
several things,
concepts with no link and where the sources name each beside another, and
links that fall into separate groups. Each is said once, and the writer
decides; code sees that a word comes up, not whether it is an idea. Names that
are long or join several things are pointed out as they are written.

An exact quote can still fail to support the link it is on. With "Check that
cites support what they say" on, each one is judged by the person's agent at
the end, as for the other shapes (`support` on the cite).

## Changing it by hand

`PUT /v1/outputs/:id/payload` takes only what changed:

```json
{ "concepts": [ { "id": "c2", "active": false } ], "links": [ { "id": "l5", "active": true } ] }
```

Either list may be left out, and what is not named stays as it is. A concept
also takes `name`, `detail` and `group`, each alone or together, or
`"putBack": true` for the maker's words:

```json
{ "concepts": [ { "id": "c2", "name": "Average speed" } ] }
```

The words are the person's from then on, and `made` keeps the maker's. Links
hold a concept's id, so they stay as they are. A verdict on a cite judged the
maker's sentence, so it goes while `detail` is the person's own and comes back
with the maker's. A topic typed as one that exists joins it.

Nothing else sent is read: no concept, link or cite can be added this way, and
a quote cannot be changed. An id that is not there, or words that are empty,
past their limit or another concept's name, answer `400 invalid_edit` and keep
nothing.

## Players

The web shows the concepts under their topics, each opening to its cites, its
method and its links, and all the links in one list, each with its reason and
quotes beside it so the person can judge it. An open concept can be changed in
place; one whose words are the person's says so and can be put back. Each
change is kept at once.
