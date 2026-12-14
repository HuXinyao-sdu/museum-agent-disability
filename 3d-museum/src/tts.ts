// 云端语音合成（MiniMax speech-02-hd，经本地 agent 服务 /api/tts 代理）
// 特点：带磁盘级缓存（内存 objectURL）、可中断、返回真实音频时长用于字幕/文物点亮同步。
import type { VoiceProfile } from "./voiceProfiles";

const AGENT_BASES = ["http://localhost:8300", "http://127.0.0.1:8300"];
const MAX_CACHE = 24;

const cache = new Map<string, string>(); // key -> objectURL
let activeAudio: HTMLAudioElement | null = null;

export function stopSpeech() {
  if (activeAudio) {
    try {
      activeAudio.pause();
      activeAudio.currentTime = 0;
    } catch { /* ignore */ }
    activeAudio = null;
  }
  if (typeof window !== "undefined" && "speechSynthesis" in window) {
    window.speechSynthesis.cancel();
  }
}

/** 中文语速估算：约 4.6 字/秒 */
export function estimateSpeechMs(text: string, speed = 1): number {
  return Math.max(600, (text.length / (4.6 * Math.max(0.5, speed))) * 1000);
}

async function synthesize(text: string, p: VoiceProfile): Promise<string> {
  const key = [p.voiceId, p.speed, p.pitch, p.emotion ?? "", p.model ?? "", text].join("|");
  const hit = cache.get(key);
  if (hit) return hit;

  let lastErr = "";
  for (const base of AGENT_BASES) {
    try {
      const res = await fetch(`${base}/api/tts`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider: "minimax",
          text,
          voice_id: p.voiceId,
          speed: p.speed,
          pitch: p.pitch,
          emotion: p.emotion ?? "neutral",
          ...(p.model ? { model: p.model } : {}),
        }),
      });
      if (!res.ok) {
        lastErr = `${base} HTTP ${res.status}`;
        continue;
      }
      const blob = await res.blob();
      if (blob.size < 1024) {
        lastErr = `${base} 返回空音频`;
        continue;
      }
      const url = URL.createObjectURL(blob);
      cache.set(key, url);
      if (cache.size > MAX_CACHE) {
        const oldest = cache.keys().next().value as string | undefined;
        if (oldest) {
          const stale = cache.get(oldest);
          cache.delete(oldest);
          if (stale) URL.revokeObjectURL(stale);
        }
      }
      return url;
    } catch (e) {
      lastErr = `${base} ${String(e)}`;
    }
  }
  throw new Error(lastErr || "MiniMax TTS 不可用");
}

export type PreparedSpeech = {
  durationMs: number;
  /** 开始播放；onStart 在真正出声那一刻回调（用来对齐影人动作） */
  play: (onStart?: () => void) => Promise<number>;
};

/** 预合成一段语音：先拿到音频与时长，再决定何时播放（便于字幕/文物高亮对齐） */
export async function prepareMiniMax(text: string, p: VoiceProfile): Promise<PreparedSpeech | null> {
  const clean = text.trim();
  if (!clean) return null;
  const url = await synthesize(clean, p);
  const audio = new Audio(url);
  audio.preload = "auto";
  audio.volume = 1;

  const fallbackMs = estimateSpeechMs(clean, p.speed);
  const durationMs = await new Promise<number>((resolve) => {
    let done = false;
    const finish = (ms: number) => {
      if (done) return;
      done = true;
      resolve(ms > 0 ? ms : fallbackMs);
    };
    audio.onloadedmetadata = () => finish(Number.isFinite(audio.duration) ? audio.duration * 1000 : 0);
    audio.onerror = () => finish(0);
    window.setTimeout(() => finish(0), 4000);
  });

  return {
    durationMs,
    play: (onStart?: () => void) =>
      new Promise<number>((resolve) => {
        stopSpeech();
        activeAudio = audio;
        let started = false;
        const fireStart = () => {
          if (started) return;
          started = true;
          onStart?.();
        };
        // 真正出声才回调，跳过解码与调度那几十毫秒
        audio.onplaying = fireStart;
        audio.onended = () => {
          if (activeAudio === audio) activeAudio = null;
          resolve(durationMs);
        };
        // 被暂停/打断（用户点了停止）时立即结束等待，避免剧场循环卡死
        audio.onpause = () => {
          if (activeAudio === audio) activeAudio = null;
          resolve(0);
        };
        audio.onerror = () => {
          fireStart();
          resolve(0);
        };
        audio.play().catch(() => {
          fireStart();
          resolve(0);
        });
      }),
  };
}

/** 浏览器本地语音兜底（断网 / 接口未启动 / 密钥失效时） */
export function playBrowserSpeech(
  text: string,
  opts: { rate?: number; pitch?: number; voice?: SpeechSynthesisVoice | null; onStart?: () => void } = {},
): Promise<number> {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return Promise.resolve(0);
  window.speechSynthesis.cancel();
  const est = estimateSpeechMs(text, opts.rate ?? 1);
  return new Promise<number>((resolve) => {
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = "zh-CN";
    utter.rate = opts.rate ?? 1;
    utter.pitch = opts.pitch ?? 1;
    utter.volume = 1;
    if (opts.voice) utter.voice = opts.voice;
    utter.onstart = () => opts.onStart?.();
    utter.onend = () => resolve(est);
    utter.onerror = () => resolve(est);
    window.speechSynthesis.speak(utter);
  });
}
