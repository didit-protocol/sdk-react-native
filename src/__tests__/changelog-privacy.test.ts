import { readFileSync } from 'fs';
import { join } from 'path';

// The changelog is public: credit changes by issue or PR number, never by a
// person's GitHub handle. Scoped package names such as @didit-protocol/x stay.
describe('CHANGELOG.md', () => {
  it('names no GitHub handle', () => {
    const changelog = readFileSync(
      join(__dirname, '..', '..', 'CHANGELOG.md'),
      'utf8'
    );
    const handles = changelog.match(/(?<![\w./`-])@[A-Za-z0-9-]+(?![\w/])/g);

    expect(handles ?? []).toEqual([]);
  });
});
