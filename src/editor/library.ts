import type { ComponentDef, ComponentLibrary } from '@/model/components';

/** The component library, bundled into the app from the repo's components folder at build time. */
const files = import.meta.glob('../../components/**/*.json', { eager: true, import: 'default' }) as Record<string, ComponentDef & { $schema?: string }>;

export const LIBRARY: ComponentLibrary = Object.keys(files)
  .sort()
  .map((k) => {
    const { $schema: _s, ...def } = files[k];
    return def as ComponentDef;
  });
