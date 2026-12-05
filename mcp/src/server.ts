import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import {
  type ComponentLibrary, type Element, type ElementInput, type Issue, type Layout, type Point, RACKING_PRESETS, RACKING_TYPES,
  ZONE_TYPES, addElement, checkLayout, createLayout, deriveWms, findComponent, findElement, mappingStudyInput, removeElement,
  updateElement, validateSchema,
} from '../../src/model';
import { loadLibrary } from './library';

export interface ServerOptions {
  library?: ComponentLibrary;
  /** Folder that relative layout paths resolve against. Defaults to the working directory. */
  root?: string;
}

const point = z.tuple([z.number(), z.number()]).describe('Plan point [x, y] in millimetres; x is east, y is north');
const rect = z.object({ x: z.number(), y: z.number(), width: z.number().positive(), depth: z.number().positive() })
  .describe('An axis-aligned rectangle from corner (x, y), width along x and depth along y, in millimetres');
const pathArg = z.string().describe('Path to the layout file (.finndraw.json), absolute or relative to where the server runs');

const FORMAT_NOTES = `FinnDraw layout format, version 1.
- Every length is in millimetres. Plan x is east, y is north, z is up. Angles are degrees anticlockwise.
- Every element has a stable id. Keep ids when changing a design: FinnWMS matches on them when it re-imports.
- building: an outline polygon (outside face of the walls). Edge i runs from outline[i] to outline[i+1].
- door: sits on a building edge, its centre offsetMm along the edge from the edge's start point, or in a wall element
  (wallId), offsetMm from the wall's start. doorType dock (with a leveller, dock height about 1200), roller_shutter,
  personnel, high_speed, strip_curtain or cold_room. Dock doors become dock bins.
- zone: a polygon with a zoneType (${ZONE_TYPES.join(', ')}). Optional fields set what FinnWMS needs:
  wmsZoneType, temperatureZone, temperatureRangeC, pickable, allocatable, quarantine, restrictedAccess, hazmatCertified, binRules.
- racking_run: position is the front left corner, standing in the aisle facing the racking. The front faces:
  south (-y) at rotationDeg 0, east at 90, north at 180, west at -90. Bays run to the right of the position as you
  face the racking: east at 0, north at 90, west at 180, south at -90. Put the run's aisle on the side its front faces.
  configuration back_to_back adds a second row behind, across a flue gap, facing the other way.
  Racking types: ${RACKING_TYPES.join(', ')}. levels are load surface heights from the floor (first usually 0).
- aisle: a centreline from start to end with a width and a code. Bin addresses use the code of the aisle in front of
  each row of racking (linked with aisleId and backAisleId, or found by looking just in front of the row).
- Bins come from racking: address by the layout's pattern (default {aisle}-{bay:2}-{levelLetter}{position}).
- Yard: gate, parking (car, van, hgv), trailer_bays, marshalling_lanes (rows laid out from position along +x,
  running back along +y), and road (a polyline with a width).
- site.region (na, eu, uk...) picks the figures for the dock and door checks. A building with sprinklers
  ({ deflectorHeightMm }) gets the sprinkler clearance and flue checks. An aisle with a truck (truckComponentId on
  add_aisle) gets its width checked against the truck's turning space.
- mezzanine (position is the front left corner, widthMm along the front, deckHeightMm, loadKgPerM2, stairs on a side),
  conveyor (roller or belt along points, or a spiral at points[0] with diameterMm), equipment (position is its centre:
  packing benches, which become pack_station bins, chargers, sprinkler tanks) and area (a polygon that isn't stock:
  MHE charging, ante room, office, plant). Add these with add_element; list_components has defaults for each.
- mapping_study: loggers for a temperature mapping study of a zone; plan_mapping_study makes one from the WHO grid.
- validate lists the problems and what was checked, each with its source and whether the figure is confirmed.
  It never says a layout complies with a standard: report what was checked and what was flagged.
- Use list_components for library parts with sensible defaults (racking sizes, dock doors, pallets, trucks, yard).`;

