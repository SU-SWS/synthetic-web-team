// A stand-in for the site build: copies the page heading into dist/index.html.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const page = readFileSync('src/pages/index.astro', 'utf8');
const heading = /<h1>([^<]*)<\/h1>/.exec(page)?.[1] ?? '';
mkdirSync('dist', { recursive: true });
writeFileSync('dist/index.html', `<!doctype html>\n<html lang="en"><body><main><h1>${heading}</h1></main></body></html>\n`);
console.log('built dist/index.html');
