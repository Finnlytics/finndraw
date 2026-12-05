import { createContext, useContext, useSyncExternalStore } from 'react';
import type { Editor } from '@/editor/editor';

export const EditorContext = createContext<Editor | null>(null);

/** The editor, with a re-render whenever it changes. */
export function useEditor(): Editor {
  const ed = useContext(EditorContext);
  if (!ed) throw new Error('useEditor needs an EditorContext');
  useSyncExternalStore(ed.subscribe, ed.getVersion);
  return ed;
}
