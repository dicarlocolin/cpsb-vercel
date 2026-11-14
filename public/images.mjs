import {numericScore} from './scores.mjs';
import {publicTimestamp} from './time.mjs';

export function imagePlaySeconds(image) {
  for (const value of [image.play_time, image.image_time]) {
    const match = /^(\d+):([0-5]\d):([0-5]\d)$/.exec(String(value ?? '').trim());
    if (match) return Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]);
    const seconds = numericScore(value);
    if (seconds >= 0) return seconds;
  }
  return NaN;
}

export function imageReportSpans(chart, reference) {
  const names = (chart?.cols ?? []).slice(1).map(column => column.label);
  const bounds = new Map();
  for (const row of chart?.rows ?? []) {
    const timestamp = publicTimestamp(row.c[0]?.v, reference);
    if (timestamp === null) continue;
    for (const [index, name] of names.entries()) {
      if (!Number.isFinite(numericScore(row.c[index + 1]?.v))) continue;
      const span = bounds.get(name);
      if (span) {
        span.first = Math.min(span.first, timestamp);
        span.last = Math.max(span.last, timestamp);
      } else {
        bounds.set(name, {first: timestamp, last: timestamp});
      }
    }
  }
  return new Map([...bounds].filter(([, span]) => span.last > span.first)
    .map(([name, {first, last}]) => [name, (last - first) / 1000]));
}
