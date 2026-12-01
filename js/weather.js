(function loadForecasts() {
  const roots = document.querySelectorAll("[data-weather]");
  for (const root of roots) loadForecast(root);
}());

async function loadForecast(root) {
  try {
    const date = root.dataset.date || "";
    const lat = root.dataset.lat || "";
    const lng = root.dataset.lng || "";
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || lat === "" || lng === "") {
      hideForecast(root);
      return;
    }
    const url = new URL("https://api.open-meteo.com/v1/forecast");
    url.searchParams.set("latitude", lat);
    url.searchParams.set("longitude", lng);
    url.searchParams.set("daily", "weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max");
    url.searchParams.set("timezone", "Australia/Brisbane");
    url.searchParams.set("start_date", date);
    url.searchParams.set("end_date", date);
    const response = await fetch(url);
    if (!response.ok) {
      hideForecast(root);
      return;
    }
    const payload = await response.json();
    const daily = payload.daily || {};
    const index = Array.isArray(daily.time) ? daily.time.indexOf(date) : -1;
    if (index < 0) {
      hideForecast(root);
      return;
    }
    const min = roundNumber(daily.temperature_2m_min?.[index]);
    const max = roundNumber(daily.temperature_2m_max?.[index]);
    if (min == null || max == null) {
      hideForecast(root);
      return;
    }
    const rain = roundNumber(daily.precipitation_probability_max?.[index]);
    showForecast(root, {
      conditions: conditionLabel(daily.weather_code?.[index]),
      min,
      max,
      rain,
    });
  } catch {
    hideForecast(root);
  }
}

function showForecast(root, forecast) {
  const status = root.querySelector("[data-weather-status]");
  const block = document.createElement("div");
  block.className = "weather-details";
  if (forecast.conditions) {
    const conditions = document.createElement("p");
    conditions.className = "weather-conditions";
    conditions.textContent = forecast.conditions;
    block.append(conditions);
  }
  const temp = document.createElement("p");
  temp.className = "weather-temp";
  temp.textContent = `${forecast.min}–${forecast.max} °C`;
  block.append(temp);
  if (forecast.rain != null) {
    const rain = document.createElement("p");
    rain.className = "weather-rain";
    rain.textContent = `${forecast.rain}% chance of rain`;
    block.append(rain);
  }
  if (status) status.replaceWith(block);
  else root.append(block);
}

function hideForecast(root) {
  root.hidden = true;
}

function roundNumber(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return null;
  return Math.round(number);
}

function conditionLabel(code) {
  const value = Number(code);
  if (value === 0) return "Clear";
  if (value === 1) return "Mainly clear";
  if (value === 2) return "Partly cloudy";
  if (value === 3) return "Overcast";
  if (value === 45 || value === 48) return "Fog";
  if (value === 51 || value === 53 || value === 55) return "Drizzle";
  if (value === 56 || value === 57) return "Freezing drizzle";
  if (value === 61 || value === 63 || value === 65) return "Rain";
  if (value === 66 || value === 67) return "Freezing rain";
  if (value === 71 || value === 73 || value === 75 || value === 77) return "Snow";
  if (value === 80 || value === 81 || value === 82) return "Rain showers";
  if (value === 85 || value === 86) return "Snow showers";
  if (value === 95) return "Thunderstorm";
  if (value === 96 || value === 99) return "Thunderstorm with hail";
  return "";
}
