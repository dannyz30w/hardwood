import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const FORBIDDEN_PATTERNS = [
  /from\s+['"]three/,
  /from\s+['"]@dimforge\/rapier/,
  /from\s+['"]\.\.\/render/,
  /from\s+['"]\.\.\/ui/,
  /from\s+['"]\.\.\/audio/,
  /\bwindow\b/,
  /\bdocument\b/,
];

describe('Architecture boundary: src/sim purity', () => {
  it('contains zero Three.js, Rapier, render, ui, audio, or DOM references', () => {
    const simDir = path.resolve(process.cwd(), 'src', 'sim');
    const files = fs.readdirSync(simDir).filter((f) => f.endsWith('.ts'));
    expect(files.length).toBeGreaterThan(0);

    for (const file of files) {
      const content = fs.readFileSync(path.join(simDir, file), 'utf8');
      for (const pattern of FORBIDDEN_PATTERNS) {
        expect(content, `${file} matched forbidden pattern ${pattern}`).not.toMatch(pattern);
      }
    }
  });
});
