# FinnDraw

FinnDraw is a web app for designing logistics buildings and sites: warehouses, cross docks, yards
and stores. It's like SketchUp, but for logistics. You draw the building, put doors on its walls,
mark out zones, lay out racking runs of the right type and draw the yard, and FinnDraw works out
the bins, aisles and docks that come out of it.

It's built to work with FinnWMS, the Finnlytics warehouse management system. Everything you draw is
a logistics object with parameters (a racking run has a type, bays, bay width, depth and levels),
not free-form geometry, so a design exports as an open layout format that FinnWMS can import to set
up a facility's zones, aisles and bins and show the warehouse in 2D and 3D.

FinnDraw runs in the browser as a static site. There's no server and no account: designs live in
your browser while you work and in your own files when you save them.

## Running it

You need Node 20 or later.

```bash
npm install
npm run dev        # the editor on http://localhost:5173
npm test           # the model, component library, snapping and MCP server tests
npm run build      # type-check, then build the static site into dist/ and the MCP server
```

`npm run build` makes a plain static site in `dist/` with relative paths, so it can go on Firebase
Hosting or any other static host as it is. Nothing else is needed to host it.

## Using the editor

Open the sample (File, then "Open the sample warehouse") to see a small cold chain warehouse with
dock doors, chilled and ambient stores, a quarantine cage, an unknown goods area, selective racking,
a pick area with shelving and a yard.

- **Plan and 3D.** Draw in the plan; look at the result in 3D beside it, or switch to one view at
  the top. In the plan, scroll or two-finger drag to pan, pinch or use the mouse wheel to zoom, and
  drag with the right or middle button to pan. In 3D, drag to orbit, Shift or right drag to pan.
- **Tools** are on the left, each with a key: B building, D door, W wall, C columns, Z zone,
  R racking, A aisle, and O, G, P, T and M for roads, gates, parking, trailer bays and marshalling
  lanes. V or Space selects.
- **Snapping** follows SketchUp's habits: corners, midpoints and edges, the red and green axes from
  the last point, and points you hover over for a moment are tracked so you can line up with them.
  Racking runs snap an aisle's width in front of other runs. Arrow keys lock a direction; hold Alt
  to stop snapping.
- **Typed sizes.** Start drawing and type into the measurements box at the bottom right, then press
  Enter: `72m,48m` after the first corner of a building or zone makes a rectangle, `25000` gives a
  length, `12b` gives a run of 12 bays, and a typed offset places a door exactly.
- **Properties** of the selected element are on the right: every parameter, with the rules FinnWMS
  will use. With nothing selected it shows the site, the bin address pattern, what FinnWMS will get
  (zones, aisles, bins, pallet positions, docks) and any problems found.
- **Files.** Ctrl or Cmd+S saves to a file on your computer (in Chrome and Edge it saves back to the
  same file; other browsers download a copy). The design is also kept in the browser every few
  seconds. File, then "Export for FinnWMS", downloads the derived zones, aisles, bins and docks.

The keyboard button at the top lists every key.

## The layout format

The format is FinnDraw's contract with FinnWMS: our own JSON, version 1, described by the JSON
Schema in [`schema/layout.v1.schema.json`](schema/layout.v1.schema.json) and the TypeScript types in
[`src/model/types.ts`](src/model/types.ts). A file looks like this:

```json
{
  "format": "finndraw.layout",
  "version": 1,
  "id": "lay_4f9k2m0x7q",
  "name": "Leeds DC",
  "units": "mm",
  "site": { "id": "site_...", "name": "Leeds DC", "facilityCode": "LDS1" },
  "addressing": { "pattern": "{aisle}-{bay:2}-{levelLetter}{position}" },
  "elements": [
    { "id": "bld_...", "type": "building", "outline": [[0, 0], [72000, 0], [72000, 48000], [0, 48000]], "heightMm": 12000, "wallThicknessMm": 250 },
    { "id": "dor_...", "type": "door", "buildingId": "bld_...", "edge": 0, "offsetMm": 6000, "doorType": "dock", "doorNumber": "D01", "...": "..." },
    { "id": "rk_...", "type": "racking_run", "rackingType": "selective_pallet", "position": [9500, 16200], "bays": 9, "...": "..." }
  ]
}
```

The rules that matter:

- **Every length is in millimetres.** The units switch in the editor only changes what you see and
  type. Plan x is east, y is north and z is up; angles are degrees, anticlockwise.
- **Every element has a stable id**, made once and never changed. FinnWMS matches on these ids when
  a changed design is imported again, so it updates what's there rather than making it anew. Bins
  derived from racking get ids from their run, face, bay, level and position.
- **Elements** are `building` (an outline), `wall`, `column`, `column_grid`, `door` (on a building
  edge, `offsetMm` along it), `zone`, `racking_run`, `aisle`, and for the yard `gate`, `parking`,
  `trailer_bays`, `marshalling_lanes` and `road`.
- **Racking.** A run's `position` is its front left corner, standing in the aisle facing the
  racking. At rotation 0 the bays run east and the front faces south. Racking types are selective
  pallet, drive-in, push-back, pallet flow, cantilever, shelving and very narrow aisle. A run carries
  its bays, bay width, depth, upright height, level heights, single or back-to-back, positions per
  level, pallets deep, the pallet it's designed for and which way the pallet faces, the load height
  and weight, the aisles it faces, bay numbering (for odd and even sides) and bin rules.
