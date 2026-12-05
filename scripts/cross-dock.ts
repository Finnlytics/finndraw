/**
 * The cross dock sample: laid out by the site generator from its "Cross dock" preset, so the sample and the
 * generator agree. 24 dock doors on two faces (in on the south, out on the north), two staging lanes behind each
 * door and a little pallet racking in the middle. Ids are fixed so the file only changes when the generator does.
 */
import { type Layout, SITE_PRESETS, generateSite } from '../src/model';
import type { ComponentLibrary } from '../src/model/components';

export function makeCrossDock(lib: ComponentLibrary): Layout {
  const preset = SITE_PRESETS.find((p) => p.id === 'cross-dock')!;
  const g = generateSite({ ...preset.brief, name: 'Cross dock (sample)' }, lib);
  if (g.unmet.length) throw new Error(`The cross dock sample didn't fit: ${g.unmet.join('; ')}`);
  const layout = g.layout;
  layout.id = 'lay_sample_cross_dock';
  layout.site.id = 'site_sample_crossdock';
  layout.site.name = 'Eastgate cross dock';
  layout.site.facilityCode = 'EGX1';
  layout.meta = {
    createdWith: 'FinnDraw sample script, from the site generator',
    notes: 'A made-up cross dock laid out by FinnDraw\'s site generator from its "Cross dock" preset. Sizes are planning figures, not a design.',
    generatedFrom: layout.meta?.generatedFrom,
  };
  return layout;
}
