import type { Feature, FeatureCollection, LineString, Point } from 'geojson';
import { Map as MapLibreMap, Marker, type GeoJSONSource, type LngLatBoundsLike } from 'maplibre-gl';
import { osmStyle } from '../mapStyle';
import { useEffect, useRef, useState } from 'react';
import type { MapConfig } from '../../config';
import type { RouteProgress } from '../../core/engine/rideEngine';
import type { Route } from '../../core/route/route';
import { matchLine } from '../../core/strava/segmentMatch';
import type { RouteSegment } from '../../core/strava/segmentsOnRoute';
import type { LatLon } from '../../core/route/geo';

interface MapViewProps {
  config: MapConfig;
  route: Route | null;
  progress: RouteProgress | null;
  /** Follow the rider (during a ride) or show the whole route (before a ride). */
  follow: boolean;
  headingUp: boolean;
  /** Third-person 3D view with terrain (while following) instead of the top-down map. */
  threeD: boolean;
  /** Starred Strava segments on the route. */
  segments: RouteSegment[];
  /** Explore (SPEC §7.1): the ridden track… */
  trail: LatLon[];
  /** …and the road ahead along the current choice. */
  ahead: LatLon[];
}

const ROUTE_SOURCE = 'route';
const SEGMENT_SOURCE = 'segments';
const SEGMENT_ENDS_SOURCE = 'segment-ends';
const TRAIL_SOURCE = 'explore-trail';
const AHEAD_SOURCE = 'explore-ahead';
const DEM_SOURCE = 'terrain-dem';
const HILLSHADE_LAYER = 'hillshade';

function lineGeoJson(points: LatLon[]): Feature<LineString> {
  return { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: points.map((p) => [p.lon, p.lat]) } };
}

/** Segment colour on map and profile; keep in step with `--segment` in styles.css. */
const SEGMENT_COLOR = '#b46bff';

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

/** Top padding that puts the padded centre (the rider) `riderFromBottomPct` above the bottom edge. */
function chasePaddingTop(mapHeight: number, riderFromBottomPct: number): number {
  return Math.max(0, mapHeight * (1 - (2 * riderFromBottomPct) / 100));
}

const NO_PADDING = { top: 0, bottom: 0, left: 0, right: 0 };

/** OpenStreetMap view of the route with the rider marker; the stand-in for Zwift's 3D world. */
export function MapView({ config, route, progress, follow, headingUp, threeD, segments, trail, ahead }: MapViewProps) {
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
      maxPitch: config.chase.maxPitchDeg,
      attributionControl: { compact: true },
    });
    const el = document.createElement('div');
    el.className = 'rider-marker';
    // In 3D a hill between camera and rider would fade the marker out; keep the rider in sight.
    const marker = new Marker({ element: el, opacityWhenCovered: 1 });

    map.on('load', () => {
      // Elevation for the 3D view; tiles only load while terrain or hillshade is on.
      map.addSource(DEM_SOURCE, {
        type: 'raster-dem',
        tiles: [config.terrain.tileUrl],
        tileSize: config.terrain.tileSize,
        maxzoom: config.terrain.maxZoom,
        encoding: 'terrarium',
        attribution: config.terrain.attribution,
      });
      map.addLayer({
        id: HILLSHADE_LAYER,
        type: 'hillshade',
        source: DEM_SOURCE,
        layout: { visibility: 'none' },
        paint: { 'hillshade-exaggeration': config.terrain.hillshadeExaggeration },
      });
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
      map.addSource(AHEAD_SOURCE, { type: 'geojson', data: lineGeoJson([]) });
      map.addLayer({
        id: 'explore-ahead-casing',
        type: 'line',
        source: AHEAD_SOURCE,
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: { 'line-color': '#0b2340', 'line-width': 7, 'line-opacity': 0.45 },
      });
      map.addLayer({
        id: 'explore-ahead',
        type: 'line',
        source: AHEAD_SOURCE,
        layout: { 'line-join': 'round', 'line-cap': 'butt' },
        paint: { 'line-color': '#4c9aff', 'line-width': 4, 'line-dasharray': [2, 1.5] },
      });
      map.addSource(TRAIL_SOURCE, { type: 'geojson', data: lineGeoJson([]) });
      map.addLayer({
        id: 'explore-trail-casing',
        type: 'line',
        source: TRAIL_SOURCE,
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: { 'line-color': '#1a0d03', 'line-width': 8, 'line-opacity': 0.6 },
      });
      map.addLayer({
        id: 'explore-trail',
        type: 'line',
        source: TRAIL_SOURCE,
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

  // Explore: ridden track and the road ahead.
  useEffect(() => {
    if (!styleReady) return;
    (mapRef.current?.getSource(TRAIL_SOURCE) as GeoJSONSource | undefined)?.setData(lineGeoJson(trail));
  }, [trail, styleReady]);
  useEffect(() => {
    if (!styleReady) return;
    (mapRef.current?.getSource(AHEAD_SOURCE) as GeoJSONSource | undefined)?.setData(lineGeoJson(ahead));
  }, [ahead, styleReady]);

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
      const chase = threeD;
      map.easeTo({
        center: lngLat,
        zoom: chase ? config.chase.zoom : config.followZoom,
        pitch: chase ? config.chase.pitchDeg : config.followPitchDeg,
        bearing: headingUp ? progress.headingDeg : 0,
        // The padded centre is the rider: low on the screen in 3D, so the road ahead fills the view.
        padding: chase ? { ...NO_PADDING, top: chasePaddingTop(map.getContainer().clientHeight, config.chase.riderFromBottomPct) } : NO_PADDING,
        duration: config.cameraEaseMs,
        easing: (t: number) => t,
      });
    } else {
      marker.setLngLat(lngLat);
    }
  }, [progress, follow, headingUp, threeD, config]);

  // 3D terrain and hillshade, only while following in the 3D view.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleReady) return;
    const on = threeD && follow;
    map.setTerrain(on ? { source: DEM_SOURCE, exaggeration: config.terrain.exaggeration } : null);
    map.setLayoutProperty(HILLSHADE_LAYER, 'visibility', on ? 'visible' : 'none');
  }, [threeD, follow, styleReady, config]);

  // Overview of the whole route when not riding (route selected, or ride ended).
  useEffect(() => {
    const map = mapRef.current;
    if (!map || follow || !route) return;
    map.setPadding(NO_PADDING);
    map.fitBounds(routeBounds(route), { padding: 60, bearing: 0, pitch: 0, duration: 600 });
  }, [follow, route]);

  return <div ref={containerRef} className="map" />;
}
