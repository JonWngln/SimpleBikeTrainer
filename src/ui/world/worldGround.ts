import {
  BackSide,
  BufferAttribute,
  BufferGeometry,
  BoxGeometry,
  Color,
  DoubleSide,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshLambertMaterial,
  Quaternion,
  ShapeUtils,
  Vector2,
  Vector3,
} from 'three';
import { TerrainSampler, type TerrainTileLoader } from '../../core/explore/terrain';
import type { LatLon } from '../../core/route/geo';
import type { WorldConfig } from '../../core/world/config';
import { bridgeRanges, bridgeShares, buildBridge, changedRanges, uniteRanges, type BridgeColors, type NodeRange } from '../../core/world/bridges';
import { blocksRoad, buildHouses, isAtBuilding, type BuildingColors, type Rgb, type Triangulate } from '../../core/world/buildings';
import { isInSquare, Landscape, type MapTileLoader, type Square } from '../../core/world/landscape';
import { buildPatch, type PatchGeometry, type PatchOptions } from '../../core/world/patch';
import type { RoadKind } from '../../core/world/mapTile';
import { mod, type RoadLine } from '../../core/world/roadLine';
import { matchRoad, roadWidths } from '../../core/world/roadMatch';
import { hash2, isForest, scatterTrees, type Tree, type TreeSites } from '../../core/world/scatter';
import { medianOffset, ShapedTerrain, type HeightFn } from '../../core/world/shapedTerrain';
import { broadleafGeometry, coniferGeometry, roadTexture } from './assets';
import { WaterMask } from './waterMask';

const UP = new Vector3(0, 1, 0);
/** Length of road one repeat of the texture covers. */
const TEXTURE_M = 8;

const rgb = (hex: string): Rgb => new Color(hex).toArray() as [number, number, number];

const triangulate: Triangulate = ([outer, ...holes]) => {
  const flat = (ring: { x: number; z: number }[]) => ring.map((p) => new Vector2(p.x, p.z));
  return ShapeUtils.triangulateShape(flat(outer!), holes.map(flat));
};

/**
 * Ground, road, buildings and trees around the rider. Three nested squares of terrain on one tile lattice
 * (fine tiles, a middle and a far square with holes for the finer ones) follow the rider tile by
 * tile. The old ground stays until the new one is complete.
 */
export class WorldGround {
  readonly group = new Group();
  private readonly near: TerrainSampler;
  private readonly far: TerrainSampler;
  private terrain: ShapedTerrain | null = null;
  private shiftM = 0;
  /** The road as it is drawn now, straight across the bridges found so far. */
  private drawnRoad: RoadLine;
  private bridges: NodeRange[] = [];
  private readonly tiles = new Map<string, Group>();
  /** Middle and far square, road and posts: replaced as a whole. */
  private surroundings: Group | null = null;
  private centre: string | null = null;
  private building = false;
  private disposed = false;
  private retryAt = 0;

  private readonly land: Landscape;
  private readonly water: WaterMask;
  private readonly buildingColors: BuildingColors;
  private readonly bridgeColors: BridgeColors;
  /** Real woods, water and buildings: still missing in the current ground, being loaded, or in and waiting to be built. */
  private mapState: 'missing' | 'loading' | 'arrived' | 'built' = 'missing';
  /** Tiles built before their map data was there. */
  private readonly provisional = new Set<string>();

  private readonly groundMaterial = new MeshLambertMaterial({ vertexColors: true, flatShading: true, side: DoubleSide });
  private readonly buildingMaterial = new MeshLambertMaterial({ vertexColors: true, flatShading: true, side: DoubleSide, shadowSide: BackSide });
  private readonly treeMaterial = new MeshLambertMaterial({ vertexColors: true, flatShading: true });
  private readonly postMaterial: MeshLambertMaterial;
  private readonly roadMaterials: Record<RoadKind, MeshLambertMaterial>;
  /** Width of the drawn road at every node. */
  private widths: Float32Array;
  private readonly conifer: BufferGeometry;
  private readonly broadleaf: BufferGeometry;
  private readonly colors: { byElevation: { fromM: number; color: Color }[]; forest: Color; rock: Color; highRock: Color; snow: Color; water: Color };
  private readonly post = new BoxGeometry(0.12, 1, 0.12).translate(0, 0.5, 0);

