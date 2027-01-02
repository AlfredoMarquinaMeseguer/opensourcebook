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
that back. The inventory never
holds a question: those are written while the person practises, a few at a
time, and kept beside it with their answers ("Practising", below).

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

## Practising

Questions are asked one at a time. Each has a **level** and is written for
one concept, its **target**, and may use one or two linked ones with it.
The person's answers move each concept up the levels until it is learned.
Only the track `theory` is asked on so far: questions answered without
calculating.

| Level | Name | A question is at it when it contains |
|---|---|---|
| 1 | Remember | a request for what the idea is |
| 2 | Understand | the idea in words or an example the source did not use |
| 3 | Apply | a case new to the person, which one idea settles |
| 4 | Analyze | several parts to tell apart or relate |
| 5 | Evaluate | a claim or a method, and what to judge it by |

The exact wording the writer gets is in
`engine/src/engines/practice/progression/levels.ts`.

### Progress

Where a concept stands is never stored. It is replayed from the log, which
is every answer and every time the person went on without waiting, by the
practice's **rule** (`progression/`). The rule's id and every number it uses
are copied into the practice when it begins, so a new default never moves
anyone who has started. Another rule is another entry in
`progression/registry.ts`.

The rule today is the **ladder**. A concept starts at level 1. Two right
answers in a row bring a question one level higher, and getting that right
moves it up. A wrong answer starts the count again and takes nothing away.
Every fifth question on a concept looks one level below, and only three
misses there, of the last five, take it down. An answer counts half for the
concepts a question used beside its target. At the top a concept has to be
right in three sittings, the second a day after the first and the third
three days after that; then it is `learned`, and stays learned whatever is
answered later. A day is 24 hours. Going on
without waiting opens one sitting early and is kept in the log.

### What is asked next

What is due comes first, then the lowest level. A concept just asked about
waits while about a third of the others are, and longer if it keeps being
missed; it is put off, never ruled out. Which linked concepts go with it is
chosen by code, not by the writer (`sets.ts`): links that suit the level,
links not asked about yet, and partners near the same level score higher.
Without a linked concept that fits, the question is on one. The question
picked is kept until it is answered, so every client shows the same one.

### The end

Once every concept that is on is learned the practice is `learned`, and asks
nothing until the person keeps going (`continue`). Then learned concepts are
asked at the top level, the one asked longest ago first, and no answer moves
them. That holds until another concept becomes learned, such as one turned on
since: then the end is reached again. When days were skipped, `summary.checkAt`
names a day to come back and check.

### How questions are written

In batches of up to 12, each one turn of the person's agent, as a job of its
own (`batch-maker.ts`). The first starts when the person begins, later ones
only after they have answered. A batch is what they would meet if they got
every question right. The next one starts before those written run out: when
what is left, if each is answered right, is no more than this person answers
in the time the last batch took, and one more. Each question is stored as soon as it passes its
checks, so the first is shown while the rest are written. A batch that fails
says why, and is tried again only when the person asks.

Writing uses the person's plan, so a practice writes only so many batches in
one visit without asking: its setting `batchesPerVisit`, 3 unless changed, 1
to 20, or 0 for no limit. Once all that can be asked of them is
answered it is `full`, and goes on when the person says so; it is not asked
again in that visit, whatever the setting is changed to. Going on without waiting for the next day does not raise
it, and trying again after a batch that failed is not counted. What a visit is
comes from the client, as an id of its own. On the web it lasts while the tab
is open, and no longer than the day.

A question is a quiz question (`quiz.md`), of a kind that suits its track,
with the quiz's checks and grading, and up to 5 cites. It is turned back when
it names a concept outside its target's, does not say what puts it at its
level, needs a calculation, or repeats another. Whether it really is at its
level is for the writer to judge; no check can tell. It keeps what each of
its concepts said when it was written. A question is left out once one of its
concepts is turned off or described differently, or one of its links is
rejected, and it fits again when that is taken back.

The routes are in `api.md`, "Practising"; the tables are in
`migrations/0025_practice.sql`, and what was added to them in those after it.

## Settings

| Setting | Heading | What |
|---|---|---|
| `batchesPerVisit` | Study pace | The batches above. On screen a batch is a round. |

They are set before it is made, as any shape's, and changed after with
`PUT /v1/outputs/:id/practice/settings`, for that practice alone. They are
declared in `settings.ts` (`PRACTICE_FIELDS`); a field added there shows in
both places, under the heading it names. Who made it is not changed there.

## Players

The web opens on practising: what it is before the first question, then each
question with its feedback at once, and the concepts it was on only after the
answer, since a name can give it away. While there is nothing to show it says
that questions are being written. When the visit is full it says so once, with
a button to keep going. When all that is left is waiting for
another day it names the concepts got right at the top that day and those that
come back next, says when, and offers to go on now. At the end it says how many
concepts and questions there were, and offers to keep going.

Above it all, a bar shows the share of the concepts at each level. Each level
has a `colorSlot` of the theme, and its number and name always stand with the
colour. Beside practising, it shows the concepts with where each stands, as a
list under their topics or as one map where each topic is an area
(`web/src/player/practiceMap.ts`). Either way a concept opens to its cites, its
method and its links. All the links are also in one list, each with its reason and
quotes beside it so the person can judge it. An open concept can be changed in
place; one whose words are the person's says so and can be put back. Each
change is kept at once. Its settings are in a tab of their own, in
the form the make sheet has, and are kept when saved.
