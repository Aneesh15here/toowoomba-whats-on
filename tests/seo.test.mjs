import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { generateSite } from "../scripts/pages.mjs";
import {
  CONTACT_EMAIL,
  buildSite,
  extractGraph,
  findNode,
  inferSuburb,
  nextOccurrence,
  offersFor,
  replaceMarker,
  validateEventNode,
  validatePlaceNode,
} from "../scripts/seo.mjs";

const NOW = new Date("2026-10-22T10:06:00Z");
const INDEX = `<!DOCTYPE html>
<html lang="en-AU">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <!-- seo:head -->
  <!-- /seo:head -->
  <link rel="stylesheet" href="/css/styles.css">
</head>
<body>
  <main>
    <!-- seo:browse -->
    <!-- /seo:browse -->
    <p id="status"><!-- seo:status -->Upcoming<!-- /seo:status --></p>
    <div id="listings"><!-- seo:listings -->
    <!-- /seo:listings --></div>
  </main>
</body>
</html>
`;

const PLACES = [
  {
    id: "toowoomba-parkrun",
    name: "Toowoomba parkrun",
    schemaType: "SportsActivityLocation",
    additionalTypes: ["TouristAttraction"],
    description: "A free weekly 5 kilometre walk and run at Queens Park.",
    venue: "Queens Park",
    streetAddress: "Lindsay Street",
    suburb: "East Toowoomba",
    postcode: "4350",
    free: true,
    categories: ["sport", "free"],
    sameAs: "https://www.parkrun.com.au/toowoomba/",
    recurrence: { frequency: "P1W", byDay: "Saturday", startTime: "07:00" },
  },
  {
    id: "picnic-point",
    name: "Picnic Point",
    schemaType: "TouristAttraction",
    description: "A lookout on the range.",
    streetAddress: "162-202 Tourist Road",
    suburb: "Rangeville",
    postcode: "4350",
    free: true,
    latitude: -27.57862,
    longitude: 151.98786,
    image: {
      src: "/assets/picnic.jpg",
      width: 800,
      height: 450,
      alt: "View from Picnic Point across the Lockyer Valley",
    },
  },
];

function sampleEvent(overrides = {}) {
  return {
    id: "abc123",
    kind: "event",
    title: "Saturday market",
    start: "2026-10-24T09:00:00+10:00",
    end: "2026-10-24T13:00:00+10:00",
    allDay: false,
    venue: "Queens Park",
    suburb: "",
    address: "Queens Park, Lindsay Street, East Toowoomba QLD 4350",
    price: "Free",
    ageGroups: ["families"],
    communities: ["multicultural"],
    categories: ["markets", "free"],
    source: "council",
    sourceUrl: "https://www.tr.qld.gov.au/example",
    summary: "Stalls and coffee.",
    ...overrides,
  };
}

function build(events = [sampleEvent()], places = PLACES) {
  return buildSite({
    events,
    submissions: { items: [] },
    places,
    now: NOW,
    generatedAt: "2026-10-22T10:24:20.874Z",
    indexHtml: INDEX,
  });
}

test("offers keep known prices and skip unknown ones", () => {
  assert.equal(offersFor({ price: "Free", title: "Story time" }).price, "0");
  assert.equal(offersFor({ price: "Free–$270", title: "Class" })["@type"], "AggregateOffer");
  assert.equal(offersFor({ price: "Free–$270", title: "Class" }).lowPrice, "0");
  assert.equal(offersFor({ price: "$10–$70", title: "Show" }).highPrice, "70");
  assert.equal(offersFor({ price: "$25", title: "Show" }).price, "25");
  assert.equal(offersFor({ price: "Paid", title: "Show" }), null);
  assert.equal(offersFor({ price: "See listing", title: "Show" }), null);
  assert.equal(offersFor({ price: "Free", title: "Cancelled picnic" }), null);
});

test("suburb inference prefers the longer place name", () => {
  assert.equal(inferSuburb({ suburb: "", venue: "Cecil Plains Library" }), "Cecil Plains");
  assert.equal(inferSuburb({ suburb: "", address: "9 Tame St, South Toowoomba QLD 4350" }), "South Toowoomba");
  assert.equal(inferSuburb({ suburb: "toowoomba city" }), "Toowoomba City");
});

