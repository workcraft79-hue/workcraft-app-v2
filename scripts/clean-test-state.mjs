import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Tests must start from a clean local auth/concierge store on every run.
const testStateDirectories = [
  path.resolve(process.cwd(), '.data'),
  path.join(os.tmpdir(), 'workcraft-data'),
];

for (const directory of testStateDirectories) {
  fs.rmSync(directory, { recursive: true, force: true });
}
