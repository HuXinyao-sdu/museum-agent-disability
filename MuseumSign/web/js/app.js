import { request } from './api.js';
import { createCameraSignInput } from './camera.js';

const form = document.querySelector('#question-form');
const questionInput = document.querySelector('#question-input');
const askButton = document.querySelector('#ask-button');
const askButtonText = document.querySelector('#ask-button-text');
const serviceStatus = document.querySelector('#service-status');
const requestStatus = document.querySelector('#request-status');
const resultMeta = document.querySelector('#result-meta');
const answerText = document.querySelector('#answer-text');
const answerDetail = document.querySelector('#answer-detail');
const sourceBox = document.querySelector('#sources');
const sourceList = document.querySelector('#source-list');
const glossList = document.querySelector('#gloss-list');
const glossNote = document.querySelector('#gloss-note');
const missingSection = document.querySelector('#missing-section');
const missingList = document.querySelector('#missing-list');
const videoPill = document.querySelector('#video-pill');
const videoPlaceholder = document.querySelector('#video-placeholder');
const signViewer = document.querySelector('#sign-viewer');
const videoStatus = document.querySelector('#video-status');
const demoQuestions = document.querySelector('#demo-questions');
const textModeButton = document.querySelector('#text-mode-button');
const cameraModeButton = document.querySelector('#camera-mode-button');
const cameraPanel = document.querySelector('#camera-panel');

document.body.classList.toggle('embed', new URLSearchParams(window.location.search).get('embed') === '1');

let activeRequest = 0;
let currentGlossTimeline = [];
let currentGlossNodes = [];
let timelineChipIndices = [];
let serviceReady = false;
const exhibitId = new URLSearchParams(window.location.search).get('exhibit_id');
let selectedExample = null;

function setInputMode(mode) {
  const camera = mode === 'camera';
  textModeButton?.classList.toggle('active', !camera);
  cameraModeButton?.classList.toggle('active', camera);
  textModeButton?.setAttribute('aria-selected', String(!camera));
  cameraModeButton?.setAttribute('aria-selected', String(camera));
  if (cameraPanel) cameraPanel.hidden = !camera;
  if (camera) questionInput.focus();
}

function setRequestStatus(message, kind = '') {
  requestStatus.textContent = message;
  requestStatus.className = kind ? `request-status ${kind}` : 'request-status';
}

function resetVideo() {
  signViewer.hidden = true;
  signViewer.removeAttribute('src');
  videoPlaceholder.hidden = false;
  videoPill.textContent = '等待讲解';
  videoStatus.textContent = '讲解生成后在此播放数字人手语动画。';
  currentGlossTimeline = [];
  currentGlossNodes = [];
  timelineChipIndices = [];
}

function resetOutput(question) {
  resultMeta.textContent = `本次提问：${question}`;
  answerText.textContent = '正在准备讲解，请稍候…';
  answerDetail.textContent = '';
  answerDetail.classList.remove('unverified');
  sourceList.replaceChildren();
  sourceBox.hidden = true;
  glossList.replaceChildren();
  missingList.replaceChildren();
  missingSection.hidden = true;
  glossNote.textContent = '按视频播放顺序排列';
  resetVideo();
}

function renderSources(sources) {
  sourceList.replaceChildren();
  if (!Array.isArray(sources) || sources.length === 0) {
    sourceBox.hidden = true;
    return;
  }
  for (const item of sources) {
    const title = typeof item === 'string' ? item : item?.title;
    if (typeof title !== 'string' || !title.trim()) continue;
    const listItem = document.createElement('li');
    const sourceName = typeof item === 'object' && typeof item?.name === 'string' ? item.name.trim() : '';
    const unverified = typeof item === 'object' && item?.source_status === 'user_provided_unverified';
    const label = `${title}${sourceName ? ` · ${sourceName}` : ''}${unverified ? '（待核实）' : ''}`;
    let safeUrl = null;
    if (typeof item === 'object' && typeof item?.url === 'string') {
      try {
        const parsed = new URL(item.url);
        if (['http:', 'https:'].includes(parsed.protocol)) safeUrl = parsed.href;
      } catch { /* A source title can be shown without a public URL. */ }
    }
    if (safeUrl) {
      const link = document.createElement('a');
      link.href = safeUrl;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = label;
      listItem.append(link);
    } else {
      listItem.textContent = label;
    }
    sourceList.append(listItem);
  }
  sourceBox.hidden = sourceList.childElementCount === 0;
}

function renderGlosses(glosses, partial, missingTerms) {
  glossList.replaceChildren();
  missingList.replaceChildren();
  missingSection.hidden = missingTerms.length === 0;
  currentGlossNodes = [];
  for (const term of missingTerms) {
    const chip = document.createElement('span');
    chip.textContent = String(term);
    missingList.append(chip);
  }
  if (!Array.isArray(glosses) || glosses.length === 0) {
    const empty = document.createElement('span');
    empty.textContent = '暂无可播放的手语词条';
    glossList.append(empty);
    return;
  }
  glossNote.textContent = partial ? '计划词条顺序；缺少动作以红色标出' : '按视频播放顺序排列';
  const missing = new Set(missingTerms.map(String));
  for (const gloss of glosses) {
    const chip = document.createElement('span');
    chip.textContent = String(gloss);
    if (missing.has(String(gloss))) {
      chip.classList.add('missing');
      chip.title = '暂无可播放动作';
    }
    glossList.append(chip);
    currentGlossNodes.push(chip);
  }
}

