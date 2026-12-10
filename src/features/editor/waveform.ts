/**
 * 音频波形：优先用 WebAudio 解码真实音频取峰值；解码不可用（自定义协议/CSP/格式不支持）时，
 * 用源地址哈希生成稳定的“声纹”占位，保证界面不跳动、每次打开一致。
 */
const BARS = 148;
const cache = new Map<string, number[]>();

export const WAVEFORM_BARS = BARS;

function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function mulberry32(seed: number): () => number {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 稳定的伪波形：有强弱起伏，避免看起来像随机噪声。 */
export function fallbackWaveform(src: string): number[] {
  const rnd = mulberry32(hashString(src || "empty"));
  const out: number[] = [];
  for (let i = 0; i < BARS; i++) {
    const envelope = 0.55 + 0.45 * Math.sin((i / BARS) * Math.PI * 3.1 - 0.6);
    const beat = i % 7 === 0 || i % 11 === 0 ? 0.22 : 0;
    const v = 0.16 + (rnd() * 0.62 + beat) * envelope;
    out.push(Math.min(1, Math.max(0.12, v)));
  }
  return out;
}

export function cachedWaveform(src: string): number[] | null {
  return cache.get(src) ?? null;
}

/** 解码真实波形；失败返回 null（调用方保留占位波形）。 */
export async function decodeWaveform(src: string): Promise<number[] | null> {
  if (!src) return null;
  const hit = cache.get(src);
  if (hit) return hit;
  if (typeof window === "undefined") return null;
  const Ctor =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  let ctx: AudioContext | null = null;
  try {
    const res = await fetch(src, { signal: AbortSignal.timeout(15000) });
    if (!res.ok) return null;
    const buf = await res.arrayBuffer();
    // 播客动辄数十分钟：解码整段音频会占用大量内存/CPU，只为画波形不值得。
    // 超过约 4.5MB 的音频直接使用稳定占位波形，播放进度仍按真实时间显示。
    if (buf.byteLength > 4_500_000) return null;
    ctx = new Ctor();
    const audio = await ctx.decodeAudioData(buf.slice(0));
    const data = audio.getChannelData(0);
    const block = Math.max(1, Math.floor(data.length / BARS));
    const peaks: number[] = [];
    let max = 0.0001;
    for (let i = 0; i < BARS; i++) {
      let peak = 0;
      const start = i * block;
      const end = Math.min(data.length, start + block);
      for (let j = start; j < end; j += 8) {
        const v = Math.abs(data[j] ?? 0);
        if (v > peak) peak = v;
      }
      peaks.push(peak);
      if (peak > max) max = peak;
    }
    const norm = peaks.map((p) => Math.min(1, Math.max(0.06, p / max)));
    cache.set(src, norm);
    return norm;
  } catch {
    return null;
  } finally {
    void ctx?.close().catch(() => undefined);
  }
}
