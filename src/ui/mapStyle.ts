import { setWorkerUrl, type StyleSpecification } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
// MapLibre derives its worker URL from import.meta.url, which breaks once Vite bundles it.
// Let Vite build the worker (with its shared chunk) and hand MapLibre the URL.
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import type { MapConfig } from '../config';

setWorkerUrl(maplibreWorkerUrl);

/** OpenStreetMap raster tiles; shared by the ride map and the Explore start map. */
export function osmStyle(config: MapConfig): StyleSpecification {
  return {
    version: 8,
    sources: {
      osm: {
        type: 'raster',
        tiles: [config.tileUrl],
        tileSize: config.tileSize,
        maxzoom: config.maxZoom,
        attribution: config.attribution,
      },
    },
    layers: [{ id: 'osm', type: 'raster', source: 'osm' }],
  };
}
