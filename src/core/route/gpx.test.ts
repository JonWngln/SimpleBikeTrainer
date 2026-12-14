import { describe, expect, it } from 'vitest';
import { GpxParseError, parseGpx } from './gpx';

const TRACK = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="test" xmlns="http://www.topografix.com/GPX/1/1">
  <metadata><name>Metadata name</name></metadata>
  <trk>
    <name>Morning loop</name>
    <trkseg>
      <trkpt lat="48.1000" lon="11.5000"><ele>520.5</ele><time>2026-01-01T10:00:00Z</time></trkpt>
      <trkpt lat="48.1010" lon="11.5010"><ele>522</ele></trkpt>
    </trkseg>
    <trkseg>
      <trkpt lat="48.1020" lon="11.5020"></trkpt>
    </trkseg>
  </trk>
</gpx>`;

describe('parseGpx', () => {
  it('reads track points across segments with optional elevation', () => {
    const track = parseGpx(TRACK);
    expect(track.name).toBe('Morning loop');
    expect(track.points).toEqual([
      { lat: 48.1, lon: 11.5, ele: 520.5 },
      { lat: 48.101, lon: 11.501, ele: 522 },
      { lat: 48.102, lon: 11.502, ele: null },
    ]);
  });

  it('falls back to route points and metadata name', () => {
    const xml = `<gpx><metadata><name>Planned</name></metadata><rte>
      <rtept lat="1" lon="2"/><rtept lat="1.001" lon="2.001"><ele>10</ele></rtept></rte></gpx>`;
    const track = parseGpx(xml);
    expect(track.name).toBe('Planned');
    expect(track.points).toHaveLength(2);
  });

  it('handles namespace prefixes and numeric names', () => {
    const xml = `<gpx:gpx xmlns:gpx="http://www.topografix.com/GPX/1/1"><gpx:trk><gpx:name>123</gpx:name><gpx:trkseg>
      <gpx:trkpt lat="1" lon="2"/><gpx:trkpt lat="1.001" lon="2"/></gpx:trkseg></gpx:trk></gpx:gpx>`;
    const track = parseGpx(xml);
    expect(track.name).toBe('123');
    expect(track.points).toHaveLength(2);
  });

  it('skips points with invalid coordinates', () => {
    const xml = `<gpx><trk><trkseg>
      <trkpt lat="1" lon="2"/><trkpt lat="abc" lon="2"/><trkpt lat="95" lon="2"/><trkpt lat="1.001" lon="2"/>
    </trkseg></trk></gpx>`;
    expect(parseGpx(xml).points).toHaveLength(2);
  });

  it('rejects broken or non-GPX input', () => {
    expect(() => parseGpx('<gpx><trk>')).toThrow(GpxParseError);
    expect(() => parseGpx('<kml></kml>')).toThrow(/Not a GPX/);
    expect(() => parseGpx('<gpx><trk><trkseg><trkpt lat="1" lon="2"/></trkseg></trk></gpx>')).toThrow(/fewer than 2/);
  });
});
