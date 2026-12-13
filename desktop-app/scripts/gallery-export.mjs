// Writes one self-contained HTML file that shows the design tokens, every component and every
// view with sample data, in both themes (AISDLC-1600). It needs no service and loads nothing
// remote: the script and the stylesheet are inline.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import react from '@vitejs/plugin-react';
import { build } from 'vite';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const DEFAULT_OUTPUT = resolve(root, 'dist-gallery/index.html');

/** `</script` inside inline script text would end the element early. */
const escapeScript = (code) => code.replace(/<\/(script)/gi, '<\\/$1');
const escapeStyle = (css) => css.replace(/<\/(style)/gi, '<\\/$1');

/** Builds the gallery and returns the HTML text. */
export async function buildGalleryHtml() {
  const result = await build({
    root,
    configFile: false,
    logLevel: 'silent',
    plugins: [react()],
    build: {
      write: false,
      target: 'es2022',
      cssCodeSplit: false,
      modulePreload: false,
      minify: true,
      lib: false,
      rollupOptions: {
        input: resolve(root, 'src/gallery/main.tsx'),
        output: { entryFileNames: 'gallery.js', format: 'iife' },
      },
    },
  });
  const outputs = (Array.isArray(result) ? result : [result]).flatMap((r) => r.output);
  const js = outputs
    .filter((o) => o.type === 'chunk')
    .map((o) => o.code)
    .join('\n');
  const css = outputs
    .filter((o) => o.type === 'asset' && o.fileName.endsWith('.css'))
    .map((o) => String(o.source))
    .join('\n');
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>AI-SDLC design gallery</title>
    <style>${escapeStyle(css)}</style>
  </head>
  <body>
    <div id="root"></div>
    <script>${escapeScript(js)}</script>
  </body>
</html>
`;
}

/** Writes the gallery to `output` and returns the path. */
export async function exportGallery(output = DEFAULT_OUTPUT) {
  const html = await buildGalleryHtml();
  mkdirSync(dirname(output), { recursive: true });
  writeFileSync(output, html);
  return output;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const out = await exportGallery(process.argv[2] ? resolve(process.argv[2]) : DEFAULT_OUTPUT);
  console.log(`Gallery written to ${out}`);
}
