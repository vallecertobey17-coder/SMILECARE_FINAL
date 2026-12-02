import { useEffect, useState } from 'react'
import {
  Cloud,
  CloudDrizzle,
  CloudFog,
  CloudLightning,
  CloudRain,
  CloudSun,
  Droplets,
  RefreshCw,
  Sun,
  SunMedium,
  Thermometer,
  Wind,
} from 'lucide-react'
import { apiRequest } from '../lib/api'

interface WeatherResponse {
  location: string
  coordinates: { latitude: number; longitude: number }
  temperatureC: number
  apparentTemperatureC: number
  humidityPercent: number
  windKmh: number
  weatherCode: number
  uvIndex: number
  source: string
  fetchedAt: string
}

function describe(code: number) {
  if (code === 0) return { label: 'Sunny', Icon: Sun }
  if (code <= 2) return { label: 'Partly Cloudy', Icon: CloudSun }
  if (code === 3) return { label: 'Cloudy', Icon: Cloud }
  if (code <= 48) return { label: 'Foggy', Icon: CloudFog }
  if (code <= 57) return { label: 'Drizzle', Icon: CloudDrizzle }
  if (code <= 67 || (code >= 80 && code <= 82)) return { label: 'Rainy', Icon: CloudRain }
  if (code >= 95) return { label: 'Thunderstorm', Icon: CloudLightning }
  return { label: 'Cloudy', Icon: Cloud }
}

const LAT = 14.5575
const LON = 121.1324
const LAST_KEY = 'smilecare:weather:last'

/** Calls Open-Meteo straight from the browser (it allows cross-origin requests). */
async function fetchOpenMeteo(): Promise<WeatherResponse> {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), 8000)
  try {
    const resp = await fetch(
      `https://api.open-meteo.com/v1/forecast?latitude=${LAT}&longitude=${LON}&current=temperature_2m,apparent_temperature,relative_humidity_2m,wind_speed_10m,weather_code,uv_index&timezone=Asia%2FManila`,
      { signal: ctrl.signal }
    )
    if (!resp.ok) throw new Error(`Open-Meteo ${resp.status}`)
    const c = ((await resp.json()) as { current?: Record<string, number> }).current
    if (!c || typeof c.temperature_2m !== 'number') throw new Error('Open-Meteo returned no data')
    return {
      location: 'Taytay, Rizal',
      coordinates: { latitude: LAT, longitude: LON },
      temperatureC: c.temperature_2m,
      apparentTemperatureC: c.apparent_temperature ?? c.temperature_2m,
      humidityPercent: c.relative_humidity_2m ?? 0,
      windKmh: c.wind_speed_10m ?? 0,
      weatherCode: c.weather_code ?? 1,
      uvIndex: c.uv_index ?? 0,
      source: 'open-meteo-live',
      fetchedAt: new Date().toISOString(),
    }
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Live weather: backend first; if it is down or only has placeholder numbers,
 * ask Open-Meteo directly; offline, fall back to the last real reading.
 */
async function loadWeather(): Promise<WeatherResponse> {
  let fromApi: WeatherResponse | null = null
  try {
    fromApi = await apiRequest<WeatherResponse>('/schedules/weather', { cacheKey: 'pub:weather:taytay', cacheSensitive: false })
    if (fromApi?.source === 'open-meteo-live') return remember(fromApi)
  } catch {
    // backend unreachable; try Open-Meteo directly
  }
  try {
    return remember(await fetchOpenMeteo())
  } catch {
    try {
      const last = localStorage.getItem(LAST_KEY)
      if (last) return { ...(JSON.parse(last) as WeatherResponse), source: 'cached' }
    } catch {
      // ignore storage errors
    }
    if (fromApi) return fromApi
    throw new Error('Weather unavailable')
  }
}

function remember(w: WeatherResponse) {
  try {
    localStorage.setItem(LAST_KEY, JSON.stringify(w))
  } catch {
    // ignore storage errors
  }
  return w
}

/**
 * Open-Meteo integration for Taytay, Rizal (14.5575° N, 121.1324° E)
 * with backend + Dexie IndexedDB cached offline fallback.
 */
export function Weather() {
  const [now, setNow] = useState<WeatherResponse | null>(null)
  const [state, setState] = useState<'loading' | 'ok' | 'error'>('loading')
  const [tick, setTick] = useState(0)

  useEffect(() => {
    let alive = true
    setState('loading')
    loadWeather()
      .then((res) => {
        if (!alive) return
        setNow(res)
        setState('ok')
      })
      .catch(() => {
        if (!alive) return
        setState('error')
      })
    return () => {
      alive = false
    }
  }, [tick])

  // Keep the reading fresh while the page stays open
  useEffect(() => {
    const id = window.setInterval(() => setTick((t) => t + 1), 15 * 60 * 1000)
    return () => window.clearInterval(id)
  }, [])

  if (state === 'error' && !now) {
    return (
      <div className="weather weather-off">
        <Cloud size={34} />
        <b>Weather unavailable</b>
        <small>Live weather could not be reached and no cached reading was found.</small>
        <button className="btn btn-white sm" onClick={() => setTick((t) => t + 1)}>
          <RefreshCw size={15} /> Try again
        </button>
      </div>
    )
  }

  if (!now) {
    return (
      <div className="weather weather-off">
        <CloudSun size={34} />
        <small>Loading Taytay weather (14.5575° N, 121.1324° E)…</small>
      </div>
    )
  }

  const { label, Icon } = describe(now.weatherCode)
  const hot = now.apparentTemperatureC >= 33

  return (
    <div className="weather">
      <div className="weather-top">
        <span>
          <b>Taytay, Rizal</b>
          <small>
            {label} • 14.5575°N, 121.1324°E
          </small>
        </span>
        <Icon size={46} />
      </div>
      <div className="weather-temp">
        {Math.round(now.temperatureC)}
        <sup>°C</sup>
      </div>
      <small className="weather-feels">Feels like {Math.round(now.apparentTemperatureC)}°C</small>
      <div className="weather-grid">
        <span>
          <Droplets size={18} />
          <b>{Math.round(now.humidityPercent)}%</b>
          <small>Humidity</small>
        </span>
        <span>
          <Wind size={18} />
          <b>{Math.round(now.windKmh)} km/hr</b>
          <small>Wind</small>
        </span>
        <span>
          <SunMedium size={18} />
          <b>{Math.round(now.uvIndex)}</b>
          <small>UV Index</small>
        </span>
      </div>
      {hot && (
        <p className="weather-tip">
          <Thermometer size={16} /> Heat advisory: bring drinking water and sun/rain protection when visiting the Rolling Botika.
        </p>
      )}
      <small className="weather-src">
        Updated {new Date(now.fetchedAt).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })} • Open-Meteo (
        {now.source === 'open-meteo-live' ? 'Live' : 'Cached'})
      </small>
    </div>
  )
}
