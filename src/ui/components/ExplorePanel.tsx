import type { Feature, FeatureCollection, LineString } from 'geojson';
import { Map as MapLibreMap, Marker, type GeoJSONSource } from 'maplibre-gl';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Explore } from '../../app/explore';
import { exploreConfig, mapConfig } from '../../config';
import { elevationAt } from '../../core/explore/edgeProfile';
import { roadLinesByGrade } from '../../core/explore/roadLines';
import type { LatLon } from '../../core/route/geo';
import { useStore } from '../hooks';
import { osmStyle } from '../mapStyle';

const ROADS_SOURCE = 'explore-roads';
/** Grade classes (absolute %, upper bounds) and their colours, flat to steep. */
const GRADE_BOUNDS = [2, 4, 6, 9];
const GRADE_COLORS = ['#3ecf8e', '#b5d64c', '#f5c451', '#ff8a3d', '#e5534b'];
const START_ZOOM = 15;

/**
 * Explore tab of the start dialog (SPEC §7.1 "Start"): click the map to start on the nearest
 * road, flip the direction, see the loaded roads coloured by grade.
 */
export function ExplorePanel({ explore, fallbackCenter }: { explore: Explore; fallbackCenter: LatLon | null }) {
  const { network, startPicker } = explore;
  const roads = useStore(network);
  const picker = useStore(startPicker);
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const markerRef = useRef<Marker | null>(null);
  const [styleReady, setStyleReady] = useState(false);

  // Load the roads around the remembered start once the tab opens.
  useEffect(() => {
    void startPicker.activate();
  }, [startPicker]);

  // Create the map once.
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const start = startPicker.getSnapshot().start ?? fallbackCenter;
    const map = new MapLibreMap({
      container,
      style: osmStyle({ ...mapConfig, attribution: `${mapConfig.attribution} · ${exploreConfig.terrain.attribution}` }),
      center: start ? [start.lon, start.lat] : [0, 30],
      zoom: start ? START_ZOOM : 2,
      attributionControl: { compact: true },
    });
    map.getCanvas().style.cursor = 'crosshair';
    map.on('load', () => {
      map.addSource(ROADS_SOURCE, { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
      map.addLayer({
        id: 'explore-roads',
        type: 'line',
        source: ROADS_SOURCE,
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: {
          'line-color': ['get', 'color'],
          'line-width': ['interpolate', ['linear'], ['zoom'], 12, 1.5, 16, 5],
          'line-opacity': 0.85,
        },
      });
      setStyleReady(true);
    });
    map.on('click', (event) => void startPicker.pick({ lat: event.lngLat.lat, lon: event.lngLat.lng }));
    // The dialog lays out after the map is created; follow its size.
    const observer = new ResizeObserver(() => map.resize());
    observer.observe(container);

    const el = document.createElement('button');
    el.type = 'button';
    el.className = 'explore-start';
    el.title = 'Reverse direction';
    el.setAttribute('aria-label', 'Reverse start direction');
    el.addEventListener('click', (event) => {
      event.stopPropagation();
      startPicker.reverse();
    });
    markerRef.current = new Marker({ element: el, rotationAlignment: 'map' });
    mapRef.current = map;
    return () => {
      observer.disconnect();
      markerRef.current?.remove();
      map.remove();
      mapRef.current = null;
      markerRef.current = null;
      setStyleReady(false);
    };
    // `fallbackCenter` only matters for the first view, so it is not a dependency.
  }, [startPicker]);

  const roadData = useMemo((): FeatureCollection<LineString> => {
    if (!roads.graph) return { type: 'FeatureCollection', features: [] };
    const features: Feature<LineString>[] = roadLinesByGrade(roads.graph, roads.profiles, GRADE_BOUNDS).map((line) => ({
      type: 'Feature',
      properties: { color: GRADE_COLORS[line.gradeClass] },
      geometry: { type: 'LineString', coordinates: line.points.map((p) => [p.lon, p.lat]) },
    }));
    return { type: 'FeatureCollection', features };
  }, [roads.graph, roads.profiles]);

  useEffect(() => {
    if (!styleReady) return;
    (mapRef.current?.getSource(ROADS_SOURCE) as GeoJSONSource | undefined)?.setData(roadData);
  }, [roadData, styleReady]);

  // Start marker: an arrow pointing in the direction of travel.
  const { snapped } = picker;
  useEffect(() => {
    const map = mapRef.current;
    const marker = markerRef.current;
    if (!map || !marker) return;
    if (!snapped) {
      marker.remove();
      return;
    }
    marker.setLngLat([snapped.lon, snapped.lat]).setRotation(snapped.headingDeg);
    if (!marker.getElement().isConnected) marker.addTo(map);
  }, [snapped]);

  const profile = snapped ? roads.profiles[snapped.edgeId] : undefined;
  const startElevation = snapped && profile ? Math.round(elevationAt(profile, snapped.offsetM)) : null;

  return (
    <section className="explore">
      <header className="explore__header">
        <h2>Explore</h2>
        <span className="explore__hint">Click a road to start there; click the arrow to reverse.</span>
      </header>
      <div ref={containerRef} className="explore__map" />
      <div className="explore__status" role="status">
        {roads.status === 'loading' && <span>Loading roads…</span>}
        {picker.error && <span className="explore__error">{picker.error}</span>}
        {!picker.error && snapped && (
          <span>
            Start: <strong>{snapped.roadName ?? 'Unnamed road'}</strong>, heading {compass(snapped.headingDeg)}
            {startElevation !== null && `, ${startElevation} m`}
          </span>
        )}
        {!picker.error && !snapped && roads.status !== 'loading' && <span>Choose a start point on the map.</span>}
        {snapped && (
          <button type="button" onClick={() => startPicker.reverse()}>
            Reverse
          </button>
        )}
      </div>
      <p className="explore__note" role="status">
        {roads.background && 'Loading the roads farther out in the background…'}
        {!roads.background && roads.status !== 'loading' && roads.error && !picker.error && `Roads farther out are missing: ${roads.error}`}
      </p>
      <ul className="explore__legend" aria-label="Grade colours">
        {GRADE_COLORS.map((color, i) => (
          <li key={color}>
            <span style={{ background: color }} />
            {i === 0 ? `< ${GRADE_BOUNDS[0]} %` : i < GRADE_BOUNDS.length ? `${GRADE_BOUNDS[i - 1]}–${GRADE_BOUNDS[i]} %` : `≥ ${GRADE_BOUNDS.at(-1)} %`}
          </li>
        ))}
      </ul>
    </section>
  );
}

function compass(deg: number): string {
  return ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'][Math.round(deg / 45) % 8]!;
}
