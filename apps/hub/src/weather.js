// Weather from Open-Meteo (free, no key), cached for 10 minutes. Used for instant spoken answers.
const WMO = { 0: 'clear', 1: 'mostly clear', 2: 'partly cloudy', 3: 'cloudy', 45: 'foggy', 48: 'foggy', 51: 'drizzling', 53: 'drizzling', 55: 'drizzling', 61: 'light rain', 63: 'raining', 65: 'heavy rain', 80: 'showers', 81: 'showers', 82: 'heavy showers', 95: 'a thunderstorm', 96: 'a thunderstorm', 99: 'a thunderstorm' };
const WMO_HI = { 0: 'साफ़', 1: 'ज़्यादातर साफ़', 2: 'आंशिक बादल', 3: 'बादल', 45: 'कोहरा', 48: 'कोहरा', 61: 'हल्की बारिश', 63: 'बारिश', 65: 'तेज़ बारिश', 80: 'बौछारें', 95: 'आंधी-तूफ़ान' };

let cache = { key: '', at: 0, data: null };

export async function getWeather(loc) {
  if (!loc || loc.latitude == null) return null;
  const key = `${loc.latitude},${loc.longitude}`;
  if (cache.key === key && Date.now() - cache.at < 10 * 60e3) return cache.data;
  try {
    const r = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${loc.latitude}&longitude=${loc.longitude}&current=temperature_2m,weather_code,apparent_temperature&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=auto&forecast_days=1`, { signal: AbortSignal.timeout(4000) });
    if (!r.ok) return null;
    const w = await r.json();
    cache = { key, at: Date.now(), data: w };
    return w;
  } catch { return null; }
}

export function describeWeather(w, city, lang) {
  const c = w.current, d = w.daily;
  const t = Math.round(c.temperature_2m), lo = Math.round(d.temperature_2m_min[0]), hi = Math.round(d.temperature_2m_max[0]);
  const rain = d.precipitation_probability_max?.[0];
  if (lang === 'hi-IN') {
    return `${city ?? ''} में अभी ${t} डिग्री है, ${WMO_HI[c.weather_code] ?? ''}। आज ${lo} से ${hi} डिग्री तक रहेगा${rain >= 40 ? `, बारिश की ${rain}% संभावना है` : ''}।`;
  }
  return `It's ${t} degrees and ${WMO[c.weather_code] ?? 'fair'}${city ? ` in ${city}` : ''}. Today ranges from ${lo} to ${hi}${rain >= 40 ? `, with a ${rain}% chance of rain` : ''}.`;
}
