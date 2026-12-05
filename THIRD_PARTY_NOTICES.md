# Third party notices

## Roughcut

Parts of FinnDraw are adapted from [Roughcut](https://github.com/Haziba/roughcut), a browser 3D
modeller by Harry Boyes. Each file that holds code taken from it says so in a header comment:

- `src/model/units.ts`: typed lengths in millimetres and imperial, and their display
- `src/model/vec2.ts`: the 2D vector helpers, cut down from Roughcut's `vec.ts`
- `src/editor/inference.ts`: inference memory (tracked points)
- `src/editor/snap.ts`: inference snapping, guides and their crossings, in 2D
- `src/editor/camera.ts` and `src/ui/View3D.tsx`: the orbit camera and its trackpad and mouse handling
- `src/editor/editor.ts`: snapshot undo and redo, autosave, and saving and opening files through the
  File System Access API with a download fallback, and the measurements box keyboard handling

Roughcut's licence:

```
MIT License

Copyright (c) 2026 Harry Boyes

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## shadcn/ui

The primitives in `src/components/ui/` come from [shadcn/ui](https://ui.shadcn.com) (MIT), by way
of the Finnlytics logistics frontend.
