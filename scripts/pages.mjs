/**
 * Write the crawlable pages, feeds, and sitemap from data/events.json.
 * Called at the end of scripts/collect.mjs so the twice-daily Action refreshes them.
 *
 * Event pages that this run did not regenerate are kept when the event has not
 * ended, including their sitemap entry. Ended events stay as a short finished
 * page for about 30 days, then the stub is removed.
 */

import { readFile, writeFile, mkdir, readdir, rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { stampHtml } from "./analytics.mjs";
import { brisbaneYmd, isPast } from "./pure.mjs";
import {
  buildSite,
  ensureFeedbackFooter,
  eventRecordFromHtml,
  finishedEventPage,
  includeInSitemap,
  nextSameTitle,
} from "./seo.mjs";

const FINISHED_KEEP_MS = 30 * 24 * 60 * 60 * 1000;

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MANAGED_DIRS = ["events", "category", "suburb", "things-to-do", "this-weekend", "this-week", "garage-sales", "search", "feedback"];
const STATIC_PAGES = ["share.html", "thanks.html", "credits.html"];

export async function generateSite({ root = ROOT, now = new Date() } = {}) {
  const retained = await readRetainedEvents(root);
  const eventsPayload = JSON.parse(await readFile(path.join(root, "data", "events.json"), "utf8"));
  const submissions = await readJson(path.join(root, "data", "submissions.json"), { items: [] });
  const placesPayload = await readJson(path.join(root, "data", "things-to-do.json"), { places: [] });
  const indexHtml = await readFile(path.join(root, "index.html"), "utf8");
  const thingsHtml = await readFile(path.join(root, "things-to-do.html"), "utf8");
  const built = buildSite({
    events: eventsPayload.events || [],
    submissions,
    places: placesPayload.places || [],
    now,
    generatedAt: eventsPayload.generatedAt || now.toISOString(),
    indexHtml,
    thingsHtml,
  });
  const freshIds = new Set();
  for (const rel of built.files.keys()) {
    const match = /^events\/([^/]+)\/index\.html$/.exec(rel);
    if (match) freshIds.add(match[1]);
  }
  const keptUpcoming = [];
  for (const event of retained) {
    if (freshIds.has(event.id)) continue;
    if (!isPast(event, now)) {
      keptUpcoming.push(event);
      continue;
    }
    if (!keepFinished(event, now)) continue;
    built.files.set(`events/${event.id}/index.html`, finishedEventPage(event, nextSameTitle(event, built.all)));
  }
  built.files.set("sitemap.xml", includeInSitemap(
    built.files.get("sitemap.xml"),
    keptUpcoming.map((event) => `/events/${event.id}/`),
    brisbaneYmd(now),
  ));
  const written = [];
  for (const [rel, content] of built.files) {
    const abs = path.join(root, rel);
    await mkdir(path.dirname(abs), { recursive: true });
    const redirect = rel.endsWith(".html") && content.includes('http-equiv="refresh"');
    const body = rel.endsWith(".html") && !redirect ? ensureFeedbackFooter(stampHtml(content)) : content;
    await writeFile(abs, body);
    written.push(rel);
  }
  await writeFile(path.join(root, "index.html"), built.indexHtml);
  await writeFile(path.join(root, "things-to-do.html"), built.thingsHtml);
  await stampStaticPages(root);
  const keep = new Set(written);
  for (const event of keptUpcoming) keep.add(`events/${event.id}/index.html`);
  const removed = await pruneManaged(root, keep);
  return {
    written: written.length + 2,
    removed,
    events: built.calendar.length,
    occurrences: built.occurrences.length,
    places: built.places.length,
  };
}

async function stampStaticPages(root) {
  for (const rel of STATIC_PAGES) {
    const abs = path.join(root, rel);
    let html;
    try {
      html = await readFile(abs, "utf8");
    } catch (error) {
      if (error.code === "ENOENT") continue;
      throw error;
    }
    const next = ensureFeedbackFooter(stampHtml(html));
    if (next !== html) await writeFile(abs, next);
  }
}

function keepFinished(event, now) {
  const start = new Date(event.start);
  if (Number.isNaN(start.getTime())) return false;
  const ended = event.allDay
    ? new Date(start.getTime() + 24 * 60 * 60 * 1000)
    : new Date(event.end || event.start);
  if (Number.isNaN(ended.getTime())) return false;
  const age = now.getTime() - ended.getTime();
  return age >= 0 && age <= FINISHED_KEEP_MS;
}

async function readRetainedEvents(root) {
  const dir = path.join(root, "events");
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
  const events = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    let html;
    try {
      html = await readFile(path.join(dir, entry.name, "index.html"), "utf8");
    } catch (error) {
      if (error.code === "ENOENT") continue;
      throw error;
    }
    const record = eventRecordFromHtml(html, entry.name);
    if (record) events.push(record);
  }
  return events;
}

async function readJson(file, fallback) {
  try {
    return JSON.parse(await readFile(file, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return fallback;
    throw error;
  }
}

export async function pruneManaged(root, keep) {
  let removed = 0;
  for (const dir of MANAGED_DIRS) {
    removed += await pruneDir(path.join(root, dir), dir, keep);
  }
  return removed;
}

async function pruneDir(abs, rel, keep) {
  let entries;
  try {
    entries = await readdir(abs, { withFileTypes: true });
  } catch (error) {
    if (error.code === "ENOENT") return 0;
    throw error;
  }
  let removed = 0;
  for (const entry of entries) {
    const childRel = `${rel}/${entry.name}`;
    const childAbs = path.join(abs, entry.name);
    if (entry.isDirectory()) {
      removed += await pruneDir(childAbs, childRel, keep);
      const left = await readdir(childAbs);
      if (left.length === 0) {
        await rm(childAbs, { recursive: true });
        removed += 1;
      }
    } else if (!keep.has(childRel)) {
      await rm(childAbs);
      removed += 1;
    }
  }
  return removed;
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
  generateSite()
    .then((result) => {
      console.log(`pages: wrote ${result.written} files, removed ${result.removed}, events ${result.events}, places ${result.places}, parkrun rows ${result.occurrences}`);
    })
    .catch((error) => {
      console.error(error);
      process.exitCode = 1;
    });
}
