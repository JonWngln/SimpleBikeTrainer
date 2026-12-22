import { useEffect, useRef, useState } from 'react';
import { exploreConfig, worldConfig } from '../../config';
import type { RideEngine } from '../../core/engine/rideEngine';
import type { TerrainTileLoader } from '../../core/explore/terrain';
import type { MapTileLoader } from '../../core/world/landscape';
import type { Route } from '../../core/route/route';
import { WorldRenderer, type WorldStats } from '../world/worldRenderer';

interface WorldViewProps {
  engine: RideEngine;
  route: Route;
  terrainLoader: TerrainTileLoader;
  loadMapTile: MapTileLoader;
  /** Shows frame rate and scene size (debug mode). */
  showStats: boolean;
  onFail: (error: unknown) => void;
}

/** Experimental 3D world around the route. Loaded on demand; three.js is not part of the main bundle. */
export default function WorldView({ engine, route, terrainLoader, loadMapTile, showStats, onFail }: WorldViewProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(false);
  const [stats, setStats] = useState<WorldStats | null>(null);
  const onFailRef = useRef(onFail);
  onFailRef.current = onFail;

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    setReady(false);
    let world: WorldRenderer;
    try {
      world = new WorldRenderer(container, route, terrainLoader, loadMapTile, worldConfig, {
        onReady: () => setReady(true),
        onFail: (error) => onFailRef.current(error),
      });
    } catch (error) {
      onFailRef.current(error);
      return;
    }
    world.update(engine.getSnapshot());
    // Straight from the engine: its updates carry the timing the movement is built from.
    const unsubscribe = engine.subscribe(() => world.update(engine.getSnapshot()));
    const timer = showStats ? setInterval(() => setStats(world.stats), 1000) : undefined;
    return () => {
      unsubscribe();
      clearInterval(timer);
      world.dispose();
    };
  }, [engine, route, terrainLoader, loadMapTile, showStats]);

  return (
    <div className="map world">
      <div ref={containerRef} className="world__canvas" />
      {!ready && (
        <p className="world__loading" role="status">
          Building the 3D world…
        </p>
      )}
      {ready && stats && (
        <p className="world__stats">
          {stats.fps.toFixed(0)} fps · worst {stats.worstFrameMs.toFixed(0)} ms · {(stats.triangles / 1e6).toFixed(2)} M triangles · {stats.drawCalls} calls
        </p>
      )}
      {/* The markup comes from our own config. */}
      <p className="world__attribution" dangerouslySetInnerHTML={{ __html: `${exploreConfig.terrain.attribution} · ${worldConfig.mapTiles.attribution}` }} />
    </div>
  );
}