test("next parkrun is this Saturday morning, Brisbane time", () => {
  const next = nextOccurrence({ byDay: "Saturday", startTime: "07:00" }, NOW);
  assert.equal(next.start, "2026-10-24T07:00:00+10:00");
  const later = nextOccurrence({ byDay: "Saturday", startTime: "07:00" }, new Date("2026-10-23T23:30:00Z"));
  assert.equal(later.start, "2026-10-31T07:00:00+10:00");
});

test("landing pages, event schema, feeds, and sitemap", () => {
  const garage = sampleEvent({
    id: "sale1",
    kind: "garage",
    title: "Hill Street garage sale <script>",
    start: "2026-10-25T08:00:00+10:00",
    end: "2026-10-25T12:00:00+10:00",
    venue: "12 Hill Street",
    suburb: "Toowoomba City",
    address: "12 Hill Street, Toowoomba City QLD 4350",
    price: "$0",
    categories: ["garage"],
    summary: "",
    items: "Books and tools",
    source: "garage",
    sourceUrl: "https://example.com/sale",
  });
  const later = sampleEvent({
    id: "later1",
    title: "November talk",
    start: "2026-11-02T18:00:00+10:00",
    categories: ["education"],
    price: "Paid",
    suburb: "Highfields",
    address: "Highfields Library",
  });
  const built = build([sampleEvent(), garage, later]);
  const weekend = built.files.get("this-weekend/index.html");
  const week = built.files.get("this-week/index.html");
  const sales = built.files.get("garage-sales/index.html");
  const things = built.files.get("things-to-do/index.html");
  const parkrun = built.files.get("things-to-do/toowoomba-parkrun/index.html");
  const eventPage = built.files.get("events/abc123/index.html");
  assert.match(weekend, /Toowoomba events this weekend/);
  assert.match(weekend, /Saturday market/);
  assert.match(weekend, /Toowoomba parkrun/);
  assert.match(weekend, /class="topbar"/);
  assert.match(weekend, /id="theme-toggle"/);
  assert.match(weekend, /wot-theme/);
  assert.doesNotMatch(weekend, /site-header/);
  assert.doesNotMatch(weekend, /November talk/);
  assert.doesNotMatch(week, /November talk/);
  assert.match(built.files.get("events/later1/index.html"), /November talk/);
  assert.match(built.files.get("category/education/index.html"), /November talk/);
  assert.match(sales, /Hill Street garage sale/);
  assert.match(sales, /Books and tools/);
  assert.match(sales, /class="garage-cta"/);
  assert.match(sales, /Know of a garage sale\? Add it yourself\. Pop the address, date and time into the Share something form and it&#39;ll show up here\./);
  assert.match(sales, /<a class="btn" href="\/share\.html">Share something<\/a>/);
  assert.doesNotMatch(built.files.get("category/markets/index.html"), /Know of a garage sale/);
  assert.match(things, /Things to do in Toowoomba/);
  assert.match(things, /class="thing-card"/);
  assert.match(things, /rel="canonical" href="https:\/\/whatsontoowoomba\.au\/things-to-do\.html"/);
  assert.match(things, /loading="lazy"/);
  assert.match(things, /alt="View from Picnic Point across the Lockyer Valley"/);
  assert.match(things, /width="800"/);
  assert.match(parkrun, /lang="en-AU"/);
  assert.match(parkrun, /rel="canonical" href="https:\/\/whatsontoowoomba\.au\/things-to-do\/toowoomba-parkrun\/"/);
  assert.match(parkrun, /SportsActivityLocation/);
  assert.doesNotMatch(parkrun, /Aneesh/);
  assert.match(eventPage, /<script type="application\/ld\+json">/);
  assert.match(eventPage, /Breadcrumb/);
  assert.doesNotMatch(eventPage, /<script>alert/);

  const eventGraph = extractGraph(eventPage);
  const eventNode = findNode(eventGraph, "Event");
  assert.deepEqual(validateEventNode(eventNode), []);
  assert.equal(eventNode.offers.price, "0");
  assert.equal(eventNode.location.address.addressLocality, "East Toowoomba");
  assert.equal(eventNode.eventStatus, "https://schema.org/EventScheduled");

  const parkrunGraph = extractGraph(parkrun);
  assert.deepEqual(validatePlaceNode(findNode(parkrunGraph, "TouristAttraction")), []);
  const parkrunEvent = findNode(parkrunGraph, "Event");
  assert.deepEqual(validateEventNode(parkrunEvent), []);
  assert.equal(parkrunEvent.offers.price, "0");
  assert.equal(parkrunEvent.organizer.name, "parkrun");
  assert.equal(findNode(parkrunGraph, "Organization").email, CONTACT_EMAIL);
  assert.equal(findNode(parkrunGraph, "Organization").name, "What's On Toowoomba");

  const homeGraph = extractGraph(built.indexHtml);
  const website = findNode(homeGraph, "WebSite");
  assert.equal(website.potentialAction["@type"], "SearchAction");
  assert.match(website.potentialAction.target.urlTemplate, /\/search\/\?q=\{search_term_string\}/);
  assert.match(built.indexHtml, /google-site-verification/);
  assert.match(built.indexHtml, /msvalidate\.01/);
  assert.match(built.indexHtml, /geo.region" content="AU-QLD"/);

  const sitemap = built.files.get("sitemap.xml");
  assert.match(sitemap, /<loc>https:\/\/whatsontoowoomba\.au\/events\/abc123\/<\/loc><lastmod>2026-10-22<\/lastmod>/);
  assert.match(sitemap, /\/this-weekend\//);
  assert.doesNotMatch(sitemap, /404\.html/);
  assert.match(built.files.get("robots.txt"), /Sitemap: https:\/\/whatsontoowoomba\.au\/sitemap\.xml/);
  assert.match(built.files.get("feed.xml"), /Saturday market/);
  assert.match(built.files.get("atom.xml"), /<feed /);
  const ics = built.files.get("events.ics");
  assert.match(ics, /BEGIN:VEVENT/);
  assert.match(ics, /SUMMARY:Saturday market/);
  assert.match(ics, /Toowoomba parkrun/);
  for (const line of ics.split(/\r\n/)) {
    assert.ok(Buffer.byteLength(line) <= 75, line);
  }
  assert.match(built.files.get("404.html"), /noindex/);
  assert.match(built.files.get("suburb/east-toowoomba/index.html"), /What's on in East Toowoomba/);
  assert.match(built.files.get("category/sport/index.html"), /Toowoomba parkrun/);
  assert.equal(built.files.has("category/garage/index.html"), false);
  const paid = extractGraph(built.files.get("events/later1/index.html"));
  assert.equal(findNode(paid, "Event").offers, undefined);
});

test("external images are not hotlinked", () => {
  const built = build([sampleEvent()], [{
    ...PLACES[1],
    image: { src: "https://example.com/pic.jpg", width: 10, height: 10, alt: "Remote photo" },
  }]);
  assert.doesNotMatch(built.files.get("things-to-do/picnic-point/index.html"), /example\.com\/pic/);
});

test("marker replacement ignores dollar signs", () => {
  const html = replaceMarker("<!-- seo:head -->old<!-- /seo:head -->", "head", "price $10 & <em>");
  assert.match(html, /price \$10 & <em>/);
});

test("generateSite writes pages and drops stale event folders", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "wot-"));
  await mkdir(path.join(root, "data"), { recursive: true });
  await mkdir(path.join(root, "events", "stale"), { recursive: true });
  await writeFile(path.join(root, "events", "stale", "index.html"), "old");
  await writeFile(path.join(root, "index.html"), INDEX);
  await writeFile(path.join(root, "things-to-do.html"), `<!DOCTYPE html><html lang="en-AU"><head><!-- seo:head --><!-- /seo:head --></head><body><div id="thing-groups"><!-- seo:places --><!-- /seo:places --></div></body></html>`);
  await writeFile(path.join(root, "data", "events.json"), JSON.stringify({
    generatedAt: "2026-10-22T10:24:20.874Z",
    events: [sampleEvent()],
  }));
  await writeFile(path.join(root, "data", "submissions.json"), JSON.stringify({ items: [] }));
  await writeFile(path.join(root, "data", "things-to-do.json"), JSON.stringify({ places: PLACES }));
  const result = await generateSite({ root, now: NOW });
  assert.ok(result.written > 5);
  assert.ok(result.removed >= 1);
  const page = await readFile(path.join(root, "events", "abc123", "index.html"), "utf8");
  assert.match(page, /Saturday market/);
  await assert.rejects(readFile(path.join(root, "events", "stale", "index.html"), "utf8"));
  const occurrences = JSON.parse(await readFile(path.join(root, "data", "occurrences.json"), "utf8"));
  assert.equal(occurrences.events[0].title, "Toowoomba parkrun");
  assert.equal(occurrences.events[0].pagePath, "/things-to-do/toowoomba-parkrun/");
});

test("404 page is themed, noindex, and counts the requested path", () => {
  const page = build().files.get("404.html");
  const sitemap = build().files.get("sitemap.xml");
  assert.match(page, /class="topbar"/);
  assert.match(page, /class="nav"/);
  assert.match(page, /aria-label="Sections"/);
  assert.match(page, /href="\/css\/styles\.css"/);
  assert.match(page, /href="\/css\/seo\.css"/);
  assert.match(page, /noindex,follow/);
  assert.match(page, /This weekend/);
  assert.match(page, /href="\/this-weekend\/"/);
  assert.match(page, /href="\/search\/"/);
  assert.match(page, /Toowoomba calendar/);
  assert.doesNotMatch(page, /rel="canonical"/);
  assert.doesNotMatch(page, /property="og:url"/);
  assert.doesNotMatch(page, /404\.html/);
  assert.match(page, /window\.goatcounter = \{ path: function \(\) \{ return location\.pathname \+ location\.search \|\| '\/'; \} \};/);
  assert.ok(page.indexOf("window.goatcounter") < page.indexOf("data-goatcounter"));
  assert.doesNotMatch(sitemap, /404\.html/);
});

test("event pages carry a forecast hook, and far dates wait", () => {
  const geo = sampleEvent({
    id: "geo1",
    title: "Range lookout picnic",
    latitude: -27.55,
    longitude: 151.96,
  });
  const picnic = sampleEvent({
    id: "pic1",
    title: "Picnic Point stroll",
    venue: "Picnic Point",
    suburb: "Rangeville",
    address: "162-202 Tourist Road, Rangeville QLD 4350",
  });
  const far = sampleEvent({
    id: "far1",
    title: "Fleetwood Mac tribute",
    start: "2027-04-17T19:00:00+10:00",
    end: "2027-04-17T22:00:00+10:00",
    venue: "Empire Theatre",
    suburb: "Toowoomba City",
  });
  const built = build([sampleEvent(), geo, picnic, far]);
  const near = built.files.get("events/abc123/index.html");
  assert.match(near, /class="panel weather"/);
  assert.match(near, /data-weather/);
  assert.match(near, /data-lat="-27\.56"/);
  assert.match(near, /data-lng="151\.95"/);
  assert.match(near, /data-date="2026-10-24"/);
  assert.match(near, /src="\/js\/weather\.js"/);
  const placed = built.files.get("events/geo1/index.html");
  assert.match(placed, /data-lat="-27\.55"/);
  assert.match(placed, /data-lng="151\.96"/);
  assert.match(placed, /data-date="2026-10-24"/);
  const atPlace = built.files.get("events/pic1/index.html");
  assert.match(atPlace, /data-lat="-27\.57862"/);
  assert.match(atPlace, /data-lng="151\.98786"/);
  const later = built.files.get("events/far1/index.html");
  assert.match(later, /Forecast available closer to the date/);
  assert.match(later, /class="panel weather"/);
  assert.doesNotMatch(later, /data-weather/);
  assert.doesNotMatch(later, /weather\.js/);
});

test("legacy html paths redirect to the canonical route", () => {
  const built = build();
  const cases = [
    ["this-weekend.html", "https://whatsontoowoomba.au/this-weekend/", "/this-weekend/"],
    ["garage-sales.html", "https://whatsontoowoomba.au/garage-sales/", "/garage-sales/"],
    ["search.html", "https://whatsontoowoomba.au/search/", "/search/"],
    ["this-week.html", "https://whatsontoowoomba.au/this-week/", "/this-week/"],
    ["feedback.html", "https://whatsontoowoomba.au/feedback/", "/feedback/"],
    ["share/index.html", "https://whatsontoowoomba.au/share.html", "/share.html"],
  ];
  for (const [rel, canonical, target] of cases) {
    const html = built.files.get(rel);
    assert.match(html, new RegExp(`rel="canonical" href="${canonical.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"`));
    assert.match(html, new RegExp(`http-equiv="refresh" content="0; url=${target.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"`));
  }
  const sitemap = built.files.get("sitemap.xml");
  assert.doesNotMatch(sitemap, /this-weekend\.html/);
  assert.doesNotMatch(sitemap, /<loc>https:\/\/whatsontoowoomba\.au\/share\/<\/loc>/);
});

const THINGS_HTML = `<!DOCTYPE html><html lang="en-AU"><head><!-- seo:head --><!-- /seo:head --></head><body><div id="thing-groups"><!-- seo:places --><!-- /seo:places --></div></body></html>`;

async function writeFixtureSite(root, events) {
  await mkdir(path.join(root, "data"), { recursive: true });
  await writeFile(path.join(root, "index.html"), INDEX);
  await writeFile(path.join(root, "things-to-do.html"), THINGS_HTML);
  await writeFile(path.join(root, "data", "events.json"), JSON.stringify({
    generatedAt: "2026-12-01T00:00:00.000Z",
    events,
  }));
  await writeFile(path.join(root, "data", "submissions.json"), JSON.stringify({ items: [] }));
  await writeFile(path.join(root, "data", "things-to-do.json"), JSON.stringify({ places: PLACES }));
}

async function plantEventPage(root, id, html) {
  const dir = path.join(root, "events", id);
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, "index.html"), html);
}

