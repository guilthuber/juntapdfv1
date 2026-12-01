import { cp, mkdir } from 'node:fs/promises';

const base = new URL('../node_modules/pdfjs-dist/', import.meta.url);
const target = new URL('../public/pdfjs/', import.meta.url);
await mkdir(target, { recursive: true });
await Promise.all(['cmaps', 'standard_fonts', 'wasm', 'iccs', 'LICENSE'].map((name) =>
  cp(new URL(name, base), new URL(name, target), { recursive: true })
));
