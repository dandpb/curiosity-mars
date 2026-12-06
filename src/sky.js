// Sky dome, sun, fill light, fog and image-based lighting.
import * as THREE from 'three';

export function buildSky(scene, renderer) {
  const sunDir = new THREE.Vector3(0.55, 0.62, 0.42).normalize();
  const cHorizon = new THREE.Color(0xd9ae84), cZenith = new THREE.Color(0x8c7460), cGround = new THREE.Color(0x9a6a48);
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: { sunDir: { value: sunDir }, cHorizon: { value: cHorizon }, cZenith: { value: cZenith }, cGround: { value: cGround } },
    vertexShader: 'varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: `uniform vec3 sunDir, cHorizon, cZenith, cGround; varying vec3 vDir;
      void main(){
        vec3 d = normalize(vDir); float h = max(d.y, 0.0);
        vec3 col = mix(cHorizon, cZenith, pow(h, 0.55));
        float s = max(dot(d, sunDir), 0.0);
        col += vec3(1.0, 0.86, 0.66) * (pow(s, 380.0) * 3.0 + pow(s, 28.0) * 0.35 + pow(s, 4.0) * 0.10);
        if (d.y < 0.0) col = mix(cHorizon, cGround, smoothstep(0.0, -0.06, d.y));
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(4500, 48, 24), skyMat); sky.name = 'sky'; sky.frustumCulled = false; sky.renderOrder = -10;
  scene.add(sky);
  scene.fog = new THREE.FogExp2(cHorizon.getHex(), 0.00028);

  const sun = new THREE.DirectionalLight(0xfff0dc, 3.4);
  sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048);
  const sc = sun.shadow.camera; sc.left = -7; sc.right = 7; sc.top = 7; sc.bottom = -7; sc.near = 4; sc.far = 70; sc.updateProjectionMatrix();
  sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.03;
  scene.add(sun); scene.add(sun.target);
  const hemi = new THREE.HemisphereLight(0xe9c9a6, 0x7a4f36, 1.15);
  scene.add(hemi);

  // image-based lighting from the sky itself
  const envScene = new THREE.Scene();
  envScene.add(new THREE.Mesh(new THREE.SphereGeometry(100, 32, 16), skyMat));
  const pm = new THREE.PMREMGenerator(renderer);
  scene.environment = pm.fromScene(envScene, 0.03).texture; scene.environmentIntensity = 0.55; pm.dispose();

  // light-space basis for texel snapping (keeps shadow edges from crawling as the rover moves)
  const r = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), sunDir).normalize();
  const u = new THREE.Vector3().crossVectors(sunDir, r).normalize();
  const texel = 14 / 2048, c = new THREE.Vector3();
  return {
    sun, hemi, sky, sunDir,
    update(center, camera) {
      sky.position.copy(camera.position);
      const cr = center.dot(r), cu = center.dot(u);
      c.copy(center).addScaledVector(r, Math.round(cr / texel) * texel - cr).addScaledVector(u, Math.round(cu / texel) * texel - cu);
      sun.target.position.copy(c); sun.position.copy(c).addScaledVector(sunDir, 30);
      sun.target.updateMatrixWorld();
    }
  };
}
