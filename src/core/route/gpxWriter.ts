import type { GpxTrack } from './gpx';

const escapeXml = (value: string) =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Serializes a track as a minimal GPX 1.1 document. */
export function toGpx(track: GpxTrack): string {
  const points = track.points
    .map((p) => {
      const ele = p.ele === null ? '' : `<ele>${p.ele.toFixed(1)}</ele>`;
      return `      <trkpt lat="${p.lat.toFixed(7)}" lon="${p.lon.toFixed(7)}">${ele}</trkpt>`;
    })
    .join('\n');
  const name = track.name === null ? '' : `\n    <name>${escapeXml(track.name)}</name>`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="SimpleBikeTrainer" xmlns="http://www.topografix.com/GPX/1/1">
  <trk>${name}
    <trkseg>
${points}
    </trkseg>
  </trk>
</gpx>
`;
}
