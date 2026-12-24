import type { Feature, FeatureCollection, LineString, Point } from 'geojson';
import { AttributionControl, Map as MapLibreMap, Marker, type GeoJSONSource, type LngLatBoundsLike } from 'maplibre-gl';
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

/** OpenStreetMap view of the route with the rider marker; the stand-in for Zwift's 3D world. */
export function MapView({ config, route, progress, follow, headingUp, segments, trail, ahead }: MapViewProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const markerRef = useRef<Marker | null>(null);
  const followRef = useRef(follow);
  followRef.current = follow;
  // Coming back from the 3D world mid-ride, the map opens at the rider instead of flying in from afar.
  const startRef = useRef(follow && progress ? { center: [progress.lon, progress.lat] as [number, number], zoom: config.followZoom, bearing: headingUp ? progress.headingDeg : 0 } : { center: [0, 0] as [number, number], zoom: 2 });
  const [styleReady, setStyleReady] = useState(false);

  // Create the map once.
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const map = new MapLibreMap({
      container,
      style: osmStyle(config),
      ...startRef.current,
      attributionControl: false,
    });
    const mobileLayout = window.matchMedia('(max-width: 960px)');
    let attribution = new AttributionControl({ compact: !mobileLayout.matches });
    map.addControl(attribution);
    const updateAttribution = () => {
      map.removeControl(attribution);
      attribution = new AttributionControl({ compact: !mobileLayout.matches });
      map.addControl(attribution);
    };
    mobileLayout.addEventListener('change', updateAttribution);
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
      mobileLayout.removeEventListener('change', updateAttribution);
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
