import type { DockShelter, ElementType, Leveller, PalletSpec, PickToLight, TruckProfile, VehicleProfile, VehicleRestraint } from './types';

export const COMPONENT_FAMILIES = ['racking', 'door', 'leveller', 'shelter', 'restraint', 'picking', 'pallet', 'yard', 'structure', 'truck', 'mezzanine', 'conveyor', 'cold_room', 'equipment', 'area', 'vehicle'] as const;
export type ComponentFamily = (typeof COMPONENT_FAMILIES)[number];

export const REGIONS = ['global', 'na', 'eu', 'uk', 'apac', 'latam', 'mena'] as const;
export type Region = (typeof REGIONS)[number];

/** Where a default figure came from, and whether anyone has checked it against that source. */
export interface SourcedValue {
  name: string;
  valueMm: number;
  source: string;
  confirmed: boolean;
  note?: string;
}

/**
 * A component in the library: a parametric family member with sensible defaults. Placing one
 * makes an element of `elementType` with these defaults, which the person can then change.
 * Levellers, shelters, restraints, pallets, trucks and vehicles aren't placed on their own: doors,
 * racking runs, aisles, swept paths and the site take them.
 */
export interface ComponentDef {
  id: string;
  family: ComponentFamily;
  name: string;
  description?: string;
  regions: Region[];
  elementType?: ElementType;
  /** Element fields (for levellers, Leveller fields; for pallets, PalletSpec fields). */
  defaults: Record<string, unknown>;
  /** Aisle width this component is normally worked with, for racking. */
  aisleWidthMm?: number;
  /** A detailed 3D model. When present the 3D view can show it; FinnDraw draws generated geometry otherwise. */
  model?: { gltf: string; scale?: number };
  /** Clearances and planning figures to check the design against, each with its source. */
  clearances?: SourcedValue[];
  sources?: { title: string; url?: string; confirmed: boolean }[];
}

export type ComponentLibrary = ComponentDef[];

export const findComponent = (lib: ComponentLibrary, id: string | undefined) => (id ? lib.find((c) => c.id === id) : undefined);

export const levellerFrom = (c: ComponentDef): Leveller => c.defaults as unknown as Leveller;
export const shelterFrom = (c: ComponentDef): DockShelter => ({ ...(c.defaults as object), componentId: c.id }) as DockShelter;
export const restraintFrom = (c: ComponentDef): VehicleRestraint => ({ ...(c.defaults as object), componentId: c.id }) as VehicleRestraint;
export const pickLightFrom = (c: ComponentDef): PickToLight => ({ ...(c.defaults as object), componentId: c.id }) as PickToLight;
export const palletFrom = (c: ComponentDef): PalletSpec => ({ id: c.id.replace(/^pallet\./, ''), name: c.name, ...(c.defaults as object) }) as PalletSpec;
export const truckFrom = (c: ComponentDef): TruckProfile => ({ id: c.id.replace(/^truck\./, ''), name: c.name, ...(c.defaults as object) }) as TruckProfile;
export const vehicleFrom = (c: ComponentDef): VehicleProfile => ({ id: c.id.replace(/^vehicle\./, ''), name: c.name, ...(c.defaults as object) }) as VehicleProfile;
