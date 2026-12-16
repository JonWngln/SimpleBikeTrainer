import type { Feature, FeatureCollection, LineString, Point } from 'geojson';
import { Map as MapLibreMap, Marker, setWorkerUrl, type GeoJSONSource, type LngLatBoundsLike, type StyleSpecification } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
// MapLibre derives its worker URL from import.meta.url, which breaks once Vite bundles it.
// Let Vite build the worker (with its shared chunk) and hand MapLibre the URL.
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import { useEffect, useRef, useState } from 'react';
import type { MapConfig } from '../../config';
import type { RouteProgress } from '../../core/engine/rideEngine';
import type { Route } from '../../core/route/route';
import { matchLine } from '../../core/strava/segmentMatch';
import type { RouteSegment } from '../../core/strava/segmentsOnRoute';

interface MapViewProps {
  config: MapConfig;
  route: Route | null;
  progress: RouteProgress | null;
  /** Follow the rider (during a ride) or show the whole route (before a ride). */
  follow: boolean;
  headingUp: boolean;
  /** Starred Strava segments on the route. */
  segments: RouteSegment[];
}

const ROUTE_SOURCE = 'route';
const SEGMENT_SOURCE = 'segments';
const SEGMENT_ENDS_SOURCE = 'segment-ends';

setWorkerUrl(maplibreWorkerUrl);

/** Segment colour on map and profile; keep in step with `--segment` in styles.css. */
const SEGMENT_COLOR = '#b46bff';

function osmStyle(config: MapConfig): StyleSpecification {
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

function routeGeoJson(route: Route | null): Feature<LineString> {
  return {
    type: 'Feature',
    properties: {},
    geometry: { type: 'LineString', coordinates: route ? route.points.map((p) => [p.lon, p.lat]) : [] },
  };
}

function segmentGeoJson(route: Route | null, segments: RouteSegment[]): { lines: FeatureCollection<LineString>; ends: FeatureCollection<Point> } {
  const lines: Feature<LineString>[] = [];
  const ends: Feature<Point>[] = [];
  if (route) {
    for (const m of segments) {
      const coordinates = matchLine(route, m).map((p) => [p.lon, p.lat]);
      if (coordinates.length < 2) continue;
      lines.push({ type: 'Feature', properties: { name: m.segment.name }, geometry: { type: 'LineString', coordinates } });
      ends.push({ type: 'Feature', properties: { kind: 'start' }, geometry: { type: 'Point', coordinates: coordinates[0]! } });
      ends.push({ type: 'Feature', properties: { kind: 'finish' }, geometry: { type: 'Point', coordinates: coordinates.at(-1)! } });
    }
  }
  return { lines: { type: 'FeatureCollection', features: lines }, ends: { type: 'FeatureCollection', features: ends } };
}

function routeBounds(route: Route): LngLatBoundsLike {
  let [minLon, minLat, maxLon, maxLat] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const p of route.points) {
    minLon = Math.min(minLon, p.lon);
    minLat = Math.min(minLat, p.lat);
    maxLon = Math.max(maxLon, p.lon);
    maxLat = Math.max(maxLat, p.lat);
  }
  return [
    [minLon, minLat],
    [maxLon, maxLat],
  ];
}

/** OpenStreetMap view of the route with the rider marker; the stand-in for Zwift's 3D world. */
export function MapView({ config, route, progress, follow, headingUp, segments }: MapViewProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const markerRef = useRef<Marker | null>(null);
  const followRef = useRef(follow);
  followRef.current = follow;
  const [styleReady, setStyleReady] = useState(false);

  // Create the map once.
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const map = new MapLibreMap({
      container,
      style: osmStyle(config),
      center: [0, 0],
      zoom: 2,
      attributionControl: { compact: true },
    });
    const el = document.createElement('div');
    el.className = 'rider-marker';
    const marker = new Marker({ element: el });

    map.on('load', () => {
      map.addSource(ROUTE_SOURCE, { type: 'geojson', data: routeGeoJson(null) });
      map.addLayer({
        id: 'route-casing',
        type: 'line',
        source: ROUTE_SOURCE,
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: { 'line-color': '#1a0d03', 'line-width': 8, 'line-opacity': 0.6 },
      });
      map.addLayer({
        id: 'route-line',
        type: 'line',
        source: ROUTE_SOURCE,
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: { 'line-color': '#ff8a3d', 'line-width': 4 },
      });
      const empty = segmentGeoJson(null, []);
      map.addSource(SEGMENT_SOURCE, { type: 'geojson', data: empty.lines });
      map.addSource(SEGMENT_ENDS_SOURCE, { type: 'geojson', data: empty.ends });
      map.addLayer({
        id: 'segment-line',
        type: 'line',
        source: SEGMENT_SOURCE,
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: { 'line-color': SEGMENT_COLOR, 'line-width': 5 },
      });
      map.addLayer({
        id: 'segment-ends',
        type: 'circle',
        source: SEGMENT_ENDS_SOURCE,
        paint: {
          'circle-radius': 5,
          'circle-color': ['match', ['get', 'kind'], 'start', '#3ddc84', '#ffffff'],
          'circle-stroke-color': '#111418',
          'circle-stroke-width': 2,
        },
      });
      setStyleReady(true);
    });
    // While following, the camera eases between 1 Hz engine updates; keep the marker
    // glued to the camera centre so it moves smoothly instead of jumping each second.
    map.on('move', () => {
      if (followRef.current && markerRef.current) markerRef.current.setLngLat(map.getCenter());
    });

    mapRef.current = map;
    markerRef.current = marker;
    return () => {
      marker.remove();
      map.remove();
      mapRef.current = null;
      markerRef.current = null;
      setStyleReady(false);
    };
  }, [config]);

  // Route line (the layer only exists once the style has loaded).
  useEffect(() => {
    if (!styleReady) return;
    (mapRef.current?.getSource(ROUTE_SOURCE) as GeoJSONSource | undefined)?.setData(routeGeoJson(route));
  }, [route, styleReady]);

  // Strava segments on the route.
  useEffect(() => {
    if (!styleReady) return;
    const map = mapRef.current;
    const { lines, ends } = segmentGeoJson(route, segments);
    (map?.getSource(SEGMENT_SOURCE) as GeoJSONSource | undefined)?.setData(lines);
    (map?.getSource(SEGMENT_ENDS_SOURCE) as GeoJSONSource | undefined)?.setData(ends);
  }, [route, segments, styleReady]);

  // Rider marker and camera.
  useEffect(() => {
    const map = mapRef.current;
    const marker = markerRef.current;
    if (!map || !marker) return;
    if (!progress) {
      marker.remove();
      return;
    }
    const lngLat: [number, number] = [progress.lon, progress.lat];
    if (!marker.getElement().isConnected) marker.setLngLat(lngLat).addTo(map);

    if (follow) {
      map.easeTo({
        center: lngLat,
        zoom: config.followZoom,
        pitch: config.followPitchDeg,
        bearing: headingUp ? progress.headingDeg : 0,
        duration: config.cameraEaseMs,
        easing: (t: number) => t,
      });
    } else {
      marker.setLngLat(lngLat);
    }
  }, [progress, follow, headingUp, config]);

  // Overview of the whole route when not riding (route selected, or ride ended).
  useEffect(() => {
    const map = mapRef.current;
    if (!map || follow || !route) return;
    map.fitBounds(routeBounds(route), { padding: 60, bearing: 0, pitch: 0, duration: 600 });
  }, [follow, route]);

  return <div ref={containerRef} className="map" />;
}
