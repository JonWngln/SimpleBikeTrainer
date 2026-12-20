/**
 * Parses CHANGELOG.md. The format is our own, small subset of Markdown:
 *
 *   ## 0.21.1 – 2026-12-19      (en dash or hyphen between version and date)
 *   ### Fixed
 *   - One change per bullet.
 *
 * Text before the first version heading is ignored. A bullet before any `###` group lands in a
 * group with an empty title.
 */

export interface ChangelogGroup {
  title: string;
  items: string[];
}

export interface ChangelogRelease {
  version: string;
  date: string;
  groups: ChangelogGroup[];
}

const RELEASE = /^##\s+(\d+\.\d+\.\d+)\s+[–-]\s+(\d{4}-\d{2}-\d{2})\s*$/;
const GROUP = /^###\s+(.+?)\s*$/;
const ITEM = /^[-*]\s+(.+?)\s*$/;

export function parseChangelog(source: string): ChangelogRelease[] {
  const releases: ChangelogRelease[] = [];
  let release: ChangelogRelease | undefined;
  let group: ChangelogGroup | undefined;

  for (const raw of source.split(/\r?\n/)) {
    const line = raw.trimEnd();
    const releaseMatch = RELEASE.exec(line);
    if (releaseMatch) {
      release = { version: releaseMatch[1]!, date: releaseMatch[2]!, groups: [] };
      group = undefined;
      releases.push(release);
      continue;
    }
    if (line.startsWith('## ')) {
      throw new Error(`Changelog: malformed version heading "${line}"`);
    }
    if (!release) continue;
    const groupMatch = GROUP.exec(line);
    if (groupMatch) {
      group = { title: groupMatch[1]!, items: [] };
      release.groups.push(group);
      continue;
    }
    const itemMatch = ITEM.exec(line);
    if (itemMatch) {
      if (!group) {
        group = { title: '', items: [] };
        release.groups.push(group);
      }
      group.items.push(itemMatch[1]!);
      continue;
    }
    // A continuation line of a wrapped bullet.
    if (/^\s+\S/.test(raw) && group && group.items.length > 0) {
      group.items[group.items.length - 1] += ` ${line.trim()}`;
    }
  }
  return releases;
}

/** Compares two `MAJOR.MINOR.PATCH` versions: negative if a < b, positive if a > b. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

/** Splits text on `code` spans: odd indices of the result are code. */
export function splitCodeSpans(text: string): string[] {
  return text.split('`');
}
