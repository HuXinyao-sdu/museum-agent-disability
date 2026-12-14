/**
 * 3D 展厅里的「手语小窗」。
 *
 * 手语问答系统就是仓库里的 MuseumSign（本地跑，默认 http://127.0.0.1:8765/），
 * 这里用 iframe 把它嵌进展厅右下角的小窗口；地址也可以指向局域网内另一台机器，
 * 存在 localStorage 里，或用 ?sign=xxx 临时覆盖，方便换机演示。
 */

const STORAGE_KEY = "museum.signWindow.url";
// 本地 MuseumSign 的入口：加 embed=1 会隐藏顶部栏，适合塞进小窗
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

export function initSignWindow(): void {
  const toggle = document.querySelector<HTMLButtonElement>("#signwin-toggle");
  const panel = document.querySelector<HTMLElement>("#signwin");
  const frame = document.querySelector<HTMLIFrameElement>("#signwin-frame");
  const config = document.querySelector<HTMLElement>("#signwin-config");
  const input = document.querySelector<HTMLInputElement>("#signwin-url");
  const save = document.querySelector<HTMLButtonElement>("#signwin-save");
  const status = document.querySelector<HTMLElement>("#signwin-status");
  if (!toggle || !panel || !frame || !config || !input || !save || !status) return;

  let currentUrl = readConfiguredUrl();
  let loadTimer = 0;

  const setStatus = (state: "idle" | "loading" | "ok" | "fail", text: string) => {
    status.dataset.state = state;
    status.title = text;
    status.textContent = text;
  };

  const loadFrame = (url: string) => {
    if (!url) {
      setStatus("idle", "未配置地址");
      return;
    }
    currentUrl = url;
    setStatus("loading", "连接中…");
    window.clearTimeout(loadTimer);
    // iframe 的 load 事件在跨域成功/失败时都可能触发，这里用超时兜一层提示，避免白屏没反应
    loadTimer = window.setTimeout(() => {
      if (status.dataset.state === "loading") setStatus("fail", "未启动，请先运行 MuseumSign/start.bat");
    }, 8000);
    frame.src = url;
    probeService(url);
  };

  // 顺手问一下手语服务的健康接口：投屏演示时能一眼看出是"服务没起"还是"页面嵌错了"
  const probeService = (url: string) => {
    let origin = "";
    try {
      origin = new URL(url).origin;
    } catch {
      return;
    }
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 3000);
    fetch(`${origin}/api/v1/health`, { mode: "no-cors", cache: "no-store", signal: controller.signal })
      .then(() => {
        window.clearTimeout(timer);
        if (status.dataset.state !== "ok") setStatus("ok", "已连接");
      })
      .catch(() => {
        window.clearTimeout(timer);
        setStatus("fail", "未启动，请先运行 MuseumSign/start.bat");
      });
  };

  const openConfig = (show: boolean) => {
    config.hidden = !show;
    if (show) {
      input.value = currentUrl;
      input.focus();
      input.select();
    }
  };

  const show = () => {
    panel.hidden = false;
    toggle.classList.add("active");
    toggle.setAttribute("aria-expanded", "true");
    if (!frame.getAttribute("src")) loadFrame(currentUrl);
    if (!frame.getAttribute("src") && !currentUrl) openConfig(true);
  };

  const hide = () => {
    panel.hidden = true;
    toggle.classList.remove("active");
    toggle.setAttribute("aria-expanded", "false");
    openConfig(false);
    // 收起时停掉 iframe，避免同学那边的页面在后台持续跑动画
    frame.removeAttribute("src");
  };

  frame.addEventListener("load", () => {
    window.clearTimeout(loadTimer);
    if (frame.getAttribute("src")) setStatus("ok", "已连接");
  });
  frame.addEventListener("error", () => setStatus("fail", "加载失败"));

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
    openConfig(false);
    loadFrame(url);
  });

  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      save.click();
    }
  });

  toggle.addEventListener("click", () => {
    if (panel.hidden) show();
    else hide();
  });

  panel.querySelectorAll<HTMLButtonElement>("[data-act]").forEach((button) => {
    button.addEventListener("click", () => {
      const act = button.dataset.act;
      if (act === "close") hide();
      else if (act === "config") openConfig(config.hasAttribute("hidden"));
      else if (act === "reload") loadFrame(currentUrl);
      else if (act === "size") panel.classList.toggle("signwin-big");
      else if (act === "open") window.open(currentUrl || DEFAULT_URL, "_blank", "noopener");
    });
  });

  // 双击标题栏也能放大/缩小，鼠标用户更顺手
  panel.querySelector(".signwin-head")?.addEventListener("dblclick", (event) => {
    if ((event.target as HTMLElement).closest("button")) return;
    panel.classList.toggle("signwin-big");
  });

  window.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    if (!config.hidden) openConfig(false);
    else if (!panel.hidden) hide();
  });

  setStatus("idle", "待连接");

  // 带 ?sign=地址 进来时直接展开小窗，方便把带小窗的展厅地址直接发给别人
  if (new URLSearchParams(location.search).has("sign") && currentUrl) show();
}
