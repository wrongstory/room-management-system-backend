import { readFile, writeFile } from 'node:fs/promises';

const normalizeText = (value) => value.replace(/\r\n?/g, '\n');
const readText = async (path) => normalizeText(await readFile(path, 'utf8'));

const files = [
  ...['room-pin-crypto', 'xlsx-package', 'room-import-template', 'room-pin-xlsx', 'room-pin-transfer', 'room-pin-transfer-http', 'room-pin-recovery', 'google-sheets-pin-import'].map(name => [
    'src/modules/rooms/' + name + '.ts', 'supabase/functions/_shared/' + name + '.ts'
  ]),
  ['src/modules/rooms/google-sheets-pin.ts', 'supabase/functions/_shared/google-sheets-pin.ts'],
  ['src/modules/rooms/room-pin-sheet-sync.ts', 'supabase/functions/_shared/room-pin-sheet-sync.ts']
];
for (const [source, destination] of files) {
  const body = (await readText(source)).replace(
    /(from\s+["']\.\/[a-z-]+)\.js(["'])/g,
    '$1.ts$2'
  ).replaceAll('../developer-reset/worker-admission.js', './worker-admission.ts')
    .replaceAll('../developer-reset/pin-worker-admission.js', './pin-worker-admission.ts');
  const generated = `// Generated from ${source}. DO NOT EDIT.\n${body}`;
  if (process.argv.includes('--check')) {
    if (await readText(destination) !== generated) throw new Error(`Room PIN Sheet generated source drift: ${source}`);
  } else await writeFile(destination, generated);
}