test("generateSite keeps a dropped future page and a finished stub", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "wot-keep-"));
  const now = new Date("2026-12-01T01:00:00Z");
  const finished = sampleEvent({
    id: "bec9ce9a00056238",
    title: "DownsSteam Christmas Lights Train Trip",
    start: "2026-11-28T19:00:00+10:00",
    end: "2026-11-28T21:00:00+10:00",
    venue: "Toowoomba railway station",
    suburb: "Toowoomba City",
    address: "Railway St, Toowoomba City QLD 4350",
  });
  const next = sampleEvent({
    id: "09ea5530000560ec",
    title: "DownsSteam Christmas Lights Train Trip",
    start: "2026-12-12T19:00:00+10:00",
    end: "2026-12-12T21:00:00+10:00",
    venue: "Toowoomba railway station",
    suburb: "Toowoomba City",
  });
  const dropped = sampleEvent({
    id: "f08a90cd0007a63b",
    title: "Fleetwood Mac tribute",
    start: "2027-04-17T19:00:00+10:00",
    end: "2027-04-17T22:00:00+10:00",
    venue: "Empire Theatre",
    suburb: "Toowoomba City",
  });
  const ancient = sampleEvent({
    id: "ancient1",
    title: "Spring fair",
    start: "2026-09-01T10:00:00+10:00",
    end: "2026-09-01T12:00:00+10:00",
    venue: "Queens Park",
    suburb: "East Toowoomba",
  });
  const prior = buildSite({
    events: [finished, dropped],
    submissions: { items: [] },
    places: PLACES,
    now: new Date("2026-11-01T00:00:00Z"),
    generatedAt: "2026-11-01T00:00:00.000Z",
    indexHtml: INDEX,
  });
  const oldAncient = buildSite({
    events: [ancient],
    submissions: { items: [] },
    places: PLACES,
    now: new Date("2026-08-15T00:00:00Z"),
    generatedAt: "2026-08-15T00:00:00.000Z",
    indexHtml: INDEX,
  });
  await writeFixtureSite(root, [next]);
  await plantEventPage(root, finished.id, prior.files.get(`events/${finished.id}/index.html`));
  await plantEventPage(root, dropped.id, prior.files.get(`events/${dropped.id}/index.html`));
  await plantEventPage(root, ancient.id, oldAncient.files.get(`events/${ancient.id}/index.html`));
  await mkdir(path.join(root, "events", "stale"), { recursive: true });
  await writeFile(path.join(root, "events", "stale", "index.html"), "old");

  await generateSite({ root, now });
  const finishedPage = await readFile(path.join(root, "events", finished.id, "index.html"), "utf8");
  assert.match(finishedPage, /This event has finished/);
  assert.match(finishedPage, /class="topbar"/);
  assert.match(finishedPage, /class="nav"/);
  assert.match(finishedPage, /href="\/css\/styles\.css"/);
  assert.match(finishedPage, /Toowoomba railway station/);
  assert.match(finishedPage, /28 Nov 2026/);
  assert.match(finishedPage, /href="\/this-weekend\/"/);
  assert.match(finishedPage, /href="\/search\/"/);
  assert.match(finishedPage, /Toowoomba calendar/);
  assert.match(finishedPage, /href="\/events\/09ea5530000560ec\/"/);
  assert.match(finishedPage, /12 Dec 2026/);
  assert.match(finishedPage, /noindex,follow/);
  assert.doesNotMatch(finishedPage, /data-weather/);
  assert.doesNotMatch(finishedPage, /class="weather"/);
  assert.doesNotMatch(finishedPage, /weather\.js/);

  const kept = await readFile(path.join(root, "events", dropped.id, "index.html"), "utf8");
  assert.equal(kept, prior.files.get(`events/${dropped.id}/index.html`));
  assert.doesNotMatch(kept, /This event has finished/);
  await assert.rejects(readFile(path.join(root, "events", ancient.id, "index.html"), "utf8"));
  await assert.rejects(readFile(path.join(root, "events", "stale", "index.html"), "utf8"));

  const sitemap = await readFile(path.join(root, "sitemap.xml"), "utf8");
  assert.match(sitemap, /\/events\/f08a90cd0007a63b\//);
  assert.match(sitemap, /\/events\/09ea5530000560ec\//);
  assert.doesNotMatch(sitemap, /\/events\/bec9ce9a00056238\//);
  assert.doesNotMatch(sitemap, /404\.html/);

  await generateSite({ root, now });
  assert.equal(await readFile(path.join(root, "events", finished.id, "index.html"), "utf8"), finishedPage);
  assert.equal(await readFile(path.join(root, "events", dropped.id, "index.html"), "utf8"), kept);
  const sitemapAgain = await readFile(path.join(root, "sitemap.xml"), "utf8");
  assert.match(sitemapAgain, /\/events\/f08a90cd0007a63b\//);
  assert.doesNotMatch(sitemapAgain, /\/events\/bec9ce9a00056238\//);
});

test("committed listings all receive a valid event page", async () => {
  const payload = JSON.parse(await readFile(new URL("../data/events.json", import.meta.url), "utf8"));
  const places = JSON.parse(await readFile(new URL("../data/things-to-do.json", import.meta.url), "utf8"));
  const built = buildSite({
    events: payload.events,
    submissions: { items: [] },
    places: places.places,
    now: NOW,
    generatedAt: payload.generatedAt,
    indexHtml: INDEX,
  });
  for (const event of payload.events) {
    const html = built.files.get(`events/${event.id}/index.html`);
    assert.ok(html, event.id);
    const node = findNode(extractGraph(html), "Event");
    assert.deepEqual(validateEventNode(node), [], `${event.title}: ${validateEventNode(node).join(",")}`);
    assert.equal(node.name, event.title);
  }
  const titles = [...built.files.entries()]
    .filter(([rel]) => rel.endsWith(".html"))
    .map(([, html]) => html.match(/<title>(.*?)<\/title>/)?.[1])
    .filter(Boolean);
  const seen = new Set();
  for (const title of titles) {
    assert.equal(seen.has(title), false, title);
    seen.add(title);
  }
  for (const place of places.places) {
    const html = built.files.get(`things-to-do/${place.id}/index.html`);
    const types = ["TouristAttraction", "Place", "SportsActivityLocation", "Museum"];
    const graph = extractGraph(html);
    const node = graph["@graph"].find((entry) => {
      const entryTypes = Array.isArray(entry["@type"]) ? entry["@type"] : [entry["@type"]];
      return entryTypes.some((type) => types.includes(type) && entry["@id"]?.includes("#place"));
    });
    assert.deepEqual(validatePlaceNode(node), [], place.id);
  }
});
