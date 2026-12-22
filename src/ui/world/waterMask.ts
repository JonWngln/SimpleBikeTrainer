import { CanvasTexture, Color, type MeshLambertMaterial, Vector3 } from 'three';
import type { Square, WaterArea } from '../../core/world/landscape';

/**
 * Colours lakes and rivers on the ground. They are drawn into a picture seen from above, which
 * keeps shorelines crisp although the ground facets are much larger than a river is wide.
 */
export class WaterMask {
  private readonly uniforms: { waterMask: { value: CanvasTexture }; waterArea: { value: Vector3 }; waterColor: { value: Color } };

  constructor(
    private readonly sizePx: number,
    color: string,
  ) {
    this.uniforms = { waterMask: { value: this.picture([], { x0: 0, z0: 0, sizeM: 1 }, 1) }, waterArea: { value: new Vector3(0, 0, 1) }, waterColor: { value: new Color(color) } };
  }

  /** Replaces the water; takes effect with the next frame. */
  draw(water: WaterArea[], square: Square): void {
    this.uniforms.waterMask.value.dispose();
    this.uniforms.waterMask.value = this.picture(water, square, this.sizePx);
    this.uniforms.waterArea.value.set(square.x0, square.z0, square.sizeM);
  }

  applyTo(material: MeshLambertMaterial): void {
    material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, this.uniforms);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nuniform vec3 waterArea;\nvarying vec2 vWaterUv;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWaterUv = ((modelMatrix * vec4(position, 1.0)).xz - waterArea.xy) / waterArea.z;');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform sampler2D waterMask;\nuniform vec3 waterColor;\nvarying vec2 vWaterUv;')
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
          float water = texture2D(waterMask, vWaterUv).r;
          float shore = max(fwidth(water), 0.02);
          vec2 inMask = step(vec2(0.0), vWaterUv) * step(vWaterUv, vec2(1.0));
          diffuseColor.rgb = mix(diffuseColor.rgb, waterColor, smoothstep(0.5 - shore, 0.5 + shore, water) * inMask.x * inMask.y);`,
        );
    };
  }

  dispose(): void {
    this.uniforms.waterMask.value.dispose();
  }

  private picture(water: WaterArea[], { x0, z0, sizeM }: Square, sizePx: number): CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = sizePx;
    canvas.height = sizePx;
    const c = canvas.getContext('2d');
    if (!c) throw new Error('No 2D canvas for the water');
    c.fillStyle = '#000';
    c.fillRect(0, 0, sizePx, sizePx);
    c.fillStyle = '#fff';
    const scale = sizePx / sizeM;
    for (const { rings } of water) {
      c.beginPath();
      for (const ring of rings) {
        ring.forEach((p, i) => (i === 0 ? c.moveTo((p.x - x0) * scale, (p.z - z0) * scale) : c.lineTo((p.x - x0) * scale, (p.z - z0) * scale)));
        c.closePath();
      }
      c.fill('evenodd');
    }
    const texture = new CanvasTexture(canvas);
    texture.flipY = false;
    texture.generateMipmaps = true;
    return texture;
  }
}
