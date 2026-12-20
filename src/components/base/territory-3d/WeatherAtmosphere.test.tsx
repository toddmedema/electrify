import { render } from "@testing-library/react";
import { FACILITY_MAP_PLAYBACK_RATE } from "../useFacilityMapMotion";
import WeatherAtmosphere from "./WeatherAtmosphere";

it("retimes visible weather through pause and fast play while respecting reduced motion", () => {
  const weather = {
    rain: 0.8,
    snowfall: 0,
    cloud: 1,
    wind: 0.7,
    waterLevel: 0.5,
    snowpack: 0,
  };
  const getAnimations = Object.getOwnPropertyDescriptor(
    Element.prototype,
    "getAnimations",
  );
  const animation = {
    playbackRate: 1,
    playState: "paused",
    updatePlaybackRate: jest.fn((rate: number) => {
      animation.playbackRate = rate;
    }),
    play: jest.fn(() => {
      animation.playState = "running";
    }),
    pause: jest.fn(() => {
      animation.playState = "paused";
    }),
  };
  // jsdom does not supply animation timelines.
  Object.defineProperty(Element.prototype, "getAnimations", {
    configurable: true,
    value: () => [animation],
  });
  try {
    const rates = FACILITY_MAP_PLAYBACK_RATE;
    const { rerender } = render(
      <WeatherAtmosphere
        weather={weather}
        motion={{ allowed: true, rate: rates.PAUSED }}
      />,
    );
    expect(animation.playState).toBe("running");
    expect(animation.playbackRate).toBe(rates.PAUSED);
    rerender(
      <WeatherAtmosphere
        weather={weather}
        motion={{ allowed: true, rate: rates.FAST }}
      />,
    );
    expect(animation.play).toHaveBeenCalledTimes(1);
    expect(animation.playbackRate).toBe(rates.FAST);
    rerender(
      <WeatherAtmosphere
        weather={weather}
        motion={{ allowed: true, rate: rates.FAST }}
        tutorialFocus
      />,
    );
    expect(animation.play).toHaveBeenCalledTimes(1);
    expect(animation.playbackRate).toBeCloseTo(rates.FAST * 0.6);
    rerender(
      <WeatherAtmosphere
        weather={weather}
        motion={{ allowed: false, rate: rates.FAST }}
      />,
    );
    expect(animation.playState).toBe("paused");
  } finally {
    if (getAnimations)
      Object.defineProperty(Element.prototype, "getAnimations", getAnimations);
    else Reflect.deleteProperty(Element.prototype, "getAnimations");
  }
});

it("uses layered precipitation in high quality and keeps it paused for reduced motion", () => {
  const { container, rerender } = render(
    <WeatherAtmosphere
      highQuality
      weather={{
        rain: 0.8,
        snowfall: 0,
        cloud: 0.7,
        wind: 0.6,
        waterLevel: 0.5,
        snowpack: 0,
      }}
      motion={{ allowed: false, rate: 1 }}
    />,
  );

  /* eslint-disable testing-library/no-container, testing-library/no-node-access */
  const world = container.querySelector(".territoryMapWeather");
  const farRain = container.querySelector<HTMLElement>(
    ".mapWeatherRain:not(.mapWeatherRainNear)",
  );
  const nearRain = container.querySelector(".mapWeatherRainNear");
  const nearSnow = container.querySelector(".mapWeatherSnowNear");
  /* eslint-enable testing-library/no-container, testing-library/no-node-access */
  expect(world).toHaveAttribute("data-weather-motion", "paused");
  expect(nearRain).toHaveAttribute("data-weather-visible", "true");
  expect(Number(farRain?.style.opacity)).toBeGreaterThan(0.6);
  expect(nearSnow).toHaveAttribute("data-weather-visible", "false");

  rerender(
    <WeatherAtmosphere
      highQuality
      weather={{
        rain: 0,
        snowfall: 0.8,
        cloud: 0.7,
        wind: 0.6,
        waterLevel: 0.5,
        snowpack: 0.8,
      }}
      motion={{ allowed: false, rate: 1 }}
    />,
  );
  expect(nearRain).toHaveAttribute("data-weather-visible", "false");
  expect(nearSnow).toHaveAttribute("data-weather-visible", "true");
});

