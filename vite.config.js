import { defineConfig } from 'vite';
import { alphaTab } from '@coderline/alphatab-vite';

// alphaTab's plugin copies its music font and soundfont into the build and
// wires up the worker and audio worklet it plays through.
export default defineConfig({
  plugins: [alphaTab()],
  // alphaTab is one ~1.3 MB module (engraver + synth); there's nothing to split.
  build: { chunkSizeWarningLimit: 1500 },
});