  constructor(
    private readonly routeRoad: RoadLine,
    loader: TerrainTileLoader,
    loadMapTile: MapTileLoader,
    private readonly config: WorldConfig,
    anisotropy: number,
  ) {
    this.near = new TerrainSampler(loader, config.terrain.nearZoom);
    this.far = new TerrainSampler(loader, config.terrain.farZoom);
    const { look } = config;
    this.drawnRoad = routeRoad;
    this.land = new Landscape(loadMapTile, routeRoad.projection, config.landscape, config.buildings);
    this.water = new WaterMask(config.landscape.waterMaskPx, look.water);
    this.water.applyTo(this.groundMaterial);
    const b = look.buildings;
    this.buildingColors = {
      walls: b.walls.map(rgb),
      roofs: b.roofs.map(rgb),
      blocks: b.blocks.map(rgb),
      blockRoof: rgb(b.blockRoof),
      church: rgb(b.church),
      churchRoof: rgb(b.churchRoof),
      window: rgb(b.window),
    };
    this.bridgeColors = { deck: rgb(look.bridge.deck), rail: rgb(look.bridge.rail), pier: rgb(look.bridge.pier) };
    const roadMaterial = (kind: RoadKind) => new MeshLambertMaterial({ map: roadTexture(look.road, kind, anisotropy), side: DoubleSide });
    this.roadMaterials = { main: roadMaterial('main'), minor: roadMaterial('minor'), gravel: roadMaterial('gravel') };
    this.widths = new Float32Array(routeRoad.nodeCount).fill(config.road.widthM.main);
    this.postMaterial = new MeshLambertMaterial({ color: look.road.post });
    this.conifer = coniferGeometry(look.trees);
    this.broadleaf = broadleafGeometry(look.trees);
    this.colors = {
      byElevation: look.ground.byElevation.map(({ fromM, color }) => ({ fromM, color: new Color(color) })),
      forest: new Color(look.ground.forest),
      rock: new Color(look.ground.rock),
      highRock: new Color(look.ground.highRock),
      snow: new Color(look.ground.snow),
      water: new Color(look.water),
    };
  }

  /** The road to ride on. Changes together with the ground when a bridge comes into view. */
  get road(): RoadLine {
    return this.drawnRoad;
  }

  get ready(): boolean {
    return this.surroundings !== null;
  }

  /** Width of the drawn road at this distance along the route. */
  roadWidthAt(distanceM: number): number {
    const last = this.routeRoad.nodeCount - 1;
    const node = Math.round(distanceM / this.routeRoad.stepM);
    return this.widths[this.routeRoad.isLoop ? mod(node, last) : Math.min(last, Math.max(0, node))]!;
  }

  /** Ground height; null where nothing is loaded yet. */
  heightAt(x: number, z: number): number | null {
    try {
      return this.terrain?.heightAt(x, z) ?? null;
    } catch {
      return null;
    }
  }

  /** Builds the ground around this place if it isn't there yet. Rejects only if the first build fails. */
  async follow(x: number, z: number): Promise<void> {
    const { tileM, retryMs } = this.config.patches;
    const i = Math.floor(x / tileM);
    const j = Math.floor(z / tileM);
    const key = `${i},${j}`;
    if (this.building || this.disposed || performance.now() < this.retryAt) return;
    if (key === this.centre && this.mapState !== 'arrived') {
      if (this.mapState === 'missing') this.loadLand(i, j);
      return;
    }
    this.building = true;
    try {
      await this.build(i, j);
      this.centre = key;
    } catch (error) {
      if (this.disposed) return;
      if (!this.ready) throw error;
      console.warn('3D world: could not load the ground ahead, trying again', error);
      this.retryAt = performance.now() + retryMs;
    } finally {
      this.building = false;
    }
  }

  dispose(): void {
    this.disposed = true;
    for (const tile of this.tiles.values()) this.drop(tile);
    this.tiles.clear();
    if (this.surroundings) this.drop(this.surroundings);
    this.water.dispose();
    const roadMaterials = Object.values(this.roadMaterials);
    for (const m of roadMaterials) m.map?.dispose();
    for (const m of [this.groundMaterial, this.buildingMaterial, this.treeMaterial, this.postMaterial, ...roadMaterials]) m.dispose();
    for (const g of [this.conifer, this.broadleaf, this.post]) g.dispose();
  }

