# CLAUDE.md

Guidance for Claude Code sessions in this repo. The README covers what FinnDraw is, the layout
format and the MCP server; read it first. Decisions about FinnDraw as a product are in the
`platform` repo (`../platform/finndraw/README.md` and ADR 0021 in `../platform/adr/logistics/`),
with research on standard sizes in `../platform/finndraw/research/`.

## Layout

| Path | What's there |
|---|---|
| `src/model/` | The layout format and everything worked out from it, in plain TypeScript with no React or three.js: types, operations, racking geometry, bin derivation and the FinnWMS export, validation, checks against standards (`standards.ts`, `checks.ts`, with the `CHECKS` catalogue), temperature mapping (`mapping.ts`), logger files (`readings.ts`), time zones for their readings (`timezones.ts`: local times to instants across clock changes, times shown in a zone) and study results (`results.ts`), pictures to trace over (`underlay.ts`), the DXF reader (`dxf.ts`) and CAD drawings to trace over (`cad.ts`), swept paths (`swept.ts`) and the yard checks (`yard.ts`), writing layout files (`serialise.ts`), the round trip with FinnWMS (`finnwms.ts`: reading FinnWMS's layout answer, FinnWMS's limits and what its import refuses, `finnWmsRefusals`), the site generator (`generate.ts`: a site laid out from a brief, with its presets), sharing a view in a link (`share.ts`), dimensions and the automatic ones (`dimensions.ts`), printable sheets (`sheet.ts`: paper, scales, where the title block, the company's part of it, revisions, legend and the views beside the plan go), racking run elevations for sheets (`elevation.ts`), sections, dock face and wall elevations and details for sheets (`views.ts`), a mapping study's results on a sheet (`report.ts`: the summary and logger rows, the heat map a sheet draws, and how they fit the view), the bill of materials (`bom.ts`), comparing two layouts and what to colour on the plan (`compare.ts`), generated 3D solids, units |
| `schema/` | JSON Schemas for the layout (`layout.v1`), library components (`component.v1`) and the FinnWMS export (`wms-export.v1`) |
| `components/` | The component library, one JSON file per component, by family, and glTF models beside the components that use them |
| `samples/` | The samples, made by `scripts/make-sample.ts`: a small cold chain warehouse, the Sawley RDC (`scripts/sawley-rdc.ts`), a large grocery distribution centre estimated from aerial imagery of a real one, a cross dock from the site generator (`scripts/cross-dock.ts`) a hospital store (`scripts/hospital-store.ts`) and a fulfilment centre with a sorter and pick-to-light (`scripts/fulfilment-centre.ts`). Keep the Sawley sample's name generic: no retailer's name or branding in the repo. The script stops if a sample has any problem. `samples/dxf/` has small DXF files for the tests, written by `scripts/make-dxf.ts` |
| `src/editor/` | Editor state and tools, no React: `editor.ts` (state, undo, files, keys, pictures, readings import, heat map, the drawers on narrow screens), `samples.ts` (the samples on the File menu and the empty plan), `keep.ts` (the working copy and recent files in IndexedDB), `tools.ts`, `snap.ts` and `inference.ts` (snapping), `picture.ts` (reading a picture in the browser), `camera.ts` and `scene3d.ts` (three.js, with pictures, CAD lines, heat map sheets, dimensions and comparisons, and `snapshot3d` for a picture of it on a sheet; tested in Node in `scene3d.test.ts` with a stand-in renderer) |
| `src/ui/` | React components: the app shell, plan view (SVG, with pictures and CAD drawings under it and the heat map over it), 3D view, sidebar, properties, study results with the logger chart (`LoggerChart.tsx`), the readings and DXF import dialogs, status bar, help, the FinnWMS steps (`FinnWmsDialog.tsx`), the brief dialog (`BriefDialog.tsx`), Share a view (`ShareDialog.tsx`, and the viewer's header in `App.tsx`), the Frame button, dimensions drawn at screen or paper size (`Dimensions.tsx`), printing a sheet (`PrintSheet.tsx`: the sheet as SVG in paper millimetres, the print dialog, revisions; `SheetResults.tsx`: a study's results and heat map on it) and the bill of materials and comparing dialogs (`DrawingsDialogs.tsx`) |
| `src/components/ui/` | shadcn primitives copied from the logistics frontend |
| `mcp/` | The MCP server (a workspace package), built to `mcp/dist/finndraw-mcp.mjs` |

## Commands

```bash
npm install
npm run dev          # editor on :5173 (clashes with the logistics frontend and the IoT console)
npm test             # vitest: model, components, snapping, MCP tools
npm run typecheck
npm run build        # type-check, static site in dist/, then the MCP bundle
npm run build:mcp
npm run sample       # rebuild the samples in samples/
npm run models       # rebuild the example glTF models in components/
npm run check:components   # the component library on its own (scripts/component-check.ts, shared with the tests)
npm run bench        # time the model's work on the Sawley sample
npm run export:wms -- <layout> <dir>   # the FinnWMS export and layout for a file (FinnWMS's test data refresh runs it)
```

Contributors follow `CONTRIBUTING.md`; keep it, the issue templates in `.github/ISSUE_TEMPLATE/` and the
pull request template in step with these conventions. GitHub Actions is switched off on every
Finnlytics repo: never add a workflow.

Run one heavy command (install, build, test run) at a time.

## Conventions

- **Millimetres everywhere** in the model and the format. Units only change display and input
  (`src/model/units.ts`).
- **The model stays free of UI code.** The editor and the MCP server both call `src/model`
  operations (`addElement`, `updateElement`, `removeElement`), so a change to how elements are made
  belongs there, with a test.
- **Ids are stable.** Never regenerate an element's id; FinnWMS matches on them. Derived bin ids
  come from the run id, face, bay, level and position.
- **Format changes** go in `src/model/types.ts`, `schema/layout.v1.schema.json` and the README's
  format section together. Adding an optional field is fine within v1; anything that breaks an
  existing file needs v2, read alongside v1.
- **The FinnWMS export is a contract.** FinnWMS imports what `deriveWms` makes, described by
  `schema/wms-export.v1.schema.json`. Only add fields to it (and to the schema, in the same commit);
  never remove, rename or retype one. A breaking change is `wms-export` version 2. A new check in
  FinnWMS's `ExportChecks` gets the same rule in `finnWmsRefusals`, with a test, so a design is put right
  before the upload.
- **FinnWMS names.** Zone types, bin types, temperature zones and bin rules follow FinnWMS's
  vocabulary (`WmsVocabulary.cs` and the wms migrations in the logistics repo). Keep them lined up.
- **Component figures need a source.** Each clearance carries its source and a `confirmed` flag.
  Don't present an unconfirmed figure as a rule.
- **Racking types are shared with FinnWMS.** FinnWMS's site view copies FinnDraw's drawing code.
  Since open_tms #217 the copy draws a racking type it doesn't know as the nearest one it does
  (`rackingShape` and `RACKING_FALLBACKS` in `defaults.ts`, the same table in both) and an element
  type it doesn't know as the generic shape its fields give, so a new type is additive within v1.
  Give a new racking type its preset, label, geometry in `scene.ts`, bin test and a
  `RACKING_FALLBACKS` entry, and look presets up with `rackingPreset`, never `RACKING_PRESETS[...]`
  directly.
- **Kept in the browser.** The working copy and recent files go in IndexedDB through `keep.ts`,
  keyed by layout id and file name; localStorage keeps only preferences. Opening another site
  doesn't ask first when the current one is kept (`mayLeave` in `editor.ts`).
- **Reversing is approximate.** Swept path reversing (`reversePoints` and reversing `legs`) follows
  the back of the vehicle exactly and the tractor approximately. Anything that shows or reports it
  says so. Read a path's legs through `sweptLegs` and its end through `sweptEnd`, not
  `reversePoints` alone.
- **Vehicles** for swept paths and the yard checks are components in `components/vehicles/`, each
  figure in `clearances` with its source and `confirmed` flag, as for every other component.
- **Checks against standards** take their figures from `src/model/standards.ts`, each with its
  source, a `confirmed` flag (true only when the figure was read in that source) and what to check it
  against. A check reports what it looked at as well as what it flagged, and nothing says a layout
  complies with a standard. Every check has a test in `src/model/checks.test.ts` (the swept path geometry in `swept.test.ts`).
- **The site generator is deterministic.** `generateSite` takes ids from what each element is and
  the layout's id from the brief, and uses no time or chance, so the same brief gives the same
  file; a test holds it to that, and the presets must pass their checks with nothing unmet. Change
  a preset, or what the generator lays out (columns, offices, roads), and the cross dock sample
  changes with it (`npm run sample`). Everything it lays out has to pass the checks as they
  stand: the column grid is spaced from the racking check's own figures, for one. Columns in the
  outside walls are as thick as the wall, so they never reach the racking's clearances.
- **Narrow screens.** The tools panel is full at `xl`, a rail of icons with a drawer from `md`, and
  a drawer from the header below; the properties are a panel from `lg` and a drawer below. Touch
  goes through the same pointer handlers as the mouse (`pointerType` touch), with two fingers to
  pinch and pan. Test at 768 and 1024 px wide.
- **Touch.** Pixel tolerances on the plan go through `ed.px(n)` (or `ed.pxScale`), which grows them
  for a finger (`TOUCH_SCALE`); don't divide by the zoom directly. A tool that finishes on Enter
  gets the Finish bar on touch for free through `onEnter`.
- **Dimensions are drawing only.** The checks, the 3D solids (`sceneSolids`), the FinnWMS export and the
  bill of materials leave `dimension` elements out, and they offer no snap points. The 3D view draws
  them as lines and screen-sized figures of its own (`addDimensions` in `scene3d.ts`, from
  `dimensionDrawing`), not as solids, and can't pick them. Their fields (points with
  no width, no position) give FinnWMS's site view nothing to draw, so it skips them; keep it that
  way. Automatic dimensions carry `forId` and `measures`, move with that element (`movingTogether` in
  `geometry.ts`), go when it's deleted, and follow it when it's resized: `followDimensions` in `ops.ts`
  runs on every `commit` and `live` in the editor and every change in the MCP server, so a new way of
  changing an element needs nothing more. A new kind of automatic dimension needs its `measures` key
  in `dimensions.ts`, a case in `autoDimensions` and an entry in `AUTO_DIMENSION_TYPES` (which the
  properties' Add button and the MCP server read). Dragging a point of one drops its `forId`. Figures are drawn in the view's own
  units (`DimensionMarks`), never scaled with the plan.
- **Printing.** A sheet's views beside the plan (`panels`) are laid out by `drawingAreas` in
  `sheet.ts`; an elevation comes from `runElevation`, a section from `sectionView` (projecting `sceneSolids`, so what
  it shows is what 3D shows), a dock face or wall from `faceElevation` and a detail's window from
  `detailWindow` (all in `views.ts`; a circular detail keeps its labels and dimensions through `insideDetail` and
  `detailDimensions`, and places its tag with `detailTagPlace`; a detail dragged on the preview's plan, moved, or resized
  by a circle's edge or a rectangle's edge or corner, goes through `detailDragged`, and one drawn again by a drag, a circle from its middle out or a rectangle
corner to corner, through `detailDrawn`; either is put once, when the drag ends), drawn by `SheetPanelView` (`ViewDrawing` for the first three, the
  plan's own drawing for a detail), with sections and details marked on the plan by `SheetMarks`; a 3D view is
  a picture made by `snapshot3d`, reading its colours from an element in the light theme so it matches
  the sheet whatever the app's theme. A study's results view (`kind: 'results'`) is laid out by `resultsLayout` in
  `report.ts` (columns dropped and the text made smaller until every logger fits, with the chart when it can), draws
  its heat map over the sheet's plan and its details through `panelHeat`, and takes twice another view's room
  (`panelWeight`, with the plan at `RESULTS_PLAN_SHARE`). The layout's `titleBlock` widens the title block by `COMPANY_W`;
  "Keep for other sites" puts it in localStorage (a preference, not the layout). A sheet is drawn by
  `SheetSvg` in paper millimetres with `data-theme="light"` (and
  `data-print="mono"` for black and white, whose greys are tokens in `styles.css`), so it prints the
  same whatever the theme. The plan inside it is drawn by the plan's own `ElementShape` and `Labels`,
  at a quarter of a millimetre a unit. Printing puts the sheet at its true size in a `.fd-print-host`
  portal, sets `@page` to the paper, and the print styles hide everything else. Nothing goes to a
  server; the browser's print to PDF makes the PDF. Fit picks a standard scale (`STANDARD_SCALES`),
  never an odd one.
- **The bill of materials counts from the model.** Counts follow how `scene.ts` draws each racking
  type (frames, beams, lane uprights and rails), so what's counted is what's shown in 3D; change one
  and change the other, with a hand-checked test in `bom.test.ts`. Planning figures (row spacers per
  frame line, when pallets need supports, anchors a base plate) say so in their notes, and the ones with a
  source (bracing, frame bracing members and shims, `BOM_FIGURES`; dock bumpers, `DOCK_BUMPER` in `standards.ts`,
  placed by `bumperParts` in `scene.ts`, which the dock face, the 3D view and sections all draw) carry it on their lines with a `confirmed` flag, as components do.
  No prices; the CSV's part number column is left for the supplier.
- **The MCP server writes only valid layouts.** `change` in `mcp/src/server.ts` refuses a change that
  breaks the schema or adds an error `validateLayout` didn't find before (a dangling id, a door on a
  missing edge), and leaves the file as it was.
- **Undo and drags.** `begin` remembers the redo steps, whether the file was saved and the edit count,
  and `abandon` puts them back, so a cancelled drag changes nothing. `save` compares the edit count
  before and after writing, so an edit made while the file was written stays unsaved. Undo or redo during a drag, a 3D move or a
  drawing cancels it (`cancelGesture`) and goes no further.
- **Speed.** The Sawley sample (about 40,000 bins) is the yardstick: `npm run bench`, and the table in
  the README's "Speed on a big site", measured again when something big changes. Work done once per
  bin (zone lookup, rules, addresses) must stay cheap: use `zoneLocator`, `addressFormatter` and the
  rules cache in `runBins` rather than per-bin searches. The editor hands its export to the checks
  (`checkLayout(..., () => this.wms)`); don't derive it twice.
- **Accessibility.** Icon buttons get an `aria-label`; text boxes in a `Row` are named by its label.
  Keys the plan uses (Enter, Tab, arrows) go to a focused control first (`leaveToControl` in
  `editor.ts`). Every `--fd-*` drawing colour has to pass `src/styles.test.ts` in both themes: 3:1
  against the floor and canvas for lines, 4.5:1 against the canvas halo for label colours.
- **Comparing on the plan.** `ed.comparing` holds an earlier layout; `comparisonMarks` in
  `compare.ts` says what to draw and `CompareLayer` in `PlanView.tsx` draws it with the `--fd-diff-*`
  tokens, and `comparisonScene` gives the 3D view its colours and ghosts. It's never printed or saved.
  Comparing two files when neither is open (`compareFiles`) parks the open site in `ed.parked`, shows
  the later file read-only, and `endFileComparison` puts everything back; `load`, `mayLeave` and
  `safeToClose` all go through the parked site, so a new way to open or leave a site must too.
- **The viewer** (`#view`, `ed.readOnly`) changes nothing and keeps nothing: `commit`, `begin`,
  `setTool` and `autosave` refuse, the select tool only selects, and the properties sit in a
  disabled fieldset. A new way to change the layout must respect `readOnly`. A link carries the
  layout after `#view=` (`share.ts`, version `v1.`); changing that encoding needs a new prefix,
  read beside the old one, as links already sent keep working.
- **Editing in 3D** goes through the same model operations and `MoveDrag` as the plan; the 3D view
  only turns pointer positions into plan points. Drawing and reshaping stay in the plan. A cancelled
  pointer puts a move back (`cancelMove3d`).
- **The 3D view builds and highlights separately.** `build` makes the meshes when the layout, loads,
  theme, heat map, dimensions or a comparison change; selection and hover only call `highlight`, which
  recolours the parts it records per element. Don't add selection or hover to `build`'s triggers in
  `View3D.tsx`. Anything that reads the camera syncs it first (`syncCamera`), as the orbit camera can
  have moved since the last frame. Everything the view makes is disposed in `clear` or `dispose`
  (which also drops the WebGL context); caches (pictures, CAD lines, figures, the grid) let go of what
  a build no longer uses. A test for the view goes in `scene3d.test.ts`.
- **Nothing leaves the browser.** Pictures, DXF drawings and logger readings are read in the
  browser and kept in the person's layout file; the hosted app is static. Don't add anything that uploads them.
- **Big data in the layout.** Pictures (an `underlay`'s `dataUrl`), CAD drawings (a
  `cad_underlay`'s `paths`, `circles` and `texts`) and mapping `results` can be megabytes. Undo
  keeps each picture and drawing once (`snapshot()` in `editor.ts`), `MoveDrag` copies them
  shallowly, `layoutText` writes lists of numbers on one line, the MCP server's replies leave them out (`forReply`), and
  `layoutWithoutExtras` drops them for FinnWMS, which keeps layouts up to 5 MB.
- **Styling** follows the logistics frontend's design system: Tailwind with the semantic tokens in
  `src/styles.css`, shadcn primitives, lucide icons. Never hardcode a colour; drawing colours are
  `--fd-*` tokens defined for both themes, read by the plan through Tailwind classes and by the 3D
  view at runtime (`token()` in `scene3d.ts`). Inline styles only for computed positions, and for
  the heat map's cells, which mix the `--fd-heat-*` tokens with `color-mix`.
- **Code from Roughcut** keeps its notice: a header comment on each file and an entry in
  `THIRD_PARTY_NOTICES.md`.
- **Dependencies** are pinned to exact versions (`.npmrc` has `save-exact`), at least two weeks old
  when added.
- **Writing** (README, comments, commits): plain British English, no em or en dashes, no hype words,
  no AI attribution lines.
