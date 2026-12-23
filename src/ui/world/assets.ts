import {
  BackSide,
  BufferAttribute,
  type BufferGeometry,
  CanvasTexture,
  Color,
  ConeGeometry,
  CylinderGeometry,
  IcosahedronGeometry,
  Mesh,
  RepeatWrapping,
  ShaderMaterial,
  SphereGeometry,
  SRGBColorSpace,
  Vector3,
} from 'three';
import type { WorldLook } from '../../core/world/config';
import type { RoadKind } from '../../core/world/mapTile';
import { hash2 } from '../../core/world/scatter';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/** Trees one meter tall, scaled per instance. */
export function coniferGeometry(look: WorldLook['trees']): BufferGeometry {
  const { bottom, middle, top } = look.conifer;
  return merge([
    paint(new CylinderGeometry(0.035, 0.045, 0.22, 5).translate(0, 0.1, 0), look.trunk),
    paint(new ConeGeometry(0.27, 0.45, 5).translate(0, 0.4, 0), bottom),
    paint(new ConeGeometry(0.21, 0.4, 5).translate(0, 0.62, 0), middle),
    paint(new ConeGeometry(0.14, 0.32, 5).translate(0, 0.84, 0), top),
  ]);
}

export function broadleafGeometry(look: WorldLook['trees']): BufferGeometry {
  return merge([
    paint(new CylinderGeometry(0.035, 0.05, 0.4, 5).translate(0, 0.18, 0), look.trunk),
    paint(new IcosahedronGeometry(0.3, 0).translate(0, 0.62, 0), look.broadleaf.large),
    paint(new IcosahedronGeometry(0.19, 0).translate(0.17, 0.45, 0.08), look.broadleaf.small),
  ]);
}

/** Road across its width (u) and 8 m along it (v): asphalt with light edges and, on main roads, a dashed centre line; or gravel with two wheel tracks. */
export function roadTexture(look: WorldLook['road'], kind: RoadKind, anisotropy: number): CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const c = canvas.getContext('2d');
  if (!c) throw new Error('No 2D canvas for the road texture');
  const fill = (color: string, x: number, width: number, height: number) => {
    c.fillStyle = color;
    c.fillRect(x, 0, width, height);
  };
  if (kind === 'gravel') {
    fill(look.gravel.surface, 0, 256, 256);
    fill(look.gravel.track, 44, 56, 256);
    fill(look.gravel.track, 156, 56, 256);
    c.fillStyle = look.gravel.stone;
    for (let n = 0; n < 40; n++) {
      // Clear of the ends, so the pattern repeats without cut stones.
      const [x, y, size] = [hash2(n, 0, 1) * 256, 10 + hash2(n, 1, 1) * 236, 3 + hash2(n, 2, 1) * 6];
      c.beginPath();
      c.moveTo(x - size, y + size / 3);
      c.lineTo(x + size / 3, y - size / 2);
      c.lineTo(x + size, y + size / 2);
      c.fill();
    }
  } else {
    fill(look.surface, 0, 256, 256);
    fill(look.edge, 0, 11, 256);
    fill(look.edge, 245, 11, 256);
    if (kind === 'main') fill(look.line, 123, 10, 110);
  }
  const texture = new CanvasTexture(canvas);
  texture.wrapT = RepeatWrapping;
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = anisotropy;
  return texture;
}

/** Sky dome in soft bands of colour with a large sun; keep it centred on the camera. */
export function skyDome(look: WorldLook['sky']): Mesh<SphereGeometry, ShaderMaterial> {
  const azimuth = (look.sunAzimuthDeg * Math.PI) / 180;
  const across = Math.sqrt(1 - look.sunHeight ** 2);
  const material = new ShaderMaterial({
    side: BackSide,
    depthWrite: false,
    depthTest: false,
    uniforms: {
      horizon: { value: new Color(look.horizon) },
      middle: { value: new Color(look.middle) },
      top: { value: new Color(look.top) },
      bands: { value: look.bands },
      sun: { value: new Color(look.sun) },
      sunAt: { value: new Vector3(Math.sin(azimuth) * across, look.sunHeight, -Math.cos(azimuth) * across) },
      sunRadius: { value: look.sunRadius },
    },
    vertexShader: 'varying vec3 dir; void main() { dir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `uniform vec3 horizon; uniform vec3 middle; uniform vec3 top; uniform vec3 sun; uniform vec3 sunAt;
      uniform float bands; uniform float sunRadius; varying vec3 dir;
      void main() {
        vec3 d = normalize(dir);
        float h = floor(d.y * bands + 0.7 * d.x) / bands;
        vec3 c = mix(mix(horizon, middle, smoothstep(0.0, 0.25, h)), top, smoothstep(0.15, 0.7, h));
        float r = distance(d, sunAt);
        c = mix(c, sun, smoothstep(sunRadius, sunRadius - fwidth(r) * 1.5, r));
        gl_FragColor = vec4(c, 1.0);
        #include <colorspace_fragment>
      }`,
  });
  const sky = new Mesh(new SphereGeometry(100, 32, 16), material);
  sky.renderOrder = -1;
  sky.frustumCulled = false;
  return sky;
}

/** Gives a geometry one colour for `vertexColors` materials. */
export function paint(geometry: BufferGeometry, hex: string): BufferGeometry {
  const color = new Color(hex);
  const count = geometry.getAttribute('position').count;
  const colors = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) color.toArray(colors, i * 3);
  geometry.setAttribute('color', new BufferAttribute(colors, 3));
  return geometry;
}

/** Joins geometries into one and frees the parts. */
export function merge(parts: BufferGeometry[]): BufferGeometry {
  const flat = parts.map((p) => (p.index ? p.toNonIndexed() : p));
  const merged = mergeGeometries(flat);
  for (const p of [...parts, ...flat]) p.dispose();
  return merged;
}