/** Read and write layout files, refusing to save one that breaks the schema. */
class Files {
  constructor(private root: string) {}
  resolve(p: string) {
    return resolve(this.root, p);
  }
  read(p: string): Layout {
    const file = this.resolve(p);
    if (!existsSync(file)) throw new Error(`No layout at ${file}. Make one with create_site.`);
    return JSON.parse(readFileSync(file, 'utf8')) as Layout;
  }
  write(p: string, layout: Layout) {
    const file = this.resolve(p);
    const problems = validateSchema(layout);
    if (problems.length) throw new Error(`Not saved, the layout would break the schema:\n${problems.map((i) => `- ${i.message}`).join('\n')}`);
    mkdirSync(dirname(file), { recursive: true });
    const tmp = `${file}.tmp`;
    writeFileSync(tmp, `${JSON.stringify(layout, null, 2)}\n`);
    renameSync(tmp, file);
  }
}

const text = (data: unknown) => ({ content: [{ type: 'text' as const, text: typeof data === 'string' ? data : JSON.stringify(data, null, 2) }] });
const failure = (e: unknown) => ({ isError: true, content: [{ type: 'text' as const, text: e instanceof Error ? e.message : String(e) }] });

const rectPoints = (r: { x: number; y: number; width: number; depth: number }): Point[] =>
  [[r.x, r.y], [r.x + r.width, r.y], [r.x + r.width, r.y + r.depth], [r.x, r.y + r.depth]];

/** A one-line description of an element, for listings. */
export function summarise(el: Element): Record<string, unknown> {
  const base: Record<string, unknown> = { id: el.id, type: el.type, name: el.name };
  switch (el.type) {
    case 'building': return { ...base, outline: el.outline, heightMm: el.heightMm };
    case 'zone': return { ...base, zoneType: el.zoneType, code: el.code, polygon: el.polygon };
    case 'door': return { ...base, doorType: el.doorType, doorNumber: el.doorNumber, buildingId: el.buildingId, edge: el.edge, offsetMm: el.offsetMm };
    case 'racking_run': return { ...base, rackingType: el.rackingType, position: el.position, rotationDeg: el.rotationDeg, bays: el.bays, levels: el.levels.length, configuration: el.configuration, aisleId: el.aisleId, backAisleId: el.backAisleId };
    case 'aisle': return { ...base, code: el.code, start: el.start, end: el.end, widthMm: el.widthMm };
    case 'road': return { ...base, points: el.points, widthMm: el.widthMm };
    case 'wall': return { ...base, start: el.start, end: el.end };
    case 'column': return { ...base, position: el.position };
    case 'column_grid': return { ...base, origin: el.origin, countX: el.countX, countY: el.countY };
    case 'mapping_study': return { ...base, zoneId: el.zoneId, gridSpacingMm: el.gridSpacingMm, loggers: el.loggers.length };
    case 'area': return { ...base, areaType: el.areaType, polygon: el.polygon };
    case 'conveyor': return { ...base, conveyorType: el.conveyorType, points: el.points, widthMm: el.widthMm };
    case 'mezzanine': return { ...base, position: el.position, rotationDeg: el.rotationDeg, widthMm: el.widthMm, depthMm: el.depthMm, deckHeightMm: el.deckHeightMm };
    case 'equipment': return { ...base, equipmentType: el.equipmentType, position: el.position, rotationDeg: el.rotationDeg };
    default: return { ...base, position: el.position, rotationDeg: el.rotationDeg };
  }
}