it("fades a shower through light rain to zero on the original world layer", () => {
  const weather = {
    rain: 0.8,
    cloud: 0,
    snowfall: 0,
    wind: 0,
    waterLevel: 0.5,
    snowpack: 0,
  };
  const motion = { allowed: false, rate: 1 };
  const { container, rerender } = render(
    <WeatherAtmosphere weather={weather} motion={motion} />,
  );
  // The weather layer is decorative and deliberately absent from the accessibility tree.
  // eslint-disable-next-line testing-library/no-container, testing-library/no-node-access
  const rain = () => container.querySelector<HTMLElement>(".mapWeatherRain")!;
  const initialLayer = rain();
  const regular = Number(rain().style.opacity);
  expect(regular).toBeGreaterThan(0.3);

  rerender(
    <WeatherAtmosphere weather={weather} motion={motion} tutorialFocus />,
  );
  expect(Number(rain().style.opacity)).toBeLessThan(regular / 2);
  rerender(
    <WeatherAtmosphere weather={{ ...weather, rain: 0.02 }} motion={motion} />,
  );
  expect(rain()).toBe(initialLayer);
  expect(Number(rain().style.opacity)).toBeGreaterThan(0);
  expect(Number(rain().style.opacity)).toBeLessThan(0.01);
  rerender(
    <WeatherAtmosphere weather={{ ...weather, rain: 0 }} motion={motion} />,
  );
  expect(rain()).toBe(initialLayer);
  expect(rain()).toHaveStyle({ opacity: 0 });
  expect(rain()).toHaveAttribute("data-weather-visible", "false");
});

it("blends broken cloud, overcast and mixed precipitation on the same drift layer", () => {
  const sky = (cloud: number, rain = 0, snowfall = 0) => (
    <WeatherAtmosphere
      motion={{ allowed: false, rate: 1 }}
      highQuality
      weather={{ cloud, rain, snowfall, wind: 0, waterLevel: 0, snowpack: 0 }}
    />
  );
  const { container, rerender } = render(sky(0));
  /* eslint-disable testing-library/no-container, testing-library/no-node-access */
  const clouds = container.querySelector<HTMLElement>(".mapWeatherClouds")!;
  const opacity = (type: string) =>
    Number(
      clouds.querySelector<HTMLElement>(`[data-cloud="${type}"]`)?.style
        .opacity,
    );
  /* eslint-enable testing-library/no-container, testing-library/no-node-access */
  expect(clouds).toHaveStyle({ opacity: 0 });
  rerender(sky(0.2));
  expect(Number(clouds.style.opacity)).toBeGreaterThan(0);
  expect(opacity("broken")).toBeGreaterThan(opacity("banks"));
  rerender(sky(1));
  expect(opacity("banks")).toBeGreaterThan(opacity("broken"));
  expect(opacity("rain")).toBe(0);
  expect(opacity("snow")).toBe(0);
  rerender(sky(1, 0.7));
  const wet = opacity("rain");
  expect(wet).toBeGreaterThan(opacity("banks"));
  rerender(sky(1, 0.35, 0.35));
  expect(opacity("rain")).toBeGreaterThan(0);
  expect(opacity("rain")).toBeLessThan(wet);
  expect(opacity("snow")).toBeGreaterThan(0);
  rerender(sky(1, 0, 0.7));
  expect(opacity("snow")).toBeGreaterThan(opacity("banks"));
  expect(opacity("rain")).toBe(0);
});

it("uses lighting alone for Low overcast and keeps storm cues", () => {
  const sky = (rain: number) => (
    <WeatherAtmosphere
      motion={{ allowed: true, rate: 1 }}
      weather={{
        cloud: 1,
        rain,
        snowfall: 0,
        wind: 0,
        waterLevel: 0,
        snowpack: 0,
      }}
    />
  );
  const { container, rerender } = render(sky(0));
  /* eslint-disable testing-library/no-container, testing-library/no-node-access */
  expect(container.querySelector(".mapWeatherClouds")).toBeNull();
  expect(container.firstChild).toHaveAttribute("data-weather-clear");
  rerender(sky(0.8));
  expect(container.querySelector(".mapWeatherClouds")).toBeNull();
  expect(container.firstChild).not.toHaveAttribute("data-weather-clear");
  expect(container.querySelector(".mapWeatherRain")).toHaveAttribute(
    "data-weather-visible",
    "true",
  );
  /* eslint-enable testing-library/no-container, testing-library/no-node-access */
});

it("skips the atmosphere only when every Low layer is clear", () => {
  const clear = {
    rain: 0,
    snowfall: 0,
    cloud: 0,
    wind: 0.3,
    waterLevel: 0.5,
    snowpack: 0,
  };
  const atmosphere = (wind: number, highQuality = false) => (
    <WeatherAtmosphere
      highQuality={highQuality}
      weather={{ ...clear, wind }}
      motion={{ allowed: true, rate: 1 }}
    />
  );
  const { container, rerender } = render(atmosphere(clear.wind));
  // eslint-disable-next-line testing-library/no-container, testing-library/no-node-access
  const world = container.querySelector(".territoryMapWeather");
  expect(world).toHaveAttribute("data-weather-clear");
  rerender(atmosphere(0.5));
  expect(world).not.toHaveAttribute("data-weather-clear");
  rerender(atmosphere(clear.wind));
  expect(world).toHaveAttribute("data-weather-clear");
  rerender(atmosphere(clear.wind, true));
  expect(world).not.toHaveAttribute("data-weather-clear");
});
