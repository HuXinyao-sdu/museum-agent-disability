import { request } from './api.js';
/*
 * Manual camera recording for sign input.
 *
 * One video contains the complete signed question. The Python service extracts
 * Holistic Pose and aligns the sequence to the constrained demo questions.
 */

function supportedMimeType() {
  if (typeof MediaRecorder === 'undefined') return '';
  return [
    'video/webm;codecs=vp8',
    'video/webm',
    'video/mp4',
  ].find((type) => MediaRecorder.isTypeSupported(type)) || '';
}

const MAX_VIDEO_BYTES = 20 * 1024 * 1024;
const VIDEO_TYPES = {
  mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime',
  mkv: 'video/x-matroska', avi: 'video/x-msvideo', m4v: 'video/x-m4v',
};

export function createCameraSignInput({ onRecognized, onStatus }) {
  const video = document.querySelector('#sign-camera');
  const startButton = document.querySelector('#camera-start');
  const stopButton = document.querySelector('#camera-stop');
  const uploadButton = document.querySelector('#camera-upload');
  const fileInput = document.querySelector('#camera-file');
  const clearButton = document.querySelector('#camera-clear');
  const glossList = document.querySelector('#camera-gloss-list');
  const confidenceText = document.querySelector('#camera-confidence');
  if (!video || !startButton || !stopButton || !uploadButton || !fileInput || !clearButton || !glossList || !confidenceText) return null;

  let stream = null;
  let recorder = null;
  let recordingMime = '';
  let chunks = [];
  let recording = false;
  let uploading = false;
  let previewUrl = null;
  let recognizedGlosses = [];

  const status = (message) => {
    confidenceText.textContent = message;
    if (typeof onStatus === 'function') onStatus(message);
  };

  const renderGlosses = () => {
    glossList.replaceChildren();
    if (recognizedGlosses.length === 0) {
      const empty = document.createElement('span');
      empty.textContent = '尚未识别动作';
      glossList.append(empty);
      return;
    }
    recognizedGlosses.forEach((item) => {
      const chip = document.createElement('span');
      chip.textContent = item.gloss;
      chip.title = '整句匹配得到的词条顺序';
      glossList.append(chip);
    });
  };

  const clearGlosses = () => {
    recognizedGlosses = [];
    renderGlosses();
    status('已清空识别词条。');
  };

  const recognizeBlob = async (blob, extension, contentType) => {
    if (!blob || blob.size === 0) throw new Error('视频文件为空，请选择包含动作的视频。');
    if (blob.size > MAX_VIDEO_BYTES) throw new Error('视频超过 20 MB，请压缩或缩短整句视频后再上传。');
    status(`正在提取 ${(blob.size / 1024 / 1024).toFixed(2)} MB 整句视频的手语关键点…`);
    const response = await request('recognize_sequence', {
      method: 'POST',
      headers: {
        'Content-Type': contentType,
        'X-Video-Filename': `sign_input.${extension}`,
      },
      body: blob,
    });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload?.error?.message || '视频动作识别接口不可用。');
    if (payload.status !== 'recognized') {
      recognizedGlosses = [];
      renderGlosses();
      status('未能确定对应的展示问题，请录制一整句，并核对动作顺序与示例一致。');
      return;
    }
    recognizedGlosses = payload.glosses.map((gloss) => ({ gloss: String(gloss) }));
    renderGlosses();
    status(`已识别提问：“${payload.question}” · 正在生成讲解…`);
    if (typeof onRecognized === 'function') onRecognized([...recognizedGlosses], { ...payload, submit: true, text: payload.question });
  };

  const showUploadedPreview = (file) => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = URL.createObjectURL(file);
    video.srcObject = null;
    video.src = previewUrl;
    video.classList.add('uploaded');
    video.controls = true;
    video.load();
  };

  const uploadFile = async (file) => {
    if (!file || recording || uploading) return;
    const extension = file.name.split('.').pop().toLowerCase();
    if (!Object.hasOwn(VIDEO_TYPES, extension)) {
      status('请选择 MP4、WebM、MOV、MKV、AVI 或 M4V 的完整提问视频。');
      return;
    }
    if (file.size === 0 || file.size > MAX_VIDEO_BYTES) {
      status(file.size === 0 ? '视频文件为空。' : '视频超过 20 MB，请压缩或缩短整句视频后再上传。');
      return;
    }
    showUploadedPreview(file);
    uploading = true;
    uploadButton.disabled = true;
    startButton.disabled = true;
    try {
      await recognizeBlob(file, extension, VIDEO_TYPES[extension]);
    } catch (error) {
      status(error instanceof Error ? error.message : '视频识别失败，请重试。');
    } finally {
      uploading = false;
      uploadButton.disabled = false;
      startButton.disabled = false;
    }
  };

  const start = async () => {
    if (recording || uploading) return;
    if (!window.isSecureContext) {
      status('当前连接无法开启摄像头。请点击“上传整句视频”，或使用 HTTPS 打开问答页。');
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      status('当前浏览器不支持摄像头，请使用最新版 Chrome 或 Edge。');
      return;
    }
    if (typeof MediaRecorder === 'undefined') {
      status('当前浏览器不支持视频录制，请使用最新版 Chrome 或 Edge。');
      return;
    }
    const mimeType = supportedMimeType();
    if (!mimeType) {
      status('浏览器没有可用的视频录制格式。');
      return;
    }
    startButton.disabled = true;
    uploadButton.disabled = true;
    try {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      previewUrl = null;
      video.removeAttribute('src');
      video.controls = false;
      video.classList.remove('uploaded');
      stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } },
        audio: false,
      });
      video.srcObject = stream;
      await video.play();
      chunks = [];
      recordingMime = mimeType;
      recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 2_000_000 });
      recorder.addEventListener('dataavailable', (event) => {
        if (event.data && event.data.size > 0) chunks.push(event.data);
      });
      recorder.start(200);
      recording = true;
      stopButton.disabled = false;
      status('正在录制整句提问，请按顺序完成所有手势，再点击“结束录制并识别”。');
    } catch (error) {
      if (stream) stream.getTracks().forEach((track) => track.stop());
      stream = null;
      video.srcObject = null;
      startButton.disabled = false;
      uploadButton.disabled = false;
      status(error instanceof Error ? `摄像头启动失败：${error.message}` : '摄像头启动失败。');
    }
  };

  const stop = async () => {
    if (!recording || !recorder) return;
    recording = false;
    stopButton.disabled = true;
    status('正在结束录制并上传视频…');
    const currentRecorder = recorder;
    const blob = await new Promise((resolve) => {
      currentRecorder.addEventListener('stop', () => {
        resolve(new Blob(chunks, { type: recordingMime || 'video/webm' }));
      }, { once: true });
      if (currentRecorder.state !== 'inactive') currentRecorder.stop();
      else resolve(new Blob(chunks, { type: recordingMime || 'video/webm' }));
    });
    if (stream) stream.getTracks().forEach((track) => track.stop());
    stream = null;
    video.srcObject = null;
    recorder = null;
    chunks = [];
    uploading = true;
    try {
      const extension = blob.type.includes('mp4') ? 'mp4' : 'webm';
      await recognizeBlob(blob, extension, VIDEO_TYPES[extension]);
    } catch (error) {
      status(error instanceof Error ? error.message : '视频动作识别失败，请重试。');
    } finally {
      uploading = false;
      startButton.disabled = false;
      uploadButton.disabled = false;
    }
  };

  startButton.addEventListener('click', () => void start());
  stopButton.addEventListener('click', () => void stop());
  uploadButton.addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', () => {
    const file = fileInput.files?.[0];
    fileInput.value = '';
    if (file) void uploadFile(file);
  });
  clearButton.addEventListener('click', clearGlosses);
  stopButton.disabled = true;
  renderGlosses();

  return Object.freeze({ start, stop, clear: clearGlosses });
}
