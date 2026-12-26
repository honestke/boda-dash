import * as THREE from 'three';

/**
 * The visible sky: a gradient that meets the haze at the horizon, a low sun with its glow,
 * and drifting clouds. It is drawn behind everything and stays centred on the camera.
 */
export function buildSky(): { mesh: THREE.Mesh; uniforms: Record<string, THREE.IUniform> } {
  const uniforms = {
    zenith: { value: new THREE.Color() },
    horizon: { value: new THREE.Color() },
    cloud: { value: new THREE.Color() },
    shade: { value: new THREE.Color() },
    sunColour: { value: new THREE.Color() },
    sunDir: { value: new THREE.Vector3(0, 1, 0) },
    drift: { value: 0 },
  };
  const material = new THREE.ShaderMaterial({
    uniforms,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    vertexShader: `
      varying vec3 vDir;
      void main() {
        vDir = position;
        vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0);
        gl_Position = p.xyww; // on the far plane
      }`,
    fragmentShader: `
      uniform vec3 zenith; uniform vec3 horizon; uniform vec3 cloud; uniform vec3 shade;
      uniform vec3 sunColour; uniform vec3 sunDir; uniform float drift;
      varying vec3 vDir;
      float hash(vec2 p) { p = fract(p * vec2(0.1031, 0.1030)); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.y); }
      float noise(vec2 p) {
        vec2 i = floor(p), f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
      }
      float fbm(vec2 p) {
        return noise(p) * 0.5 + noise(p * 2.1 + 7.3) * 0.27 + noise(p * 4.3 + 3.1) * 0.15 + noise(p * 9.1) * 0.08;
      }
      void main() {
        vec3 d = normalize(vDir);
        float h = max(d.y, 0.0);
        vec3 c = mix(horizon, zenith, 1.0 - exp(-max(h - 0.05, 0.0) * 3.8));
        float s = max(dot(d, sunDir), 0.0);
        c += sunColour * (pow(s, 1500.0) * 12.0 + pow(s, 60.0) * 0.35 + pow(s, 6.0) * 0.16);
        if (d.y > 0.015) {
          vec2 p = d.xz / (d.y + 0.12) * 1.5 + drift;
          float n = fbm(p);
          float cover = smoothstep(0.5, 0.72, n) * smoothstep(0.015, 0.16, d.y);
          float thick = smoothstep(0.55, 0.85, n);
          vec3 lit = mix(cloud, shade, thick * 0.7) + sunColour * pow(s, 8.0) * 0.3;
          c = mix(c, lit, cover * 0.88);
        }
        gl_FragColor = vec4(c, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 16), material);
  mesh.frustumCulled = false;
  mesh.renderOrder = 3; // after the city, so only the open sky is shaded
  return { mesh, uniforms };
}
