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

  const setStatus = (state: "idle" | "loading" | "ok" | "fail", text: string) => {
    status.dataset.state = state;
    status.title = text;
    status.textContent = text;
  };

  // 顺手问一下手语服务的健康接口：投屏时能一眼看出是「服务没起」还是「地址填错」
  const probe = (url: string) => {
    let origin = "";
    try {
      origin = new URL(url).origin;
    } catch {
      setStatus("fail", "地址格式不对");
      return;
    }
    const token = ++probeToken;
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 3000);
    fetch(`${origin}/api/v1/health`, { mode: "no-cors", cache: "no-store", signal: controller.signal })
      .then(() => {
        window.clearTimeout(timer);
        if (token === probeToken) setStatus("ok", "已连接");
      })
      .catch(() => {
        window.clearTimeout(timer);
        if (token === probeToken) setStatus("fail", "未启动，先运行 MuseumSign/start.bat");
      });
  };

  const loadFrame = (url: string) => {
    if (!url) {
      setStatus("idle", "未配置地址");
      return;
    }
    currentUrl = url;
    setStatus("loading", "连接中…");
    window.clearTimeout(loadTimer);
    loadTimer = window.setTimeout(() => {
      if (status.dataset.state === "loading") setStatus("fail", "加载超时，检查地址与服务");
    }, 8000);
    frame.src = url;
    probe(url);
  };

  const ensureLoaded = () => {
    if (frame.getAttribute("src") !== currentUrl) loadFrame(currentUrl);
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
    if (frame.getAttribute("src") && status.dataset.state !== "ok") setStatus("ok", "已连接");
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
