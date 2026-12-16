import { describe, expect, it } from 'vitest';
import fixture from '../../../test/fixtures/overpass-roads.json';
import exploreJson from '../../config/explore.json';
import { isRideable, OsmParseError, overpassQuery, parseOverpass, type RoadFilterConfig } from './osm';

const config: RoadFilterConfig = exploreJson.roads;

describe('parseOverpass', () => {
  const ways = parseOverpass(fixture, config);

  it('keeps only rideable roads with complete geometry', () => {
    // Dropped: footway, service, motorroad, private, bicycle=no, null geometry, area.
    expect(ways.map((w) => w.id)).toEqual([100, 101, 102, 103]);
  });

  it('keeps node ids, geometry and the tags Explore needs', () => {
    const main = ways[0]!;
    expect(main.nodes).toEqual([1, 2, 3]);
    expect(main.geometry[1]).toEqual({ lat: 48.0, lon: 11.001 });
    expect(main.tags).toEqual({ highway: 'tertiary', name: 'Main Street', ref: 'K 1' });
    expect(ways[2]!.tags.bridge).toBe(true);
    expect(ways[3]!.tags).toEqual({ highway: 'unclassified', roundabout: true });
  });

  it('rejects responses that are not Overpass JSON', () => {
    expect(() => parseOverpass({ error: 'x' }, config)).toThrow(OsmParseError);
    expect(() => parseOverpass('<html/>', config)).toThrow(OsmParseError);
  });
});

describe('isRideable', () => {
  it('needs a configured highway type', () => {
    expect(isRideable({ highway: 'residential' }, config)).toBe(true);
    expect(isRideable({ highway: 'track' }, config)).toBe(false);
    expect(isRideable({ highway: 'cycleway' }, config)).toBe(false);
    expect(isRideable({ highway: 'motorway' }, config)).toBe(false);
    expect(isRideable({ name: 'No highway' }, config)).toBe(false);
  });

  it('drops excluded tags but ignores one-way streets', () => {
    expect(isRideable({ highway: 'trunk', motorroad: 'yes' }, config)).toBe(false);
    expect(isRideable({ highway: 'trunk' }, config)).toBe(true);
    expect(isRideable({ highway: 'residential', access: 'destination' }, config)).toBe(true);
    expect(isRideable({ highway: 'residential', oneway: 'yes' }, config)).toBe(true);
  });
});

describe('overpassQuery', () => {
  it('asks for the configured highway types with node ids and geometry', () => {
    const query = overpassQuery({ south: 48, west: 11, north: 48.04, east: 11.04 }, { highways: ['primary', 'trunk_link'], excludeTags: {} }, 60);
    expect(query).toBe('[out:json][timeout:60];way["highway"~"^(primary|trunk_link)$"](48.000000,11.000000,48.040000,11.040000);out body geom;');
  });
});