- **Zones** have a type: ambient, chilled, frozen, quarantine, returns, unknown goods, restricted,
  staging, cross dock, hazardous, pick, bulk, receiving, packing and dispatch. Each type implies
  what FinnWMS needs (its zone type, temperature zone and range, whether stock there is pickable and
  allocatable, physical quarantine, restricted access, hazmat) and the zone can override any of it,
  along with default bin rules for the bins in it.
- **Dock doors** carry a door number, dock height, leveller, shelter, direction and the zone they
  open onto. In FinnWMS a dock is a bin, so each dock door becomes a `dock_door` bin.
- **Components** in the library can name a glTF model for a detailed 3D look. The format carries the
  reference; the 3D view draws generated geometry for now.
- Fields starting `x-` are extensions: kept, not read. A breaking change to the format means a new
  version, and readers keep reading the old one beside it.

### What FinnWMS gets

`deriveWms` in [`src/model/derive.ts`](src/model/derive.ts) (File, then "Export for FinnWMS", or
the MCP server's `export_wms`) turns a layout into what FinnWMS imports, with field names lined up
with FinnWMS's tables:

- **zones** with `zoneType`, `temperatureZone`, `temperatureRangeC`, `pickable`, `allocatable`,
  `quarantine`, `restrictedAccess`, `hazmatCertified`, limits and the polygon
- **aisles** with their code and zone
- **bins** with an address `label` from the pattern, `binType`, zone, aisle, `level`,
  `walkSequence`, `maxPalletPositions`, `maxWeightKg`, `maxVolumeCbm`, `singleOwner`,
  `singleLot`, `singleExpiry`, position and size. Rules come from the zone, then the run, then the
  level, then overrides for chosen bays and levels. Dock doors and marshalling lanes give bins too,
  and a zone with nothing in it (a quarantine cage) gets one floor bin.
- **docks** and **yard slots** (parking and trailer bays, for FinnYMS later)
- **warnings** about anything FinnWMS would refuse: bins outside a zone, clashing labels

The export is a versioned contract of its own, `finndraw.wms-export` version 1, described by
[`schema/wms-export.v1.schema.json`](schema/wms-export.v1.schema.json). A test checks that the
samples' exports validate against it and that the export has no field the schema doesn't name.
Within version 1 fields are only added, never removed, renamed or retyped, so a reader should ignore
fields it doesn't know. Anything that would break a reader becomes version 2. `validateWmsExport`
in [`src/model/validate.ts`](src/model/validate.ts) checks a file against it.

## Hosting

FinnDraw is hosted on Firebase, site `finnlytics-draw` in the `open-tms-marketing` project
(<https://finnlytics-draw.web.app>, and draw.finnlytics.com once its domain is set up). To deploy:

```bash
npm run build
firebase deploy --only hosting:draw
```

## The MCP server

FinnDraw has an MCP server so Claude (or another agent) can draw a site from a description, a floor
plan or a drawing. It works on a layout file on disk and uses the same model code as the editor, so
anything it makes opens in FinnDraw.

Build it and add it to Claude Code:

```bash
npm install && npm run build:mcp
claude mcp add finndraw -- node /path/to/finndraw/mcp/dist/finndraw-mcp.mjs
```

The tools are `describe_format`, `create_site`, `add_building`, `add_door`, `add_racking_run`,
`add_aisle`, `add_zone`, `add_yard_element`, `add_element` (anything else, as raw JSON),
`update_element`, `remove_element`, `list_elements`, `get_element`, `validate`,
`list_components` and `export_wms`. Relative file paths resolve against the folder the server was
started in. A change that would break the schema is refused and the file is left as it was.

Ask something like "make a 60 by 40 metre chilled warehouse with eight dock doors on the south wall
and back-to-back selective racking, and show me the bins", then open the file in FinnDraw.

## Contributing components

The component library is JSON in [`components/`](components/), one file per component, in a folder
for its family: `racking`, `doors`, `levellers`, `pallets`, `yard` and `structure`. Each one is a
parametric family member with defaults for the element it makes, and says where its figures came
from. If you need a component that isn't there (a particular racking maker's frames, say), add it
by pull request:

1. Copy the nearest file in the same folder and give it a new `id` (`family.name.region`, for
   example `racking.selective-pallet.na`).
2. Set `regions`, `defaults` (any fields of the element), `aisleWidthMm` for racking, and
   `sources`. Put each clearance or planning figure in `clearances` with its `source` and whether
   it's `confirmed` against that source, so the editor can say what to check it against.
3. Run `npm test`. A test checks every file against
   [`schema/component.v1.schema.json`](schema/component.v1.schema.json), that ids are unique, that
   any pallet or leveller it names exists, and that the element it makes is a valid layout element.

Please don't claim a maker's figures without a source, and don't use a maker's name for generic
figures. Load tables and clearances in particular need to come from the maker or the standard.

## Next steps

Not built yet, in no particular order:

- Checks against standards: dock door spacing, dock height range, sprinkler clearance, aisle width
  against a truck's turning space, temperature logger grids for mapping studies.
- Drawing glTF models from components in the 3D view.
- Mezzanines, conveyors, cold room panels and other objects from the research backlog.
- Editing in the 3D view (it selects; editing is in the plan).
- FinnWMS's import of the layout (that's FinnWMS's side).

## Licence

MIT, see [LICENSE](LICENSE). Some code is adapted from Harry Boyes's
[Roughcut](https://github.com/Haziba/roughcut), also MIT: the viewport camera, inference snapping
and guides, the measurements box, units, and saving and opening files.
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) lists the files and keeps Roughcut's notice.
