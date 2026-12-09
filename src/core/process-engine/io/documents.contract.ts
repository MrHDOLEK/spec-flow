import { describe, expect, it } from 'vitest';
import type { Documents } from './documents.port.ts';

const PAGE = 'pages/alpha.md';
const MISSING_PAGE = 'pages/missing.md';
const HEADING = /^# Alpha$/;

export function documentsContract(name: string, setUp: () => Documents): void {
  describe(`documents contract: ${name}`, () => {
    it('a read gives the written text without its trailing newlines', async () => {
      const documents = setUp();

      await documents.write(PAGE, '# Alpha\n\nbody\n\n', HEADING);

      await expect(documents.read(PAGE, HEADING)).resolves.toBe('# Alpha\n\nbody');
    });

    it('a write without its marker is refused and leaves the page unwritten', async () => {
      const documents = setUp();

      const written = documents.write(PAGE, 'no heading', HEADING);

      await expect(written).rejects.toThrow(`new content for ${PAGE} lacks`);
      await expect(documents.run('read', { path: PAGE })).resolves.toMatch(/^Error: .*not found/);
    });

    it('a read of a page that is missing is refused', async () => {
      const documents = setUp();

      const read = documents.read(MISSING_PAGE, HEADING);

      await expect(read).rejects.toThrow(`read of ${MISSING_PAGE} lacks`);
    });
  });
}
