# FinnDraw

![The Sawley RDC sample in FinnDraw: the site plan beside the 3D view, with 39,589 bins for FinnWMS](docs/screenshots/sawley-rdc.png)

FinnDraw is a web app for designing logistics buildings and sites: warehouses, cross docks, yards
and stores. It's like SketchUp, but for logistics. You draw the building, put doors on its walls,
mark out zones, lay out racking runs of the right type and draw the yard, and FinnDraw works out
the bins, aisles and docks that come out of it.

It's built to work with FinnWMS, the Finnlytics warehouse management system. Everything you draw is
a logistics object with parameters (a racking run has a type, bays, bay width, depth and levels),
not free-form geometry, so a design exports as an open layout format that FinnWMS can import to set
up a facility's zones, aisles and bins and show the warehouse in 2D and 3D.

FinnDraw runs in the browser as a static site. There's no server and no account: designs live in
your browser while you work (in its IndexedDB store, never uploaded) and in your own files when you
save them.

## Screenshots

The Sawley RDC sample in 3D: ambient and temperature controlled warehouses with about 39,000 pallet
positions, the dock doors along two faces and the yards around them.

![The Sawley RDC sample in the 3D view](docs/screenshots/sawley-rdc-3d.png)

The cold chain sample on the plan: chilled and ambient stores, the pick area, dock doors with their
dimensions, a temperature mapping study's loggers and a vehicle's swept path round the yard road.

![The cold chain sample on the plan](docs/screenshots/cold-chain-plan.png)

The cross dock sample, laid out by the site generator from its "Cross dock" preset.

![The cross dock sample in the 3D view](docs/screenshots/cross-dock-3d.png)

Printing a sheet: the cold chain sample's general arrangement on A3 at 1:500, with its legend,
revisions and title block.

