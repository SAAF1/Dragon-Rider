import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  build: { target: 'es2023', chunkSizeWarningLimit: 1500 },
  plugins: [
    {
      // The page title comes from copy.json like every other player-facing string.
      name: 'copy-title',
      transformIndexHtml(html) {
        const copy = JSON.parse(readFileSync(new URL('./content/copy.json', import.meta.url), 'utf8'));
        return html.replace('%GAME_TITLE%', copy.ui.title_screen.game_title);
      },
    },
  ],
});
