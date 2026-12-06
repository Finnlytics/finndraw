# Contributing to FinnDraw

Thanks for helping. FinnDraw is MIT licensed and contributions come in under the same licence. The
most useful things to send are components with good sources, corrections to a figure we've got
wrong, and bugs with a layout file that shows them.

Please read the [README](README.md) first: it covers what FinnDraw does and the layout format.
[CLAUDE.md](CLAUDE.md) has the conventions in more detail (it's written for Claude Code, but it's
the same rules for people).

## Running it

You need Node 20 or later.

```bash
npm install
npm run dev                # the editor on http://localhost:5173
npm test                   # every test: the model, components, snapping, the MCP server
npm run typecheck
npm run check:components   # the component library on its own
npm run build              # type-check, the static site in dist/ and the MCP server
npm run sample             # rebuild the samples (stops if any sample has a problem)
```

There's no CI: GitHub Actions is turned off for this repo, so please run `npm test` and
`npm run build` before you open a pull request and say in it that they pass. Don't add a workflow.

## What goes where

- `src/model/` is the layout format and everything worked out from it, in plain TypeScript with no
  React or three.js. The editor and the MCP server both call it, so a change to how elements are
  made or checked belongs here, with a Vitest test beside it.
- `src/editor/` is the editor's state and tools, without React. `src/ui/` is the React side.
- `components/` is the component library, one JSON file per component.
- `schema/` has the JSON Schemas for layouts, components and the FinnWMS export.
- `mcp/` is the MCP server.

## Adding a component

Components are JSON files in `components/<family>/`, checked against
[`schema/component.v1.schema.json`](schema/component.v1.schema.json). The README's "Contributing
components" section lists the families.

1. Copy the nearest file in the same folder and give it a new `id`: `family.name.region`, for
   example `racking.selective-pallet.na`. Use `global` when it isn't regional.
2. Set `regions`, `name`, a `description` that says what it is and where its figures came from, and
   `defaults` (any fields of the element it makes: a racking run's bay width, depth and levels, a
   door's width and height, and so on). Racking also takes `aisleWidthMm`.
3. Add `sources`: each `{ "title", "url", "confirmed" }`. Planning values with no maker behind them
   still get a source that says so, for example "Planning values, to be checked against EN 15620
   and a maker's tables", with `confirmed: false`.
4. Put each clearance or planning figure in `clearances`: `{ "name", "valueMm", "source",
   "confirmed", "note" }`.
5. Run `npm run check:components`. It checks the schema, that the file is in its family's folder,
   that the id is unique, that every figure has a source, that the pallet or leveller it names
   exists, that a glTF model it names is beside it and readable, and that the element it makes is a
   valid layout element. `npm run check:components -- --unconfirmed` lists every figure nobody has
   confirmed yet.

### The confirmed flag

`confirmed: true` means someone read that figure in that source: the page of the maker's data sheet
or the clause of the standard. A figure from a search summary, a reseller's page quoting a
standard, or memory is `false`, however sure you are. Please don't mark a figure confirmed without
reading it, and don't put a maker's name on generic figures. Load tables and clearances need to
come from the maker or the standard. The editor and the checks show unconfirmed figures with what
to check them against, so an honest `false` is far more useful than a wrong `true`.

### Models

A component can name a glTF model beside it (`"model": { "gltf": "name.gltf" }`): glTF 2.0, with
its buffers inside the file, in metres, y up, front facing +z. Materials named `fd:<token>` take
FinnDraw's drawing colours. Only send a model you made or that has a licence allowing it, and say
which in the pull request.

## Adding a check

Checks against standards live in [`src/model/checks.ts`](src/model/checks.ts) (the yard's in
`yard.ts`, mapping in `mapping.ts` and `results.ts`), and the figures they use in
[`src/model/standards.ts`](src/model/standards.ts).

1. Add the figure to `FIGURES` in `standards.ts` with its `source`, `url` if there is one,
   `confirmed` (true only if you read it in that source) and `checkAgainst`: what a designer should
   check the layout against before relying on it.
2. Write the check as a function that takes the layout and the `Collector`. Call `c.warn(checkId,
   message, elementId, figure)` for each problem and `c.summary(checkId, title, checked, note,
   figure)` once at the end, even when nothing was found: the summary says what was looked at and
   anything that couldn't be checked (no region, no truck on the aisle).
3. Call it from `standardsChecks`, and add an entry to `CHECKS` at the end of `checks.ts` in the
   same order. A test holds the two lists together.
4. Add tests in [`src/model/checks.test.ts`](src/model/checks.test.ts): one where it flags, one
   where it doesn't, and what the summary says.
5. Add a row to the README's table under "Checks against the standards".

A check never says a layout complies with a standard. It says what it checked and what it flagged.

## Correcting a standard figure

If a figure in `standards.ts` or a component is wrong, or you've read the source and can confirm it,
open an issue with the "Standard figure correction" template, or a pull request changing the figure,
its `source` and `confirmed`, and the test that uses it. Say which edition, clause or page you read.
We can't take figures from paywalled standards on trust, so a page reference helps.

## The layout format

The format is FinnDraw's contract with FinnWMS and with anyone else reading the files, so it changes
carefully:

- Lengths are millimetres everywhere in the model and the files. Units only change what's shown and
  typed.
- Element ids are made once and never change. FinnWMS matches on them. Bin ids come from the run
  id, face, bay, level and position.
- A format change goes in `src/model/types.ts`, `schema/layout.v1.schema.json` and the README's
  format section in the same pull request, and in `FORMAT_NOTES` in `mcp/src/server.ts` (what the
  MCP server's `describe_format` tool returns). Adding an optional field is fine within version 1.
  Anything that would break a file someone already has needs version 2, read alongside version 1.
- The FinnWMS export (`deriveWms`, `schema/wms-export.v1.schema.json`) only gains fields. Never
  remove, rename or retype one.
- New element types and racking types are additive: readers skip types they don't know. A new
  racking type needs its preset, label, geometry in `scene.ts`, a bin test and a `RACKING_FALLBACKS`
  entry.

## Code style

- TypeScript in strict mode, two spaces, single quotes, semicolons. Match the file you're in.
- Model code stays free of React, three.js and the DOM, so it runs in Node for the tests and the
  MCP server.
- Comments say why, in plain British English. No em or en dashes.
- Styling uses the Tailwind tokens in `src/styles.css` and the shadcn primitives in
  `src/components/ui/`. Never hardcode a colour: drawing colours are `--fd-*` tokens with a value
  for each theme, and `src/styles.test.ts` checks their contrast against the plan in both.
- Icon buttons get an `aria-label`. Keyboard users need to reach and work anything you add.
- Dependencies are pinned to exact versions and should be at least two weeks old. Please ask in an
  issue before adding one.
- Nothing leaves the browser. FinnDraw is a static site; don't add anything that uploads a layout,
  picture or reading.

## Tests

Tests are Vitest, beside the code (`*.test.ts`). Every bug fix comes with a test that failed before
it. The 3D view is tested in Node too (`src/editor/scene3d.test.ts`): it takes a stand-in renderer, so a
test can build it, pick in it and check what it disposes without a browser. Every check has tests in `checks.test.ts`. Tests use the real component library and plain
layouts built in the test, so they're quick (the whole suite runs in a few seconds).

## Pull requests

Keep a pull request to one change. Say what it does, why, and how you checked it (tests, and what
you tried in the editor). Fill in the template; it has a short list to tick.

## Licence

By sending a contribution you agree it's under the MIT licence in [LICENSE](LICENSE). Code adapted
from elsewhere keeps its notice in a header comment and an entry in
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
