import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { Editor } from '@/editor/editor';
import { App } from '@/ui/App';
import { EditorContext } from '@/ui/useEditor';
import './styles.css';

const editor = new Editor();
// Handy from the browser console: window.finndraw.layout
(window as unknown as { finndraw: Editor }).finndraw = editor;

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <EditorContext.Provider value={editor}>
      <App />
    </EditorContext.Provider>
  </StrictMode>,
);
