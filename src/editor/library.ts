import type { ComponentDef, ComponentLibrary } from '@/model/components';

/** The component library, bundled into the app from the repo's components folder at build time. */
const files = import.meta.glob('../../components/**/*.json', { eager: true, import: 'default' }) as Record<string, ComponentDef & { $schema?: string }>;

/** glTF models in the library, as URLs the built site serves (the files aren't bundled into the code). */
const models = import.meta.glob('../../components/**/*.{gltf,glb}', { eager: true, query: '?url', import: 'default' }) as Record<string, string>;

export const LIBRARY: ComponentLibrary = Object.keys(files)
  .sort()
  .map((k) => {
    const { $schema: _s, ...def } = files[k];
    return def as ComponentDef;
  });

/** Where each component's model is served from: its file beside the component, or its https URL. */
const MODEL_URLS = new Map<string, string>();
for (const [path, def] of Object.entries(files)) {
  const gltf = def.model?.gltf;
  if (!gltf) continue;
  if (/^https:\/\//.test(gltf)) MODEL_URLS.set(def.id, gltf);
  else {
    const local = `${path.slice(0, path.lastIndexOf('/') + 1)}${gltf}`;
    if (models[local]) MODEL_URLS.set(def.id, models[local]);
  }
}

export const modelUrl = (componentId: string): string | null => MODEL_URLS.get(componentId) ?? null;