  private async build(i: number, j: number): Promise<void> {
    const { tileM, nearTiles, midSpacingM, farSpacingM, loadMarginM } = this.config.patches;
    const [nearSquare, midSquare, farSquare] = this.squares(i, j);
    const map = this.loadLand(i, j);
    await Promise.all([this.load(this.near, midSquare, loadMarginM), this.load(this.far, farSquare, 0)]);
    // The ride doesn't wait long for the map; without it, invented woods stand in.
    const hasMap = await Promise.race([map, new Promise<false>((resolve) => setTimeout(resolve, this.config.landscape.waitMs, false))]);
    const farDem = this.dem(this.far);
    if (!this.terrain) {
      // Median over the whole route, so load the coarse tiles along it once.
      await this.far.load(this.roadPoints());
      this.shiftM = medianOffset(this.routeRoad, farDem);
    }
    const { kinds, onBridge } = matchRoad(this.routeRoad, this.land.roads(), nearSquare, this.config.road.match);
    const widths = roadWidths(kinds, this.routeRoad, this.config.road);
    // Only a part of the route is matched each time, so bridges found once are kept.
    const bridges = uniteRanges(this.bridges, bridgeRanges(onBridge, this.routeRoad.stepM, this.config.bridges));
    const changed = changedRanges(this.bridges, bridges);
    let [road, terrain] = [this.drawnRoad, this.terrain];
    if (!terrain || changed.length > 0) {
      const { abutmentM, clearanceM } = this.config.bridges;
      road = this.routeRoad.withBridges(bridges);
      terrain = new ShapedTerrain(road, this.dem(this.near), this.shiftM, this.config.terrain, { shares: bridgeShares(bridges, road, abutmentM), clearanceM });
    }

    const wanted = new Set<string>();
    const fresh = new Map<string, Group>();
    try {
      for (let a = i - nearTiles; a <= i + nearTiles; a++) {
        for (let b = j - nearTiles; b <= j + nearTiles; b++) {
          const key = `${a},${b}`;
          wanted.add(key);
          if (!this.tiles.has(key) || (hasMap && this.provisional.has(key)) || this.isReshaped(changed, a * tileM, b * tileM)) fresh.set(key, await this.buildTile(terrain, a * tileM, b * tileM));
        }
      }
      const outer = new Group();
      fresh.set('outer', outer);
      outer.add(await this.patch({ ...midSquare, spacingM: midSpacingM, height: (x, z) => terrain.facetHeight(x, z), hole: nearSquare }));
      outer.add(await this.patch({ ...farSquare, spacingM: farSpacingM, height: (x, z) => farDem(x, z) + this.shiftM, hole: midSquare, color: this.farColor }));
      this.addRoad(outer, road, nearSquare, kinds, widths, bridges);
      this.addBridges(outer, road, nearSquare, widths, bridges, terrain);

      // Everything is ready: swap in one go.
      this.water.draw(this.land.waterIn(midSquare), midSquare);
      fresh.delete('outer');
      if (this.surroundings) this.drop(this.surroundings);
      this.surroundings = outer;
      this.widths = widths;
      this.bridges = bridges;
      this.drawnRoad = road;
      this.terrain = terrain;
      this.group.add(outer);
      for (const [key, tile] of this.tiles) {
        if (wanted.has(key) && !fresh.has(key)) continue;
        this.drop(tile);
        this.tiles.delete(key);
      }
      for (const [key, tile] of fresh) {
        this.tiles.set(key, tile);
        if (hasMap) this.provisional.delete(key);
        else this.provisional.add(key);
        this.group.add(tile);
      }
      fresh.clear();
      if (hasMap) this.mapState = 'built';
    } finally {
      for (const unused of fresh.values()) this.drop(unused);
    }
  }

  /** Whether new bridges change the ground of this tile: the ground follows the road even at some distance. */
  private isReshaped(changed: NodeRange[], x0: number, z0: number): boolean {
    const { tileM } = this.config.patches;
    const { offsetReachM, offsetSmoothM, facetM } = this.config.terrain;
    const reach = offsetReachM + offsetSmoothM + 2 * facetM;
    const area: Square = { x0: x0 - reach, z0: z0 - reach, sizeM: tileM + 2 * reach };
    return changed.some(({ from, to }) => {
      for (let n = from; n <= to; n++) if (isInSquare(area, this.routeRoad.x[n]!, this.routeRoad.z[n]!)) return true;
      return false;
    });
  }

