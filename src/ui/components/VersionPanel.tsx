import changelogSource from '../../../CHANGELOG.md?raw';
import { buildInfo } from '../../app/buildInfo';
import { parseChangelog, splitCodeSpans } from '../../core/changelog/changelog';

const releases = parseChangelog(changelogSource);

function Text({ text }: { text: string }) {
  return (
    <>
      {splitCodeSpans(text).map((part, i) => (i % 2 === 1 ? <code key={i}>{part}</code> : part))}
    </>
  );
}

/** Developer tab: app version, build and the changelog, newest version open. */
export function VersionPanel() {
  const built = new Date(buildInfo.builtAt).toLocaleString();
  return (
    <section className="version-panel">
      <h2>
        SimpleBikeTrainer <span className="version-panel__version">{buildInfo.version}</span>
      </h2>
      <p className="version-panel__build">
        Build {buildInfo.commit} · {built}
      </p>
      <h3>Changelog</h3>
      {releases.map((release, index) => (
        <details key={release.version} className="version-panel__release" open={index === 0}>
          <summary>
            <span className="version-panel__release-version">{release.version}</span>
            <span className="version-panel__release-date">{release.date}</span>
          </summary>
          {release.groups.map((group, g) => (
            <div key={g} className="version-panel__group">
              {group.title && <h4>{group.title}</h4>}
              <ul>
                {group.items.map((item, i) => (
                  <li key={i}>
                    <Text text={item} />
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </details>
      ))}
    </section>
  );
}
