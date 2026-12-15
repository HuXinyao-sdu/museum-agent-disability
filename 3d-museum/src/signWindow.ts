/**
 * 展厅「智能导览」里的手语讲解面板。
 *
 * 手语问答系统就是仓库里的 MuseumSign（默认跑在 http://127.0.0.1:8765/），
 * 这里把它嵌进导览栏第一个标签页，不再单独飘一个小窗；也允许指向局域网里另一台机器，
 * 地址存在 localStorage，或用 ?sign=xxx 临时覆盖，方便换机演示。
 */

const STORAGE_KEY = "museum.signWindow.url";
// 本地 MuseumSign 的入口：加 embed=1 会切到紧凑排版，适合塞进导览栏
const DEFAULT_URL = "http://127.0.0.1:8765/?embed=1";
// 早期版本写的是同学电脑上的旧路径，本地服务没有这个路由，读到就换回本地地址
const LEGACY_PATH = "/tools/output_preview";

function normalizeUrl(raw: string): string {
  const text = raw.trim();
  if (!text) return "";
  if (/^https?:\/\//i.test(text)) return text;
  return `http://${text}`;
}

function migrateLegacy(raw: string): string {
  return raw.includes(LEGACY_PATH) ? DEFAULT_URL : raw;
}

function readConfiguredUrl(): string {
  const fromQuery = new URLSearchParams(location.search).get("sign");
  if (fromQuery && fromQuery.trim()) return migrateLegacy(normalizeUrl(fromQuery));
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved && saved.trim()) return migrateLegacy(saved.trim());
  } catch {
    /* 无痕模式下 localStorage 可能不可写，忽略 */
  }
  return DEFAULT_URL;
}