  private squares(i: number, j: number): [near: Square, mid: Square, far: Square] {
    const { tileM, nearTiles, midTiles, farTiles } = this.config.patches;
    const square = (reach: number): Square => ({ x0: (i - reach) * tileM, z0: (j - reach) * tileM, sizeM: (2 * reach + 1) * tileM });
    return [square(nearTiles), square(midTiles), square(farTiles)];
  }

  /** Loads the map around a tile; true if it is complete. Never rejects. */
  private async loadLand(i: number, j: number): Promise<boolean> {
    this.mapState = 'loading';
    const complete = await this.land.load(...this.squares(i, j));
    if (complete) {
      this.mapState = 'arrived';
    } else {
      console.warn('3D world: some map data could not be loaded, trying again');
      setTimeout(() => {
        if (this.mapState === 'loading') this.mapState = 'missing';
      }, this.config.patches.retryMs);
    }
    return complete;
  }

  private async buildTile(terrain: ShapedTerrain, x0: number, z0: number): Promise<Group> {
    const { tileM, roadSpacingM, nearSpacingM } = this.config.patches;
    const tile = new Group();
    const spacingM = terrain.hasRoad(x0, z0, tileM) ? roadSpacingM : nearSpacingM;
    // Small triangles next to the road take the colour of the facet they belong to.
    const color: PatchOptions['color'] = (x, z, _height, _slope, out) => {
      const facet = terrain.facetAt(x, z);
      this.color(facet.x, facet.z, facet.height, facet.slope, out);
    };
    tile.add(await this.patch({ x0, z0, sizeM: tileM, spacingM, height: (x, z) => terrain.heightAt(x, z), color }));
    const { buildings: cfg } = this.config;
    const buildings = this.land
      .buildingsIn({ x0, z0, sizeM: tileM })
      .filter((b) => !blocksRoad(b, (x, z) => terrain.roadDistance(x, z), cfg.roadClearanceM))
      .slice(0, cfg.maxPerTile);
    if (buildings.length > 0) {
      const houses = buildHouses(buildings, { x0, z0 }, (x, z) => terrain.heightAt(x, z), this.buildingColors, cfg, triangulate);
      const mesh = this.mesh(await this.sliced(houses), x0, z0, this.buildingMaterial);
      mesh.castShadow = true;
      tile.add(mesh);
    }
    const sites: TreeSites = {
      coverAt: (x, z) => this.land.coverAt(x, z),
      isTaken: (x, z) => buildings.some((b) => isAtBuilding(b, x, z, 3)),
    };
    const trees = await this.sliced(scatterTrees({ x0, z0, sizeM: tileM }, terrain, this.shiftM, this.config.trees, sites));
    for (const conifer of [true, false]) {
      const mesh = this.plant(trees.filter((t) => t.conifer === conifer), conifer ? this.conifer : this.broadleaf, x0, z0);
      if (mesh) tile.add(mesh);
    }
    return tile;
  }

  private plant(trees: Tree[], geometry: BufferGeometry, x0: number, z0: number): InstancedMesh | null {
    if (trees.length === 0) return null;
    const mesh = new InstancedMesh(geometry, this.treeMaterial, trees.length);
    const matrix = new Matrix4();
    const turn = new Quaternion();
    const tint = new Color();
    trees.forEach((t, n) => {
      const width = t.heightM * (0.85 + 0.4 * t.variation);
      turn.setFromAxisAngle(UP, t.variation * Math.PI * 2);
      matrix.compose(new Vector3(t.x - x0, t.y - 0.2, t.z - z0), turn, new Vector3(width, t.heightM, width));
      mesh.setMatrixAt(n, matrix);
      mesh.setColorAt(n, tint.setScalar(0.8 + 0.45 * ((t.variation * 7) % 1)));
    });
    mesh.position.set(x0, 0, z0);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.computeBoundingSphere();
    return mesh;
  }

