import { readdirSync, readFileSync } from 'node:fs';
import { posix as path } from 'node:path';
import ts from 'typescript';
import { expect, it } from 'vitest';

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(dir, entry.name);
    return entry.isDirectory() ? sources(file) : /\.tsx?$/.test(file) ? [file] : [];
  });
}
const files = ['src', 'shared', 'server'].flatMap(sources);
const graph = new Map(
  files.map((file) => {
    const imports = ts.preProcessFile(readFileSync(file, 'utf8'), true, true).importedFiles;
    return [
      file,
      imports.map(({ fileName }) =>
        fileName.startsWith('.')
          ? path.join(path.dirname(file), fileName).replace(/\.js$/, '')
          : fileName,
      ),
    ];
  }),
);

it('keeps domain, server, client and view dependencies separate', () => {
  const violations: string[] = [];
  for (const [file, deps] of graph) {
    for (const dep of deps) {
      if (
        (file.startsWith('shared/') && !dep.startsWith('shared/')) ||
        (file.startsWith('server/') && dep.startsWith('src/')) ||
        (file.startsWith('src/') && dep.startsWith('server/')) ||
        (/^src\/(state|features|lib)\//.test(file) &&
          /^src\/(panels|components|App)\b/.test(dep)) ||
        (/^src\/(state|lib)\//.test(file) && dep.startsWith('src/features/')) ||
        (file.startsWith('server/planning/') && dep.startsWith('server/routes/')) ||
        // The bolus demo is a separate module, loaded lazily behind the developer switch.
        (dep.startsWith('src/bolus/') &&
          !file.startsWith('src/bolus/') &&
          file !== 'src/panels/Dialogs.tsx') ||
        (file.startsWith('src/bolus/') && /^src\/(panels|features|state|App)\b/.test(dep))
      ) {
        violations.push(file + ' -> ' + dep);
      }
    }
  }
  expect(violations).toEqual([]);
});

it('has no import cycles between application modules', () => {
  const done = new Set<string>();
  const active = new Set<string>();
  function visit(file: string) {
    if (done.has(file)) return;
    if (active.has(file)) throw Error([...active, file].join(' -> '));
    active.add(file);
    for (const dep of graph.get(file) ?? []) {
      const target = ['.ts', '.tsx', '/index.ts', '/index.tsx']
        .map((ext) => dep + ext)
        .find((candidate) => graph.has(candidate));
      if (target) visit(target);
    }
    active.delete(file);
    done.add(file);
  }
  files.forEach(visit);
});
