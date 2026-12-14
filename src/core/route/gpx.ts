import { XMLParser, XMLValidator } from 'fast-xml-parser';

export interface GpxPoint {
  lat: number;
  lon: number;
  /** Elevation in meters, or null if the GPX has none for this point. */
  ele: number | null;
}

export interface GpxTrack {
  name: string | null;
  points: GpxPoint[];
}

export class GpxParseError extends Error {
  override name = 'GpxParseError';
}

const ARRAY_TAGS = new Set(['trk', 'trkseg', 'trkpt', 'rte', 'rtept']);

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  removeNSPrefix: true,
  parseTagValue: false,
  parseAttributeValue: false,
  isArray: (tagName) => ARRAY_TAGS.has(tagName),
});

type XmlNode = Record<string, unknown>;

const asNodes = (value: unknown): XmlNode[] => (Array.isArray(value) ? (value as XmlNode[]) : []);

function text(value: unknown): string | null {
  if (typeof value === 'string') return value.trim() || null;
  if (typeof value === 'number') return String(value);
  if (value && typeof value === 'object' && '#text' in value) return text((value as XmlNode)['#text']);
  return null;
}

function toPoint(node: XmlNode): GpxPoint | null {
  const lat = Number(node['@_lat']);
  const lon = Number(node['@_lon']);
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  const eleText = text(node['ele']);
  const ele = eleText === null ? null : Number(eleText);
  return { lat, lon, ele: ele !== null && Number.isFinite(ele) ? ele : null };
}

/**
 * Parses a GPX document into a single list of points. All track segments are
 * concatenated in order; if the file has no tracks, route points (rtept) are used.
 */
export function parseGpx(xml: string): GpxTrack {
  const valid = XMLValidator.validate(xml);
  if (valid !== true) throw new GpxParseError(`Invalid XML: ${valid.err.msg} (line ${valid.err.line})`);

  const doc = parser.parse(xml) as XmlNode;
  const gpx = doc['gpx'] as XmlNode | undefined;
  if (!gpx || typeof gpx !== 'object') throw new GpxParseError('Not a GPX file (missing <gpx> root)');

  const tracks = asNodes(gpx['trk']);
  const routes = asNodes(gpx['rte']);

  let rawPoints = tracks.flatMap((trk) => asNodes(trk['trkseg']).flatMap((seg) => asNodes(seg['trkpt'])));
  if (rawPoints.length === 0) rawPoints = routes.flatMap((rte) => asNodes(rte['rtept']));

  const points = rawPoints.map(toPoint).filter((p): p is GpxPoint => p !== null);
  if (points.length < 2) throw new GpxParseError('GPX contains fewer than 2 valid track or route points');

  const metadata = gpx['metadata'] as XmlNode | undefined;
  const name = text(tracks[0]?.['name']) ?? text(routes[0]?.['name']) ?? text(metadata?.['name']);

  return { name, points };
}