export function initSignPane(): void {
  const status = document.querySelector<HTMLElement>("#sign-pane-status");
  const frame = document.querySelector<HTMLIFrameElement>("#sign-pane-frame");
  const box = document.querySelector<HTMLElement>("#sign-pane-configbox");
  const input = document.querySelector<HTMLInputElement>("#sign-pane-url");
  const save = document.querySelector<HTMLButtonElement>("#sign-pane-save");
  const reload = document.querySelector<HTMLButtonElement>("#sign-pane-reload");
  const config = document.querySelector<HTMLButtonElement>("#sign-pane-config");
  const open = document.querySelector<HTMLButtonElement>("#sign-pane-open");
  const tab = document.querySelector<HTMLButtonElement>('.agent-tab[data-tab="sign"]');
  if (!status || !frame || !box || !input || !save || !reload || !config || !open || !tab) return;

  let currentUrl = readConfiguredUrl();
  let loadTimer = 0;
  let probeToken = 0;
  let probeTimer = 0;
  let frameLoaded = false;
  let sawProbeFail = false;

  // 服务刚启动时 Python 端要导入 opencv / mediapipe / jax，慢机器上要十几秒才监听端口，
  // 所以探活失败不立刻判死，按间隔重试；期间状态显示「等待服务启动」。
  const MAX_PROBE = 10;
  const PROBE_INTERVAL_MS = 2500;
  const FAIL_TEXT = "未连接：先在 MuseumSign 里运行 start.bat";

  const setStatus = (state: "idle" | "loading" | "ok" | "fail", text: string) => {
    status.dataset.state = state;
    status.title = text;
    status.textContent = text;
  };

  // 顺手问一下手语服务的健康接口：投屏时能一眼看出是「服务没起」还是「地址填错」
  const probe = (url: string, attempt = 0) => {
    let origin = "";
    try {
      origin = new URL(url).origin;
    } catch {
      setStatus("fail", "地址格式不对");
      return;
    }
    const token = ++probeToken;
    window.clearTimeout(probeTimer);
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 3000);
    fetch(`${origin}/api/v1/health`, { mode: "no-cors", cache: "no-store", signal: controller.signal })
      .then(() => {
        window.clearTimeout(timer);
        if (token !== probeToken) return;
        setStatus("ok", "已连接");
        // 服务是启动后才起来的：iframe 之前大概率加载失败，自动补一次
        if (!frameLoaded && sawProbeFail) {
          sawProbeFail = false;
          reloadFrame();
        }
      })
      .catch(() => {
        window.clearTimeout(timer);
        if (token !== probeToken) return;
        sawProbeFail = true;
        if (attempt + 1 < MAX_PROBE) {
          setStatus("loading", `等待服务启动 ${attempt + 1}/${MAX_PROBE}`);
          probeTimer = window.setTimeout(() => probe(url, attempt + 1), PROBE_INTERVAL_MS);
          return;
        }
        setStatus("fail", FAIL_TEXT);
      });
  };

  // 重新加载 iframe（先清空 src，保证同地址也会真的重新请求）
  const reloadFrame = () => {
    if (!currentUrl) return;
    frame.removeAttribute("src");
    window.setTimeout(() => {
      frameLoaded = false;
      frame.src = currentUrl;
    }, 30);
  };

  const loadFrame = (url: string, options: { probe?: boolean } = {}) => {
    if (!url) {
      setStatus("idle", "未配置地址");
      return;
    }
    currentUrl = url;
    frameLoaded = false;
    setStatus("loading", "连接中…");
    window.clearTimeout(loadTimer);
    loadTimer = window.setTimeout(() => {
      if (status.dataset.state === "loading") setStatus("fail", FAIL_TEXT);
    }, 12000);
    frame.src = url;
    if (options.probe !== false) probe(url);
  };

  const ensureLoaded = () => {
    // 之前加载失败过就重来一次，而不只是探活
    if (frame.getAttribute("src") !== currentUrl || !frameLoaded) loadFrame(currentUrl);
    else probe(currentUrl);
  };

  const toggleConfig = (show: boolean) => {
    box.hidden = !show;
    if (show) {
      input.value = currentUrl;
      input.focus();
      input.select();
    }
  };

  frame.addEventListener("load", () => {
    window.clearTimeout(loadTimer);
    if (!frame.getAttribute("src")) return;
    frameLoaded = true;
    if (status.dataset.state !== "ok") setStatus("ok", "已连接");
  });

  save.addEventListener("click", () => {
    const url = normalizeUrl(input.value);
    if (!url) {
      input.focus();
      return;
    }
    try {
      localStorage.setItem(STORAGE_KEY, url);
    } catch {
      /* 忽略存储失败，本次会话仍然可用 */
    }
    toggleConfig(false);
    loadFrame(url);
  });

  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      save.click();
    }
  });

  reload.addEventListener("click", () => loadFrame(currentUrl));
  config.addEventListener("click", () => toggleConfig(!box.hasAttribute("hidden")));
  open.addEventListener("click", () => window.open(currentUrl || DEFAULT_URL, "_blank", "noopener"));

  // 标签切到手语页、或导览栏重新展开时，确认 iframe 真的在跑
  tab.addEventListener("click", () => window.setTimeout(ensureLoaded, 30));
  document.querySelector<HTMLButtonElement>("#agent-toggle")?.addEventListener("click", () => {
    window.setTimeout(() => {
      if (document.querySelector('.agent-tab.active')?.getAttribute("data-tab") === "sign") ensureLoaded();
    }, 60);
  });

  // 手语页单独放宽抽屉：默认 372px，手语态 528px，切标签时带过渡切换
  const sidebar = document.querySelector<HTMLElement>("#agent-sidebar");
  const syncSignWide = () => {
    const onSign = document.querySelector('.agent-tab.active')?.getAttribute("data-tab") === "sign";
    sidebar?.classList.toggle("drawer--sign-wide", onSign);
    document.body.classList.toggle("drawer-sign", Boolean(onSign));
  };
  document.querySelectorAll<HTMLButtonElement>(".agent-tab").forEach((btn) => {
    btn.addEventListener("click", () => window.setTimeout(syncSignWide, 0));
  });
  syncSignWide();

  setStatus("idle", "待连接");
  ensureLoaded();
}
