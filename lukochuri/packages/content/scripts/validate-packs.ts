// npm run validate:packs [-- pack-id ...]
// Checks every pack in packs/ (or only the ids given) and prints the word count per pack.

import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validatePacks } from '../src/validate';

const dir = join(dirname(fileURLToPath(import.meta.url)), '..', 'packs');
const only = process.argv.slice(2).filter((a) => !a.startsWith('-'));
const files = readdirSync(dir)
  .filter((f) => f.endsWith('.json'))
  .filter((f) => only.length === 0 || only.includes(f.replace(/\.json$/, '')))
  .sort();

const packs: unknown[] = [];
const errors: string[] = [];
for (const file of files) {
  try {
    const pack = JSON.parse(readFileSync(join(dir, file), 'utf8')) as { id?: string };
    if (pack.id !== file.replace(/\.json$/, ''))
      errors.push(`${file}: id must match the file name`);
    packs.push(pack);
  } catch (e) {
    errors.push(`${file}: not valid JSON (${(e as Error).message})`);
  }
}

const result = validatePacks(packs, { builtIn: true });
errors.push(...result.errors);

console.log('Pack                 Words  Min  Type');
let total = 0;
for (const c of result.counts) {
  total += c.words;
  const type = c.adult ? 'premium, adult' : c.premium ? 'premium' : 'free';
  const flag = c.words < c.minimum ? '  <- under the minimum' : '';
  console.log(
    `${c.id.padEnd(20)} ${String(c.words).padStart(5)}  ${String(c.minimum).padStart(3)}  ${type}${flag}`,
  );
}
console.log(`${'total'.padEnd(20)} ${String(total).padStart(5)}  (${result.counts.length} packs)`);

if (errors.length) {
  console.error(`\n${errors.length} problem(s):`);
  for (const e of errors) console.error(`  - ${e}`);
  process.exit(1);
}
console.log('\nAll packs valid.');