export function createServer(o: ServerOptions = {}): McpServer {
  const library = o.library ?? loadLibrary();
  const files = new Files(o.root ?? process.cwd());
  const server = new McpServer({ name: 'finndraw', version: '0.1.0' }, { instructions: FORMAT_NOTES });

  /** Load, change, check and save a layout; return what changed with any issues about it. */
  const change = (path: string, fn: (layout: Layout) => Element | Element[] | string[]) => {
    const layout = files.read(path);
    const result = fn(layout);
    files.write(path, layout);
    const ids = new Set((Array.isArray(result) ? result : [result]).map((r) => (typeof r === 'string' ? r : r.id)));
    const issues = checkLayout(layout, library).issues.filter((i: Issue) => !i.elementId || ids.has(i.elementId));
    return { result, issues };
  };

  const add = (path: string, input: ElementInput) => {
    if (input.componentId && !findComponent(library, input.componentId as string)) {
      throw new Error(`No component ${input.componentId}. Use list_components to see what there is.`);
    }
    const { result, issues } = change(path, (l) => addElement(l, input, library));
    return text({ added: result, issues });
  };

  const wrap = <A>(fn: (args: A) => ReturnType<typeof text>) => async (args: A) => {
    try {
      return fn(args);
    } catch (e) {
      return failure(e);
    }
  };

  server.registerTool('describe_format', {
    description: 'Explain the FinnDraw layout format: units, coordinates, element types and how racking faces its aisle. Read this first.',
    inputSchema: {},
  }, wrap(() => text(FORMAT_NOTES)));

  server.registerTool('create_site', {
    description: 'Start a new, empty layout file for a site.',
    inputSchema: {
      path: pathArg,
      name: z.string().describe('Name of the layout, e.g. "Leeds DC ground floor"'),
      siteName: z.string().optional(),
      facilityCode: z.string().optional().describe('FinnWMS facility code, if the site has one'),
      addressPattern: z.string().optional().describe('Bin address pattern, default {aisle}-{bay:2}-{levelLetter}{position}'),
      overwrite: z.boolean().optional().describe('Replace a file that already exists'),
    },
  }, wrap(({ path, overwrite, ...o }) => {
    if (existsSync(files.resolve(path)) && !overwrite) throw new Error(`${files.resolve(path)} already exists. Pass overwrite: true to replace it.`);
    const layout = createLayout(o);
    files.write(path, layout);
    return text({ created: files.resolve(path), id: layout.id, siteId: layout.site.id });
  }));

  server.registerTool('add_building', {
    description: 'Add a building from its outline (outside face of the walls). Give outline points or a rect.',
    inputSchema: {
      path: pathArg,
      name: z.string().optional(),
      outline: z.array(point).min(3).optional(),
      rect: rect.optional(),
      heightMm: z.number().positive().optional().describe('Eaves height, default 10000'),
      wallThicknessMm: z.number().positive().optional().describe('Default 250'),
    },
  }, wrap(({ path, rect: r, outline, ...rest }) => {
    const pts = outline ?? (r && rectPoints(r));
    if (!pts) throw new Error('Give an outline or a rect');
    return add(path, { type: 'building', outline: pts, ...rest });
  }));

  server.registerTool('add_door', {
    description: 'Add a door on a building edge (buildingId and edge), or in a wall element such as a cold room panel wall (wallId). Dock doors get a leveller and a door number (D01, D02...) and become dock bins in FinnWMS.',
    inputSchema: {
      path: pathArg,
      buildingId: z.string().optional(),
      edge: z.number().int().min(0).optional().describe('Outline edge index; edge i runs from outline[i] to outline[i+1]'),
      wallId: z.string().optional().describe('The wall element the door is in, instead of a building edge'),
      offsetMm: z.number().describe('Distance along the edge (or the wall, from its start) to the door centre'),
      doorType: z.enum(['dock', 'roller_shutter', 'personnel', 'high_speed', 'strip_curtain', 'cold_room']).optional(),
      componentId: z.string().optional().describe('e.g. door.dock.eu, door.dock.na or cold-room.door-high-speed.global; see list_components'),
      doorNumber: z.string().optional(),
      widthMm: z.number().positive().optional(),
      heightMm: z.number().positive().optional(),
      sillHeightMm: z.number().min(0).optional().describe('Dock height above the yard'),
      opensOntoZoneId: z.string().optional(),
      direction: z.enum(['inbound', 'outbound', 'both']).optional(),
      name: z.string().optional(),
    },
  }, wrap(({ path, ...rest }) => {
    if (!rest.wallId && (rest.buildingId === undefined || rest.edge === undefined)) throw new Error('Give a buildingId and edge, or a wallId');
    const comp = findComponent(library, rest.componentId);
    const doorType = rest.doorType ?? (comp?.defaults.doorType as string | undefined) ?? 'dock';
    return add(path, { type: 'door', ...rest, doorType });
  }));

  server.registerTool('add_racking_run', {
    description: 'Add a run of racking. position is the front left corner; rotationDeg 0 runs east with the front facing south, 180 faces north, 90 faces east, -90 faces west. Give bays, or lengthMm to fit as many bays as will go.',
    inputSchema: {
      path: pathArg,
      position: point,
      rotationDeg: z.number().optional(),
      componentId: z.string().optional().describe('e.g. racking.selective-pallet.eu; see list_components'),
      rackingType: z.enum(RACKING_TYPES).optional(),
      bays: z.number().int().positive().optional(),
      lengthMm: z.number().positive().optional().describe('Run length to fill with whole bays, instead of bays'),
      bayWidthMm: z.number().positive().optional(),
      depthMm: z.number().positive().optional(),
      uprightHeightMm: z.number().positive().optional(),
      levelHeightsMm: z.array(z.number().min(0)).optional().describe('Load surface height of each level, lowest first'),
      configuration: z.enum(['single', 'back_to_back']).optional(),
      positionsPerLevel: z.number().int().positive().optional().describe('Pallets (or locations) per bay on each level'),
      palletsDeep: z.number().int().positive().optional(),
      aisleId: z.string().optional().describe('Aisle the front faces'),
      backAisleId: z.string().optional().describe('Aisle the back row faces, for back-to-back runs'),
      zoneId: z.string().optional(),
      bayNumbering: z.object({ start: z.number().int(), step: z.number().int().positive() }).optional().describe('e.g. {start:1, step:2} for odd numbers'),
      backBayNumbering: z.object({ start: z.number().int(), step: z.number().int().positive() }).optional(),
      loadWeightKg: z.number().positive().optional(),
      name: z.string().optional(),
    },
  }, wrap(({ path, lengthMm, levelHeightsMm, ...rest }) => {
    const comp = findComponent(library, rest.componentId);
    const rackingType = rest.rackingType ?? (comp?.defaults.rackingType as typeof rest.rackingType) ?? 'selective_pallet';
    const bayWidth = rest.bayWidthMm ?? (comp?.defaults.bayWidthMm as number | undefined) ?? RACKING_PRESETS[rackingType].bayWidthMm;
    const bays = rest.bays ?? (lengthMm ? Math.max(1, Math.floor(lengthMm / bayWidth)) : undefined);
    return add(path, { type: 'racking_run', ...rest, rackingType, bays, levels: levelHeightsMm?.map((heightMm) => ({ heightMm })) });
  }));

  server.registerTool('add_aisle', {
    description: 'Add an aisle along a centreline. Its code goes into the addresses of the bins facing it.',
    inputSchema: {
      path: pathArg,
      start: point,
      end: point,
      widthMm: z.number().positive().optional().describe('Default 3200'),
      code: z.string().optional().describe('Default the next free number, 01, 02...'),
      truckComponentId: z.string().optional().describe('The truck that works the aisle, e.g. truck.reach-1.6t; its width is then checked against the truck'),
      zoneId: z.string().optional(),
      name: z.string().optional(),
    },
  }, wrap(({ path, ...rest }) => add(path, { type: 'aisle', ...rest })));

  server.registerTool('add_zone', {
    description: 'Mark out a zone. The zone type sets FinnWMS defaults (a chilled zone is refrigerated, 2 to 8°C; quarantine is not pickable); the optional fields override them.',
    inputSchema: {
      path: pathArg,
      name: z.string(),
      zoneType: z.enum(ZONE_TYPES),
      polygon: z.array(point).min(3).optional(),
      rect: rect.optional(),
      code: z.string().optional(),
      temperatureZone: z.enum(['ambient', 'refrigerated', 'frozen']).optional(),
      temperatureRangeC: z.object({ minC: z.number(), maxC: z.number() }).optional(),
      pickable: z.boolean().optional(),
      allocatable: z.boolean().optional(),
      quarantine: z.boolean().optional(),
      restrictedAccess: z.boolean().optional(),
      hazmatCertified: z.boolean().optional(),
      binRules: z.object({
        maxPalletPositions: z.number().int().min(0).optional(),
        maxWeightKg: z.number().min(0).optional(),
        maxVolumeCbm: z.number().min(0).optional(),
        singleOwner: z.boolean().optional(),
        singleLot: z.boolean().optional(),
        singleExpiry: z.boolean().optional(),
      }).optional().describe('Defaults for the bins in this zone'),
    },
  }, wrap(({ path, rect: r, polygon, ...rest }) => {
    const pts = polygon ?? (r && rectPoints(r));
    if (!pts) throw new Error('Give a polygon or a rect');
    return add(path, { type: 'zone', polygon: pts, ...rest });
  }));

  server.registerTool('add_yard_element', {
    description: 'Add a yard element: gate, parking (car, van or hgv), trailer_bays, marshalling_lanes (rows from position along +x, running back along +y) or road (points with a width).',
    inputSchema: {
      path: pathArg,
      type: z.enum(['gate', 'parking', 'trailer_bays', 'marshalling_lanes', 'road']),
      position: point.optional().describe('Not for roads'),
      rotationDeg: z.number().optional(),
      points: z.array(point).min(2).optional().describe('Roads only'),
      count: z.number().int().positive().optional(),
      widthMm: z.number().positive().optional().describe('Gates and roads'),
      vehicle: z.enum(['car', 'van', 'hgv']).optional().describe('Parking only'),
      bayWidthMm: z.number().positive().optional(),
      bayDepthMm: z.number().positive().optional(),
      laneWidthMm: z.number().positive().optional(),
      laneLengthMm: z.number().positive().optional(),
      direction: z.enum(['in', 'out', 'both']).optional().describe('Gates only'),
      gatehouse: z.boolean().optional(),
      doorId: z.string().optional().describe('Marshalling lanes: the dock door they load through'),
      code: z.string().optional(),
      componentId: z.string().optional(),
      name: z.string().optional(),
    },
  }, wrap(({ path, type, ...rest }) => {
    if (type === 'road' && !rest.points) throw new Error('A road needs points');
    if (type !== 'road' && !rest.position) throw new Error(`A ${type} needs a position`);
    return add(path, { type, ...rest });
  }));

  server.registerTool('add_element', {
    description: 'Add any element as raw JSON in the layout format (for walls, columns and column grids, or fields the other tools do not take). Missing fields get defaults.',
    inputSchema: {
      path: pathArg,
      element: z.record(z.string(), z.unknown()).describe('The element, with at least a type'),
    },
  }, wrap(({ path, element }) => {
    if (typeof element.type !== 'string') throw new Error('The element needs a type');
    return add(path, element as ElementInput);
  }));

  server.registerTool('update_element', {
    description: 'Change fields on an element. Its id and type stay the same. Set a field to null to remove it.',
    inputSchema: {
      path: pathArg,
      id: z.string(),
      changes: z.record(z.string(), z.unknown()),
    },
  }, wrap(({ path, id, changes }) => {
    const { result, issues } = change(path, (l) => updateElement(l, id, changes));
    return text({ updated: result, issues });
  }));

  server.registerTool('remove_element', {
    description: 'Remove an element. Removing a building removes its doors; links to removed elements are cleared.',
    inputSchema: { path: pathArg, id: z.string() },
  }, wrap(({ path, id }) => {
    const { result } = change(path, (l) => removeElement(l, id));
    return text({ removed: result });
  }));

  server.registerTool('list_elements', {
    description: 'List the elements in a layout, optionally of one type.',
    inputSchema: { path: pathArg, type: z.string().optional() },
  }, wrap(({ path, type }) => {
    const l = files.read(path);
    const els = l.elements.filter((e) => !type || e.type === type);
    return text({ name: l.name, site: l.site, addressing: l.addressing, count: els.length, elements: els.map(summarise) });
  }));

  server.registerTool('get_element', {
    description: 'Get one element in full.',
    inputSchema: { path: pathArg, id: z.string() },
  }, wrap(({ path, id }) => {
    const el = files.read(path).elements.find((e) => e.id === id);
    if (!el) throw new Error(`No element with id ${id}`);
    return text(el);
  }));

  server.registerTool('validate', {
    description: 'Check a layout: the schema, problems the schema cannot see (doors off their wall, missing links, clashing bin labels, bins outside zones), and checks against published figures (dock door centres and heights, door widths, sprinkler clearance and flues, aisle width for a truck, racking overlaps, temperature mapping grids). Each problem from a standards check carries its figure, source and whether the figure is confirmed; `checked` says what each check looked at. Report what was checked, never that the layout complies.',
    inputSchema: { path: pathArg },
  }, wrap(({ path }) => {
    const { issues, checked } = checkLayout(files.read(path), library);
    return text({
      ok: !issues.some((i) => i.level === 'error'),
      issues,
      checked,
      note: 'These checks compare the plan with the figures named. Unconfirmed figures say what to check them against. None of this means the layout complies with a standard.',
    });
  }));

  server.registerTool('plan_mapping_study', {
    description: 'Plan a temperature mapping study for a zone from the WHO guidance (TRS 992 Annex 5, Supplement 8): loggers in a grid one every gridSpacingMm (5000 to 10000), at floor, 1.2 m and 3.0 m under a ceiling up to 3.6 m or in a vertical array above, plus a position inside each door into the zone. Move loggers afterwards with update_element.',
    inputSchema: {
      path: pathArg,
      zoneId: z.string(),
      gridSpacingMm: z.number().positive().optional().describe('Default 10000'),
      ceilingHeightMm: z.number().positive().optional().describe('Default the height of the building the zone is in'),
      doors: z.boolean().optional().describe('Add a position inside each door into the zone, default true'),
      name: z.string().optional(),
    },
  }, wrap(({ path, zoneId, gridSpacingMm, ceilingHeightMm, doors, name }) => {
    const { result, issues } = change(path, (l) => {
      const zone = findElement(l, zoneId, 'zone');
      if (!zone) throw new Error(`No zone with id ${zoneId}`);
      return addElement(l, mappingStudyInput(l, zone, { spacingMm: gridSpacingMm, ceilingHeightMm, doors, name }), library);
    });
    return text({ added: result, issues });
  }));

  server.registerTool('list_components', {
    description: 'List library components with their defaults: racking, doors, levellers, pallets, trucks, yard, structure and walls, mezzanines, conveyors, cold room panels and doors, equipment and areas. Pass a componentId when adding elements.',
    inputSchema: {
      family: z.enum(['racking', 'door', 'leveller', 'pallet', 'yard', 'structure', 'truck', 'mezzanine', 'conveyor', 'cold_room', 'equipment', 'area']).optional(),
      region: z.string().optional().describe('global, na, eu, uk...'),
    },
  }, wrap(({ family, region }) => {
    const list = library.filter((c) => (!family || c.family === family) && (!region || c.regions.includes(region as never) || c.regions.includes('global')));
    return text(list.map((c) => ({ id: c.id, family: c.family, name: c.name, regions: c.regions, elementType: c.elementType, description: c.description, defaults: c.defaults, aisleWidthMm: c.aisleWidthMm, clearances: c.clearances })));
  }));

  server.registerTool('export_wms', {
    description: 'Work out what FinnWMS would import: zones, aisles, bins with addresses and rules, docks and yard slots. Writes the full export to outPath if given and returns a summary.',
    inputSchema: {
      path: pathArg,
      outPath: z.string().optional().describe('Where to write the export JSON'),
      binSample: z.number().int().min(0).optional().describe('How many bins to include in the reply, default 20'),
    },
  }, wrap(({ path, outPath, binSample }) => {
    const exp = deriveWms(files.read(path));
    if (outPath) {
      const file = files.resolve(outPath);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, `${JSON.stringify(exp, null, 2)}\n`);
    }
    return text({
      written: outPath ? files.resolve(outPath) : undefined,
      zones: exp.zones.map(({ polygon: _p, ...z }) => z),
      aisles: exp.aisles.map(({ id, code, zoneId }) => ({ id, code, zoneId })),
      binCount: exp.bins.length,
      binsByType: exp.bins.reduce<Record<string, number>>((acc, b) => ({ ...acc, [b.binType]: (acc[b.binType] ?? 0) + 1 }), {}),
      bins: exp.bins.slice(0, binSample ?? 20),
      docks: exp.docks,
      yardSlotCount: exp.yardSlots.length,
      warnings: exp.warnings,
    });
  }));

  return server;
}