function mapTimelineToChips(timeline) {
  const mapped = [];
  let nextChip = 0;
  for (const entry of timeline) {
    const gloss = String(entry?.gloss ?? '');
    let index = currentGlossNodes.findIndex((chip, chipIndex) =>
      chipIndex >= nextChip && chip.textContent === gloss && !chip.classList.contains('missing'));
    if (index < 0) index = currentGlossNodes.findIndex((chip, chipIndex) =>
      !mapped.includes(chipIndex) && chip.textContent === gloss && !chip.classList.contains('missing'));
    mapped.push(index);
    if (index >= 0) nextChip = index + 1;
  }
  return mapped;
}

function safeViewerUrl(rawUrl) {
  if (typeof rawUrl !== 'string') return null;
  const url = new URL(rawUrl, window.location.origin);
  if (url.origin !== window.location.origin || url.pathname !== '/viewer/') return null;
  url.searchParams.set('autoplay', '1');
  return url.href;
}

function presentResult(payload, question) {
  const partial = payload.status === 'partial';
  const missing = Array.isArray(payload.missing_terms) ? payload.missing_terms.filter(Boolean) : [];
  resultMeta.textContent = `本次提问：${question}`;
  answerText.textContent = typeof payload.answer_text === 'string' && payload.answer_text.trim()
    ? payload.answer_text : '暂无可靠的中文回答。';
  const sourceUnverified = Array.isArray(payload.sources)
    && payload.sources.some((source) => source?.source_status === 'user_provided_unverified');
  answerDetail.classList.toggle('unverified', sourceUnverified);
  const method = payload.answer_mode === 'curated_demo'
    ? '资料整理的展示讲解'
    : (payload.mode === 'knowledge_fallback' ? '根据展品资料直接回答' : '依据展品资料生成');
  const notice = typeof payload.notice === 'string' ? payload.notice.trim() : '';
  answerDetail.textContent = `${method} · 手语动作演示，需人工校对${notice ? ` · ${notice}` : ''}`;
  renderSources(payload.sources);
  renderGlosses(payload.glosses, partial, missing);
  currentGlossTimeline = Array.isArray(payload.gloss_timeline) ? payload.gloss_timeline : [];
  timelineChipIndices = mapTimelineToChips(currentGlossTimeline);

  const viewerUrl = safeViewerUrl(payload.viewer_url);
  if (viewerUrl) {
    signViewer.src = viewerUrl;
    signViewer.hidden = false;
    videoPlaceholder.hidden = true;
    videoPill.textContent = partial ? '部分手语动作' : '手语讲解';
    const seconds = Number(payload.duration_seconds);
    videoStatus.textContent = Number.isFinite(seconds) && seconds > 0
      ? `${partial ? '已匹配词条的动画片段' : '数字人手语动画'} · ${seconds.toFixed(1)} 秒`
      : (partial ? '已匹配词条的动画片段' : '数字人手语动画');
  } else {
    videoPill.textContent = '暂无动画';
    videoStatus.textContent = '手势数据集尚无匹配的 Pose，中文回答与词条顺序已显示。';
  }

  if (partial) {
    setRequestStatus(viewerUrl
      ? '中文回答已生成；动画仅覆盖已匹配词条，缺少的动作已在下方列出。'
      : '中文回答与词条顺序已生成；请完成手势录制和 Pose 提取后播放动画。', 'warning');
  } else {
    setRequestStatus('中文回答与手语动画已准备好。');
  }
}

function errorMessage(payload, status) {
  const message = payload?.error?.message;
  if (typeof message === 'string' && message.trim()) return message;
  if (status === 503) return '讲解服务暂不可用，请稍后重试。';
  return '未能生成讲解，请修改问题后重试。';
}

