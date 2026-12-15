// 展厅「电影化短片」播放器
// 数据源：/theater/films.json（每件文物 5 个镜头，旁白字幕按镜头切换）
//
// 播放形态：整屏 16:9 覆盖在戏台之上，镜头之间交叉淡切。
// 为了切镜不卡，视频用两层 <video> 轮流承载：A 层在播时，B 层已经在后台把下一镜缓冲好，
// 切镜只是把 B 层淡入、A 层淡出，不再出现「黑场等一下」的停顿。
// 播放期间通过 theater-film 事件通知主场景暂停 3D 渲染，把 GPU 让给视频解码。

export type FilmShot = {
  n: number;
  sec: number;
  file: string;
  caption: string;
  prompt?: string;
};

export type FilmFull = {
  file: string;
  duration: number;
  burnedCaptions?: boolean;
  /** 成片自带音轨（旁白+配乐），播放时直接放视频声音，不再用 speechSynthesis 念 cues */
  hasAudio?: boolean;
  cues?: { t: number; text: string }[];
};

/** 图文剧照：视频还没生成时，用一组按史实绘制的场景图讲同一个故事 */
export type FilmStill = {
  file: string;
  caption: string;
  sec?: number;
};

export type Film = {
  id: string;
  title: string;
  /** 片名罗马字（图二右上角那行小字），没有就不显示 */
  roman?: string;
  artifactName: string;
  era: string;
  character?: { name: string; img?: string; role?: string };
  anchor?: string;
  shots: FilmShot[];
  full?: FilmFull;
  /** 逐镜视频缺位时的兜底：4 幕剧照（时代场景 / 器物 / 人物 / 展厅） */
  stills?: FilmStill[];
};

/** 放映形态：成片 / 逐镜视频 / 剧照图文 / 什么都没有 */
export type FilmMediaMode = "single" | "shots" | "stills" | "none";

type FilmsDoc = { version: number; ratio?: string; films: Film[] };

let cache: FilmsDoc | null = null;
let loading: Promise<FilmsDoc | null> | null = null;

const BASE = "/theater/";

export async function loadFilms(): Promise<FilmsDoc | null> {
  if (cache) return cache;
  if (loading) return loading;
  loading = fetch(`${BASE}films.json`)
    .then((r) => (r.ok ? (r.json() as Promise<FilmsDoc>) : null))
    .then((doc) => {
      cache = doc;
      return doc;
    })
    .catch(() => null);
  return loading;
}

export function findFilm(doc: FilmsDoc | null, artifactId: string): Film | null {
  if (!doc || !artifactId) return null;
  return doc.films.find((f) => f.id === artifactId) ?? null;
}

function shotUrl(file: string) {
  return `${BASE}${file}`;
}

// 视频有没有真的落在仓库里：换一台电脑 clone 后，films.json 可能还配着没提交的镜头，
// 直接喂给 <video> 只会得到一块黑屏。这里先探一次 content-type，探不通就当「暂无短片」。
// 结果按 URL 缓存，切展品不会反复发请求。
const playableCache = new Map<string, Promise<boolean>>();

