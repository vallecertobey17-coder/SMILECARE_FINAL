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
    apiRequest<WeatherResponse>('/schedules/weather', {
      cacheKey: 'pub:weather:taytay',
      cacheSensitive: false,
    })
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
