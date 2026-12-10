/**
 * 首页顶部天气（可选，默认关闭）。
 *
 * 素笺是本地优先应用：只有用户在「设置 → 外观 → 顶部天气」里显式开启并填写城市后，
 * 这里才会发起网络请求（Open-Meteo，无需账号/密钥）。失败时静默隐藏，不打扰写作。
 */
export interface WeatherInfo {
  city: string;
  temperature: number;
  code: number;
  icon: string;
  label: string;
  at: number;
}

const CACHE_KEY = "purenote:weather";
const TTL = 30 * 60 * 1000;
const GEO_KEY = "purenote:weather:geo";

interface Geo {
  name: string;
  latitude: number;
  longitude: number;
}

interface Cache extends WeatherInfo {
  cityKey: string;
}

function readCache(city: string): WeatherInfo | null {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const c = JSON.parse(raw) as Cache;
    if (c.cityKey !== city || Date.now() - c.at > TTL) return null;
    return c;
  } catch {
    return null;
  }
}

function writeCache(city: string, info: WeatherInfo): void {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify({ ...info, cityKey: city }));
  } catch {
    /* 隐私模式下忽略 */
  }
}

/** 天气代码 → 线性图标与短文案（WMO weather interpretation codes）。 */
export function weatherVisual(code: number): { icon: string; label: string } {
  if (code === 0) return { icon: "sun", label: "晴" };
  if (code === 1) return { icon: "cloud-sun", label: "少云" };
  if (code === 2) return { icon: "cloud-sun", label: "多云" };
  if (code === 3) return { icon: "cloud", label: "阴" };
  if (code === 45 || code === 48) return { icon: "cloud", label: "雾" };
  if (code >= 51 && code <= 57) return { icon: "cloud-rain", label: "毛毛雨" };
  if (code >= 61 && code <= 67) return { icon: "cloud-rain", label: "雨" };
  if (code >= 71 && code <= 77) return { icon: "cloud-snow", label: "雪" };
  if (code >= 80 && code <= 82) return { icon: "cloud-rain", label: "阵雨" };
  if (code === 85 || code === 86) return { icon: "cloud-snow", label: "阵雪" };
  if (code >= 95) return { icon: "cloud-lightning", label: "雷雨" };
  return { icon: "cloud", label: "多云" };
}

async function geocode(city: string): Promise<Geo> {
  try {
    const raw = localStorage.getItem(GEO_KEY);
    if (raw) {
      const map = JSON.parse(raw) as Record<string, Geo>;
      if (map[city]) return map[city];
    }
  } catch {
    /* ignore */
  }
  const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(
    city,
  )}&count=1&language=zh&format=json`;
  const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`geocode ${res.status}`);
  const json = (await res.json()) as {
    results?: { name: string; latitude: number; longitude: number }[];
  };
  const hit = json.results?.[0];
  if (!hit) throw new Error("city not found");
  const geo: Geo = { name: hit.name, latitude: hit.latitude, longitude: hit.longitude };
  try {
    const prev = JSON.parse(localStorage.getItem(GEO_KEY) ?? "{}") as Record<string, Geo>;
    localStorage.setItem(GEO_KEY, JSON.stringify({ ...prev, [city]: geo }));
  } catch {
    /* ignore */
  }
  return geo;
}

/** 获取当前天气；命中 30 分钟缓存时不发请求。 */
export async function fetchWeather(city: string, force = false): Promise<WeatherInfo> {
  const name = city.trim();
  if (!name) throw new Error("no city");
  if (!force) {
    const cached = readCache(name);
    if (cached) return cached;
  }
  const geo = await geocode(name);
  const url =
    `https://api.open-meteo.com/v1/forecast?latitude=${geo.latitude}&longitude=${geo.longitude}` +
    `&current=temperature_2m,weather_code&timezone=auto`;
  const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`weather ${res.status}`);
  const json = (await res.json()) as {
    current?: { temperature_2m?: number; weather_code?: number };
  };
  const t = json.current?.temperature_2m;
  const code = json.current?.weather_code;
  if (typeof t !== "number" || typeof code !== "number") throw new Error("weather payload");
  const visual = weatherVisual(code);
  const info: WeatherInfo = {
    city: geo.name,
    temperature: t,
    code,
    icon: visual.icon,
    label: visual.label,
    at: Date.now(),
  };
  writeCache(name, info);
  return info;
}
