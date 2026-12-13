import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";

/**
 * 文物锚点图渲染页
 * 用法：/render-turntable.html?model=/echo/assets/models/xxx.bin&az=0&el=6&bg=studio|alpha
 * 输出：1024×1024 单帧，供无头浏览器截图
 */

const q = new URLSearchParams(location.search);
const modelUrl = q.get("model") ?? "";
const az = parseFloat(q.get("az") ?? "0");
const el = parseFloat(q.get("el") ?? "6");
const bgMode = q.get("bg") ?? "studio";
const size = parseInt(q.get("size") ?? "1024", 10);
const rz = parseFloat(q.get("rz") ?? "0");
const ry = parseFloat(q.get("ry") ?? "0");
const exposure = parseFloat(q.get("exposure") ?? "1.06");
const envIntensity = parseFloat(q.get("env") ?? "0.55");
const zoom = parseFloat(q.get("zoom") ?? "1");

if (bgMode === "alpha") document.body.classList.add("alpha");

const canvas = document.getElementById("c") as HTMLCanvasElement;
canvas.width = size;
canvas.height = size;
canvas.style.width = `${size}px`;
canvas.style.height = `${size}px`;

const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: true,
  alpha: true,
  preserveDrawingBuffer: true,
  powerPreference: "high-performance",
});
renderer.setPixelRatio(1);
renderer.setSize(size, size, false);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = exposure;

const scene = new THREE.Scene();
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.05).texture;
scene.environmentIntensity = envIntensity;

// 三点布光：主光偏右上、补光偏左、背后轮廓光
const key = new THREE.DirectionalLight(0xfff1e0, 2.6);
key.position.set(2.6, 3.4, 2.4);
scene.add(key);

const fill = new THREE.DirectionalLight(0xdce8ff, 0.85);
fill.position.set(-3.0, 1.2, 1.6);
scene.add(fill);

const rim = new THREE.DirectionalLight(0xffe2c4, 1.9);
rim.position.set(-1.4, 1.9, -3.2);
scene.add(rim);

const bounce = new THREE.HemisphereLight(0xffffff, 0x2a2a2a, 0.35);
scene.add(bounce);

const camera = new THREE.PerspectiveCamera(26, 1, 0.01, 100);

const loader = new GLTFLoader();

function frameObject(root: THREE.Object3D) {
  const box = new THREE.Box3().setFromObject(root);
  const sizeVec = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  const maxDim = Math.max(sizeVec.x, sizeVec.y, sizeVec.z) || 1;

  // 三层结构：pivot 负责归一化缩放，spin 负责摆正朝向，root 负责把几何中心移到原点
  const pivot = new THREE.Group();
  const spin = new THREE.Group();
  scene.add(pivot);
  pivot.add(spin);
  const parent = root.parent;
  if (parent) parent.remove(root);
  spin.add(root);
  root.position.sub(center);
  spin.rotation.set(0, THREE.MathUtils.degToRad(ry), THREE.MathUtils.degToRad(rz));
  pivot.scale.setScalar(1 / maxDim);
  pivot.updateMatrixWorld(true);

  const radius = sizeVec.length() * (1 / maxDim) * 0.5;
  const dist = ((radius / Math.sin(THREE.MathUtils.degToRad(camera.fov / 2))) * 1.02) / zoom;

  const a = THREE.MathUtils.degToRad(az);
  const e = THREE.MathUtils.degToRad(el);
  camera.position.set(
    Math.sin(a) * Math.cos(e) * dist,
    Math.sin(e) * dist,
    Math.cos(a) * Math.cos(e) * dist,
  );
  camera.lookAt(0, 0, 0);
  camera.updateProjectionMatrix();
}

function finish() {
  (window as unknown as { __READY__: boolean }).__READY__ = true;
  document.title = "READY";
  // 调试/离线出图：?post=http://127.0.0.1:8971 时把画布 PNG 推给本地接收器
  const post = q.get("post");
  if (post) {
    try {
      const dataUrl = canvas.toDataURL("image/png");
      fetch(post, { method: "POST", mode: "no-cors", body: dataUrl }).catch(() => {});
    } catch {
      /* ignore */
    }
  }
}

const POST_URL = q.get("post");
function stage(msg: string) {
  if (POST_URL) fetch(POST_URL, { method: "POST", mode: "no-cors", body: msg }).catch(() => {});
}
stage("BOOT");

if (!modelUrl) {
  document.title = "ERROR missing model param";
} else {
  loader.load(
    modelUrl,
    (gltf) => {
      const root = gltf.scene;
      root.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (mesh.isMesh) {
          mesh.castShadow = false;
          mesh.receiveShadow = false;
          const mat = mesh.material as THREE.MeshStandardMaterial;
          if (mat && mat.map) mat.map.anisotropy = 8;
        }
      });
      stage("LOADED");
      scene.add(root);
      frameObject(root);
      stage("FRAMED");
      renderer.render(scene, camera);
      requestAnimationFrame(() => {
        renderer.render(scene, camera);
        requestAnimationFrame(() => {
          renderer.render(scene, camera);
          finish();
        });
      });
    },
    undefined,
    (err) => {
      document.title = "ERROR " + String(err);
      stage("ERR " + String(err));
    },
  );
}
