// Extensionless module resolution must be unambiguous on Windows and Linux.
import { readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const modules = new Map();
function visit(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) visit(path);
    else if (entry.isFile() && /\.(?:[cm]?[jt]s|[jt]sx)$/i.test(entry.name)) {
      const name = relative(root, path).replaceAll('\\', '/');
      const key = name.replace(/\.(?:[cm]?[jt]s|[jt]sx)$/i, '').toLowerCase();
      const existing = modules.get(key) ?? [];
      existing.push(name);
      modules.set(key, existing);
    }
  }
}
visit(join(root, 'src'));
visit(join(root, 'tests'));
const collisions = [...modules.values()].filter(group => group.length > 1);
if (collisions.length) {
  console.error('Nomes de módulos ambíguos no Windows (sem distinção de caixa):');
  for (const group of collisions) console.error('  ' + group.join(' <-> '));
  process.exitCode = 1;
} else {
  console.log('Nomes de módulos compatíveis com Windows e Linux.');
}
