import type { CSSProperties } from "react";
import type { MapWeather } from "./MapWeather";
import { useMapAnimationPlayback } from "../useFacilityMapMotion";
import "./WeatherAtmosphere.scss";

function softStart(strength: number) {
  const blend = Math.max(0, Math.min(1, strength / 0.24));
  return blend * blend * (3 - 2 * blend);
}

/** Composited, repeating textures keep the same weather phase as intensity changes. */
export default function WeatherAtmosphere({
  weather,
  motion,
  dark,
  tutorialFocus = false,
  highQuality = false,
}: {
  weather: MapWeather;
  motion: { allowed: boolean; rate: number };
  dark: boolean;
  tutorialFocus?: boolean;
  highQuality?: boolean;
}) {
  const { rain, snowfall, cloud, wind } = weather;
  const overcast = Math.max(0, (cloud - 0.24) / 0.76);
  const gust = Math.min(1, Math.max(0, (wind * 60 - 22) / 13));
  const rainOpacity = softStart(rain) * (0.14 + rain * 0.48);
  const snowOpacity = softStart(snowfall) * (0.18 + snowfall * 0.58);
  const layers: [className: string, opacity: number][] = [
    ["mapWeatherClouds", overcast * 0.8],
    [
      "mapWeatherRain",
      rainOpacity + (highQuality ? softStart(rain - 0.32) * 0.12 : 0),
    ],
    ["mapWeatherSnow", snowOpacity],
  ];
  if (highQuality) {
    layers.push(
      ["mapWeatherRain mapWeatherRainNear", rainOpacity * 0.55],
      ["mapWeatherSnow mapWeatherSnowNear", snowOpacity * 0.55],
    );
  } else {
    layers.push(["mapWeatherWind", gust * 0.32]);
  }
  const ref = useMapAnimationPlayback<HTMLDivElement>(
    motion.allowed,
    tutorialFocus ? motion.rate * 0.6 : motion.rate,
    highQuality ? 1 : 0,
  );
  const style = {
    "--map-weather-rain-angle": `${-(8 + wind * 25)}deg`,
    "--map-weather-snow-angle": `${-(3 + wind * 34)}deg`,
  } as CSSProperties;
  return (
    <div
      className="territoryMapWeather"
      ref={ref}
      aria-hidden="true"
      data-weather-motion={motion.allowed ? "running" : "paused"}
      data-weather-theme={dark ? "dark" : "light"}
      data-weather-quality={highQuality ? "high" : undefined}
      data-weather-focus={tutorialFocus ? "tutorial" : undefined}
      style={style}
    >
      <div className="mapWeatherWorld">
        {layers.map(([name, intensity]) => (
          <div
            key={name}
            className={name}
            data-weather-visible={intensity > 0}
            style={{ opacity: intensity * (tutorialFocus ? 0.4 : 1) }}
          />
        ))}
      </div>
    </div>
  );
}