![Printing the cold chain sample's general arrangement](docs/screenshots/print-sheet.png)

## Running it

You need Node 20 or later.

```bash
npm install
npm run dev        # the editor on http://localhost:5173
npm test           # the model, component library, snapping and MCP server tests
npm run build      # type-check, then build the static site into dist/ and the MCP server
npm run sample     # rebuild the samples and the test DXF files from scripts/
npm run models     # rebuild the example glTF models
npm run check:components   # check the component library, as the tests do
npm run bench      # time opening, checking and exporting the biggest sample
npm run export:wms -- samples/cold-chain-warehouse.finndraw.json out/   # the FinnWMS export and layout for a file
```

FinnDraw is open source (MIT) and contributions are welcome: [CONTRIBUTING.md](CONTRIBUTING.md) covers
running it, adding a component with its sources, adding a check, the format rules and the tests.

`npm run build` makes a plain static site in `dist/` with relative paths, so it can go on Firebase
Hosting or any other static host as it is. Nothing else is needed to host it.

## Using the editor

There are five samples on the File menu, under "Open a sample":

- **The cold chain sample**, a small made-up cold chain warehouse with dock doors (with shelters
  and wheel restraints), chilled and ambient stores behind cold room panels, a quarantine cage, an unknown goods area, selective
  racking, a pick area with shelving, packing benches under an office mezzanine, a charging area, a
  temperature mapping study of the chilled store and a yard. It also has dimensions on the building, a
  chilled run and its aisle, two sheets to print (the general arrangement, and the chilled store's
  racking in black and white at 1:200) and its first revision.
- **The Sawley RDC sample**, a large grocery regional distribution centre based on a real one near
  Sawley, Derbyshire: an ambient warehouse with 55 dock doors on two faces, a temperature controlled
  warehouse beside it with doors 56 to 80 and a frozen store inside, the office block, the trailer
  yards, the car park, the gatehouse, the sprinkler tanks and plant area, and the roads. Its
  dimensions are estimated from aerial imagery (dock door centres of about 3.7 to 3.8 m and 13.6 m
  trailers), not measured. The racking, zones and door use inside aren't visible, so they're a
  plausible layout rather than the real one. It gives FinnWMS about 39,600 bins, so it's also the
  sample to try a large site with.
- **The cross dock sample**, laid out by the site generator from its "Cross dock" preset (see
  below): 24 dock doors on two faces, in on the south and out on the north, two staging lanes
  behind each door, a little pallet racking in the middle, offices and welfare, and a yard with
  trailer parks and a road round to both aprons.
- **The hospital store sample**, a small made-up hospital stores building: shelving worked on
  foot, a pharmacy cold room behind cold room panels with a temperature mapping study, a
  controlled drugs cage of mesh walls with its own door, quarantine and returns, one dock door,
  packing benches and trolley bays for the wards, a van door for ward dispatch, and swept paths
  for its 3.5 t van backing onto the dock and up to the ward dispatch door.
- **The fulfilment centre sample**, a small made-up parcel fulfilment centre: pallet racking for
  reserve stock worked by reach trucks, a pick module of carton flow lit with pick-to-light on every
  level and shelving lit on the three levels between knee and shoulder, a put wall with put-to-light
  beside the packing benches, a conveyor from packing to a sliding shoe sorter, and the sorter's 18
  spurs reaching towards nine dispatch doors. Each spur is a staging bin for FinnWMS (`SRT-01` to
  `SRT-18`), and each lit position's bin says it has a pick or put light.

Every sample passes its own checks. `npm run sample` rebuilds them from
[`scripts/make-sample.ts`](scripts/make-sample.ts), [`scripts/sawley-rdc.ts`](scripts/sawley-rdc.ts),
[`scripts/cross-dock.ts`](scripts/cross-dock.ts), [`scripts/hospital-store.ts`](scripts/hospital-store.ts) and
[`scripts/fulfilment-centre.ts`](scripts/fulfilment-centre.ts),
and stops if a sample has a problem.

- **Plan and 3D.** Draw in the plan; look at the result in 3D beside it, or switch to one view at
  the top. In the plan, scroll or two-finger drag to pan, pinch or use the mouse wheel to zoom, and
  drag with the right or middle button to pan. In 3D, drag to orbit, Shift or right drag to pan,
  click to select (a see-through wall lets the click through to what's seen behind it), and drag a selected
element to move it. A move in 3D snaps as it does in the plan
  (the grabbed corner goes to corners, edges, axes and aisle guides; Alt stops it; Esc cancels), and
  the plan beside it shows the guides. Reshaping outlines and placing new things stay in the plan.
  Switching between Plan, Split and 3D keeps the plan on the same part of the site, fitted to its
  new size. The Frame button over each view frames the selection in both views, allowing for its
  height in 3D, or the whole site with nothing selected (F and Shift+F do the same).
- **Tablets, phones and touch.** Below 1280 px wide the tools are a column of icons on the left,
  the active tool's options sit over the plan, and the button at the top of the column opens the
  tools, options and the site's elements as a drawer. Below 1024 px the properties and checks
  open as a drawer from the header, and below 768 px so do the tools; on a phone the header drops
  the logo, redo, loads and theme buttons to fit. One finger draws, selects and moves as the
  mouse does, pans the plan when it starts on empty floor with the Select tool, and orbits in 3D;
  two fingers pinch to zoom and move to pan in both views. Once a finger touches the plan, the
  corner handles are twice the size and picking, snapping and the distance a drag must go before
  it counts reach two and a half times as far (a mouse puts them back), and while an outline, wall
  or path is part drawn a Finish and Cancel bar over the plan does what Enter and Esc do.
- **Racking on a mezzanine.** Draw a run on a mezzanine's deck and it stands on it; "Stands on" in
  its properties changes that. Moving the mezzanine moves the racking on it.
- **Tools** are on the left, each with a key: B building, D door, W wall, C columns, Z zone,
  R racking, A aisle, O, G, P, T and M for roads, gates, parking, trailer bays and marshalling
  lanes, J and S for kerbs and swept paths, and N, K, E and U for mezzanines, conveyors, equipment (packing benches, chargers, sprinkler
  tanks) and areas (MHE charging, ante rooms, offices, plant). H draws dimensions. V or Space selects. The Wall tool
  draws partitions, fire walls, mesh cages or cold room panels, and the Door tool puts doors in
  those walls as well as the building's outside walls, including high speed doors, strip curtains
  and cold room doors.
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
  same file; other browsers download a copy). Drop a layout file on the plan to open it.
- **Kept in the browser.** Every few seconds the design is kept in the browser's IndexedDB store,
  pictures, CAD drawings and readings included, up to 100 MB a site. File, then Recent lists the
  last eight sites kept, newest first, with any changes not saved to a file; opening one picks up
  where you left off (in Chrome and Edge, saving then goes back to its file). Opening another site,
  a sample or a new one never loses a kept site, so it doesn't ask first. A site too big to keep, or
  one the browser refuses (a full disk, a private window), says so in the header with a button to
  save it to a file, and the page asks before it closes. Nothing is uploaded. A copy kept by an
  earlier version (in localStorage, which holds about 5 MB) moves across the first time FinnDraw
  opens.

The keyboard button at the top, or ?, lists every key. With nothing drawn, the plan offers a blank
site, a picture to trace over, a site from a brief and the five samples.

## Drawings for contractors and suppliers

The Drawings menu (also in the viewer, so whoever you send a link to can print it too) has what goes
to a racking supplier, a builder or a door contractor.

### Dimensions

The Dimension tool (H) draws three kinds, snapping to corners, edges and points as every tool does:

- **Aligned** measures along the line between the two points clicked.
- **Linear** measures across the plan (x) or up it (y): move above or below the points to measure
  across, or to the side to measure up.
- **Running** measures from the first point to each of the others, as running (ordinate) dimensions do:
  click the points, then Enter.

Then click where the dimension line goes, or type its distance from the points. Select a dimension to
drag its points or the middle of its line, change its kind, offset or text, or see what it measures.
Figures are whole millimetres with no unit (or feet and inches), as drawings write them; where a chain
is too crowded at the plan's zoom, the figures that don't fit are left off until you zoom in.

A racking run, an aisle, a building, a zone or area, a mezzanine, a column grid, a wall, a piece of
equipment, a conveyor, a road, or a row of parking, trailer bays or marshalling lanes can be dimensioned for
you: select it and press Add under its properties. A zone or area gets its overall width and depth, and each
edge when it isn't a rectangle; a mezzanine and a piece of equipment their width and depth (a tank its
diameter); a column grid its spacings along the first row and up the first column; a wall its length, and
when doors are in it (cold room panels, a fire wall), the wall and its openings chained along the other side
from end to end, so each door's width and where it stands read off; a conveyor each straight length and its
width, on the side away from a sorter's chutes (a spiral its diameter); a road each straight length and its
width; and the yard's rows their bays or lanes along the front and their depth. A run gets its bays along the front, its length and its depth across the end (each row and
the flue for back-to-back); an aisle its clear width between the racking faces either side (not its own
edges) and its length; a building its overall width and depth, every edge of an outline that isn't a
rectangle, and its dock doors' centres running along each face with two or more doors, outside the
building and clear of the door numbers. Pressing it again replaces those dimensions and leaves the ones
you drew. They follow their element: moving it moves them, deleting it deletes them, and resizing,
reshaping or turning it (more bays, a building's corner dragged, a door moved along its face) takes their
points with it, keeping the offset and text you gave them. One that no longer applies goes (a run's bay
chain once it has more than 30 bays, a face's door centres once it has one door). Dragging one of an
automatic dimension's points makes it yours: it stays where you put it from then on. Dimensions are
kept in the layout and are drawing only: the checks and FinnWMS leave them out.

The 3D view draws dimensions too, as lines on the floor (or on the deck of the mezzanine the racking they
measure stands on), with figures that stay one size on screen and that are left off where they'd overlap,
as on the plan. The Dimensions button over the 3D view turns them off and on.

### Printing a sheet

Drawings, then "Print or save as PDF" (Ctrl or Cmd+P), shows the sheet as it will print, with its
settings beside it:

- **Paper**: A4 to A0, or US letter (ANSI A), tabloid (ANSI B), ANSI C, D and E, landscape or portrait.
- **Scale**: 1:100, 1:200, 1:500, 1:1000, or fit, which takes the largest standard scale (1:50 up to
  1:20,000, by way of 1:250 and 1:1250) at which everything drawn fits, so the sheet can still be
  measured with a scale rule. At a fixed scale that doesn't fit, it says which paper would; centre the
  sheet on the plan view to print part of a big site.
- **What it shows**: everything, racking only (the building, walls, columns, doors, racking, aisles,
  mezzanines and dimensions), yard only, or zones, or any element types ticked one by one. Pictures and
  CAD drawings traced over are never printed.
- **Colour or black and white**: black and white draws every colour as a grey, for a mono printer.
- **The title block**, bottom right: the site's name, the drawing's title, its number, the latest
  revision and its date, drawn by, the scale, the sheet size, a north arrow (from the site's north) and
  a scale bar. To its left go the revisions (latest first) and a legend of what's drawn, or in a strip
  above when they don't fit beside it whole (a narrow sheet, or an A3 with a company's title block).

- **Views beside the plan**: up to three more views, to the right of the plan on a landscape sheet and
  below it on a portrait one, each at a standard scale that fits (but the 3D view):
  - A racking run's **elevation**, seen from its front or back, shows its uprights, beams (decks on
    shelving, rails end on for drive-in and shuttle lanes, arms for cantilever), pallets and loads, with
    its bays and length along the bottom, its level heights up the left and its height up the right:
    what a racking supplier wants beside the plan.
  - A **section** cuts through the building along a line, across the plan or up it, looking either way,
    or at an angle: the direction it looks in degrees round from east (90 looks north; the cut turns about
    its middle) and how far it stands from the buildings' middle ("Through the selection" moves the cut to
    what's selected, at the same angle). Or drag the cut on the plan: "Drag the cut on the plan" beside a
    section, then drag across the sheet's plan from one side of what you want cut to the other. The section
    looks to the left of the way you dragged, through where the drag started, to a whole degree, and put
    square when it's within 3 degrees of a multiple of 45. Escape stops it. What it cuts through is drawn heavier,
    and what it sees beyond, up to a depth you set (6 m unless you change it; the walls always), fainter
    behind it. The cut walls' faces are dimensioned along the bottom and the heights of the walls,
    racking and any deck up the left. The cut is marked on the plan with its letter (A-A, B-B) and arrows
    the way it looks.
  - A **detail** draws part of the plan at a larger scale (1:5 to 1:200, or the largest its width fits),
    round the selection or the plan view, with its area marked on the plan and numbered. It's drawn in a
    circle or a rectangle ("Drawn in"); a new one is a circle, and one from a file saved before circles is a
    rectangle, as it was:
    - **In a circle**, the plan has a dashed circle round the area, and a short leader out from it at 45 degrees
      to a tag with the detail's number. When the sheet has a drawing number the tag is split across, the
      number above and the drawing number below. The leader goes up and to the right, unless that takes the
      tag off the plan's area; then up and left, down and right or down and left, whichever first keeps it on.
      On the sheet the view is a circle as wide as its space is wide or high, whichever is less, with the
      title and scale centred under it. "Across on the plan" is the circle's diameter, and picks the scale
      when it's set to fit.
    - **What a circle cuts**: lines and shapes are cut at the circle. A label is drawn only when it sits at
      least 3 mm of paper in from the edge, and a dimension only when its whole dimension line does (its
      extension lines can reach outside and are cut), so no figure is cut in half and nothing is measured
      that the detail doesn't show. A rectangle shows everything in its view, as before.
    - **Dragging it on the plan**: in the print dialog's preview, drag inside a detail's mark to move it, and
      drag a circle's edge, or a rectangle's edge or corner, to resize it about its middle. The edge follows the
      pointer, and the detail takes the standard scale whose size is nearest the size you dragged it to (its
      scale shows above it as you drag), so it grows and shrinks in the scales' steps. A rectangle keeps its
      view's shape: a side sets its width, the top or bottom its height, and a corner whichever of the two is
      larger. The scale is then left at Fit, with "Across on the plan" the circle's diameter (or "Width on the
      plan" the rectangle's width) at that scale. Escape during a drag stops it, and the drag is one step to undo. While a
      section's cut is being dragged, the details stay where they are.
    - **Drawing it on the plan**: "Draw it on the plan", in the detail's place in the dialog, draws it again
      by dragging on the preview's plan. A circle is drawn from its middle out to its edge, and a rectangle
      from corner to corner, centred between them and wide enough for the drag both ways. Either takes the
      standard scale whose size is nearest what you drew (its scale shows above it as you drag), with the scale
      left at Fit, as resizing does. A click instead of a drag moves its middle there and keeps its size. A
      new detail starts out this way: it sits round the selection until the next drag draws it, and Escape
      leaves it there.
    - **Picking it**: clicking a detail's mark on the preview, or a field in its place in the dialog, outlines
      it in the selection colour on the preview and rings its place in the dialog, scrolled into sight.
  - A **dock face or wall elevation** shows a building face or a wall with doors in it seen square on from
    outside (a wall from either side): the wall, each door's opening and its door, the dock shelters or
    seals round them, the leveller's lip at the sill, the bumpers either side of it and any vehicle restraint
    (a marker, not to size). On a building's face the floor inside is drawn as a dashed line at the dock height
    (the sill most of its dock doors share). The door centres and the face's length run along the bottom, the
    width over the first door of each size, and the sill (the dock height), door heads, shelters' tops and the
    wall's height up the left. Bumpers are 102 mm (4 in) deep, as MHI's Dock Planning 101 gives them; their
    250 by 500 mm face, 50 mm outside the leveller (or a 2 m space where there's none), is a planning size
    (`DOCK_BUMPER` in `standards.ts`). The 3D view and sections draw the same bumpers on the wall's outside face.
  - A **3D view** is a picture of the site from a direction you choose (degrees round from east and down),
    marked not to scale.
  - A temperature mapping study's **results** ("Study results", once a study has readings) put the study's report on
    the sheet; "Printing the results" under "Temperature mapping studies" has the detail. It takes twice the room of
    another view, and the plan half the sheet rather than 60%.
- **Your company's title block**: a company name, logo, up to four address lines, up to four fields of
  your own (Checked by, Approved by, Project) and the note at the foot. It's kept in the layout and
  widens the title block on every sheet; "Keep for other sites" keeps it in this browser, and "Use the
  kept one" puts it on another site.

The browser makes the PDF: in its print dialog choose Save as PDF, the same paper size and a scale of
100% (no fitting to the page), so the scale on the sheet measures true. FinnDraw sets the page size for
the sheet, and only the sheet prints. Nothing is sent anywhere. The editor keeps each sheet in the layout
(`sheets`), so it prints the same next time, and a layout can have several; the viewer keeps changes
only while the dialog is open.

### Revisions

The print dialog lists the drawing's revisions and adds one (number, date, by and what changed; it
suggests B after A, P02 after P01). They're kept in the layout (`revisions`), and the title block shows
the latest.

### The bill of materials

Drawings, then "Bill of materials", lists the racking and equipment in the layout, counted from the
model rather than typed in, with a CSV to send. No prices. What it counts
([`src/model/bom.ts`](src/model/bom.ts)), following how each racking type is drawn in 3D:

| Item | Counted as |
|---|---|
| Upright frames, by height and depth | One at each end of each bay, on each row: bays + 1 a row |
| Frames bought in parts | When a run with beams is set to frames bought in parts: two uprights a frame, a horizontal brace at the foot and the head, and a diagonal brace to each bracing panel, the panels about as high as the frame is deep (a planning figure) |
| Beam pairs, by clear length and the load on a level | One a bay, on every level above the floor (above the base, for mobile racking), on each row; the load is the level's positions, pallets deep and load weight |
| Decking panels | One a position on each beam level, when the run has decking |
| Pallet supports | Two a position on each beam level, when the pallet doesn't reach from beam to beam (its depth into the rack is less than the frame's), or when set |
| Base plates and floor anchors | A base plate under each upright (two to a frame, each lane upright, each cantilever column) and two anchors a plate (a planning figure, set per run) |
| Shims (packing plates) | An allowance of two 1.5 mm shims a base plate (a planning figure, set per run); how many are used depends on the floor |
| Spine and plan bracing | On drive-in, drive-through and shuttle racking, and on other racking when turned on: a braced bay in every five bays of each row, at least one, with a spine bracing set at its back (not on drive-through, open at the back) and a plan bracing set across its top (a planning figure) |
| Beam locks | One at each end of each beam: four to a beam pair; tie beams and back beams on lane racking |
| Load notices | One on each row's front, as EN 15635 asks for (not on shelving unless turned on) |
| Row spacers | On each frame line of a back-to-back run: one for every 3 m of frame height, at least two (a planning figure) |
| End-of-aisle barriers | At each end of a run open to the floor: not against another run, a wall or the building's outside wall |
| Upright guards | On each upright along a face worked by trucks (not very narrow aisle racking, which gets guide rails along its faces, in metres) |
| Drive-in, drive-through and shuttle | Uprights at each lane line, front and back and about every 2.5 m between; two rails a lane on each level above the floor; top tie beams; drive-in back beams |
| Push-back and pallet flow | A cart set (a cart for each pallet but the last) or a roller lane for each lane on each level |
| Mobile racking | One base a run |
| Carton flow | Frames, and a bed a bay on each level |
| Cantilever | Columns, arms (each taking half a bay's level) and a bracing set a bay |
| Shelving | Starter bays (one a row) and add-on bays, and shelves |
| Doors, levellers, shelters and seals, restraints | By type and size |
| Dock bumpers | Two a dock door with bumpers (by default every dock door with a dock height), 102 mm deep with a 250 by 500 mm face (a planning size) |
| Conveyors | Roller and belt by width, in metres; spirals, sorters and their chutes or spurs each |
| Mezzanines | Each deck with its rating, its floor area and its stair flights |
| Equipment | By type and size; battery chargers from charging areas too |
| Pick-to-light and put-to-light | One module a lit position |

A run's "For the bill of materials" properties change its decking, turn its pallet supports, row
spacers, end barriers, upright guards, load notices and down-aisle bracing on or off, say whether its frames
are bought in parts, and set the anchors and shims on each base plate; each shows its default. The bracing of
frames bought assembled (part of each frame), grout,
signs other than load notices, sprinklers, lighting and shuttle carriers aren't counted, and the list says
so. The CSV has a "Sources" column and an empty "Part number" column for the supplier to fill in.

Bracing and shims are counted with planning figures, and each line carries its sources (`BOM_FIGURES` in
`bom.ts`), listed under the bill of materials and in the CSV, with the planning figures marked as not
confirmed:

- **Shims.** BITO's shims for base plates are 1.5 mm and 4 mm thick, 120 by 105 or 150 by 105 mm, and
  BITO allows shimming up to 10 mm under a base plate, with longer anchors past that
  ([BITO](https://shop.bito.com/en-gb/p/shims-pv_9309/111137/588012)). SEMA says the codes of practice set
  no limit on the number of shims, makers usually allow 3, 4 or 5 in a stack, and the anchor's fixture
  thickness limits it ([Warehouse & Logistics News, 11 June 2024](https://warehousenews.co.uk/2024/06/is-this-your-problem-38/)).
  The allowance of two a base plate is ours, to check against the floor survey.
- **Bracing.** Spine bracing stands at the back of the rack and plan bracing between beams across the top,
  and bracing down the aisle raises the frames' capacity ([Stow, Palrack](https://stow-group.com/wp-content/uploads/2024/07/palrack_en.pdf));
  drive-in racks are braced across the top and in their rear plane ([Brown, Vautier and Shepherd, EQC,
  1990](https://www.eqc.govt.nz/assets/Publications-Resources/211-Seismic-Design-Concepts-and-Standard-Details-for-Drive-In-Pallet-Rack-Structures-compressed.pdf)).
  A braced bay in every five is ours: the racking maker sets the bracing from its design to EN 15512.
- **Frame bracing.** Bolted frames have bolted connections between their horizontal and diagonal bracing
  members ([Interlake Mecalux, bolted teardrop pallet racking](https://www.webstaurantstore.com/documents/pdf/brochure/interlake_mecalux_-_bolted_teardrop_pallet_racking_-_2025.pdf)).
  How they're counted is ours: a horizontal at the foot and the head of each frame and a diagonal to each
  panel, the panels about as high as the frame is deep so the diagonals run at about 45 degrees. The maker
  sets the real pattern (Z, D or K) and its spacing from the loads. Sizes are planning figures: the racking maker sizes the real parts and
checks the loads against EN 15512 or ANSI MH16.1.

### Comparing with a saved file

Drawings, then "Compare with a saved file", reads an earlier file (in the browser) and lists what
changed between it and the open layout, or between it and another file: elements added or removed,
moved or turned (and how far), resized or reshaped (which sizes, from what to what) and otherwise
changed, with changes to the site and new revisions. Elements are matched on their ids, which never
change, so it works between saved versions of one design; a click on an element shows it on the plan.
"Copy the list" copies it as text.

"Show on the plan" colours the changes on the plan itself and in the 3D view, against the open layout: added in green,
removed in red and dashed where it was, moved or turned in blue and resized or reshaped in amber (each
with its old place dashed behind it), and otherwise changed in purple. A legend in the corner gives the
counts, and Hide (or opening another site) takes it off. The colours are drawing tokens like the rest, in
both themes. In 3D, changed elements take their change's colour and see-through ghosts show where removed,
moved and resized things were.

With two files chosen (an earlier and a later one, neither of them the open site), "Show on the plan" sets
the open site aside and shows the later file read-only, coloured against the earlier one, with a header
saying which two are compared. Back (or Hide, or opening anything else) puts your site back exactly as it
was, with its undo steps, selection and unsaved changes; closing the page meanwhile still asks about it.

## Sharing a view

File, then "Share a view", makes a link that opens the site read-only, so you can send a design to a
colleague without the editor's tools. Nothing is uploaded anywhere:

- **A small site goes in the link itself.** The layout, without its pictures, CAD drawings or
  logger readings, is deflated and written after `#view=` in the link. Browsers never send the
  part of a link after # to a server, so the layout only goes where you send the link, and the
  page reads it in the colleague's browser. The five samples come to 3,000 to 10,000 characters.
- **A big site goes as a file.** Links over 60,000 characters can be cut short by mail and chat
  apps, so for a bigger site the dialog gives the viewer's own link
  (<https://finnlytics-draw.web.app/#view>) and the layout file to send with it; the colleague
  opens the file in the viewer (or drops it on the plan), and it's read in their browser.

What the viewer does: the plan and 3D views, Plan, Split and 3D, framing, loads, units and the
theme; selecting anything shows its properties (greyed out, so nothing can be changed) and the
checks list on the right as usual; a left drag on empty floor pans. What it doesn't do: no tools,
no moving, reshaping or deleting, no saving, and nothing is kept in the browser, so opening a view
never touches the sites you have kept. Pictures, CAD drawings and readings aren't in a link (send
the file for those), the heat map controls are greyed out with the rest of the properties, and a
link is the site as it was when it was made, not a live copy. Anyone with the link can see the
layout, so treat it as you would the file. "Edit a copy" leaves the viewer and opens the site in
the editor with an id of its own, kept in the browser from then on.

## Starting a site from a brief

File, then "New site from a brief" (or "A site from a brief" on an empty plan), lays out a whole
site from a few numbers, so a design starts close to right and you change it from there:

- **Kind**: a warehouse, a cross dock (doors on two faces, staging lanes, little storage) or a
  store (shelving worked on foot).
- **Size**: the footprint in m², or the building's exact width (along the south face) and depth,
  or the storage positions wanted (pallet positions, or shelf locations for shelving), or a size
  and positions. With only positions, the building is made big enough for them; with a footprint
  or a width and depth, a shortfall is reported, and so are dock doors that don't fit along the
  faces. A width and depth take the place of a footprint.
- **Clear height**, **dock doors** and **which faces** they're on (goods in on the first),
  **temperature zones** and their share of the storage floor, **racking type**, **aisle truck**,
  **yard size**, sprinklers and region.
- **Columns** (on by default, off for a store), **offices and welfare** (on by default, sized by the
  office staff and the busiest shift when given), a **pick mezzanine** of a given area, and a
  **sorter** with a given number of spurs.

The dialog shows what the brief gives as you type (the building, positions, levels, aisles, doors
and bins, anything it couldn't fit, and whether the checks flag anything), with four presets to
start from:

| Preset | Brief |
|---|---|
| Small cold chain DC | 4,000 pallet positions, 11 m clear, 8 dock doors on one face, chilled 60%, frozen 20% and ambient 20%, selective racking, reach trucks, a small yard |
| Cross dock | 24 dock doors on two faces, 400 pallet positions, 9 m clear, a large yard |
| Large ambient RDC | 40,000 pallet positions, 14 m clear, 40 dock doors on two faces, reach trucks, a medium yard |
| Store backroom | 500 m², 4.5 m clear, shelving, a cold room (20%), a roller shutter for deliveries, no yard |

How it lays a site out ([`src/model/generate.ts`](src/model/generate.ts)):

- **Racking** from the library component for the type and region. Levels go at the component's
  pitch up to whichever is lower: the truck's lift height, or the clear height less 300 mm to the
  sprinkler deflectors, the regional sprinkler clearance and the load. Aisles are the component's
  width, or wider when the truck needs more by the aisle width check's formula. Runs stand with
  their aisles running away from the goods in face (along the faces in a cross dock): a single run
  against each side, back-to-back runs between, with odd bays on one side of each aisle and even
  on the other, so every bin label is unique.
- **Dock doors** at 4,000 mm centres (4,267 mm, 14 ft, in North America), with the region's dock
  door, shelter and restraint. With one dock face, goods in takes the first half of the doors and
  dispatch the rest; with more, goods in is on the first face. A floor 15 m deep inside each dock
  face (6 m in a store) holds the receiving and dispatch zones, with truck charging at the start of
  the goods in face. A cross dock has two staging lanes behind each door instead.
- **Temperature zones** side by side across the aisles at their shares, with 150 mm cold room
  panels (200 mm next to frozen) wherever a cold zone meets another zone or open floor, and a high
  speed door in (a hinged cold room door where there's no truck).
- **Columns** stand in the flues of back-to-back runs, widened so each row keeps 2% of its
  uprights clear of them (the racking to columns check's figure), every few back-to-back runs
  across the aisles (about 24 m) and every few bays along them (about 12 m, a whole number of
  bays, so each stands where an upright would). So they miss the aisles and the checks pass. A block
  with no back-to-back runs (a cross dock's little racking, a narrow cold store) is left a clear span.
  The outside walls have columns too, as thick as the wall so they stand inside its line: at the
  corners, where the grid's lines meet the walls at the ends of the aisles, and at the grid's spacing
  along the walls beside them (about 12 m apart with no grid). One that would stand in a door's
  opening moves along the wall to the nearest gap, or is left out. Over a dock floor the grid's lines
  carry on at its spacing, at least 6 m in from the dock wall (clear of the levellers) and short of a
  sorter; a cross dock's floor, all staging lanes, has none.
- **Offices and welfare** at the end of the goods in face, as deep as its dock floor: 12 m and 9 m
  along the face (6 and 5 m for a building under 3,000 m² or 1,500 positions, 3 and 4 m in a
  store), with the staff entrance into the offices. The dock floor's zones stop short of them. Given
  the office staff and the people on the busiest shift, they're sized at 10 m² a person for offices
  and 2 m² for welfare (canteen, lockers and toilets), in half metres and at least 3 m along the
  face. Those are FinnDraw's planning figures, not a standard's: check offices against the British
  Council for Offices' occupancy guide and welfare against the Workplace (Health, Safety and Welfare)
  Regulations 1992 or the local equivalent.
- **A pick mezzanine**, when the brief gives its area: a deck from the library over the first
  ambient zone at the far end of its aisles, with shelving on it (aisles M01, M02 and so on along
  the deck's long side, each location taken at 40 kg so the deck's rating holds), packing benches
  under it, its stairs at the side, and a cross aisle between it and the racking. It's its own
  pick zone. It needs room for shelving on the deck under the sprinklers, so a low building or a
  cross dock says it couldn't fit one.
- **A sorter**, when the brief gives a number of spurs: the library's sliding shoe sorter along the
  inner edge of the dispatch floor (the second dock face, or the dispatch half of the only one),
  its spurs reaching towards the doors, in a band added to that floor so the floor in front of
  the doors stays as deep. The face is made long enough for the spurs; each is a staging bin for
  FinnWMS.
- **The yard**: an apron in front of each dock face as deep as the apron check asks for the
  region's design vehicle, trailer bays beyond the goods in apron (half, one or one and a half per
  dock door), a car park on a face without doors or a road, a gate, and a road from the gate along
  the goods in apron, round the end of the building and along every other dock face's apron (a
  cross dock's outbound apron too); a dock face beside the gate gets a branch of its own.
- **Checks.** It runs every check on the result. The presets pass with nothing flagged, and a
  brief that can't be met says what it couldn't fit (doors that would stretch the building past
  about four times as long as it's deep, positions that don't fit a footprint, a clear height too
  low for the dock doors) rather than failing.
- **The same brief gives the same site**: ids come from what each element is, and the layout's id
  from the brief, which the layout keeps in `meta.generatedFrom`. The editor gives an opened site an
  id of its own, so laying out the same brief again never replaces a copy kept in the browser.
- **Not laid out**: columns over a dock floor on a face along the aisles (only the faces at their
  ends get them), conveyors other than the sorter, a sorter's induction, two-storey offices, and
  mapping studies (plan one from a cold zone's properties). Figures are planning figures for a first
  layout, not a design.

## Tracing over a picture

To redraw a real site, trace over a picture of it: a floor plan, a drawing or an aerial screenshot.
File, then "Trace over a picture" (or I, or drop the picture on the plan), lays it under the plan
and starts setting its scale:

1. Click two points on the picture a known distance apart (the ends of a dimension line, a wall of
   known length, a trailer at 13.6 m) and type the real distance, such as `100m`, then Enter. The
   first point stays where it is.
2. "Straighten" turns the picture so a line you click along (a long wall) runs straight across or
   up the plan. Q turns it a quarter, and the properties take an exact angle.
3. Drag it into place, set how solid it looks, then tick "Locked" so it can't be picked or moved
   while you draw over it. It can be picked again from the outliner, under Pictures.

The picture never leaves your browser: it's read and scaled there and kept in the layout as an
`underlay` element. Very large pictures are scaled down to 4096 pixels on the long side and stored
as WebP or PNG, whichever is smaller, keeping each picture under about 1.1 MB (1.5 MB of base64 in
the file). Untick "Keep the picture in the file" for a lighter file: the layout then keeps only the
file name, size and placement, and FinnDraw asks for the picture again when the file is opened.
The 3D view lays the picture on the ground; the checks, the 3D model and FinnWMS leave it out.
PDF plans need saving as an image first.

## Tracing over a CAD drawing

If the site has CAD drawings, use them: they're to scale already. DWG, AutoCAD's own format, is
closed, so export a DXF from your CAD tool (AutoCAD, BricsCAD, DraftSight, LibreCAD, Revit and
most others save as DXF; choose an ASCII DXF). Then File, then "Trace over a picture or DXF" (or I,
or drop the file on the plan). The file is read in your browser; nothing is uploaded.

1. **Units.** FinnDraw reads them from the file's header (`$INSUNITS`). When the file doesn't say,
   it guesses from the drawing's size (a building is metres to kilometres across) and from
   `$MEASUREMENT` (imperial or metric), and says so. You can change them.
2. **The scale is checked** two ways before it goes on the plan: the drawing's size at those units
   (a 4 cm or 400 km building is wrong), and its dimensions. Where a dimension shows a figure,
   FinnDraw compares it with the distance between the points it measures. Figures in millimetres on
   a drawing in metres still match; figures that don't match in any unit are flagged, with the
   units they'd suggest.
3. **Layers.** Each layer becomes lines to trace over, walls, columns, or is left out. Layer names
   suggest it (`A-WALL` makes walls, `S-COLS` or `Columns` makes columns, `Defpoints` and layers
   switched off in the drawing are left out). A wall drawn as its two faces (parallel lines 50 to
   700 mm apart) becomes one wall along the middle, as thick as the gap; a long single line becomes
   a 200 mm wall. Each block, closed outline or circle up to 2 m across on a column layer becomes a
   column its size, turned as it's drawn (the smallest rectangle round it; under half a degree
   counts as square).

The drawing goes on the plan as a `cad_underlay` element, its bottom left corner at 0,0 on an empty
site. Its lines snap as you draw over them (line ends, corners and the lines themselves). Select it
to set the scale from two points and a known length, straighten it, hide layers, change how solid
it looks, and lock it. The 3D view draws its lines on the ground; the checks, the 3D model and
FinnWMS leave it out.

FinnDraw reads LINE, LWPOLYLINE, POLYLINE (not meshes), CIRCLE, ARC, ELLIPSE, SPLINE, TEXT, MTEXT,
ATTRIB, LEADER, INSERT (blocks, nested, with arrays and mirrored blocks) and DIMENSION (drawn from
its block). Curves become short straight lines. Paper space, hatches, images and 3D solids are left
out, and the import says how many of each. The reader is FinnDraw's own
([`src/model/dxf.ts`](src/model/dxf.ts)), not a library: those entities are a small part of DXF,
and the npm DXF parsers were either unmaintained (`dxf-parser`'s last release was in 2022) or
brought rendering code FinnDraw doesn't need. Three small test drawings are in
[`samples/dxf/`](samples/dxf/), written by [`scripts/make-dxf.ts`](scripts/make-dxf.ts).

## The yard

The yard is drawn with roads, gates, parking, trailer bays, marshalling lanes and kerbs (J; click
the first point again to make a kerbed island), and FinnYMS will work from the same layout. Three
checks look at it against the vehicles that use it.

- **Swept paths.** The Swept path tool (S) draws the path the front of a vehicle takes through the
  yard: click along it, then Enter. FinnDraw rounds the corners to the vehicle's tightest turn and
  drives the vehicle along it: the middle of the steering axle follows the path, the drive axle
  follows at the wheelbase and the trailer's axles follow the kingpin, as swept path software does
  at low speed. The plan shades where the body goes, draws the tracks of its outside corners and
  wheels, and marks in red where it hits a building, wall, column, kerb, parking or trailer bay
  (not the bay the path starts or ends in), gate post or equipment. A turn too tight for the legs
  either side, or a trailer past 90° to its tractor, is flagged too.
- **Reversing.** Press R where the vehicle stops, then click where the back of the vehicle (the
  trailer's back) goes, ending at the outside face of a dock door, then Enter; or "Add a reversing
  leg" on a swept path already drawn. That's the usual approach: drive past the door, stop, and
  back round onto it. Reversing, the trailer's axles trail the back of the trailer, so the
  trailer's line follows from the drawn line exactly; the tractor is taken to point along the
  kingpin's path, which is exact with the fifth wheel over the drive axle and close otherwise. That
  part is an approximation, said so wherever it's shown, and the tractor's steering isn't checked
  reversing: holding the back exactly to a drawn line makes the tractor swing harder than a driver
  would. Corners of the reversing leg are rounded to the tightest turn the trailer can hold (no
  tighter than a steady 60° between tractor and trailer, FinnDraw's own limit), tighter ones are
  flagged, and so is a reversing leg that starts across the trailer (more than a 15° swing of the
  tractor). The properties say which dock door it backs onto, how square and centred it arrives,
  and whether it's a sight side reverse (the back swings to the driver's side, so they see it come
  round) or blind side, for the region's cabs: right-hand drive in the UK, left-hand drive in North
  America, the EU, Latin America and the Middle East.
- **More legs.** R again while reversing stops there and drives forwards (the steering axle on the
  path again), and R again reverses once more, so a shunt (back, forward to straighten up, back
  again) is one swept path; R on a leg with no points yet takes it back off. On a path already
  drawn, "Add a forward leg" or "Add a reversing leg" carries on from where it ends, and "Remove
  the last leg" takes one off. Each leg sets off from where the last stopped, the plan shows where
  the vehicle stopped as a dashed outline, and every leg's corners and starting swing are checked:
  a forward leg that sets off further round than the steering lock (the angle at the steering axle
  on the vehicle's tightest turn) is flagged.
- **Reversing onto dock doors, level doors and into trailer bays.** For each swept path whose last leg reverses:
  the dock door it backs onto (or how far it ends from the nearest), whether one back corner of the
  trailer stands further out than the leveller's lip allows (8 in, from MHI's figures), whether
  it's further off the door's centre than half the difference between the trailer's and the
  leveller's widths, whether it stops further out than the lip reaches, and sight or blind side.
  A path that ends with the back of the vehicle in a trailer bay (or an HGV parking bay) backs into
  that bay instead: it says which, and flags a trailer (or the whole vehicle, for bays with
  tractors and HGV parking) left more than 100 mm outside the bay's lines. A van can back up to a
  level door in an outside wall (a roller shutter, high speed door or strip curtain) instead: it
  says which, and flags only the back going into the wall, as there's no leveller.
- **The apron in front of dock doors.** The clear depth straight out from each dock door, across
  its width, to the nearest obstacle or the site boundary, against the yard's design vehicle: its
  length plus room to manoeuvre. Trailer bays that start at the dock are where the trailers stand,
  so they don't count. Where a door's apron is short and a reversing swept path backs onto it
  clear, the warning says so: that approach may work, to be confirmed with swept path software.
- **Trailer bays.** Bay length against the trailer (or the whole vehicle, for bays marked for
  whole vehicles and HGV parking) and the regional bay width.

The yard's design vehicle is set under Site; by default it's the region's usual one. The vehicles
are library components in [`components/vehicles/`](components/vehicles/), each figure with its
source and whether it was read there:

| Vehicle | Figures | Source | Confirmed |
|---|---|---|---|
| Articulated lorry, 16.5 m (EU and UK) | 16.5 m long, 2.55 m wide, turns within a 12.5 m outer and 5.3 m inner circle, kingpin to rear 12 m | Directive 96/53/EC Annex I; UK Construction and Use Regulations 1986, regulations 7 and 13A | Yes |
| | Overhangs, 3.8 m wheelbase, 7.8 m kingpin to bogie | FTA Design Articulated Vehicle (2016), read in Amey's copy | Yes |
| | Steering axle's tightest path 10.8 m | Worked out so the outside front corner sweeps the 12.5 m circle | No |
| Tractor-trailer, 53 ft (WB-67, North America) | 73.5 ft long, 8.5 ft wide, 4 ft front overhang, 45.5 ft kingpin to tandem, 45 ft design turning radius | AASHTO Green Book via FHWA's Truck Parking Development Handbook, the Freight Curriculum and Portland's truck design guide | Yes |
| | 41 ft centreline turning radius | AASHTO via TxDOT and Iowa DOT, not read cleanly | No |
| Van, 3.5 t, long wheelbase (rigid) | 6.85 m long, 1.99 m wide, 4.325 m wheelbase, 1.0 m front overhang, 14.6 m kerb to kerb turning circle | The maker's figures for a long wheelbase 3.5 t chassis cab, as listed by CarExpert | Yes |
| | 1.5 m rear overhang (from the length; the listing's own figure doesn't add up), steering axle's tightest path 6.6 m (from the turning circle, taking a 1.72 m track) | Worked out | No |

## Checks against the standards

The checks list on the right runs as you draw, and the MCP server's `validate` tool returns the
same. Each problem names the figure it used, where the figure came from and whether it's confirmed
(read in that source). An unconfirmed figure says what to check it against, such as EN 15620,
MH16.1, EN 12845 or the maker's drawings. Under the problems, "What was checked" lists every check,
how many things it looked at and anything it couldn't check (a site with no region, an aisle with no
truck). FinnDraw never calls a layout compliant: it says what was checked and what was flagged, and
a racking, fire or dock specialist should still check the design.

| Check | Figure | Source | Confirmed |
|---|---|---|---|
| Dock door centres | 3658 mm (12 ft) in North America; 3500 mm in Europe and the UK | MHI Dock Planning 101; European figure is common practice | NA yes, EU no |
| Dock height | 1168 to 1321 mm (46 to 52 in) in North America; 1100 to 1300 mm in Europe and the UK | MHI Dock Planning 101 | NA yes, EU no |
| Door clear widths | Dock doors 2743 mm (9 ft) NA, 2400 mm EU; personnel doors 815 mm (32 in) NA, 800 mm UK and EU | MMH; ADA 2010 404.2.3; Approved Document M | NA yes, UK and EU no |
| Top of load to sprinkler deflectors | 457 mm (18 in), where the building has sprinklers | NFPA 13 (2007) 8.5.6.4 via an OSHA interpretation; a placeholder outside North America until EN 12845 is read | NA yes, elsewhere no |
| Flue spaces | Longitudinal 152 mm NA, 150 mm elsewhere, between the rows of a back-to-back run and between separate runs standing back to back (backs within 1 m); transverse 76 mm NA, 75 mm elsewhere, between loads in a bay and between the loads of runs standing end to end (within 1 m: the gap, plus each end bay's upright and space to its first load) | Reseller and code citations of NFPA 13 and EN 12845 | No |
| Aisle width for a truck | Toyota's right-angle stacking aisle (Ast) from the truck's Wa, x and b13 and the pallet of the racking facing the aisle | Toyota aisle width guide | Formula yes; the stock truck profiles are typical figures, not a maker's |
| Lift height | The top level of racking facing an aisle against the truck's lift | The truck profile | |
| Racking overlaps | Racking runs into building walls, walls, columns, doors, other racking or placed equipment | Geometry | |
| Racking to walls | 2% of the upright height from a wall behind or in front of a run, 5% at the end of a run | RMI and ANSI seismic separation guidance, as cited by Damotech | No |
| Racking to columns | The same 2% and 5% to the nearest column | As racking to walls | No |
| Columns in aisles | A column standing in an aisle, the width left beside it, and the truck's Ast when the aisle has a truck | Geometry; Toyota's aisle width guide | Formula yes |
| Racking on a mezzanine | The run's full load over its footprint against the deck's rated load; runs off the edge of the deck; floor racking reaching into a deck above; uprights above the building | The deck's rating as entered | |
| Temperature mapping grid and heights | A logger every 5 to 10 m; at floor, 1.2 m and 3.0 m up to a 3.6 m ceiling, a vertical array above | WHO TRS 992 Annex 5, Supplement 8 | Yes |
| Temperature mapping results | Readings outside the zone's range, loggers with no readings, readings shorter than the planned study | The zone's range | |
| Swept paths | Where the vehicle's body hits something, turns too tight, and jackknifing; each reversing leg's swing at the start; each later forward leg setting off past the steering lock | The vehicle profile | See the vehicles above; reversing is approximate |
| Reversing onto dock doors and into bays | One back corner at most 8 in (203 mm) further out than the other; off centre at most half the trailer's width less the leveller's; stopping within 12 in (305 mm) of the wall | MHI Dock Planning 101: a 16 in lip projects 12 in past 4 in bumpers and must reach 4 in into the truck (ANSI MH30.1) | Yes, with FinnDraw's reading of the lip figures |
| Dock shelters and seals | Neighbouring shelters overlapping at the door centres; a seal under 20 in (508 mm) deep for an edge-of-dock leveller | Geometry; MHI Dock Seals and Shelters 101, read in a search summary | Seal depth no |
| Apron in front of dock doors | Twice the vehicle plus 5 to 15 ft by door centres in North America; 25 m for a 16.5 m artic (its length plus 8.5 m) elsewhere | Rite-Hite quoting the ATA; ARMO's loading bay planning manual | Yes, with FinnDraw's reading of the 5 to 15 ft range |
| Trailer bays | 12 ft wide and 74 ft long for tractor-trailers in North America; 3.5 by 17 m in Europe and the UK | FHWA Truck Parking Development Handbook; Thurrock Council's parking standards | Yes (one UK council's standard for Europe) |

The figures live in [`src/model/standards.ts`](src/model/standards.ts) and the checks in
[`src/model/checks.ts`](src/model/checks.ts), each with a test. The site's region (Site panel)
picks the regional figures; without one, a door made from a regional component uses that region,
and the rest aren't checked. Truck profiles are library components in
[`components/trucks/`](components/trucks/): makers publish the inputs (Wa, x, b13, width and lift
height), not aisle widths, so put in the figures from your truck's data sheet on the aisle.

## Temperature mapping studies

Select a zone and press "Plan a temperature mapping study". FinnDraw lays loggers in a grid from
the WHO guidance (one every 10 m by default, at the heights for the ceiling) and adds a position
just inside each door into the zone. Select the study and drag a position on the plan to move its
loggers; edit heights, add or remove positions and mark what each is for (grid, door, cooling unit,
control sensor) in the properties. The study is saved in the layout as a `mapping_study` element
with each logger's position, height and a stable id. The MCP server's `plan_mapping_study` does the
same.

### Results

Once the study has run, select it and press "Import readings" (or drop the files on the plan with
the study selected). FinnDraw reads:

- **Any CSV** (comma, semicolon or tab separated, decimal commas too) with a time column, or a date
  column and a time column, and a temperature column: one logger per file, or one column per logger
  headed with its label.
- **HOBOware exports** from Onset loggers: the "Plot Title" line, `Date Time, GMT+01:00` headings,
  the serial number from `LGR S/N`, and dates and times in one column or two.
- Files laid out like Lascar EasyLog exports (`Time`, `Celsius(°C)` and `Serial Number` columns)
  read as a plain CSV, with the serial number kept.

Temperatures in °F are turned into °C. Each file or column is matched to a logger by its label in
the file name or heading (`L03-2.csv`, `l3_2`, a column headed `L03-2`), and the import dialog lets
you change any match. Dates like 03/04/2026 are read day first or month first from the dates
themselves where a day is over 12; otherwise you choose.

Each reading is kept as an instant, so loggers set to different zones line up. Where the file says
its zone, FinnDraw uses it: an offset or `Z` on each time (`2026-10-25T01:30:00+01:00`), HOBOware's
`GMT+01:00` in the time heading, `UTC` or an IANA name such as `Europe/London` in the heading, or a
"Time zone" line above the headings. Where it doesn't, you choose the zone the loggers were set to
in the import dialog: the site's time zone (Site panel) if it has one, otherwise your browser's. Pick
a named zone such as Europe/London for a logger whose clock follows the clock changes, or an offset
such as UTC+01:00 for one whose clock never changes. A file written in local time across a clock
change is read in order: in autumn the hour that comes twice is read as two hours, one after the
other, and in spring the skipped hour leaves no gap. Times that fall in the skipped hour are flagged,
as the logger was probably set to a zone without clock changes. The dialog shows, for each file, the
zone its times were read in and whether the file gave it.

The study shows its times in the zone chosen at import ("Times in", which you can change), with the
offset at the time beside each (`01:30 +01:00`, then `01:30 +00:00`), so the two 01:30s on the night the clocks go
back read differently, and says how each logger's file was read when that differs. Readings imported
before FinnDraw read time zones were kept as written: choose the zone the loggers were set to under
"Times in" and they're read in it.

The study then shows, per logger, the lowest, mean and highest reading and how many were outside
the zone's temperature range (the zone's own, or FinnWMS's default for its type), with the reading
interval, the mean kinetic temperature (ΔH 83.144 kJ/mol) and the time spent outside the range.
The checks list each logger that went outside the range, loggers with no readings and readings
that don't cover the planned length of the study. The heat map colours the zone from the readings
(inverse distance weighting between logger positions) for the study's highest, mean or lowest, or
at a time you slide to, at every height or one logger height, across the zone's range or the
readings' own. The 3D view shows the same heat map as a sheet at each logger height (or the one
height chosen), so warm air at the top of a store shows up as a warm top sheet. Under the figures,
a chart shows every logger's readings over time with the zone's range as a band: the warmest
logger is picked out, a click on a logger in the table picks out that one instead, hovering shows
its reading at a time, and clicking the chart shows the heat map at that time. Long studies are
thinned for the chart to each stretch's lowest and highest reading, so short spikes still show.

The readings are kept on the study in the layout file (`results`: a start time in UTC and the zone the
study's times are shown in, then each logger's readings as seconds after it and °C, with the zone its
file was read in), so a week of readings every five minutes from 70 loggers adds
about 2 MB. Nothing leaves the browser. Lists of numbers are written on one line, so readings don't
take a line each. FinnWMS keeps the layout beside the export (up to 5 MB), so File, then "Layout for
FinnWMS", downloads it without pictures or readings.

### Printing the results

A study's results go on a printed sheet as a view beside the plan: in the print dialog (Drawings, then "Print or save
as PDF"), "Study results" adds one for the selected study, or the one whose heat map is showing, or the first with
readings. The MCP server's `add_sheet` and `update_sheet` add and change them too. The sheet then carries:

- **The heat map on the plan**, over the study's zone, with each position's figure above its dot and its label
  below. It shows what the editor's heat map offers: the study's highest at each position (the default, the worst
  case for a warm excursion), its mean or lowest, or the readings at a time you slide to, at every height or one
  logger height, coloured across the zone's range or the readings. "As on the plan" takes the editor's heat map as
  it's showing. A figure outside the range is bold, in the warning colour. Details on the sheet show it too.
- **The summary**: the study and its zone, when the readings ran, from and to, in the study's time zone ("Times in")
  with the offset at each time, how the files were read, the range they're judged against (the zone's own, or
  FinnWMS's default for its type), how many loggers have readings and how often, the lowest and highest readings
  with the logger, its height and when, the mean and the highest mean kinetic temperature, and the time above and
  below the range, in all and the logger with the most. Under it, the heat map's colour scale and what it shows.
- **Every logger**: its label, height and place on the plan (x and y, to a tenth of a metre or a whole inch), what
  it's for, its lowest, mean, highest and mean kinetic temperature, its time outside the range, its file (with the
  serial number) and the zone its file's times were read in, and whether the file gave it or it was chosen.
  Figures outside the range are bold, in the warning colour.
- **A chart** of every logger's readings, the warmest darker, the range dashed, the heat map's time marked, and the
  first and last times in the study's zone, when there's room for it (it can be left off).

The view is laid out to fit: the table loses its least needed columns when it's too wide (how the files were read when
every one was read alike, what each logger is for, the mean kinetic temperature, then the mean), and the text gets
smaller, from 2.2 mm down to 1.8 mm, until every logger fits, with the chart if it can. The summary sits above the
table, or in a column of its own beside it when there's room, and the table runs on down more columns on a wide view.
A study of 70 loggers fits A3, landscape or portrait, with its chart. When the loggers don't all fit (70 on A4, say),
the sheet shows those that do and says how many more there are and the paper they'd all fit on, and so does the
print dialog. A black and white sheet draws the heat map in greys, light for cold and dark for warm.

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
  edge with `buildingId`, `edge` and `offsetMm` along it, or in a wall element with `wallId`),
  `zone`, `racking_run`, `aisle`, for the yard `gate`, `parking`, `trailer_bays`,
  `marshalling_lanes` and `road`, `mezzanine` (a deck with its height, load rating and stairs),
  `conveyor` (roller or belt along points, or a spiral; with `sorter`, a sorter and its chutes, see
  below), `equipment` (packing benches, chargers,
  tanks: a box or cylinder by its centre), `area` (floor that isn't stock: MHE charging, ante room,
  office, plant), `mapping_study` (temperature loggers for a zone, with their readings in
  `results` once it has run), `underlay` (a picture to
  trace over: its `image` with `fileName`, `mediaType`, `widthPx`, `heightPx` and an optional base64
  `dataUrl`, the `position` of its bottom left corner, `rotationDeg`, `mmPerPx`, `opacity`, `locked`
  and `hidden`; drawing only) and `cad_underlay` (lines from a DXF drawing to trace over: `source`
  with the file name, units and the drawing's own `origin`, `position`, `rotationDeg`,
  `mmPerUnit`, `layers`, and `paths` (flat lists of x and y), `circles` and `texts` in drawing
  units from the origin; drawing only) and `dimension` (see below). A reader should skip element types
  it doesn't know: new ones are added within v1.
- **Columns.** A `column` is its middle (`position`), `widthMm` by `depthMm` and `heightMm`, with an
  optional `rotationDeg` turning it about its middle; a `column_grid`'s `rotationDeg` turns the grid
  and each of its columns.
- **The yard.** `kerb` (points, `widthMm`, `heightMm`, `closed` for an island) and `swept_path`
  (`points`, the path of the middle of the steering axle driving forwards, and a `vehicle`, with
  optional `turnRadiusMm` and `clearanceMm`, `reversePoints`, a reversing leg after it: the
  path of the middle of the back of the vehicle from where it stopped, and `legs`, more legs after
  that, each `{ direction, points }` with `direction` forward or reverse, from where the last
  stopped). A vehicle profile has `vehicleType` (articulated or
  rigid), `overallLengthMm`, `widthMm`, `frontOverhangMm`, `wheelbaseMm`, `rearOverhangMm`,
  `fifthWheelLeadMm`, `trailerLengthMm`, `trailerWidthMm`, `kingpinToFrontMm`, `kingpinToAxleMm`
  and `minTurningRadiusMm`. `site.designVehicle` is the yard's largest vehicle, and a
  `trailer_bays` row with `withTractor` takes whole vehicles.
- **Time zone.** `site.timeZone` (an IANA name such as `Europe/London`) is the zone logger files are
  read in when they don't say theirs, and a study's results carry `timeZone`, the zone their times are
  shown in: with it, `results.start` is in UTC and every reading is an instant. Each logger's readings
  carry the zone its file was read in (`timeZone`) and whether the file gave it (`zoneFromFile`).
  Results without `timeZone`, from before FinnDraw read time zones, are times as the loggers wrote
  them. All three fields are optional, so earlier files read as before.
- **For the checks**, `site.region` (`na`, `eu`, `uk`, `apac`, `latam`, `mena`) picks regional
  figures, a building's `sprinklers` (with `deflectorHeightMm` and `inRack`) turns on the sprinkler
  checks, and an aisle's `truck` (a truck profile: type, `turningRadiusMm`, `loadDistanceMm`,
  `innerTurningRadiusMm`, `truckWidthMm`, `maxLiftMm`, `workingAisleMm`) turns on the aisle width check.
- **Racking on a mezzanine.** A run with `mezzanineId` stands on that mezzanine's deck: its level
  heights are measured from the top of the deck, and its bins in the FinnWMS export sit that much
  higher. A run drawn on a deck is put on it, and moving the mezzanine moves the racking on it.
- **Racking.** A run's `position` is its front left corner, standing in the aisle facing the
  racking. At rotation 0 the bays run east and the front faces south. Racking types are selective
  pallet, drive-in, drive-through, pallet shuttle, push-back, pallet flow, carton flow, mobile,
  cantilever, shelving and very narrow aisle (see "Racking types" below). A run carries
  its bays, bay width, depth, upright height, level heights, single or back-to-back, positions per
  level, pallets deep, the pallet it's designed for and which way the pallet faces, the load height
  and weight, the aisles it faces, bay numbering (for odd and even sides) and bin rules.
- **Zones** have a type: ambient, chilled, frozen, quarantine, returns, unknown goods, restricted,
  staging, cross dock, hazardous, pick, bulk, receiving, packing and dispatch. Each type implies
  what FinnWMS needs (its zone type, temperature zone and range, whether stock there is pickable and
  allocatable, physical quarantine, restricted access, hazmat) and the zone can override any of it,
  along with default bin rules for the bins in it.
- **Dock doors** carry a door number, dock height, leveller, shelter, direction and the zone they
  open onto, and optionally `dockShelter` (`shelterType` shelter, seal or inflatable,
  `projectionMm` out from the wall and `widthMm`; `shelter` is true with it) and `restraint`
  (`restraintType` rotating_hook, wheel_restraint or wheel_chock), and `bumpers` (true or false; on
  when left out for a dock door with a dock height above 0). In FinnWMS a dock is a bin, so
  each dock door becomes a `dock_door` bin.
- **Components** in the library can name a glTF model for a detailed 3D look. The 3D view loads it
  for equipment made from that component, stretched to the element's width, depth and height, and
  draws the generated geometry until it loads or if it can't. Models follow glTF's conventions
  (metres, y up, the front facing +z); materials named `fd:<token>` take FinnDraw's `--fd-<token>`
  drawing colour, so they follow the theme. The packing bench model in
  [`components/equipment/`](components/equipment/) is made from boxes by `npm run models`
  ([`scripts/make-models.ts`](scripts/make-models.ts)), so it carries no third-party licence.
- **Dimensions.** A `dimension` has `dimensionType` (`aligned`, `linear` or `running`), `points` (two
  or more plan points, in order), `offsetMm` (the dimension line's distance from the first point,
  square to the direction measured: positive to the left looking along it, negative to the right), and
  optionally `axis` (`x` or `y`, for linear), `text` (shown instead of the figure), `forId` (the
  element it was made for) and `measures` (what of that element an automatic dimension measures, so it
  can follow it: `bays`, `length` or `depth` for a racking run, `width` or `length` for an aisle,
  `width`, `depth`, `edge:N` or `doors:N` for a building, `width`, `depth` or `edge:N` for a zone or
  area, `width` and `depth` for a mezzanine or equipment, `spacing-x` and `spacing-y` (or `span-x` and
  `span-y`) for a column grid, `length` and `openings` for a wall, `segment:N` and `width` for a conveyor or
  road, `bays` or `length` and `depth` for parking and
  trailer bays, `lanes` or `width` and `length` for marshalling lanes, N counting from 0). Aligned and linear
  dimensions with more than two points are a chain. Its fields give FinnWMS's site view no shape to
  draw, so it leaves them out. Drawing only.
- **Racking accessories.** A run's optional `accessories` (`decking` none, mesh, timber or steel,
  `palletSupports`, `rowSpacers`, `endProtection`, `uprightGuards`, `loadNotices`, `downAisleBracing`,
  `framesInParts`, and `anchorsPerBasePlate` and `shimsPerBasePlate`, whole numbers from 0 to 8) only change the bill of
  materials; each left out takes its default for the racking type.
- **Revisions and sheets.** `revisions` (top level, optional) lists the drawing's revisions oldest
  first, each `{ number, date, by, description }` with the date as YYYY-MM-DD. `sheets` (top level,
  optional) are the printable sheets: `{ id, title, paper, orientation, scale, colour, drawingNumber,
  drawnBy, hiddenTypes, center, legend }`, `paper` being `A4` to `A0` or `ANSI_A` to `ANSI_E` and
  `scale` the denominator (0 fits it). A sheet's optional `panels` are up to three views beside the
  plan: `{ kind: "elevation", runId, face, title }` for a racking run's elevation from its `front` or
  `back`; `{ kind: "section", from, to, depthMm, label, title }` for a section along the line between two
  plan points, looking to its left, drawing what's beyond up to `depthMm` (default 6000); `{ kind:
  "detail", center, widthMm, scale, shape, label, title }` for the plan round a point at a larger scale (default
  8000 wide, at the largest standard scale it fits), with `shape` `circle` to draw it in a circle (`widthMm` is
  then its diameter) or `rectangle`, the default, so a file from before circles reads as it did; `{ kind:
  "face", buildingId, edge, title }` or `{ kind: "face", wallId, face, title }` for a building face or a
  wall seen square on (a wall's `front` is its right side, looking from its start to its end); `{ kind: "3d", yawDeg, pitchDeg, title }` for a
  picture of the 3D view; or `{ kind: "results", studyId, heatMap, heatAt, heatHeight, heatScale, chart, title }` for
  a mapping study's results, `heatMap` being what the heat map on the plan shows (`max`, the default, `mean`, `min`,
  `time` or `none`), `heatAt` its time for `time` (ISO 8601 with its offset or `Z`), `heatHeight` the nth logger
  from the bottom (every height when it's left out), `heatScale` `range` (the default) or `readings`, and `chart`
  false to leave the chart off. A section's `label` is its letter and a detail's its number, by default in order
  on the sheet. Readers can ignore all of these.
- **Title block.** `titleBlock` (top level, optional) is the company's own title block on every sheet:
  `{ company, logo: { dataUrl, widthPx, heightPx }, lines, fields: [{ label, value }], note }`, with up
  to four `lines` (address, phone) and four `fields` (Checked by, Approved by, Project, Client). The
  logo is a PNG, JPEG or WebP data URL read in the browser. Readers can ignore it.
- `meta.generatedFrom` holds the brief a generated site was laid out from. Optional; readers can
  ignore it.
- Fields starting `x-` are extensions: kept, not read. A breaking change to the format means a new
  version, and readers keep reading the old one beside it.

### Sortation and pick-to-light

A conveyor with `sorter` is a sorter: `sorterType` (`sliding_shoe`, `cross_belt`, `tilt_tray`,
`pop_up_wheel`), `destinations` (chutes or spurs, both sides together), `destinationSide` (`left`,
`right` or `both`, looking the way goods travel), `destinationSpacingMm` (centres on one side),
`chuteLengthMm`, `chuteWidthMm`, and optionally `firstDestinationMm` and `ratePerHour` (for
reference, not checked). The destinations are set out along the line from the first, and any that
don't fit are left out (the properties say how many fit). Draw a loop sorter (cross-belt, tilt-tray)
with its last point on its first. The plan draws the chutes beside the sorter and the 3D view draws
them falling away from it. The chutes count as part of the conveyor in the checks. Each destination
is a `staging` bin in the FinnWMS export, so FinnWMS can direct goods to it: labelled from the
sorter's optional `code` (`SRT-01`, `SRT-02` and so on; the second sorter without a code is `SRT2`),
with an id of the conveyor's id, `/sort/` and the destination's number, and `sortDestination`
(`sorterId`, `number`, `side`, `sorterType`) on the bin.

A racking run's `pickToLight` (`lightType` `pick_to_light` or `put_to_light`, `display` `none`,
`digits` or `alphanumeric`, and `levels`, the lit levels from 1, all when left out) puts a module on
the front of each position on those levels: a dotted line along the lit faces on the plan, a small
box (Banner's PTL110 size, 110 by 35 by 33 mm) on each position in 3D, and `light` on those bins in
the FinnWMS export.

### Racking types

Each type draws differently in 3D and on the plan, and gives FinnWMS its own kind of bins:

| Type | Drawn as | Bins |
|---|---|---|
| `selective_pallet`, `very_narrow_aisle` | Uprights and a pair of beams at each level | A pallet bin for each position on each level |
| `drive_in` | Deep lanes on rails, posts along the lane, closed at the back with a beam at each level | A pallet bin for each lane and level, `palletsDeep` pallets |
| `drive_through` | As drive-in, open at both ends; the plan marks both faces | As drive-in, addressed from the aisle in front (the pick face). The export warns when there's no aisle behind to load from |
| `pallet_shuttle` | As drive-in, with a rail each side of every lane and the shuttle at the mouth of the first | A pallet bin for each lane and level, ten deep by default |
| `push_back`, `pallet_flow` | Beams at each level | A pallet bin for each lane and level, `palletsDeep` pallets |
| `carton_flow` | Roller beds falling towards the pick face (90 mm, in three steps) with lane guides; the plan shows the lanes | A shelf bin for each lane on each level; `palletsDeep` is cartons deep and `loadWeightKg` a carton |
| `mobile` | Selective racking on a 150 mm base, the first level on the base; the plan marks the rails | As selective. The aisle moves, so the export asks for an aisle code on each run |
| `cantilever`, `shelving` | Arms on beams; shelf decks | A shelf bin for each position on each level |

The presets and the components' figures are planning values (see Contributing components). A
reader that doesn't know a racking type draws it as the nearest one it does (`rackingShape` in
[`src/model/defaults.ts`](src/model/defaults.ts)): carton flow as shelving, drive-through and
shuttle as drive-in, mobile as selective. FinnWMS's site view does the same since open_tms #217, so
new racking types are added within version 1.

### Round trip with FinnWMS

The FinnWMS menu has the steps. "Set up a FinnWMS facility from this" shows what the design gives
FinnWMS and checks it against what FinnWMS's import refuses, then:

1. Download the FinnWMS export (`<name>.wms.json`): the zones, aisles, bins, docks and yard slots.
2. Download the layout for FinnWMS (`<name>.for-finnwms.finndraw.json`): the design without
   pictures, CAD drawings, readings or the title block's logo, which FinnWMS keeps to draw its site view.
3. In FinnWMS, Zones & Bins, then "Set up from a FinnDraw design": pick the facility, the export
   and the layout, then "See what it would do".
4. Check the preview and apply it. Importing a changed design again updates what's there, matched
   on FinnDraw's ids.

FinnWMS refuses the whole upload for any one fault, so FinnDraw checks the same rules first
(`finnWmsRefusals` in [`src/model/finnwms.ts`](src/model/finnwms.ts), taken from FinnWMS's
`ExportChecks`, its zone and bin request checks and `LayoutUpload.Read`): up to 50,000 bins, 1,000
zones, 5,000 aisles, 1,000 docks and 5,000 yard slots, a layout of 5 MB and 25 MB an upload; at least
one zone; every aisle and bin in a zone, and each bin in the same zone as its aisle; bin labels unique
and 1 to 50 characters, names 1 to 100; zone and aisle codes up to 40 characters; only FinnWMS's zone
types, bin types and temperatures; weight, volume and pallet limits above nothing; each dock door with a
dock bin of its own; a dock shelter, restraint, light or sorter type of 1 to 40 characters, shelter sizes
and sill heights of nothing or more, and a sorter destination with its sorter, a number from 1 and a side;
yard slot codes 1 to 40 characters and used once (FinnWMS keeps them as the facility's yard locations);
no U+0000 character; and the layout and export of the same design. The dialog lists any it finds, and
`export_wms` in the MCP server returns them as `finnWmsRefuses`. It also notes what FinnWMS takes but
handles its own way: a zone name used twice (FinnWMS matches a record it doesn't know by id by its name,
only when the name is used once). A test holds every sample to these rules.

FinnWMS keeps a copy of the cold chain sample and its export for its own tests. `npm run export:wms`
writes both for any layout file (the export without spaces, the layout as FinnWMS keeps it), stopping if
FinnWMS would refuse it; FinnWMS's `TestData/FinnDraw/refresh.sh` runs it on a checkout beside it.

To read a design back, save what FinnWMS's `GET /api/v1/facilities/:id/layout` answers to a file
and open it (FinnWMS, then "Open a layout from FinnWMS", File, then Open, or drop it on the plan).
FinnDraw takes the answer as it is (`{ data: { importId, version, layoutId, layoutName,
appliedAt, appliedBy, layout } }`) and opens the layout as a new file named for the design and its
version in FinnWMS, so it isn't saved over yours. It has no pictures or readings. FinnDraw never
calls FinnWMS's API: the hosted app is static and the files go through the person.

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
  and a zone with nothing in it (a quarantine cage) gets one floor bin. Each packing bench is a
  `pack_station` bin. A bin with a pick-to-light or put-to-light module carries `light`
  (`pick_to_light` or `put_to_light`), an optional field added within version 1. Each chute or
  spur of a sorter is a `staging` bin with `sortDestination`, also optional and added within
  version 1: FinnWMS already takes staging bins, and refuses bin types it doesn't know, so sort
  destinations didn't get a type of their own.
- **docks** and **yard slots** (parking and trailer bays, which FinnWMS keeps as the facility's yard
  locations since open_tms #235). A dock carries its door number, leveller and `shelter`, and, when the
  door says what they are, `dockShelter` (`shelterType`, `projectionMm`, `widthMm`, `componentId`),
  `restraint` (`restraintType`, `componentId`) and `sillHeightMm`, the dock floor's height above the
  yard: optional fields added within version 1. FinnWMS keeps all three on its dock door
- **warnings** about anything FinnWMS would refuse: bins outside a zone, clashing labels

The export is a versioned contract of its own, `finndraw.wms-export` version 1, described by
[`schema/wms-export.v1.schema.json`](schema/wms-export.v1.schema.json). A test checks that the
samples' exports validate against it and that the export has no field the schema doesn't name.
Within version 1 fields are only added, never removed, renamed or retyped, so a reader should ignore
fields it doesn't know. Anything that would break a reader becomes version 2. `validateWmsExport`
in [`src/model/validate.ts`](src/model/validate.ts) checks a file against it.

## Speed on a big site

The Sawley RDC sample is the biggest: 247 elements, about 40,000 bins and 107,000 solids in 3D with
loads shown. Measured on an Apple M5 Pro in Chrome 158 (a 120 Hz screen), on the built site, in December
2026 (hovering and selecting in 3D, and sheets, measured again on 6 December):

| What | Time |
|---|---|
| Opening the sample | about 100 ms (was about 300 ms) |
| Panning and zooming the plan | every frame at 120 Hz; about 5 ms of work a frame |
| Hovering and selecting on the plan | 5 to 10 ms |
| An edit (the checks and the FinnWMS export run again) | about 50 to 60 ms (was about 245 ms) |
| Opening the 3D view | about 150 ms (was about 350 ms) |
| Orbiting and zooming in 3D | every frame at 120 Hz |
| Hovering in 3D | every frame at 120 Hz: under 0.5 ms in the handler, the highlight on screen two frames (17 ms) later |
| Selecting in 3D | about 15 ms of work (the properties panel), on screen in 25 ms, at worst 50 ms |
| A change to a sheet with a section and a dock face beside the plan | about 70 ms, sections and faces kept until the elements change (about 200 ms before they were kept) |

`npm run bench` times the model's side in Node on the same machine (Node 24), measured again on
6 December 2026: the checks about 70 ms (with the FinnWMS export inside them), the export on its own
about 52 ms, the 3D solids about 14 ms, the bill of materials about 5 ms, automatic dimensions following
their elements about 5 ms with every run, aisle and building dimensioned (321 dimensions), what FinnWMS's
import would refuse about 13 ms (only when the FinnWMS dialog is open), a section across the middle of the
building about 39 ms (3,060 parts drawn, from 106,797 solids) and the dock face with the most doors
(32) under 1 ms. While something is dragged, the checks and the export keep their last results and run
again when it's dropped.

With the 3D view open beside the plan, hovering and selecting used to build the whole 3D scene again
(about 107,000 solids on this sample) each time; since December 2026 they only recolour what's there.

What made the difference: the export found each bin's zone by testing every zone's polygon, read the
bin address pattern for each bin and sorted the walk order on strings, and the editor worked the export
out twice for each edit (once for the checks). Zones are now found by bounding box, smallest first, the
pattern is read once, bins that get the same rules share them, the walk order sorts on numbers, and the
checks use the editor's export. The export is the same, byte for byte, for every sample.

## Accessibility

- Everything in the header, the tools, the outliner, the properties and the dialogs can be reached and
  worked from the keyboard. Enter, Space, Tab and the arrows belong to the button, menu or list that has
  focus; the plan's own uses of them (finishing a shape, flipping a run, nudging) apply when focus is on
  the plan. Escape leaves a tool, closes a drawer or clears the selection.
- Whatever has keyboard focus shows a ring, the plan included.
- Icon buttons have names for screen readers, and the text boxes in the properties are named by their
  row's label.
- Drawing colours have at least 3:1 contrast against the floor and the canvas in both themes, and
  labels drawn in a drawing colour at least 4.5:1 against the halo behind them.
  [`src/styles.test.ts`](src/styles.test.ts) holds every `--fd-*` token to that, so a new colour has
  to pass it too.
- The plan and the 3D view are pictures of the site: a screen reader gets the site's elements from the
  outliner and the properties, and the checks list, rather than from the drawing.

## Hosting

FinnDraw is hosted on Firebase, site `finnlytics-draw` in the `open-tms-marketing` project
(<https://finnlytics-draw.web.app>, and draw.finnlytics.com once its domain is set up). To deploy:

```bash
npm run build
firebase deploy --only hosting:draw --project open-tms-marketing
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

The tools:

| Tool | What it does |
|---|---|
| `describe_format` | The layout format: units, coordinates, every element type and how racking faces its aisle. Read it first |
| `create_site` | A new, empty layout file |
| `generate_site` | A whole site laid out from a brief or a preset (see "Starting a site from a brief"): its size, columns, offices, a pick mezzanine, a sorter and a road to every apron, checked, with what it couldn't fit |
| `add_building`, `add_wall`, `add_columns`, `add_door` | Structure: outlines, partitions, fire walls, cold room panels and cages, columns (turned or square) and column grids, doors in outside walls or in walls, with dock shelters, seals and vehicle restraints |
| `add_zone`, `add_racking_run`, `add_aisle` | Storage: zones with FinnWMS's rules, racking (on the floor or a mezzanine) and aisles with their truck |
| `add_mezzanine`, `add_conveyor`, `add_equipment`, `add_area` | Decks with their load rating and stairs, conveyors and spirals, packing benches, chargers and tanks, and floor that isn't stock |
| `add_yard_element` | Gates, parking, trailer bays, marshalling lanes, roads and kerbs |
| `check_swept_path`, `yard_report` | Drive a vehicle along a path, forwards and then optionally reversing onto a dock or into a trailer bay (`reversePoints`, and more legs in `legs`), and say what it hits and how it arrives (and save it as a swept path); the apron in front of each dock door and the yard checks |
| `add_element`, `update_element`, `remove_element` | Anything else as raw JSON, changes and removals |
| `list_elements`, `get_element` | What's in a layout (a picture's data and long readings are left out of replies) |
| `validate`, `describe_checks` | The problems found, what each check looked at, and each figure's source and whether it's confirmed |
| `plan_mapping_study`, `import_mapping_results`, `mapping_results` | Plan a temperature mapping study from the WHO guidance, read logger CSV files into it (in the zone each file gives, or the `timeZone` the loggers were set to, defaulting to the site's), and summarise the readings with times in the study's zone |
| `import_dxf` | Read a DXF drawing into the layout as lines to trace over, and walls and columns from the layers named; `dryRun` reports its units, scale check and layers first |
| `list_components` | The component library, with defaults for each part |
| `export_wms` | What FinnWMS would import: zones, aisles, bins, docks and yard slots |
| `add_dimension`, `auto_dimensions` | A dimension (aligned, linear or running) with the figures it measures; the usual dimensions for racking runs, aisles, buildings, zones, areas, mezzanines, column grids, walls, equipment, parking, trailer bays and marshalling lanes |
| `bill_of_materials` | The racking and equipment take-off, counted from the layout, optionally as CSV |
| `compare_layouts` | What changed between two layout files: added, removed, moved, resized and otherwise changed |
| `add_revision` | A revision on the layout's revision list, which a printed sheet's title block shows |
| `add_sheet`, `list_sheets`, `update_sheet`, `set_title_block` | A printable sheet with up to three views beside the plan (a racking run's elevation, with its level heights, a section, a detail in a rectangle or a circle, a dock face or wall, the 3D view, or a mapping study's results with its heat map on the plan); the sheets read back, each view as it will be drawn (a detail's mark, shape, centre, scale and how much of the plan it shows; a study's summary, heat map, how many loggers fit and the paper they'd all fit on); a sheet changed by its id, its own settings, its details by their marks (moved, resized, reshaped, added or removed; what `list_sheets` gives back, handed to it, changes nothing) and its study results by the study (heat map, time, height, colours, chart; added or removed); the company's own title block |

Pictures to trace over are left to the editor; DXF drawings can come in through `import_dxf`. A
file saved from FinnWMS's `GET /api/v1/facilities/:id/layout` answer works as a layout path in any
tool (a change writes it back as a plain layout file); the server never calls FinnWMS. Relative file paths resolve against the folder the
server was started in. A change that would break the schema, or leave the layout with an error it
didn't have (an id that isn't there, a door on an edge the building hasn't got), is refused and the
file is left as it was. Automatic dimensions follow what they measure, as in the editor.

Things to ask Claude, then open the file in FinnDraw:

- "Lay out a cold chain DC in `dc.finndraw.json` for about 6,000 pallet positions, 12 m clear,
  ten dock doors on the south face, 70% chilled and 30% frozen, with reach trucks. What couldn't
  it fit, and does it pass its checks?"
- "Start from the cross dock preset with 36 doors and no storage, in North America, then add a
  sliding shoe sorter down the middle and export what FinnWMS would get."
- "We need a 900 m² hospital store with shelving, a cold room for a fifth of it and one dock door.
  Generate it, then add a controlled drugs cage of mesh walls in the corner nearest dispatch."
- "Compare a 30,000 pallet RDC with selective racking and reach trucks against very narrow aisle
  racking at 14 m clear: how big is each building?"

- "Make a 60 by 40 metre chilled warehouse with eight dock doors on the south wall and back-to-back
  selective racking, and show me the bins."
- "Here's a floor plan of our Leeds site (attached). Draw it in `leeds.finndraw.json`: the building
  outline, the dock doors and their numbers, the racking runs with their aisles, and the goods in
  and dispatch zones. Set the region to UK, then validate it and tell me what was flagged."
- "Add a 12 by 8 metre mezzanine at 3.5 m in the north west corner rated for 500 kg/m², with a
  stair on the front, and put two bays of shelving on it. Is the deck strong enough?"
- "Plan a temperature mapping study for the chilled store with loggers every 7.5 metres. Once it's
  run, import the CSV files in `./loggers/` and tell me which loggers went outside 2 to 8 °C and
  for how long."
- "Which checks use unconfirmed figures, and what should I check each one against?"
- "Dimension every racking run and aisle in `dc.finndraw.json`, add revision C for the longer runs, and
  write the bill of materials to `dc.bom.csv`. How many beam pairs of each length are there?"
- "Compare `dc-rev-b.finndraw.json` with `dc-rev-c.finndraw.json` and write me a list of the changes for
  the racking contractor."

## Contributing components

The component library is JSON in [`components/`](components/), one file per component, in a folder
for its family: `racking`, `doors`, `levellers`, `shelters` (dock shelters and seals),
`restraints` (vehicle restraints), `picking` (pick-to-light and put-to-light), `pallets`, `trucks`,
`vehicles`, `yard`, `structure` (walls and columns), `mezzanines`, `conveyors` (with the sorters),
`cold-room` (panels, cold room doors, ante rooms),
`equipment` (benches, chargers, tanks, bollards, barriers) and `areas`.

Racking includes selective (EU, UK and North American), drive-in and drive-through, push-back on
carts and on rollers, pallet flow, carton flow, pallet shuttle, mobile (EU and North American),
cantilever, longspan shelving and very narrow aisle, each on its own racking type. Sortation has a
sliding shoe sorter, a cross-belt sorter and a tilt-tray sorter, and picking has pick-to-light and
put-to-light modules; their sources are makers' published figures (BEUMER's cross-belt brochure was
read, the rest came through search summaries, so they're unconfirmed), and the chutes' and spurs'
sizes are planning values. Where figures differ by region there's a component for each (mezzanine
loads and stairs, packing benches, charging areas); most new figures are unconfirmed planning
figures and say what to check them against. Each one is a
parametric family member with defaults for the element it makes, and says where its figures came
from. If you need a component that isn't there (a particular racking maker's frames, say), add it
by pull request:

1. Copy the nearest file in the same folder and give it a new `id` (`family.name.region`, for
   example `racking.selective-pallet.na`).
2. Set `regions`, `defaults` (any fields of the element), `aisleWidthMm` for racking, and
   `sources`. Put each clearance or planning figure in `clearances` with its `source` and whether
   it's `confirmed` against that source, so the editor can say what to check it against.
3. Run `npm run check:components` (and `npm test`). It checks every file against
   [`schema/component.v1.schema.json`](schema/component.v1.schema.json), that it's in its family's
   folder, that ids are unique, that every figure has a source, that any pallet or leveller it names
   exists, that a model it names is beside it, and that the element it makes is a valid layout element.
   `npm run check:components -- --unconfirmed` lists every figure not yet confirmed against its source.
   [CONTRIBUTING.md](CONTRIBUTING.md) has the rest, including what `confirmed` means.

Please don't claim a maker's figures without a source, and don't use a maker's name for generic
figures. Load tables and clearances in particular need to come from the maker or the standard.

## Next steps

Not built yet, in no particular order:

- glTF models for more than equipment (doors, levellers, racking frames), and more models.
- Makers' figures for the planning values (shelters in Europe, restraints, carton flow, shuttle and
  mobile racking, sorters' chutes and spurs), and reading the shoe sorter and pick-to-light sheets
  themselves rather than search summaries.
- A sorter's induction points, and FinnWMS directing to its destinations (they're staging bins
  in the export since this round).
- Reversing with the tractor's steering worked out over time (a controller driving the model
  backwards), so the steering can be checked.
- Reshaping and drawing in the 3D view (it selects and moves; drawing and reshaping are in the plan).
- A magnifier for clicking the scale points on a picture precisely (zoom the plan in for now).
- From DXF: hatches, raster images and paper space layouts aren't read. Reading wall thickness
  from hatches would help with real drawings.
- The site generator: a mezzanine beside the racking rather than across the zone's whole width, loop
  sorters (cross-belt and tilt-tray), two-storey offices, and columns over a dock floor along the
  aisles' sides.
- Picking dimensions in the 3D view (they're drawn there, but selected on the plan), and automatic
  dimensions for a sorter's chute spacing.
- Detail tags pointing to another sheet (a detail's tag shows this sheet's drawing number; details always sit on
  the sheet they're marked on), changing a sheet's sections, elevations and other views over MCP (`update_sheet`
  changes its details; the others are changed in the editor), more than three views on a sheet, and the browser's print dialog set up for you (FinnDraw
  can set the page size, but the person still chooses Save as PDF and 100%).
- Title blocks laid out entirely in a company's own way (the company's part sits beside FinnDraw's; its
  boxes stay where they are).
- Prices in the bill of materials and makers' part numbers (the CSV has a column for the supplier's), signs
  other than load notices, and makers' figures for how often a run is braced down the aisle and how a frame
  bought in parts is braced (one bay in five and a panel as high as the frame is deep are planning figures).
- On touch, the finger hides the point being placed; a loupe or an offset cursor would help for
  precise points. The tool options are only in the drawer on a phone.
- A shared view with its pictures and readings (they make links too long; send the file), and the
  heat map controls in the viewer (greyed out with the properties).
- Plan labels that don't fit across their shape now show the zone's code or nothing; placing them
  better, or showing them on hover, would still help on busy plans.
- More logger formats (Testo, LogTag, ELPRO), and the zone each writes, once there are real exports to
  test against.
- A study's results carried over more than one sheet: a big study on A4 shows the loggers that fit and says which
  paper takes them all, but its table can't yet run on to a second sheet. Also a heat map from more than one study's
  results on the same sheet (each study draws its own; the plan hides only the first one's position labels), the
  heat maps of several logger heights side by side, and figures outside the range marked by more than colour and
  weight on a black and white sheet.
- On FinnWMS's side: directing goods to a sorter's destinations and lighting a bin's pick-to-light
  module (it keeps both since open_tms #235, but nothing uses them yet), and a yard view of trailers in its
  yard locations (WMS-DCK-08).
- Mapping studies for Quality (a study's results as a record with sign-off), and more logger
  export formats once real files are to hand.
- Confirming the unconfirmed figures against EN 15620, ANSI MH16.1, NFPA 13, EN 12845 and the
  makers' tables, and truck profiles from real data sheets.
- The point loads of racking on a mezzanine deck.
- Steering speed in swept paths.

## Licence

MIT, see [LICENSE](LICENSE). Some code is adapted from Harry Boyes's
[Roughcut](https://github.com/Haziba/roughcut), also MIT: the viewport camera, inference snapping
and guides, the measurements box, units, and saving and opening files.
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) lists the files and keeps Roughcut's notice.