// Camera sign recognition can call this same boundary with the recognized text.
export async function submitQuestion(rawQuestion, inputMode = 'text') {
  if (askButton.disabled) return null;
  if (!serviceReady) {
    setRequestStatus('知识库尚未就绪，请启动或重启讲解服务。', 'error');
    return null;
  }
  const question = String(rawQuestion ?? '').trim();
  if (!question) {
    questionInput.focus();
    setRequestStatus('请先输入想了解的展品问题。', 'error');
    return null;
  }
  if (question.length > 240) {
    setRequestStatus('问题不能超过 240 个字。', 'error');
    return null;
  }
  const requestId = ++activeRequest;
  askButton.disabled = true;
  askButtonText.textContent = '正在生成…';
  setRequestStatus('正在准备中文回答和手语动画，请稍候…');
  resetOutput(question);
  try {
    const response = await request('ask', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        question,
        input_mode: inputMode,
        ...((exhibitId || (selectedExample?.question === question && selectedExample.exhibit_id))
          ? { exhibit_id: exhibitId || selectedExample.exhibit_id } : {}),
      }),
    });
    let payload;
    try {
      payload = await response.json();
    } catch {
      throw new Error('讲解服务返回了无法读取的结果，请稍后重试。');
    }
    if (requestId !== activeRequest) return null;
    if (!response.ok) {
      const missing = Array.isArray(payload?.missing_terms) && payload.missing_terms.length
        ? ` 缺少词条：${payload.missing_terms.join('、')}。` : '';
      throw new Error(`${errorMessage(payload, response.status)}${missing}`);
    }
    presentResult(payload, question);
    return payload;
  } catch (error) {
    if (requestId !== activeRequest) return null;
    answerText.textContent = '这次没有生成回答，请重试。';
    answerDetail.textContent = '';
    videoStatus.textContent = '未生成手语动画。';
    const message = error instanceof Error && !(error instanceof TypeError)
      ? error.message : '无法连接讲解服务，请确认服务已启动。';
    setRequestStatus(message, 'error');
    return null;
  } finally {
    if (requestId === activeRequest) {
      askButton.disabled = false;
      askButtonText.textContent = '生成手语解答';
    }
  }
}

form.addEventListener('submit', (event) => {
  event.preventDefault();
  void submitQuestion(questionInput.value);
});

questionInput.addEventListener('input', () => { selectedExample = null; });

async function loadDemoQuestions() {
  try {
    const response = await request('demo-questions', { cache: 'no-store' });
    if (!response.ok) return;
    const payload = await response.json();
    const questions = Array.isArray(payload.questions) ? payload.questions : [];
    for (const item of questions) {
      if (!item || typeof item.question !== 'string' || typeof item.exhibit_id !== 'string') continue;
      if (exhibitId && exhibitId !== item.exhibit_id) continue;
      const button = document.createElement('button');
      button.className = 'example-question';
      button.type = 'button';
      button.textContent = item.question;
      button.addEventListener('click', () => {
        selectedExample = item;
        questionInput.value = item.question;
        questionInput.focus();
      });
      demoQuestions.append(button);
    }
    demoQuestions.hidden = demoQuestions.querySelectorAll('button').length === 0;
  } catch { /* Questions can still be typed when examples are unavailable. */ }
}

window.addEventListener('message', (event) => {
  if (event.origin !== window.location.origin || event.source !== signViewer.contentWindow) return;
  if (event.data?.type !== 'museum-sign:time') return;
  const currentTime = Number(event.data.currentTime);
  if (!Number.isFinite(currentTime) || currentGlossTimeline.length === 0) return;
  let activeIndex = -1;
  currentGlossTimeline.forEach((entry, index) => {
    const start = Number(entry?.start_seconds ?? entry?.start ?? entry?.startTime);
    const end = Number(entry?.end_seconds ?? entry?.end ?? entry?.endTime);
    if (Number.isFinite(start) && Number.isFinite(end) && currentTime >= start && currentTime < end) {
      activeIndex = timelineChipIndices[index] ?? -1;
    }
  });
  currentGlossNodes.forEach((chip, index) => chip.classList.toggle('active', index === activeIndex));
});

async function checkService() {
  try {
    const response = await request('health', { cache: 'no-store' });
    if (!response.ok) throw new Error('health');
    const health = await response.json();
    const assetCounts = health.asset_counts || {};
    serviceReady = health.status === 'ok' && health.dataset_ready && health.avatar_ready;
    serviceStatus.textContent = serviceReady
      ? `讲解服务已就绪 · ${Number(assetCounts.pose_ready || 350)} 条动作`
      : '请重启讲解服务';
  } catch {
    serviceReady = false;
    serviceStatus.textContent = '讲解服务未连接';
  }
}

const initialQuestion = new URLSearchParams(window.location.search).get('question');
if (initialQuestion) questionInput.value = initialQuestion.slice(0, 240);
window.MuseumSignOutput = Object.freeze({ submitQuestion });
textModeButton?.addEventListener('click', () => setInputMode('text'));
cameraModeButton?.addEventListener('click', () => setInputMode('camera'));
const cameraInput = createCameraSignInput({
  onStatus: (message) => {
    if (message) setRequestStatus(message);
  },
  onRecognized: (items, payload) => {
    const text = typeof payload?.text === 'string' ? payload.text : items.map((item) => item.gloss).join(' ');
    if (text) {
      selectedExample = null;
      questionInput.value = text.slice(0, 240);
      setInputMode('camera');
    }
    if (payload?.submit && text) void submitQuestion(text, 'recognized_sign');
  },
});
if (!cameraInput) cameraModeButton?.setAttribute('disabled', 'true');
void checkService();
void loadDemoQuestions();
