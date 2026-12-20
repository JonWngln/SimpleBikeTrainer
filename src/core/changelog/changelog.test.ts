import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { compareVersions, parseChangelog, splitCodeSpans } from './changelog';

describe('parseChangelog', () => {
  it('reads versions, dates, groups and bullets and ignores the preamble', () => {
    const source = [
      '# Changelog',
      '',
      'Intro text with - a dash.',
      '',
      '## 0.2.0 – 2026-12-20',
      '',
      '### Added',
      '',
      '- First thing.',
      '- Second thing that is',
      '  wrapped.',
      '',
      '### Fixed',
      '- A bug.',
      '',
      '## 0.1.0 - 2026-12-14',
      '- Loose bullet.',
    ].join('\n');

    expect(parseChangelog(source)).toEqual([
      {
        version: '0.2.0',
        date: '2026-12-20',
        groups: [
          { title: 'Added', items: ['First thing.', 'Second thing that is wrapped.'] },
          { title: 'Fixed', items: ['A bug.'] },
        ],
      },
      { version: '0.1.0', date: '2026-12-14', groups: [{ title: '', items: ['Loose bullet.'] }] },
    ]);
  });

  it('rejects a malformed version heading', () => {
    expect(() => parseChangelog('## v1 (soon)\n- x')).toThrow(/malformed/);
  });
});

describe('compareVersions', () => {
  it('compares numerically, not as text', () => {
    expect(compareVersions('0.10.0', '0.9.0')).toBeGreaterThan(0);
    expect(compareVersions('0.21.1', '0.21.2')).toBeLessThan(0);
    expect(compareVersions('1.0.0', '1.0.0')).toBe(0);
  });
});

describe('splitCodeSpans', () => {
  it('puts code at odd indices', () => {
    expect(splitCodeSpans('use `?debug` here')).toEqual(['use ', '?debug', ' here']);
  });
});

describe('CHANGELOG.md', () => {
  const releases = parseChangelog(readFileSync('CHANGELOG.md', 'utf8'));
  const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string };

  it('starts with the version in package.json', () => {
    expect(releases[0]?.version).toBe(pkg.version);
  });

  it('lists each version once, newest first, with dates not going forward', () => {
    for (let i = 1; i < releases.length; i++) {
      const newer = releases[i - 1]!;
      const older = releases[i]!;
      expect(compareVersions(newer.version, older.version), `${newer.version} before ${older.version}`).toBeGreaterThan(0);
      expect(newer.date >= older.date, `${newer.version} dated before ${older.version}`).toBe(true);
    }
  });

  it('has at least one bullet per version', () => {
    for (const release of releases) {
      expect(release.groups.flatMap((g) => g.items).length, release.version).toBeGreaterThan(0);
    }
  });
});