  private async patch(options: Omit<PatchOptions, 'color' | 'skirtM'> & Partial<Pick<PatchOptions, 'color'>>): Promise<Mesh> {
    const data = await this.sliced(buildPatch({ color: this.color, ...options, skirtM: this.config.patches.skirtM }));
    return this.mesh(data, options.x0, options.z0, this.groundMaterial);
  }

  private mesh(data: PatchGeometry, x0: number, z0: number, material: MeshLambertMaterial): Mesh {
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(data.positions, 3));
    geometry.setAttribute('color', new BufferAttribute(data.colors, 3));
    geometry.computeBoundingSphere();
    const mesh = new Mesh(geometry, material);
    mesh.position.set(x0, 0, z0);
    mesh.receiveShadow = true;
    return mesh;
  }

  /** The horizon is beyond the reach of the water mask, so water is coloured facet by facet. */
  private readonly farColor: PatchOptions['color'] = (x, z, height, slope, out) => {
    if (this.land.coverAt(x, z) === 'water') this.colors.water.toArray(out);
    else this.color(x, z, height, slope, out);
  };

  /** Colour of one facet from elevation, steepness and woods. */
  private readonly color: PatchOptions['color'] = (x, z, height, slope, out) => {
    const { ground } = this.config.look;
    const { byElevation, forest, rock, highRock, snow } = this.colors;
    const elevation = height - this.shiftM;
    const c = new Color().copy(byElevation[0]!.color);
    for (let k = 1; k < byElevation.length; k++) {
      const [from, to] = [byElevation[k - 1]!, byElevation[k]!];
      if (elevation > from.fromM) c.lerpColors(from.color, to.color, Math.min(1, (elevation - from.fromM) / (to.fromM - from.fromM)));
    }
    const cover = this.land.coverAt(x, z);
    if (cover === null ? elevation < this.config.trees.treelineM && isForest(x, z, this.config.trees) : cover === 'wood') c.copy(forest);
    if (slope > ground.rockSlope) c.copy(elevation > ground.highRockFromM ? highRock : rock);
    if (elevation > ground.snowFromM && slope < ground.snowMaxSlope) c.copy(snow);
    c.multiplyScalar(1 + ground.variation * (2 * hash2(Math.round(x), Math.round(z), 9) - 1));
    c.toArray(out);
  };

  /** Road surface and roadside posts inside the fine tiles. */
  private addRoad(target: Group, road: RoadLine, area: Square, kinds: RoadKind[], widths: Float32Array, bridges: NodeRange[]): void {
    const postEvery = Math.max(1, Math.round(this.config.render.postSpacingM / road.stepM));
    const posts: Matrix4[] = [];
    let positions: number[] = [];
    let uvs: number[] = [];
    let start = 0;
    const add = (n: number) => {
      const half = widths[n]! / 2;
      const { tx, tz } = road.tangent(n);
      for (const side of [-half, half]) positions.push(road.x[n]! - tz * side - area.x0, road.y[n]!, road.z[n]! + tx * side - area.z0);
      const v = ((n - start) * road.stepM) / TEXTURE_M;
      uvs.push(0, v, 1, v);
    };
    const finish = (kind: RoadKind) => {
      const rows = positions.length / 6;
      if (rows > 1) {
        const indices: number[] = [];
        for (let r = 0; r < rows - 1; r++) indices.push(2 * r, 2 * r + 1, 2 * r + 2, 2 * r + 2, 2 * r + 1, 2 * r + 3);
        const geometry = new BufferGeometry();
        geometry.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3));
        geometry.setAttribute('normal', new BufferAttribute(new Float32Array(rows * 2 * 3).map((_, k) => (k % 3 === 1 ? 1 : 0)), 3));
        geometry.setAttribute('uv', new BufferAttribute(new Float32Array(uvs), 2));
        geometry.setIndex(indices);
        const mesh = new Mesh(geometry, this.roadMaterials[kind]);
        mesh.position.set(area.x0, 0, area.z0);
        mesh.receiveShadow = true;
        target.add(mesh);
      }
      positions = [];
      uvs = [];
    };
    for (let n = 0; n < road.nodeCount; n++) {
      if (!isInSquare(area, road.x[n]!, road.z[n]!)) {
        if (n > 0) finish(kinds[n - 1]!);
        continue;
      }
      if (positions.length === 0) {
        start = n;
      } else if (kinds[n] !== kinds[n - 1]) {
        // Both kinds share this row, so there is no gap.
        add(n);
        finish(kinds[n - 1]!);
        start = n;
      }
      add(n);
      if (n % postEvery === 0 && kinds[n] !== 'gravel' && !bridges.some((b) => n >= b.from && n <= b.to)) {
        const { tx, tz } = road.tangent(n);
        const half = widths[n]! / 2;
        for (const side of [-half - 0.7, half + 0.7]) posts.push(new Matrix4().makeTranslation(road.x[n]! - tz * side - area.x0, road.y[n]! - 0.4, road.z[n]! + tx * side - area.z0));
      }
    }
    finish(kinds.at(-1)!);
    if (posts.length === 0) return;
    const mesh = new InstancedMesh(this.post, this.postMaterial, posts.length);
    posts.forEach((m, n) => mesh.setMatrixAt(n, m));
    mesh.position.set(area.x0, 0, area.z0);
    mesh.castShadow = true;
    target.add(mesh);
  }

  /** The parts of the bridges that lie inside the fine tiles. */
  private addBridges(target: Group, road: RoadLine, area: Square, widths: Float32Array, bridges: NodeRange[], terrain: ShapedTerrain): void {
    const inside = (n: number) => isInSquare(area, road.x[n]!, road.z[n]!);
    for (const bridge of bridges) {
      let { from, to } = bridge;
      while (from < to && !inside(from)) from++;
      while (to > from && !inside(to)) to--;
      if (from === to) continue;
      const data = buildBridge(road, { from, to }, widths, area, (x, z) => terrain.heightAt(x, z), this.bridgeColors, this.config.bridges);
      const mesh = this.mesh(data, area.x0, area.z0, this.buildingMaterial);
      mesh.castShadow = true;
      target.add(mesh);
    }
  }

  private dem(sampler: TerrainSampler): HeightFn {
    return (x, z) => sampler.heightAt(this.routeRoad.projection.toLatLon(x, z));
  }

  private load(sampler: TerrainSampler, area: { x0: number; z0: number; sizeM: number }, marginM: number): Promise<void> {
    const points: LatLon[] = [];
    // Closer together than any tile of these zoom levels is wide.
    const steps = Math.ceil((area.sizeM + 2 * marginM) / 1000);
    for (let a = 0; a <= steps; a++) {
      for (let b = 0; b <= steps; b++) {
        const at = (from: number, k: number) => from - marginM + ((area.sizeM + 2 * marginM) * k) / steps;
        points.push(this.routeRoad.projection.toLatLon(at(area.x0, a), at(area.z0, b)));
      }
    }
    return sampler.load(points);
  }

  private roadPoints(): LatLon[] {
    const points: LatLon[] = [];
    const step = Math.max(1, Math.round(100 / this.routeRoad.stepM));
    for (let n = 0; n < this.routeRoad.nodeCount; n += step) points.push(this.routeRoad.projection.toLatLon(this.routeRoad.x[n]!, this.routeRoad.z[n]!));
    points.push(this.routeRoad.projection.toLatLon(this.routeRoad.x.at(-1)!, this.routeRoad.z.at(-1)!));
    return points;
  }

  /** Runs a generator in short slices between frames. */
  private async sliced<T>(work: Generator<void, T>): Promise<T> {
    // Before the first picture there is nothing to keep smooth.
    const budgetMs = this.ready ? this.config.patches.buildBudgetMs : 30;
    if (performance.now() - this.sliceStart > budgetMs) await this.nextSlice();
    for (;;) {
      const step = work.next();
      if (step.done) return step.value;
      if (performance.now() - this.sliceStart > budgetMs) await this.nextSlice();
    }
  }

  private sliceStart = 0;

  private async nextSlice(): Promise<void> {
    // The first build doesn't wait for frames, which are rare in a covered window.
    await new Promise<unknown>((resolve) => (this.ready ? requestAnimationFrame(resolve) : setTimeout(resolve, 0)));
    if (this.disposed) throw new Error('3D world closed');
    this.sliceStart = performance.now();
  }

  private drop(group: Group): void {
    this.group.remove(group);
    group.traverse((o) => {
      if (o instanceof InstancedMesh) o.dispose();
      else if (o instanceof Mesh) o.geometry.dispose();
    });
  }
}
