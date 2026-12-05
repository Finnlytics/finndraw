import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { Editor } from '@/editor/editor';
import { parseViewHash } from '@/model/share';
import { App } from '@/ui/App';
import { EditorContext } from '@/ui/useEditor';
import './styles.css';

// #view opens the viewer: read-only, with the layout carried in the link (#view=...) or a file the person opens.
const view = parseViewHash(location.hash);
const editor = new Editor({ view: view ?? undefined });
// A link to a view pasted into this tab, or a viewer's address changed by hand, starts afresh.
window.addEventListener('hashchange', () => {
  if (parseViewHash(location.hash) || editor.readOnly) location.reload();
});
// Handy from the browser console: window.finndraw.layout
(window as unknown as { finndraw: Editor }).finndraw = editor;

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <EditorContext.Provider value={editor}>
      <App />
    </EditorContext.Provider>
  </StrictMode>,
);
