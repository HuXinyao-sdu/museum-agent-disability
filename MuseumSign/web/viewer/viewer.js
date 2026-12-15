import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

const canvasArea = document.getElementById('canvas-area');
const status = document.getElementById('status');
const subtitle = document.getElementById('subtitle');
const toggle = document.getElementById('toggle');
const speedBtn = document.getElementById('speed');
const viewMode = document.getElementById('view-mode');
const timeline = document.getElementById('timeline');
const timeLabel = document.getElementById('time');
const query = new URLSearchParams(window.location.search);
// 被父页面用 iframe 嵌进来时一律按紧凑版式排，画面按 iframe 实际尺寸铺满
const embedded = query.get('embed') === '1' || window.parent !== window;
document.body.classList.toggle('embed', embedded);
const modelUrl = query.get('model');
const invalidModel = !/^\/outputs\/generated\/[a-f0-9]{24}\.glb$/.test(modelUrl);
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(canvasArea.clientWidth, canvasArea.clientHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
canvasArea.prepend(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0xe8edf2);
scene.add(new THREE.HemisphereLight(0xffffff, 0x74869a, 2.5));
const light = new THREE.DirectionalLight(0xffffff, 2);
light.position.set(2, 4, 5);
scene.add(light);
const camera = new THREE.PerspectiveCamera(32, canvasArea.clientWidth / canvasArea.clientHeight, 0.01, 100);
camera.position.set(0, 0.78, 3.2);
const controls = new OrbitControls(camera, renderer.domElement);
controls.target.set(0, 0.75, 0);
controls.update();
let closeUp = false;
let cameraPreset = {
  full: { y: 0.78, z: 3.2, target: 0.75 },
  close: { y: 1.35, z: 1.85, target: 1.2 },
};
function applyDocentCamera() {
  const view = closeUp ? cameraPreset.close : cameraPreset.full;
  // 嵌入抽屉里画面较宽，稍推近一点让数字人更饱满
  const zoom = embedded ? 0.9 : 1;
  camera.position.set(0, view.y, view.z * zoom);
  controls.target.set(0, view.target, 0);
  controls.update();
}
{
  if (!embedded) subtitle.style.bottom = '7px';
  viewMode.hidden = false;
  viewMode.addEventListener('click', () => {
    closeUp = !closeUp;
    applyDocentCamera();
    viewMode.textContent = closeUp ? '查看全身' : '放大手势';
  });
}
let mixer;
let action;
let duration = 0;
let playing = false;
let time = 0;
let rate = 1;
let lastTimeMessage = 0;
const RATES = [0.75, 1, 1.25, 1.5];
const clock = new THREE.Clock();
const formatTime = (seconds) => {
  const s = Math.floor(seconds);
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
};
function displayTime() {
  timeline.value = duration ? Math.round(1000 * time / duration) : 0;
  timeLabel.textContent = `${formatTime(time)} / ${formatTime(duration)}`;
  if (window.parent !== window && performance.now() - lastTimeMessage > 100) {
    lastTimeMessage = performance.now();
    window.parent.postMessage({ type: 'museum-sign:time', currentTime: time, duration }, '*');
  }
}
function setTime(value) {
  time = Math.max(0, Math.min(duration, value));
  // Reset the action's internal loop count before every seek. Three.js's
  // mixer.setTime resets time but does not reset that count, so a backward
  // seek after the end can otherwise leave the avatar on its final pose.
  if (action) action.reset().play();
  if (mixer) mixer.setTime(time === duration ? Math.max(0, duration - 0.0001) : time);
  displayTime();
}
toggle.addEventListener('click', () => {
  if (time >= duration) setTime(0);
  playing = !playing;
  toggle.textContent = playing ? '暂停' : '播放';
});
speedBtn.addEventListener('click', () => {
  const next = RATES[(RATES.indexOf(rate) + 1) % RATES.length];
  rate = next;
  speedBtn.textContent = `${rate.toFixed(2).replace(/0$/, '')}×`;
});
timeline.addEventListener('input', () => setTime(Number(timeline.value) / 1000 * duration));
window.addEventListener('resize', () => {
  camera.aspect = canvasArea.clientWidth / canvasArea.clientHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(canvasArea.clientWidth, canvasArea.clientHeight);
});

const loader = new GLTFLoader();
if (invalidModel) {
  status.textContent = '模型地址无效；只允许本站生成的动画。';
} else loader.load(modelUrl, (gltf) => {
  scene.add(gltf.scene);
  if (gltf.parser.json.asset?.extras?.avatar_rig === 'accurig') {
    cameraPreset = {
      full: { y: 0.63, z: 2.65, target: 0.61 },
      close: { y: 0.97, z: 1.55, target: 0.91 },
    };
    applyDocentCamera();
  }
  gltf.scene.traverse((object) => {
    if (object.isMesh) object.frustumCulled = false;
  });
  if (!gltf.animations.length) throw new Error('模型文件里没有动画轨道');
  mixer = new THREE.AnimationMixer(gltf.scene);
  action = mixer.clipAction(gltf.animations[0]);
  action.setLoop(THREE.LoopRepeat, Infinity);
  action.play();
  duration = gltf.animations[0].duration;
  window.__museumPreviewDuration = duration;
  subtitle.textContent = gltf.parser.json.animations?.[0]?.extras?.subtitle || '';
  toggle.disabled = false;
  speedBtn.disabled = false;
  timeline.disabled = false;
  status.textContent = `已载入 ${gltf.animations[0].tracks.length} 条骨骼轨道`;
  if (embedded) status.hidden = true;
  setTime(0);
  if (query.get('autoplay') === '1') {
    playing = true;
    toggle.textContent = '暂停';
  }
  if (window.parent !== window) {
    window.parent.postMessage({ type: 'museum-sign:ready', duration, tracks: gltf.animations[0].tracks.length }, '*');
  }
}, undefined, (error) => {
  status.textContent = `加载失败：${error.message || error}`;
});

function animate() {
  requestAnimationFrame(animate);
  const delta = clock.getDelta();
  if (playing && mixer) {
    time = Math.min(duration, time + delta * rate);
    mixer.setTime(time);
    displayTime();
    if (time >= duration) {
      playing = false;
      toggle.textContent = '重播';
    }
  }
  controls.update();
  renderer.render(scene, camera);
}
animate();
