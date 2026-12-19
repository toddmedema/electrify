import type { CSSProperties } from "react";
import type { MapWeather } from "./MapWeather";
import { useMapAnimationPlayback } from "../useFacilityMapMotion";
import { cloudTextures } from "./CloudTextures";
import "./WeatherAtmosphere.scss";

const cloudTypes = Object.keys(cloudTextures) as (keyof typeof cloudTextures)[];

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
  const overcast = Math.max(0, (cloud - 0.32) / (1 - 0.32));
  const precipitation = rain + snowfall;
  const wet =
    softStart(precipitation) * (0.58 + 0.42 * Math.min(1, precipitation));
  const cloudMix = {
    broken: (1 - overcast) * (1 - wet),
    banks: overcast * (1 - wet),
    rain: precipitation ? (wet * rain) / precipitation : 0,
    snow: precipitation ? (wet * snowfall) / precipitation : 0,
  };
  const cover = Math.max(cloud, wet);
  // Brighten sparse fragments without washing out facilities under dense banks.
  const cloudOpacity =
    Math.sqrt(cover) *
    ((dark ? 0.38 : 0.48) + 0.16 * cloudMix.broken - 0.09 * cloudMix.banks);
  const gust = Math.min(1, Math.max(0, (wind * 60 - 22) / 13));
  const rainOpacity = softStart(rain) * (0.14 + rain * 0.48);
  const snowOpacity = softStart(snowfall) * (0.18 + snowfall * 0.58);
  const layers: [className: string, opacity: number][] = [
    ["mapWeatherClouds", cloudOpacity],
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
  const clearLow = !highQuality && layers.every(([, opacity]) => opacity === 0);
  const ref = useMapAnimationPlayback<HTMLDivElement>(
    motion.allowed,
    tutorialFocus ? motion.rate * 0.6 : motion.rate,
    highQuality ? "high" : clearLow ? "clear-low" : "low",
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
      data-weather-clear={clearLow ? "" : undefined}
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
          >
            {name === "mapWeatherClouds" &&
              cloudTypes.map((type) => (
                <span
                  key={type}
                  data-cloud={type}
                  style={{
                    backgroundImage: cloudTextures[type],
                    opacity: cloudMix[type],
                  }}
                />
              ))}
          </div>
        ))}
      </div>
    </div>
  );
}