function canPlayVideo(file: string): Promise<boolean> {
  const url = shotUrl(file);
  const hit = playableCache.get(url);
  if (hit) return hit;
  const task = (async () => {
    const looksVideo = (type: string, status: number) =>
      status < 400 && (/^video\//i.test(type) || /octet-stream/i.test(type));
    try {
      const head = await fetch(url, { method: "HEAD", cache: "no-store" });
      if (looksVideo(head.headers.get("content-type") ?? "", head.status)) return true;
      if (head.ok) return false;
    } catch {
      /* HEAD 不被支持时走下面的 Range 探测 */
    }
    try {
      const res = await fetch(url, { headers: { Range: "bytes=0-0" }, cache: "no-store" });
      return looksVideo(res.headers.get("content-type") ?? "", res.status);
    } catch {
      return false;
    }
  })();
  playableCache.set(url, task);
  return task;
}

/** 白色极细进度线：填充段 + 白色圆点，一起按百分比走 */
function setProgress(root: HTMLElement, pct: number) {
  const p = Math.max(0, Math.min(100, Number.isFinite(pct) ? pct : 0));
  const bar = root.querySelector<HTMLElement>('[data-role="bar"]');
  const knob = root.querySelector<HTMLElement>('[data-role="knob"]');
  if (bar) bar.style.width = `${p}%`;
  if (knob) knob.style.left = `${p}%`;
}

export type FilmPlayerHandle = {
  el: HTMLDivElement;
  play: () => void;
  destroy: () => void;
};

export function createFilmPlayer(
  film: Film,
  opts: { onClose?: () => void; mode?: FilmMediaMode } = {},
): FilmPlayerHandle {
  // 有整合版（片头 + 五镜 + 转场 + 片尾）就直接播这一支成片；
  // 没成片但有逐镜视频就逐镜播；两者都没入库、但有剧照配置，就放图文版
  const mode = opts.mode ?? (film.full ? "single" : "shots");
  if (mode === "stills" && film.stills?.length) return createStillPlayer(film, film.stills, opts);
  if (mode === "single" && film.full) return createSinglePlayer(film, film.full, opts);
  return createShotPlayer(film, opts);
}

// 播放器骨架：墨绿底 + 金线画框（对齐设计稿「礼乐颂歌」那一版）
// 画框里只放画面、字幕和一条白色极细进度线；返回与片名都在画框外
function playerMarkup(film: Film, opts: { doubled: boolean; countText: string; still?: boolean }) {
  const videos = opts.still
    ? `<div class="film-still">
         <img class="film-still-img layer a" alt="" decoding="async">
         <img class="film-still-img layer b" alt="" decoding="async">
       </div>`
    : opts.doubled
      ? `<video class="film-video layer a" playsinline preload="auto" muted disablepictureinpicture></video>
       <video class="film-video layer b" playsinline preload="auto" muted disablepictureinpicture></video>`
      : `<video class="film-video layer a" playsinline preload="auto" muted disablepictureinpicture></video>`;
  const roman = film.roman ? `<span class="film-brand-en">${escapeHtml(film.roman)}</span>` : "";
  return `
    <div class="film-paper" aria-hidden="true"><span>${escapeHtml(film.title)}</span></div>
    <div class="film-frame">
      ${videos}
      <div class="film-vignette"></div>
      <div class="film-caption" data-role="caption"></div>
      <div class="film-track" data-role="track">
        <i class="film-track-line"></i>
        <b class="film-track-fill" data-role="bar"></b>
        <span class="film-knob" data-role="knob"></span>
      </div>
      <div class="film-hit" data-role="hit" title="点击暂停/继续"></div>
    </div>
    <button class="film-back" type="button" data-role="close" title="退出影片（Esc）"><span>返回</span></button>
    <div class="film-brand">
      <span class="film-brand-cn">${escapeHtml(film.title)}</span>
      ${roman}
    </div>
    <div class="film-tools">
      <span class="film-count" data-role="count">${escapeHtml(opts.countText)}</span>
      <button class="film-icon" type="button" data-role="sound" title="旁白声音开/关">🔊</button>
      <button class="film-icon" type="button" data-role="full" title="全屏观看（Esc 退出）">⛶</button>
    </div>
  `;
}

// 声音与全屏这两块在两种播放模式下都一样，抽出来复用
function bindChrome(args: {
  el: HTMLDivElement;
  film: Film;
  fullBtn: HTMLButtonElement | null;
  soundBtn: HTMLButtonElement | null;
  /** 成片自带音轨时，声音开关直接控 video.muted，不依赖浏览器语音 */
  hasAudio?: boolean;
  onToggleSound: (on: boolean) => void;
  onClose?: () => void;
}) {
  const { el, fullBtn, soundBtn } = args;
  const hasAudio = !!args.hasAudio;
  const canSpeak = typeof window.speechSynthesis !== "undefined" && typeof SpeechSynthesisUtterance !== "undefined";
  const usable = hasAudio || canSpeak;
  let soundOn = usable && localStorage.getItem("film-sound") !== "off";

  const paintSound = () => {
    if (!soundBtn) return;
    soundBtn.textContent = soundOn ? "🔊" : "🔇";
    soundBtn.disabled = !usable;
    soundBtn.style.opacity = usable ? "1" : "0.35";
  };
  paintSound();

  const speak = (text: string) => {
    if (!canSpeak || !soundOn || !text) return;
    try {
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = "zh-CN";
      u.rate = 0.96;
      const voices = window.speechSynthesis.getVoices();
      const zh = voices.find((v) => /zh[-_]CN/i.test(v.lang)) ?? voices.find((v) => /^zh/i.test(v.lang));
      if (zh) u.voice = zh;
      window.speechSynthesis.speak(u);
    } catch {
      /* 语音不可用就不发声 */
    }
  };
  const stopSpeak = () => {
    if (!canSpeak) return;
    try {
      window.speechSynthesis.cancel();
    } catch {
      /* ignore */
    }
  };

  const paintFull = () => {
    if (!fullBtn) return;
    const on = document.fullscreenElement === el;
    fullBtn.textContent = on ? "⛗" : "⛶";
    fullBtn.title = on ? "退出全屏（Esc）" : "全屏观看（Esc 退出）";
  };
  fullBtn?.addEventListener("click", async (e) => {
    e.stopPropagation();
    try {
      if (document.fullscreenElement === el) await document.exitFullscreen();
      else await el.requestFullscreen();
    } catch {
      el.classList.toggle("film-big");
    }
    paintFull();
  });
  document.addEventListener("fullscreenchange", paintFull);

  soundBtn?.addEventListener("click", (e) => {
    e.stopPropagation();
    soundOn = !soundOn;
    localStorage.setItem("film-sound", soundOn ? "on" : "off");
    paintSound();
    args.onToggleSound(soundOn);
  });

  el.querySelector<HTMLButtonElement>('[data-role="close"]')?.addEventListener("click", (e) => {
    e.stopPropagation();
    args.onClose?.();
  });

  return { speak, stopSpeak, isSoundOn: () => soundOn, paintSound };
}

// —— 整合版：一支带片头、转场、片尾和烧入字幕的成片 ——
function createSinglePlayer(
  film: Film,
  full: FilmFull,
  opts: { onClose?: () => void } = {},
): FilmPlayerHandle {
  const cues = full.cues ?? [];
  const el = document.createElement("div");
  el.className = "film-player";
  el.innerHTML = playerMarkup(film, { doubled: false, countText: `${Math.round(full.duration)} 秒` });

  const video = el.querySelector<HTMLVideoElement>(".film-video")!;
  const caption = el.querySelector<HTMLDivElement>('[data-role="caption"]')!;
  const hit = el.querySelector<HTMLElement>('[data-role="hit"]')!;
  const fullBtn = el.querySelector<HTMLButtonElement>('[data-role="full"]');
  const soundBtn = el.querySelector<HTMLButtonElement>('[data-role="sound"]');

  // 字幕已经烧进画面，播放器不再叠加一层，避免双重字幕
  if (full.burnedCaptions) caption.style.display = "none";

  let destroyed = false;
  let cueIndex = -1;

  const cueAt = (t: number) => {
    let found = -1;
    for (let i = 0; i < cues.length; i++) {
      if (cues[i].t <= t) found = i;
      else break;
    }
    return found;
  };

  const chrome = bindChrome({
    el,
    film,
    fullBtn,
    soundBtn,
    hasAudio: !!full.hasAudio,
    onToggleSound: (on) => {
      if (full.hasAudio) {
        video.muted = !on;
        if (on) void video.play().catch(() => {});
        return;
      }
      if (on) {
        const idx = cueAt(video.currentTime);
        if (idx >= 0) chrome.speak(cues[idx].text);
      } else {
        chrome.stopSpeak();
      }
    },
    onClose: opts.onClose,
  });

  // 自带音轨的成片：声音就是视频本身，默认开声
  if (full.hasAudio) video.muted = !chrome.isSoundOn();
  // 未开播时先显示文物海报，避免一进去是黑场
  if (film.anchor) video.poster = shotUrl(film.anchor);

  video.src = shotUrl(full.file);
  video.preload = "auto";
  video.load();

  video.addEventListener("timeupdate", () => {
    if (destroyed) return;
    const t = video.currentTime || 0;
    setProgress(el, (t / (full.duration || video.duration || 1)) * 100);
    if (full.hasAudio || !cues.length) return; // 自带音轨：字幕与旁白都在视频里
    const idx = cueAt(t);
    if (idx !== cueIndex) {
      cueIndex = idx;
      if (idx >= 0) chrome.speak(cues[idx].text);
    }
  });

  video.addEventListener("pause", () => {
    el.classList.add("paused");
    chrome.stopSpeak();
  });
  video.addEventListener("loadeddata", () => video.classList.add("in"), { once: true });
  video.addEventListener("play", () => {
    video.classList.add("in");
    el.classList.remove("paused");
  });
  video.addEventListener("ended", () => {
    el.classList.add("ended");
    setProgress(el, 100);
    chrome.stopSpeak();
  });

  hit.addEventListener("click", () => {
    if (el.classList.contains("ended")) {
      video.currentTime = 0;
      cueIndex = -1;
      el.classList.remove("ended");
      void video.play().catch(() => {});
      return;
    }
    if (video.paused) void video.play().catch(() => {});
    else video.pause();
  });

  return {
    el,
    play: () => {
      video.classList.add("in");
      void video.play().catch(() => {});
    },
    destroy: () => {
      destroyed = true;
      chrome.stopSpeak();
      if (document.fullscreenElement === el) void document.exitFullscreen().catch(() => {});
      video.pause();
      video.removeAttribute("src");
      video.load();
      el.remove();
    },
  };
}

// —— 图文版：逐镜视频还没生成时的兜底，四幕剧照轮换 + 缓推镜头 ——
// 每幕 7 秒，交叉淡切；画框、字幕、金线进度条、声音与全屏都和视频版一致
function createStillPlayer(
  film: Film,
  stills: FilmStill[],
  opts: { onClose?: () => void } = {},
): FilmPlayerHandle {
  const el = document.createElement("div");
  el.className = "film-player stills";
  el.innerHTML = playerMarkup(film, { doubled: false, countText: `图文 1 / ${stills.length}`, still: true });

  const layers = Array.from(el.querySelectorAll<HTMLImageElement>(".film-still-img"));
  const caption = el.querySelector<HTMLDivElement>('[data-role="caption"]')!;
  const count = el.querySelector<HTMLElement>('[data-role="count"]')!;
  const hit = el.querySelector<HTMLElement>('[data-role="hit"]')!;
  const fullBtn = el.querySelector<HTMLButtonElement>('[data-role="full"]');
  const soundBtn = el.querySelector<HTMLButtonElement>('[data-role="sound"]');

  const span = (x: FilmStill) => x.sec || 7;
  const total = stills.reduce((s, x) => s + span(x), 0);
  const before = (i: number) => stills.slice(0, i).reduce((s, x) => s + span(x), 0);

  let index = -1;
  let active = -1;
  let paused = false;
  let destroyed = false;
  let ticker = 0;

  // 计时按真实时钟走：后台标签页里 100ms 定时器会被节流，累加计数会把每一幕拖长
  let elapsedBase = 0;
  let startAt = 0;
  const clock = () => (paused ? elapsedBase : elapsedBase + (performance.now() - startAt) / 1000);
  const resetClock = () => {
    elapsedBase = 0;
    startAt = performance.now();
  };
  const freezeClock = () => {
    elapsedBase = clock();
  };

  const chrome = bindChrome({
    el,
    film,
    fullBtn,
    soundBtn,
    onToggleSound: (on) => {
      if (on) chrome.speak(stills[index]?.caption ?? "");
      else chrome.stopSpeak();
    },
    onClose: opts.onClose,
  });

  function show(i: number) {
    if (destroyed) return;
    if (i >= stills.length) {
      index = stills.length;
      el.classList.add("ended");
      setProgress(el, 100);
      chrome.stopSpeak();
      window.clearInterval(ticker);
      return;
    }
    const nextIdx = active === 0 ? 1 : 0;
    const layer = layers[nextIdx];
    const prev = active >= 0 ? layers[active] : null;
    const still = stills[i];
    const sec = span(still);
    index = i;
    resetClock();
    count.textContent = `图文 ${i + 1} / ${stills.length}`;
    caption.textContent = still.caption ?? "";
    caption.classList.remove("out");
    chrome.speak(still.caption ?? "");

    layer.classList.remove("in", "kb-a", "kb-b");
    const paint = () => {
      if (destroyed) return;
      // 相邻两幕交替「推近 / 缓拉」，避免看久了发闷
      layer.classList.add(i % 2 === 0 ? "kb-a" : "kb-b");
      layer.classList.add("in");
      if (prev && prev !== layer) prev.classList.remove("in");
    };
    layer.src = shotUrl(still.file);
    if (layer.complete && layer.naturalWidth > 0) paint();
    else {
      layer.onload = paint;
      layer.onerror = paint; // 图没取到也继续往下走，不留黑场
    }
    // 字幕在最后一秒淡出，下一幕再出现
    window.setTimeout(() => {
      if (index === i && !paused) caption.classList.add("out");
    }, Math.max(1200, sec * 1000 - 900));
  }

  function startTicker() {
    window.clearInterval(ticker);
    ticker = window.setInterval(() => {
      if (destroyed || paused || index < 0 || index >= stills.length) return;
      const sec = span(stills[index]);
      const now = clock();
      setProgress(el, ((before(index) + Math.min(now, sec)) / total) * 100);
      if (now >= sec) show(index + 1);
    }, 100);
  }

  hit.addEventListener("click", () => {
    if (el.classList.contains("ended")) {
      el.classList.remove("ended");
      show(0);
      startTicker();
      return;
    }
    if (paused) {
      startAt = performance.now();
      paused = false;
      el.classList.remove("paused");
      chrome.speak(stills[index]?.caption ?? "");
      return;
    }
    freezeClock();
    paused = true;
    el.classList.add("paused");
    chrome.stopSpeak();
  });

  return {
    el,
    play: () => {
      paused = false;
      el.classList.remove("paused", "ended");
      show(0);
      startTicker();
    },
    destroy: () => {
      destroyed = true;
      window.clearInterval(ticker);
      chrome.stopSpeak();
      if (document.fullscreenElement === el) void document.exitFullscreen().catch(() => {});
      layers.forEach((layer) => {
        layer.removeAttribute("src");
      });
      el.remove();
    },
  };
}

// —— 逐镜版：没有整合成片时的兜底，两层 video 轮转预缓冲 ——
function createShotPlayer(film: Film, opts: { onClose?: () => void } = {}): FilmPlayerHandle {
  const el = document.createElement("div");
  el.className = "film-player";
  el.innerHTML = playerMarkup(film, { doubled: true, countText: `1 / ${film.shots.length}` });

  const layers = Array.from(el.querySelectorAll<HTMLVideoElement>(".film-video"));
  const caption = el.querySelector<HTMLDivElement>('[data-role="caption"]')!;
  const count = el.querySelector<HTMLElement>('[data-role="count"]')!;
  const hit = el.querySelector<HTMLElement>('[data-role="hit"]')!;
  const fullBtn = el.querySelector<HTMLButtonElement>('[data-role="full"]');
  const soundBtn = el.querySelector<HTMLButtonElement>('[data-role="sound"]');

  let index = -1;          // 当前镜头序号
  let active = -1;         // 当前在播的层（0 / 1）
  let destroyed = false;
  let captionTimer = 0;
  const duration = film.shots.reduce((s, x) => s + (x.sec || 8), 0);

  const totalBefore = (i: number) => film.shots.slice(0, i).reduce((s, x) => s + (x.sec || 8), 0);
  const live = () => (active >= 0 ? layers[active] : null);

  // —— 旁白：模型只出画面不出声，这里用浏览器中文语音念字幕 ——
  const canSpeak = typeof window.speechSynthesis !== "undefined" && typeof SpeechSynthesisUtterance !== "undefined";
  let soundOn = canSpeak && localStorage.getItem("film-sound") !== "off";
  const paintSound = () => {
    if (!soundBtn) return;
    soundBtn.textContent = soundOn ? "🔊" : "🔇";
    soundBtn.disabled = !canSpeak;
    soundBtn.style.opacity = canSpeak ? "1" : "0.35";
  };
  paintSound();

  function speak(text: string) {
    if (!canSpeak || !soundOn || !text) return;
    try {
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = "zh-CN";
      u.rate = 0.96;
      const voices = window.speechSynthesis.getVoices();
      const zh = voices.find((v) => /zh[-_]CN/i.test(v.lang)) ?? voices.find((v) => /^zh/i.test(v.lang));
      if (zh) u.voice = zh;
      window.speechSynthesis.speak(u);
    } catch {
      /* 语音不可用就不发声，不影响画面 */
    }
  }

  function stopSpeak() {
    if (!canSpeak) return;
    try {
      window.speechSynthesis.cancel();
    } catch {
      /* ignore */
    }
  }

  function paintProgress(extra: number) {
    setProgress(el, ((totalBefore(index) + extra) / duration) * 100);
  }

  function showCaption(text: string) {
    window.clearTimeout(captionTimer);
    caption.textContent = text;
    caption.classList.remove("out");
    const hold = Math.max(1600, (film.shots[index]?.sec ?? 8) * 1000 - 700);
    captionTimer = window.setTimeout(() => caption.classList.add("out"), hold);
  }

  // 把某一镜准备到指定层上（不播放），返回该层
  function stage(i: number, layerIdx: number) {
    const layer = layers[layerIdx];
    const url = shotUrl(film.shots[i].file);
    if (layer.dataset.src !== url) {
      layer.dataset.src = url;
      layer.src = url;
      layer.load();
    }
    return layer;
  }

  function preloadNext(i: number) {
    const next = i + 1;
    if (next >= film.shots.length) return;
    // 用当前空闲的那一层做预缓冲，切镜时直接淡入
    stage(next, active === 0 ? 1 : 0);
  }

  function playShot(i: number) {
    if (destroyed) return;
    if (i >= film.shots.length) {
      count.textContent = `${film.shots.length} / ${film.shots.length}`;
      setProgress(el, 100);
      window.setTimeout(() => {
        if (!destroyed && index >= film.shots.length) el.classList.add("ended");
      }, 1200);
      index = film.shots.length;
      return;
    }

    const prev = live();
    const layerIdx = active === 0 ? 1 : 0;
    const layer = stage(i, layerIdx);
    const shot = film.shots[i];
    index = i;
    count.textContent = `${i + 1} / ${film.shots.length}`;
    el.classList.remove("ended");

    let started = false;
    const start = () => {
      if (started || destroyed || index !== i) return;
      started = true;
      active = layerIdx;
      layer.currentTime = 0;
      layer.classList.add("in");
      if (prev && prev !== layer) {
        prev.classList.remove("in");
        // 交叉淡切期间两层都在播，等淡出结束再停掉旧层并回收
        const old = prev;
        window.setTimeout(() => {
          if (old === live()) return;
          old.pause();
        }, 460);
      }
      void layer.play().catch(() => {});
      showCaption(shot.caption ?? "");
      speak(shot.caption ?? "");
      preloadNext(i);
    };

    if (layer.readyState >= 3) start();
    else {
      layer.addEventListener("canplay", start, { once: true });
      window.setTimeout(start, 1500); // 兜底：迟迟不就绪也推进，避免卡死黑场
    }
  }

  layers.forEach((layer) => {
    layer.addEventListener("timeupdate", () => {
      if (layer !== live() || index < 0 || index >= film.shots.length) return;
      const cur = Number.isFinite(layer.currentTime) ? layer.currentTime : 0;
      const cap = film.shots[index].sec;
      const len = Number.isFinite(layer.duration) && layer.duration > 0 ? Math.min(layer.duration, cap) : cap;
      paintProgress(Math.min(cur, len));
      if (cur >= len - 0.08) playShot(index + 1);
    });
    layer.addEventListener("ended", () => {
      if (layer === live()) playShot(index + 1);
    });
    layer.addEventListener("error", () => {
      if (!destroyed && layer === live()) playShot(index + 1);
    });
  });

  hit.addEventListener("click", () => {
    if (el.classList.contains("ended")) {
      el.classList.remove("ended");
      index = -1;
      playShot(0);
      return;
    }
    const layer = live();
    if (!layer) return;
    if (layer.paused) {
      void layer.play().catch(() => {});
      el.classList.remove("paused");
      showCaption(film.shots[index]?.caption ?? "");
      speak(film.shots[index]?.caption ?? "");
    } else {
      layer.pause();
      el.classList.add("paused");
      stopSpeak();
    }
  });

  // —— 全屏 ——
  const paintFull = () => {
    if (!fullBtn) return;
    const on = document.fullscreenElement === el;
    fullBtn.textContent = on ? "⛗" : "⛶";
    fullBtn.title = on ? "退出全屏（Esc）" : "全屏观看（Esc 退出）";
  };
  fullBtn?.addEventListener("click", async (e) => {
    e.stopPropagation();
    try {
      if (document.fullscreenElement === el) await document.exitFullscreen();
      else await el.requestFullscreen();
    } catch {
      el.classList.toggle("film-big"); // 被拒绝时退回页面级全屏
    }
    paintFull();
  });
  document.addEventListener("fullscreenchange", paintFull);

  soundBtn?.addEventListener("click", (e) => {
    e.stopPropagation();
    soundOn = !soundOn;
    localStorage.setItem("film-sound", soundOn ? "on" : "off");
    paintSound();
    if (soundOn) speak(film.shots[index]?.caption ?? "");
    else stopSpeak();
  });

  el.querySelector<HTMLButtonElement>('[data-role="close"]')?.addEventListener("click", (e) => {
    e.stopPropagation();
    opts.onClose?.();
  });

  return {
    el,
    play: () => playShot(0),
    destroy: () => {
      destroyed = true;
      window.clearTimeout(captionTimer);
      stopSpeak();
      if (document.fullscreenElement === el) void document.exitFullscreen().catch(() => {});
      layers.forEach((layer) => {
        layer.pause();
        layer.removeAttribute("src");
        layer.load();
      });
      el.remove();
    },
  };
}

function escapeHtml(text: string) {
  return text.replace(/[&<>"']/g, (c) => {
    switch (c) {
      case "&":
        return "&amp;";
      case "<":
        return "&lt;";
      case ">":
        return "&gt;";
      case '"':
        return "&quot;";
      default:
        return "&#39;";
    }
  });
}

function fmtSec(n: number) {
  return `${Math.round(n)} 秒`;
}

/** attachFilmMode 返回的句柄：切换文物时用它整块卸载，避免卡片与监听叠加 */
export type FilmModeHandle = {
  film: Film | null;
  hasFilm: boolean;
  /** films.json 里有条目，但视频文件没随仓库过来：调用方据此给一句「还在制作中」 */
  missingMedia?: boolean;
  /** 影片当前是否正在放映 */
  playing: () => boolean;
  /** 关闭正在放映的影片（保留卡片） */
  close: () => void;
  /** 卸载：关片 + 摘监听 + 清空卡片容器 */
  destroy: () => void;
};

const EMPTY_FILM_MODE: FilmModeHandle = {
  film: null,
  hasFilm: false,
  playing: () => false,
  close: () => {},
  destroy: () => {},
};

// 挂一个「影片模式」入口：
// - 传了 mount（独立栏目容器）就渲染成一张「插播一条历史传讯」的卡片，独立于皮影小剧场
// - 没传就退回原来控制条上的按钮
export async function attachFilmMode(args: {
  stage: HTMLElement | null;
  controls: HTMLElement | null;
  artifactId: string;
  mount?: HTMLElement | null;
  onEnter?: () => void;
}): Promise<FilmModeHandle> {
  const { stage, controls, artifactId, mount } = args;
  if (!stage || !artifactId) return EMPTY_FILM_MODE;
  const doc = await loadFilms();
  const film = findFilm(doc, artifactId);
  if (!film) return EMPTY_FILM_MODE;
  if (!mount && !controls) return EMPTY_FILM_MODE;
  if (stage.querySelector(".film-launch")) return EMPTY_FILM_MODE;

  // 先看仓库里到底有什么：成片 → 逐镜视频 → 剧照图文，三者都没有才算缺片
  let mode: FilmMediaMode = "none";
  if (film.full?.file && (await canPlayVideo(film.full.file))) mode = "single";
  else if (film.shots?.[0]?.file && (await canPlayVideo(film.shots[0].file))) mode = "shots";
  else if (film.stills?.length) mode = "stills";
  if (mode === "none") return { ...EMPTY_FILM_MODE, film, missingMedia: true };

  let player: FilmPlayerHandle | null = null;

  const enter = (wantFullscreen = false) => {
    if (player) return;
    args.onEnter?.();
    player = createFilmPlayer(film, { onClose: close, mode });
    stage.classList.add("film-on");
    stage.appendChild(player.el);
    if (wantFullscreen) {
      // 小窗里看片太挤，点播放就直接全屏（浏览器不允许时退化成放大）
      try {
        const p = player.el.requestFullscreen?.();
        if (p && typeof p.catch === "function") p.catch(() => player?.el.classList.add("film-big"));
      } catch {
        player.el.classList.add("film-big");
      }
    }
    window.dispatchEvent(new CustomEvent("theater-film", { detail: { on: true } }));
    window.requestAnimationFrame(() => player?.play());
  };

  const close = () => {
    player?.destroy();
    player = null;
    stage.classList.remove("film-on");
    launchBtns.forEach((b) => (b.disabled = false));
    window.dispatchEvent(new CustomEvent("theater-film", { detail: { on: false } }));
  };

  const launchBtns: HTMLButtonElement[] = [];

  const onKey = (e: KeyboardEvent) => {
    if (e.key !== "Escape" || !player) return;
    if (document.fullscreenElement) return; // Esc 先退出全屏，不关影片
    close();
  };
  window.addEventListener("keydown", onKey);

  if (mount) {
    const poster = film.anchor ? shotUrl(film.anchor) : "";
    const charImg = film.character?.img ? shotUrl(film.character.img) : "";
    // 图文版把首幕场景图当封面，比器物锚点图更像「一段历史」
    const cover = mode === "stills" && film.stills?.[0] ? shotUrl(film.stills[0].file) : poster;
    const playText =
      mode === "stills"
        ? `▶ 播放图文影片 · ${film.stills?.length ?? 0} 幕`
        : `▶ 播放短片 · ${fmtSec(film.full?.duration ?? 0)}`;
    mount.innerHTML = `
      <div class="news-card">
        <div class="news-main">
          <button class="news-poster" type="button" data-role="news-play" ${cover ? `style="background-image:url('${cover}')"` : ""}>
            <span class="news-play-dot">▶</span>
            <span class="news-poster-tag">插播 · 历史传讯</span>
          </button>
          <div class="news-body">
            <div class="news-kicker"><i></i>插播一条历史传讯</div>
            <h3 class="news-title">${escapeHtml(film.title)}</h3>
            <p class="news-meta">${escapeHtml(film.artifactName)} · ${escapeHtml(film.era)}</p>
            <div class="news-foot">
              <button class="news-play-btn" type="button" data-role="news-play2">${playText}</button>
              ${charImg ? `<span class="news-cast" style="background-image:url('${charImg}')" title="${escapeHtml(film.character?.name ?? "")}"></span>` : ""}
            </div>
          </div>
        </div>
        <p class="news-line">${escapeHtml(film.stills?.[0]?.caption ?? film.shots[0]?.caption ?? "")}</p>
      </div>`;
    mount.hidden = false;
    mount.querySelectorAll<HTMLButtonElement>('[data-role^="news-play"]').forEach((b) => {
      launchBtns.push(b);
      b.addEventListener("click", (e) => {
        e.stopPropagation();
        enter(true);
      });
    });
    return {
      film,
      hasFilm: true,
      playing: () => !!player,
      close,
      destroy: () => {
        close();
        window.removeEventListener("keydown", onKey);
        mount.innerHTML = "";
        mount.hidden = true;
      },
    };
  }

  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "shadow-btn film-launch";
  btn.dataset.filmId = film.id;
  btn.textContent = `🎬 观看短片《${film.title}》`;
  btn.title = `${film.artifactName} · ${film.era}`;
  controls!.appendChild(btn);
  launchBtns.push(btn);

  const disableAll = () => launchBtns.forEach((b) => (b.disabled = true));
  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    disableAll();
    enter();
  });

  return {
    film,
    hasFilm: true,
    playing: () => !!player,
    close,
    destroy: () => {
      close();
      window.removeEventListener("keydown", onKey);
      btn.remove();
    },
  };
}
