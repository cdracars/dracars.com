#!/usr/bin/env node
// Builds the Guides section: content/guides/*.md -> public/guides/**.html, plus public/sitemap.xml.
// Zero dependencies. Run with: node scripts/build-guides.mjs
// The generated HTML is committed so deployment stays a plain static `wrangler deploy`.

import { readFileSync, writeFileSync, readdirSync, mkdirSync, rmSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { FIGURES } from "./figures.mjs";
import { siteHeader, siteFooter } from "./site-chrome.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const CONTENT = join(ROOT, "content", "guides");
const BUILD_LOG_CONTENT = join(ROOT, "content", "build-logs");
const PROJECT_CONTENT = join(ROOT, "content", "projects");
const RESOURCE_CONTENT = join(ROOT, "content", "resources");
const PUBLIC = join(ROOT, "public");
const OUT = join(PUBLIC, "guides");
const RESOURCE_OUT = join(PUBLIC, "resources");
const BUILD_LOG_OUT = join(PUBLIC, "build-logs");
const PROJECT_OUT = join(PUBLIC, "workshop");
const SITE = "https://dracars.com";
const SOCIAL_PREVIEW_VERSION = createHash("sha256")
  .update(readFileSync(join(PUBLIC, "social-preview.png")))
  .digest("hex")
  .slice(0, 12);
const SOCIAL_PREVIEW_PATH = `/social-preview-${SOCIAL_PREVIEW_VERSION}.png`;
writeFileSync(join(PUBLIC, SOCIAL_PREVIEW_PATH.slice(1)), readFileSync(join(PUBLIC, "social-preview.png")));

// A guide that hasn't been updated in this many days is shown as "Aging" (unless marked legacy).
const AGING_AFTER_DAYS = 180;

const CATEGORIES = [
  { slug: "3d-printing", name: "3D Printing", blurb: "FDM printers, slicers, calibration, and getting good prints." },
  { slug: "resin-printing", name: "Resin Printing", blurb: "Setup, washing, curing, and handling resin safely." },
  { slug: "klipper-electronics", name: "Klipper & Electronics", blurb: "Firmware, wiring, and the boards behind the printer." },
  { slug: "projects-builds", name: "Projects & Builds", blurb: "Builds and retrospectives, including what went wrong." },
  { slug: "tools-software", name: "Tools & Software", blurb: "Software workflows and how to use the Dracars tools." },
];

const AFFILIATE_DISCLOSURE =
  "Quick heads-up: some links on this page are affiliate links. If you buy something through one of them, I may get a small kickback at no extra cost to you. I appreciate you using them—it helps support Dracars and lets me keep building the tools, guides, and projects here.";

// ---------- helpers ----------

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const escAttr = (s) => esc(s).replace(/"/g, "&quot;");
const slugify = (s) => s.toLowerCase().replace(/<[^>]+>/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const fail = (msg) => { throw new Error(msg); };

const fmtDate = (iso) =>
  new Date(iso + "T00:00:00Z").toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" });

// ---------- frontmatter ----------
// Supported: `key: value`, `key: [a, b]`, and block lists (`key:` followed by `- item` lines).

function parseValue(v) {
  v = v.trim();
  if (v === "true") return true;
  if (v === "false") return false;
  if (v.startsWith("[") && v.endsWith("]")) return v.slice(1, -1).split(",").map((x) => x.trim()).filter(Boolean);
  return v.replace(/^"(.*)"$/, "$1");
}

function parseFrontmatter(src, file) {
  const m = src.replace(/\r\n/g, "\n").match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  if (!m) fail(`${file}: missing frontmatter`);
  const data = {};
  let listKey = null;
  for (const line of m[1].split("\n")) {
    if (!line.trim() || line.trim().startsWith("#")) continue;
    const item = line.match(/^\s+-\s+(.*)$/);
    if (item && listKey) { data[listKey].push(item[1].trim()); continue; }
    const kv = line.match(/^([A-Za-z]\w*):\s*(.*)$/);
    if (!kv) fail(`${file}: cannot parse frontmatter line "${line}"`);
    if (kv[2] === "") { listKey = kv[1]; data[listKey] = []; } else { listKey = null; data[kv[1]] = parseValue(kv[2]); }
  }
  return { data, body: m[2] };
}

// ---------- markdown (small subset) ----------
// Blocks: ## / ### headings, paragraphs, - and 1. lists, > quotes, ::: containers (tldr, note), and !photo blocks (!photo file | caption | optional alt).
// Inline: `code`, **bold**, *italic*, [text](url) and [text](url "affiliate") for affiliate links.

function inline(text, ctx) {
  const parts = text.split(/(`[^`]+`)/);
  return parts.map((p, i) => {
    if (i % 2) return `<code>${esc(p.slice(1, -1))}</code>`;
    let h = esc(p);
    h = h.replace(/\[([^\]]+)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)/g, (_, label, url, title) => {
      const external = /^https?:\/\//.test(url);
      if (title === "affiliate") {
        ctx.affiliateLinks++;
        return `<a href="${url}" rel="sponsored nofollow noopener" target="_blank">${label}</a>`;
      }
      return `<a href="${url}"${external ? ' rel="noopener" target="_blank"' : ""}>${label}</a>`;
    });
    h = h.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>").replace(/(^|[^*])\*([^*]+)\*/g, "$1<em>$2</em>");
    return h;
  }).join("");
}

function renderBlocks(lines, ctx) {
  const out = [];
  let i = 0;
  const isBlockStart = (l) => /^(#{2,3}\s|[-*]\s|\d+\.\s|>\s?|:::|!figure\s|```)/.test(l);
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }

    const container = line.match(/^:::(\w+)\s*(.*)$/);
    if (container) {
      const inner = [];
      i++;
      while (i < lines.length && lines[i].trim() !== ":::") inner.push(lines[i++]);
      i++;
      const [kind, label] = [container[1], container[2]];
      if (kind === "tldr") ctx.hasTldr = true;
      const heading = label ? `<p class="callout-label">${inline(label, ctx)}</p>` : "";
      const tag = kind === "tldr" ? "section" : "aside";
      out.push(`<${tag} class="callout callout-${kind}"${kind === "tldr" ? ' id="tldr" aria-labelledby="tldr-label"' : ""}>${
        kind === "tldr" ? `<p class="callout-label" id="tldr-label">${inline(label, ctx)}</p>` : heading
      }${renderBlocks(inner, ctx)}</${tag}>`);
      continue;
    }

    const fig = line.match(/^!figure\s+(\S+)\s*$/);
    if (fig) {
      if (!FIGURES[fig[1]]) fail(`unknown figure "${fig[1]}"`);
      out.push(FIGURES[fig[1]]);
      i++; continue;
    }

    if (line.startsWith("```")) {
      const code = [];
      i++;
      while (i < lines.length && !lines[i].startsWith("```")) code.push(lines[i++]);
      i++;
      out.push(`<pre><code>${esc(code.join("\n"))}</code></pre>`);
      continue;
    }

    // !photo file | caption | alt — alt is optional and falls back to the caption.
    const photo = line.match(/^!photo\s+(\S+)(?:\s*\|\s*(.*?))?(?:\s*\|\s*(.*?))?\s*$/);
    if (photo) {
      const [, file, caption = "", altText = ""] = photo;
      if (!/^[a-z0-9][a-z0-9._-]*$/i.test(file)) fail(`invalid photo filename "${file}"`);
      const alt = altText || caption || "Build log photo";
      const photoDirectory = ctx.photoDirectory ?? "resin-grow-tent-setup";
      out.push(`<figure class="photo"><img ${imgAttrs(`/images/build-logs/${photoDirectory}/${file}`)} alt="${escAttr(alt)}" loading="lazy" />${caption ? `<figcaption>${inline(caption, ctx)}</figcaption>` : ""}</figure>`);
      i++; continue;
    }

    const h = line.match(/^(#{2,3})\s+(.*)$/);
    if (h) {
      const level = h[1].length;
      out.push(`<h${level} id="${slugify(h[2])}">${inline(h[2], ctx)}</h${level}>`);
      i++; continue;
    }

    if (/^[-*]\s/.test(line) || /^\d+\.\s/.test(line)) {
      const ordered = /^\d+\./.test(line);
      const items = [];
      while (i < lines.length && (ordered ? /^\d+\.\s/ : /^[-*]\s/).test(lines[i])) {
        items.push(`<li>${inline(lines[i].replace(/^([-*]|\d+\.)\s+/, ""), ctx)}</li>`);
        i++;
      }
      out.push(`<${ordered ? "ol" : "ul"}>${items.join("")}</${ordered ? "ol" : "ul"}>`);
      continue;
    }

    if (/^>\s?/.test(line)) {
      const q = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) q.push(lines[i++].replace(/^>\s?/, ""));
      out.push(`<blockquote>${renderBlocks(q, ctx)}</blockquote>`);
      continue;
    }

    const para = [];
    while (i < lines.length && lines[i].trim() && !isBlockStart(lines[i])) para.push(lines[i++]);
    out.push(`<p>${inline(para.join(" "), ctx)}</p>`);
  }
  return out.join("\n");
}

// ---------- guide loading + validation ----------

const REQUIRED = ["title", "slug", "description", "publishedAt", "updatedAt", "author", "category"];
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const PROJECT_STATES = {
  "in-use": { label: "In use", hint: "Usable and mostly settled for now; it may be revisited later." },
  testing: { label: "Testing", hint: "Built and being checked before settling into regular use." },
  building: { label: "Building", hint: "Active work is still underway." },
};

function loadEntries(contentDir, label) {
  const guides = [];
  for (const file of readdirSync(contentDir).filter((f) => f.endsWith(".md")).sort()) {
    const { data, body } = parseFrontmatter(readFileSync(join(contentDir, file), "utf8"), file);
    for (const k of REQUIRED) if (!data[k]) fail(`${file}: missing "${k}"`);
    if (!ISO.test(data.publishedAt) || !ISO.test(data.updatedAt)) fail(`${file}: dates must be YYYY-MM-DD`);
    if (data.updatedAt < data.publishedAt) fail(`${file}: updatedAt is before publishedAt`);
    if (!/^[a-z0-9-]+$/.test(data.slug)) fail(`${file}: slug must be lowercase letters, numbers, hyphens`);
    if (!CATEGORIES.some((c) => c.slug === data.category)) fail(`${file}: unknown category "${data.category}"`);
    if (data.status && !["current", "aging", "legacy", "coming-soon"].includes(data.status)) fail(`${file}: status must be current|aging|legacy|coming-soon`);
    if (label === "build logs" && !PROJECT_STATES[data.projectState]) fail(`${file}: projectState must be in-use|testing|building`);
    if (!data.testedWith?.length) fail(`${file}: testedWith is required (say what you actually used)`);
    if (data.draft) continue;
    if (/TODO|\(Cody:|\(add link/i.test(body)) fail(`${file}: contains an unfinished placeholder; finish it or set draft: true`);

    const ctx = { affiliateLinks: 0, hasTldr: false, photoDirectory: label === "build logs" ? data.slug : null };
    const html = renderBlocks(body.replace(/\r\n/g, "\n").split("\n"), ctx);
    if (!ctx.hasTldr) fail(`${file}: needs a ":::tldr" block at the top`);
    const declared = data.affiliateLinksPresent === true;
    if (declared !== ctx.affiliateLinks > 0)
      fail(`${file}: affiliateLinksPresent is ${declared} but body has ${ctx.affiliateLinks} affiliate link(s)`);

    guides.push({ ...data, tags: data.tags ?? [], testedWith: data.testedWith, relatedGuides: data.relatedGuides ?? [], relatedTools: data.relatedTools ?? [], affiliateLinksPresent: declared, html, file });
  }
  const slugs = new Set();
  for (const g of guides) {
    if (slugs.has(g.slug)) fail(`duplicate slug ${g.slug}`);
    slugs.add(g.slug);
  }
  for (const g of guides) for (const r of g.relatedGuides) if (!slugs.has(r)) fail(`${g.file}: relatedGuides references unknown slug "${r}"`);
  if (!guides.length) fail(`no published ${label} found`);
  return guides;
}

const loadGuides = () => loadEntries(CONTENT, "guides");
const loadBuildLogs = () => loadEntries(BUILD_LOG_CONTENT, "build logs");

function loadProjects() {
  const projects = [];
  for (const file of readdirSync(PROJECT_CONTENT).filter((f) => f.endsWith(".md")).sort()) {
    const { data, body } = parseFrontmatter(readFileSync(join(PROJECT_CONTENT, file), "utf8"), file);
    for (const key of ["title", "slug", "description", "purpose", "status", "phase", "updatedAt", "nextAction"]) if (!data[key]) fail(`${file}: missing "${key}"`);
    if (!ISO.test(data.updatedAt)) fail(`${file}: updatedAt must be YYYY-MM-DD`);
    if (!/^[a-z0-9-]+$/.test(data.slug)) fail(`${file}: slug must be lowercase letters, numbers, hyphens`);
    if (!["planning", "building", "testing", "working", "troubleshooting", "experimental", "operational", "paused", "blocked", "abandoned", "complete", "converted", "retired"].includes(data.status)) fail(`${file}: invalid project status`);
    if (!data.launchGroup || !["featured", "child", "active", "established", "planned", "past"].includes(data.launchGroup)) fail(`${file}: launchGroup must be featured|child|active|established|planned|past`);
    data.launchOrder = Number(data.launchOrder ?? 100);
    if (!Number.isFinite(data.launchOrder)) fail(`${file}: launchOrder must be a number`);
    if (!data.focus?.length && !data.equipment?.length && !data.workstreams?.length) fail(`${file}: add focus, equipment, or workstreams`);
    data.equipment ??= [];
    data.problems ??= [];
    data.phases ??= [];
    data.relatedLogs ??= [];
    data.relatedGuides ??= [];
    data.relatedProjects ??= [];
    data.focus ??= [];
    data.workstreams ??= [];
    const ctx = { affiliateLinks: 0, hasTldr: false };
    const html = renderBlocks(body.replace(/\r\n/g, "\n").split("\n"), ctx);
    if (/TODO|\(Cody:|\(add link/i.test(body)) fail(`${file}: contains an unfinished placeholder`);
    projects.push({ ...data, html, file });
  }
  const orderValues = projects.map((project) => project.launchOrder);
  if (new Set(orderValues).size !== orderValues.length) fail("Workshop projects must have unique launchOrder values");
  return projects.sort((a, b) => a.launchOrder - b.launchOrder);
}

function freshness(g, today = new Date()) {
  const days = Math.floor((today - new Date(g.updatedAt + "T00:00:00Z")) / 86400000);
  const key = g.status === "coming-soon" ? "coming-soon" : g.status === "legacy" ? "legacy" : days > AGING_AFTER_DAYS ? "aging" : "current";
  const label = { current: "Current", aging: "Aging", legacy: "Legacy", "coming-soon": "Coming Soon" }[key];
  const hint = {
    current: "Recently reviewed and believed to still be accurate.",
    aging: "Not reviewed recently enough to assume everything is still current.",
    legacy: "Kept on purpose for older hardware, software, or workflows.",
    "coming-soon": "Being built from the real project before it is presented as a finished guide.",
  }[key];
  return { key, label, hint, text: g.statusNote ? `${label} — ${g.statusNote}` : label };
}

// ---------- templates ----------

const catName = (slug) => CATEGORIES.find((c) => c.slug === slug).name;

// Serve a same-named WebP beside a PNG/JPEG when one exists. The original stays
// the social-preview image, since crawler WebP support is uneven.
// Read pixel dimensions from PNG, JPEG, or WebP headers so <img> can reserve space.
function imageSize(src) {
  const path = join(PUBLIC, src.replace(/^\//, ""));
  if (!src.startsWith("/") || !existsSync(path)) return null;
  const b = readFileSync(path);
  if (b.toString("ascii", 1, 4) === "PNG") return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
  if (b.toString("ascii", 0, 4) === "RIFF" && b.toString("ascii", 8, 12) === "WEBP") {
    const chunk = b.toString("ascii", 12, 16);
    if (chunk === "VP8X") return { width: 1 + b.readUIntLE(24, 3), height: 1 + b.readUIntLE(27, 3) };
    if (chunk === "VP8L") { const bits = b.readUInt32LE(21); return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 }; }
    if (chunk === "VP8 ") return { width: b.readUInt16LE(26) & 0x3fff, height: b.readUInt16LE(28) & 0x3fff };
    return null;
  }
  if (b[0] === 0xff && b[1] === 0xd8) {
    for (let i = 2; i + 9 < b.length; ) {
      if (b[i] !== 0xff) { i++; continue; }
      const marker = b[i + 1];
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return { width: b.readUInt16BE(i + 7), height: b.readUInt16BE(i + 5) };
      i += 2 + b.readUInt16BE(i + 2);
    }
  }
  return null;
}

// src plus width/height attributes. With thumb: true, prefer a same-named "-thumb.webp"
// (about 800px wide) for card-sized images.
function imgAttrs(src, { thumb = false } = {}) {
  let file = displayImage(src);
  if (thumb) {
    const candidate = file.replace(/\.(?:webp|png|jpe?g)$/i, "-thumb.webp");
    if (existsSync(join(PUBLIC, candidate.slice(1)))) file = candidate;
  }
  const size = imageSize(file);
  return `src="${escAttr(file)}"${size ? ` width="${size.width}" height="${size.height}"` : ""}`;
}

function displayImage(src) {
  if (!src || !/\.(?:png|jpe?g)$/i.test(src)) return src;
  const webp = src.replace(/\.(?:png|jpe?g)$/i, ".webp");
  return existsSync(join(PUBLIC, webp.slice(1))) ? webp : src;
}

function page({ title, description, path, body, jsonld, type = "website", bodyClass = "guides", image, imageAlt, noindex = false }) {
  const url = SITE + path;
  // Social crawlers have uneven format support. Prefer declared PNG/JPEG page art;
  // keep the branded card when a page only has WebP/SVG artwork.
  const socialImage = image && /\.(?:png|jpe?g)$/i.test(image) ? image : SOCIAL_PREVIEW_PATH;
  const isDefaultSocialImage = socialImage === SOCIAL_PREVIEW_PATH;
  const socialImageAlt = isDefaultSocialImage
    ? "Dracars logo beside the workshop TunePrint scene, with the homepage message about software, hardware, and projects."
    : (imageAlt || title);
  const socialImageUrl = SITE + socialImage;
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${esc(title)}</title>
    <meta name="description" content="${escAttr(description)}" />
    ${noindex ? `<meta name="robots" content="noindex" />` : `<link rel="canonical" href="${url}" />`}
    <meta name="theme-color" content="#eee2e7" media="(prefers-color-scheme: light)" />
    <meta name="theme-color" content="#160f18" media="(prefers-color-scheme: dark)" />
    <script src="/theme-init.js"></script>
    <meta property="og:type" content="${type}" />
    <meta property="og:site_name" content="Dracars" />
    <meta property="og:url" content="${url}" />
    <meta property="og:title" content="${escAttr(title)}" />
    <meta property="og:description" content="${escAttr(description)}" />
    <meta property="og:image" content="${socialImageUrl}" />
    ${isDefaultSocialImage ? `<meta property="og:image:width" content="1200" />
    <meta property="og:image:height" content="630" />
    <meta property="og:image:type" content="image/png" />` : ""}
    <meta property="og:image:alt" content="${escAttr(socialImageAlt)}" />
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:title" content="${escAttr(title)}" />
    <meta name="twitter:description" content="${escAttr(description)}" />
    <meta name="twitter:image" content="${socialImageUrl}" />
    <meta name="twitter:image:alt" content="${escAttr(socialImageAlt)}" />
    <link rel="icon" href="/dracars-eye.svg" type="image/svg+xml" />
    <link rel="preload" href="/fonts/atkinson-hyperlegible-400-latin.woff2" as="font" type="font/woff2" crossorigin />
    <link rel="preload" href="/fonts/space-grotesk-latin.woff2" as="font" type="font/woff2" crossorigin />
    <link rel="stylesheet" href="/styles.css" />
    <script src="/theme.js" defer></script>
    <script type="application/ld+json">${JSON.stringify(jsonld)}</script>
  </head>
  <body class="${escAttr(bodyClass)}">
${siteHeader(path)}
    <main id="content">
${body}
    </main>
${siteFooter()}
  </body>
</html>
`.replace(/^[ \t]+$/gm, "");
}

function statusBadge(f, label = f.label) {
  return `<span class="status status-${f.key}" title="${escAttr(f.hint)}">${esc(label)}</span>`;
}

function projectStateBadge(g) {
  const state = PROJECT_STATES[g.projectState];
  return `<span class="status project-state project-state-${g.projectState}" title="${escAttr(state.hint)}">${esc(state.label)}</span>`;
}

const WORKSHOP_STATES = {
  planning: "Planning", building: "Building", testing: "Testing", working: "Working",
  troubleshooting: "Troubleshooting", experimental: "Working / Experimental", operational: "Operational / Evolving",
  paused: "Paused", blocked: "Blocked", abandoned: "Abandoned", complete: "Complete", converted: "Converted into a guide", retired: "Left the shop",
};

function workshopStatus(status) {
  return `<span class="status workshop-status workshop-status-${escAttr(status)}">${esc(WORKSHOP_STATES[status])}</span>`;
}

function projectCard(project, logs = []) {
  const badge = project.statusLabel ? `<span class="status workshop-status workshop-status-${escAttr(project.status)}">${esc(project.statusLabel)}</span>` : workshopStatus(project.status);
  const imageLog = (project.relatedLogs ?? []).map((slug) => logs.find((log) => log.slug === slug)).find((log) => log?.indexImage);
  const imageSrc = project.featuredImage ?? imageLog?.indexImage;
  const imageAlt = project.featuredImage ? project.featuredImageAlt : "";
  const image = imageSrc ? `<div class="workshop-project-visual${project.imageFit === "contain" ? " workshop-project-visual-contained" : ""}"><img class="workshop-project-image${project.imageFit === "contain" ? " workshop-project-image-contain" : ""}" ${imgAttrs(imageSrc, { thumb: true })} alt="${escAttr(imageAlt)}" loading="eager" decoding="async" fetchpriority="high" />${project.imageLabel ? `<span class="workshop-project-image-label">${esc(project.imageLabel)}</span>` : ""}</div>` : "";
  return `<a class="workshop-project-link" href="/workshop/${project.slug}/">
    ${image}
    <span class="workshop-project-copy"><span class="guide-card-meta">${badge}<span>${esc(project.phase)}</span></span><span class="workshop-project-title">${esc(project.title)}</span><span class="guide-card-desc">${esc(project.description)}</span><span class="workshop-open">Open project <span aria-hidden="true">→</span></span></span>
  </a>`;
}

function featuredProjectPanel(project, logs, guides) {
  const badge = project.statusLabel ? `<span class="status workshop-status workshop-status-${escAttr(project.status)}">${esc(project.statusLabel)}</span>` : workshopStatus(project.status);
  const relatedLog = (project.relatedLogs ?? []).map((slug) => logs.find((log) => log.slug === slug)).find(Boolean);
  const relatedGuide = (project.relatedGuides ?? []).map((slug) => guides.find((guide) => guide.slug === slug)).find(Boolean);
  const imageSrc = project.featuredImage ?? relatedLog?.indexImage;
  const imageAlt = project.featuredImage ? project.featuredImageAlt : "";
  const image = imageSrc ? `<div class="featured-project-image"><img ${imgAttrs(imageSrc, { thumb: true })} alt="${escAttr(imageAlt)}" fetchpriority="high" />${project.imageLabel ? `<span class="workshop-project-image-label">${esc(project.imageLabel)}</span>` : ""}</div>` : "";
  const statusNote = project.statusNote ? `<p class="featured-project-note">${esc(project.statusNote)}</p>` : "";
  return `<section class="featured-project" aria-labelledby="featured-project-title">
    <div class="featured-project-copy"><div class="featured-project-heading"><h2 id="featured-project-title"><a href="/workshop/${project.slug}/">${esc(project.title)}</a></h2><p>${esc(project.description)}</p></div>
      <div class="featured-project-details"><div><h3>Current state</h3><p>${badge}</p><p class="featured-project-updated">Page updated ${fmtDate(project.updatedAt)}</p>${statusNote}</div><div><h3>Next action</h3><p>${esc(project.nextAction)}</p></div></div>
      <a class="featured-project-link" href="/workshop/${project.slug}/">View project <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M4 12h15M13 5l7 7-7 7" /></svg></a>
    </div>${image}
  </section>`;
}

function workshopPage(projects, logs, guides) {
  const featured = projects.find((project) => project.launchGroup === "featured");
  const active = projects.filter((project) => project.launchGroup === "active");
  const established = projects.filter((project) => project.launchGroup === "established");
  const planned = projects.filter((project) => project.launchGroup === "planned");
  const past = projects.filter((project) => project.launchGroup === "past");
  const shelvedItems = [
    "Geeetech A10",
    "Ender 3 v2",
    "Sculpfun S9",
    "Geeetech M1 (recorded as functional and shelved)",
    "M3D Pro (legacy / display; recorded as intermittent)",
    "Future SFS sensor work",
    "Future cutter work",
    "Ender 3 parts pool and stalled conversions",
    "Other mod ideas",
  ];
  const recentLogs = [...logs].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 4);
  const featuredLog = featured?.relatedLogs.map((slug) => logs.find((log) => log.slug === slug)).find(Boolean);
  const featuredGuide = featured?.relatedGuides.map((slug) => guides.find((guide) => guide.slug === slug)).find(Boolean);
  const knowledgeSteps = featured ? [
    { heading: "Project page", title: featured.title, href: `/workshop/${featured.slug}/`, note: "The current picture and next action." },
    featuredLog ? { heading: "Build Log", title: featuredLog.title, href: `/build-logs/${featuredLog.slug}/`, note: `Dated updates · ${fmtDate(featuredLog.updatedAt)}` } : null,
    featuredGuide ? { heading: "Guide", title: featuredGuide.title, href: `/guides/${featuredGuide.slug}/`, note: featuredGuide.statusNote || freshness(featuredGuide).text } : null,
  ].filter(Boolean) : [];
  const body = `      <section class="workshop-hero" aria-labelledby="page-title">
        <div class="workshop-intro"><h1 id="page-title">The workshop.</h1><p class="hero-intro">Projects stay here as they change. Build Logs tell what happened; each project page keeps the current picture.</p><p class="workshop-note">Making, modifying, repairing, and understanding useful things.</p></div>
        ${featured ? featuredProjectPanel(featured, logs, guides) : ""}
      </section>
      ${active.length ? `<section class="workshop-section" aria-labelledby="active-projects-heading"><div class="workshop-section-heading"><h2 id="active-projects-heading">Active builds</h2></div><div class="workshop-project-grid">${active.map((project) => projectCard(project, logs)).join("\n")}</div></section>` : ""}
      ${established.length ? `<section class="workshop-section" aria-labelledby="established-projects-heading"><div class="workshop-section-heading"><h2 id="established-projects-heading">Established machines</h2></div><div class="workshop-project-grid">${established.map((project) => projectCard(project, logs)).join("\n")}</div></section>` : ""}
      ${planned.length ? `<section class="workshop-section" aria-labelledby="planned-projects-heading"><div class="workshop-section-heading"><h2 id="planned-projects-heading">Planned</h2><p>Visible as a plan, not presented as an active build.</p></div><div class="workshop-project-grid">${planned.map((project) => projectCard(project, logs)).join("\n")}</div></section>` : ""}
      ${past.length ? `<section class="workshop-section" aria-labelledby="past-projects-heading"><div class="workshop-section-heading"><h2 id="past-projects-heading">Past machines</h2><p>Machines that left the shop, kept here for their configuration and history.</p></div><div class="workshop-project-grid">${past.map((project) => projectCard(project, logs)).join("\n")}</div></section>` : ""}
      ${knowledgeSteps.length || recentLogs.length ? `<div class="workshop-reference-grid">${knowledgeSteps.length ? `<section class="workshop-section workshop-knowledge" aria-labelledby="knowledge-heading"><div class="workshop-section-heading"><h2 id="knowledge-heading">From build to lasting knowledge</h2><a href="/guides/">All guides <span aria-hidden="true">→</span></a></div><ol class="workshop-knowledge-list">${knowledgeSteps.map((step) => `<li><h3>${esc(step.heading)}</h3><a href="${escAttr(step.href)}">${esc(step.title)}</a><p>${esc(step.note)}</p></li>`).join("\n")}</ol></section>` : ""}
      ${recentLogs.length ? `<section class="workshop-section" aria-labelledby="recent-logs-heading"><div class="workshop-section-heading"><h2 id="recent-logs-heading">Recent Build Logs</h2><a href="/build-logs/">All Build Logs <span aria-hidden="true">→</span></a></div><div class="workshop-activity-list">${recentLogs.map((log) => `<a href="/build-logs/${log.slug}/"><time datetime="${log.updatedAt}">${fmtDate(log.updatedAt)}</time><span>${esc(log.title)}</span><span class="activity-arrow" aria-hidden="true">→</span></a>`).join("\n")}</div></section>` : ""}</div>` : ""}
      <section class="workshop-section workshop-shelf" id="on-the-shelf" aria-labelledby="shelved-projects-heading"><details><summary id="shelved-projects-heading">On the shelf <span>${shelvedItems.length} parked topics</span></summary><p>Older machines and ideas kept for reference. These are not active Workshop projects.</p><ul>${shelvedItems.map((item) => `<li>${esc(item)}</li>`).join("")}</ul></details></section>
      `;
  return page({
    title: "Workshop — Dracars",
    description: "Current projects, workshop notes, and practical work by Cody Dracars.",
    path: "/workshop/", body, bodyClass: "workshop",
    jsonld: { "@context": "https://schema.org", "@type": "CollectionPage", name: "Dracars Workshop", url: `${SITE}/workshop/`, hasPart: projects.map((p) => ({ "@type": "CreativeWork", name: p.title, url: `${SITE}/workshop/${p.slug}/`, dateModified: p.updatedAt })) },
  });
}

function projectPage(project, allProjects, logs, guides) {
  const path = `/workshop/${project.slug}/`;
  const relatedLogs = project.relatedLogs.map((slug) => logs.find((log) => log.slug === slug)).filter(Boolean);
  const relatedGuides = (project.relatedGuides ?? []).map((slug) => guides.find((guide) => guide.slug === slug)).filter(Boolean);
  const phases = project.phases.map((phase) => {
    const [label, state] = phase.split("|").map((value) => value.trim());
    const phaseState = state || "up-next";
    return `<li class="project-phase project-phase-${escAttr(phaseState)}"${phaseState === "current" ? ' aria-current="step"' : ""}><span class="phase-marker" aria-hidden="true"></span><span>${esc(label)}</span>${phaseState === "current" ? `<span class="phase-current">Current</span>` : ""}</li>`;
  }).join("\n");
  const parent = project.parentProject ? allProjects.find((item) => item.slug === project.parentProject) : null;
  const stateBadge = project.statusLabel ? `<span class="status workshop-status workshop-status-${escAttr(project.status)}">${esc(project.statusLabel)}</span>` : workshopStatus(project.status);
  const detailSections = [
    project.phases.length ? `<section aria-labelledby="phase-heading"><h2 id="phase-heading">Project phases</h2><ol class="project-phase-list">${phases}</ol></section>` : "",
    project.focus.length ? `<section aria-labelledby="focus-heading"><h2 id="focus-heading">What this project tracks</h2><ul class="project-plain-list">${project.focus.map((item) => `<li>${inline(item, { affiliateLinks: 0 })}</li>`).join("")}</ul></section>` : "",
    project.equipment.length ? `<section aria-labelledby="equipment-heading"><h2 id="equipment-heading">Equipment and setup</h2><ul class="project-plain-list">${project.equipment.map((item) => `<li>${inline(item, { affiliateLinks: 0 })}</li>`).join("")}</ul></section>` : "",
    project.problems.length ? `<section class="project-detail-problems" aria-labelledby="problems-heading"><h2 id="problems-heading">Open problems</h2><ul class="project-plain-list">${project.problems.map((item) => `<li>${inline(item, { affiliateLinks: 0 })}</li>`).join("")}</ul></section>` : "",
  ].filter(Boolean).join("\n");
  const workstreams = project.workstreams.length ? `<section class="workshop-related" aria-labelledby="workstreams-heading"><h2 id="workstreams-heading">Workstreams</h2><div class="workshop-project-list">${project.workstreams.map((item) => {
    const [label, slug, state = "In scope"] = item.split("|").map((value) => value.trim());
    return slug && allProjects.some((p) => p.slug === slug) ? `<a class="workshop-project-link" href="/workshop/${escAttr(slug)}/"><div><h3>${esc(label)}</h3><p class="guide-card-desc">${esc(state)}</p></div><span class="workshop-open">Open project <span aria-hidden="true">→</span></span></a>` : `<div class="workshop-project-link"><div><h3>${esc(label)}</h3><p class="guide-card-desc">${esc(state)}</p></div></div>`;
  }).join("")}</div></section>` : "";
  const childProjects = (project.relatedProjects ?? []).map((slug) => allProjects.find((item) => item.slug === slug)).filter(Boolean);
  const body = `      <article class="workshop-project" aria-labelledby="page-title">
        <p class="crumbs"><a href="/workshop/">Workshop</a> ${parent ? `<span aria-hidden="true">/</span> <a href="/workshop/${parent.slug}/">${esc(parent.title)}</a>` : ""} <span aria-hidden="true">/</span> <span aria-current="page">${esc(project.title)}</span></p>
        <header class="workshop-project-header"><div><h1 id="page-title">${esc(project.title)}</h1><p class="guide-deck">${esc(project.purpose)}</p></div><div class="workshop-project-meta">${stateBadge}<p class="workshop-updated">Page updated <time datetime="${project.updatedAt}">${fmtDate(project.updatedAt)}</time></p>${project.statusNote ? `<p class="workshop-updated">${esc(project.statusNote)}</p>` : ""}</div></header>
        <section class="project-current" aria-labelledby="current-state-heading"><div><h2 id="current-state-heading">Current state</h2><p>${esc(project.description)}</p><p class="project-next"><strong>Next action</strong>${esc(project.nextAction)}</p></div><div class="project-current-phase"><span>Current phase</span><strong>${esc(project.phase)}</strong></div></section>
        ${project.featuredImage ? `<div class="featured-project-image project-featured-image${project.imageFit === "contain" ? " project-featured-image-contain" : ""}"><img ${imgAttrs(project.featuredImage)} alt="${escAttr(project.featuredImageAlt ?? "")}" loading="lazy" decoding="async" /></div>` : ""}
        ${detailSections ? `<div class="project-detail-grid">${detailSections}</div>` : ""}
        ${project.html ? `<section class="project-context" aria-labelledby="project-context-heading"><h2 id="project-context-heading">Project notes</h2><div class="guide-body">${project.html}</div></section>` : ""}
        ${workstreams}
        ${childProjects.length ? `<section class="workshop-related" aria-labelledby="related-projects-heading"><h2 id="related-projects-heading">Related projects</h2><div class="workshop-project-list">${childProjects.map(projectCard).join("")}</div></section>` : ""}
        ${relatedLogs.length ? `<section class="workshop-related" aria-labelledby="project-logs-heading"><div class="workshop-section-heading"><h2 id="project-logs-heading">Build Logs</h2><p>The dated story behind this current picture.</p></div><div class="workshop-activity-list">${relatedLogs.map((log) => `<a href="/build-logs/${log.slug}/"><time datetime="${log.updatedAt}">${fmtDate(log.updatedAt)}</time><span>${esc(log.title)}</span><span class="activity-arrow" aria-hidden="true">→</span></a>`).join("\n")}</div></section>` : ""}
        ${relatedGuides.length ? `<section class="workshop-related" aria-labelledby="project-guides-heading"><h2 id="project-guides-heading">Guides from this project</h2><div class="workshop-guide-list">${relatedGuides.map((guide) => `<a href="/guides/${guide.slug}/"><span>${esc(guide.title)}</span>${statusBadge(freshness(guide))}</a>`).join("\n")}</div></section>` : ""}
      </article>`;
  return page({ title: `${project.title} — Dracars Workshop`, description: project.description, path, body, bodyClass: "workshop", image: project.featuredImage, imageAlt: project.featuredImageAlt, jsonld: { "@context": "https://schema.org", "@type": "CreativeWork", name: project.title, description: project.description, dateModified: project.updatedAt, url: SITE + path, author: { "@type": "Person", name: "Cody Dracars", url: SITE + "/" } } });
}

function guideCard(g) {
  const f = freshness(g);
  return `<a class="guide-card" href="/guides/${g.slug}/">
  <p class="guide-card-meta"><span>${esc(catName(g.category))}</span> ${statusBadge(f)}</p>
  <h3>${esc(g.title)}</h3>
  <p class="guide-card-desc">${esc(g.description)}</p>
  <p class="guide-card-updated">Updated <time datetime="${g.updatedAt}">${fmtDate(g.updatedAt)}</time></p>
</a>`;
}

const CLEARANCE_PRESS = {
  name: "Clearance Press",
  description: "Generate a five-hole 3D-print fit gauge for square, round, or hex pegs.",
  url: "https://tuneprint.dracars.com/clearance-press/",
};

const RESOURCE_TOOLS = [
  { name: "Task Prioritizer", description: "Turn a pile of tasks into an ordered list by choosing between two at a time.", url: "https://task-prioritizer.dracars.com/", image: "/images/build-logs/task-prioritizer/01-app-interface-thumb.webp" },
  { name: "Stitch Shaper", description: "Calculate crochet increases and decreases to shape a row or round evenly.", url: "https://stitch-shaper.dracars.com/" },
  { name: "Local Screen Recorder", description: "Record a screen or window in your browser and save the video directly to your device.", url: "https://screen-recorder.dracars.com/" },
  { name: "TunePrint", description: "A browser-only companion for turning OrcaSlicer calibration results into settings you can save.", url: "https://tuneprint.dracars.com/", pageUrl: "/resources/tuneprint/" },
  CLEARANCE_PRESS,
  { name: "Voron Mod Hub", description: "Browse and filter the community-maintained VoronUsers catalog to find mods for your printer.", url: "https://cdracars.github.io/voron-mod-hub/" },
];

const RESOURCE_CODE = [
  { name: "STL to STEP for FreeCAD", description: "Turn an STL mesh into editable STEP geometry right inside FreeCAD.", url: "https://github.com/cdracars/stl2step-freecad/releases" },
  { name: "STL to STEP for Fusion 360", description: "Convert an STL mesh to a STEP solid from inside Autodesk Fusion 360.", url: "https://github.com/cdracars/stl2step-fusion/releases" },
  { name: "SafeSync", description: "Keep important configuration folders backed up with a small, Git-based helper.", url: "https://github.com/cdracars/SafeSync" },
  { name: "Book Scanner Copy Stand", description: "A maintained build of caj’s 3D-printable book scanner stand. Original design credited on Thingiverse.", url: "https://github.com/cdracars/book-scanner-copy-stand" },
];

function resourceCards(items) {
  return items.map((item) => `<a class="resource-card${item.image ? " resource-card-with-image" : ""}" href="${escAttr(item.pageUrl ?? item.url)}"${item.pageUrl ? "" : ' target="_blank" rel="noreferrer"'}>
  ${item.image ? `<img class="resource-card-image" src="${escAttr(item.image)}" width="800" height="414" alt="" loading="lazy" decoding="async" />` : ""}<span class="resource-card-copy"><span class="resource-card-title">${esc(item.name)}</span><span class="resource-card-description">${esc(item.description)}</span></span>
  <span class="resource-card-arrow" aria-hidden="true">${item.pageUrl ? "→" : "↗"}</span>
</a>`).join("\n");
}

function resourceIndexPage() {
  const body = `      <section class="guides-hero resources-hero" aria-labelledby="page-title">
        <h1 id="page-title">Free resources.</h1>
        <p class="hero-intro">Tools and code projects made to solve practical problems. The Build Logs and Workshop show the work behind them.</p>
      </section>
      <section class="resource-section" aria-labelledby="tools-heading">
        <div class="resource-section-heading"><h2 id="tools-heading">Tools</h2><p>Free browser tools and useful catalogs.</p></div>
        <div class="resource-grid">${resourceCards(RESOURCE_TOOLS)}</div>
      </section>
      <section class="resource-section" aria-labelledby="code-heading">
        <div class="resource-section-heading"><h2 id="code-heading">Code</h2><p>Open repositories and releases. Each project page describes its own scope and terms.</p></div>
        <div class="resource-grid">${resourceCards(RESOURCE_CODE)}</div>
      </section>`;
  return page({
    title: "Free Tools & Code — Dracars Resources",
    description: "Free tools and code projects from Dracars, with practical guides and project notes from the work behind them.",
    path: "/resources/",
    body,
    bodyClass: "resources",
    jsonld: {
      "@context": "https://schema.org",
      "@type": "CollectionPage",
      name: "Dracars Resources",
      url: `${SITE}/resources/`,
      hasPart: [...RESOURCE_TOOLS, ...RESOURCE_CODE].map((item) => ({ "@type": "CreativeWork", name: item.name, url: item.url })),
    },
  });
}

function tuneprintResourcePage() {
  const body = readFileSync(join(RESOURCE_CONTENT, "tuneprint.html"), "utf8").trim();
  return page({
    title: "TunePrint — OrcaSlicer Calibration Companion — Dracars Resources",
    description: "A browser-based companion for turning OrcaSlicer calibration results into settings to save.",
    path: "/resources/tuneprint/",
    body,
    bodyClass: "resource-detail-page",
    jsonld: {
      "@context": "https://schema.org",
      "@type": "SoftwareApplication",
      name: "TunePrint",
      url: "https://tuneprint.dracars.com/",
      applicationCategory: "UtilitiesApplication",
      operatingSystem: "Web browser",
      isAccessibleForFree: true,
      description: "A browser-based companion for turning OrcaSlicer calibration results into settings to save.",
      author: { "@type": "Person", name: "Cody Dracars", url: `${SITE}/` },
    },
  });
}

function articlePage(g, all) {
  const f = freshness(g);
  const sectionPath = "/guides/";
  const articlePath = `${sectionPath}${g.slug}/`;
  const contents = [...g.html.matchAll(/<h2 id="([^"]+)">(.*?)<\/h2>/g)]
    .map(([, id, label]) => `<li><a href="#${id}">${label}</a></li>`).join("");
  const related = g.relatedGuides.map((slug) => all.find((item) => item.slug === slug));
  const tools = g.relatedTools.map((item) => {
    const [name, url] = item.split("|").map((part) => part.trim());
    return `<li><a href="${escAttr(url)}" rel="noopener" target="_blank">${esc(name)}</a></li>`;
  });
  const articleMeta = `<div class="guide-meta">
          <span>By ${esc(g.author)}</span>
          <span>Updated <time datetime="${g.updatedAt}">${fmtDate(g.updatedAt)}</time></span>
          <span>${statusBadge(f)}${g.statusNote ? ` <span class="status-note">${esc(g.statusNote)}</span>` : ""}</span>
        </div>`;
  const articleDetails = `<div class="guide-details">
          ${contents ? `<details class="guide-contents"><summary>On this page</summary><nav aria-label="On this page"><ul>${contents}</ul></nav></details>` : ""}
          <details class="guide-equipment"><summary>Equipment &amp; guide details</summary><p>Published <time datetime="${g.publishedAt}">${fmtDate(g.publishedAt)}</time></p><p>Used for this guide:</p><ul>${g.testedWith.map((item) => `<li>${esc(item)}</li>`).join("")}</ul></details>
        </div>`;
  const body = `      <article class="guide">
        <p class="crumbs"><a href="${sectionPath}">Guides</a> <span aria-hidden="true">/</span> ${esc(catName(g.category))}</p>
        <h1>${esc(g.title)}</h1>
        <p class="guide-deck">${esc(g.description)}</p>
        ${articleMeta}
        ${articleDetails}
${g.affiliateLinksPresent ? `        <p class="disclosure">${esc(AFFILIATE_DISCLOSURE)}</p>\n` : ""}        <div class="guide-body">
${g.html}
        </div>
${tools.length ? `        <section class="guide-related"><h2 id="related-tools">Related Dracars tools</h2><ul>${tools.join("")}</ul></section>\n` : ""}${related.length ? `        <section class="guide-related"><h2 id="related-guides">Related Dracars guides</h2><ul>${related.map((item) => `<li><a href="/guides/${item.slug}/">${esc(item.title)}</a></li>`).join("")}</ul></section>\n` : ""}      </article>`;

  return page({
    title: `${g.title} — Dracars Guides`,
    description: g.description,
    path: articlePath,
    type: "article",
    noindex: g.status === "coming-soon",
    body,
    bodyClass: "guides",
    image: g.heroImage,
    imageAlt: g.heroImageAlt,
    jsonld: {
      "@context": "https://schema.org",
      "@type": "TechArticle",
      headline: g.title,
      description: g.description,
      datePublished: g.publishedAt,
      dateModified: g.updatedAt,
      author: { "@type": "Person", name: g.author, url: SITE + "/" },
      mainEntityOfPage: `${SITE}${articlePath}`,
      keywords: g.tags.join(", "),
      ...(g.heroImage ? { image: SITE + g.heroImage } : {}),
    },
  });
}

function buildLogStory(html) {
  const datedHeading = /<h3 id="(update-(\d{4}-\d{2}-\d{2})-[^"]+)">([\s\S]*?)<\/h3>/g;
  const updates = [...html.matchAll(datedHeading)];
  if (!updates.length) return html;

  let output = "";
  let cursor = 0;
  for (const update of updates) {
    const start = update.index;
    if (start < cursor) continue;
    const headingEnd = start + update[0].length;
    const nextBoundary = /<h2 id="|<h3 id="update-\d{4}-\d{2}-\d{2}-/g;
    nextBoundary.lastIndex = headingEnd;
    const boundary = nextBoundary.exec(html);
    const end = boundary ? boundary.index : html.length;
    const [, id, date] = update;
    const title = update[3].replace(/^Update,\s*\d{4}-\d{2}-\d{2}:\s*/, "");

    output += html.slice(cursor, start);
    output += `<section class="build-log-update" aria-labelledby="${escAttr(id)}">
      <div class="build-log-update-stamp"><time datetime="${date}">${fmtDate(date)}</time><span>Update</span></div>
      <div class="build-log-update-content"><h3 id="${escAttr(id)}">${title}</h3>${html.slice(headingEnd, end)}</div>
    </section>`;
    cursor = end;
  }
  return output + html.slice(cursor);
}

function buildLogPage(g, all) {
  const articlePath = `/build-logs/${g.slug}/`;
  // Tool logs point at the tool (its resource page, or Resources); project logs at their Workshop page.
  const resourcePage = existsSync(join(RESOURCE_CONTENT, `${g.slug}.html`)) ? `/resources/${g.slug}/` : null;
  const isTool = !g.project && g.category === "tools-software";
  const projectHref = g.project ? `/workshop/${g.project}/` : isTool ? resourcePage ?? "/resources/" : "/workshop/";
  const crumbLabel = g.project ? allProjects.find((p) => p.slug === g.project)?.title ?? "Workshop" : isTool ? "Resources" : "Workshop";
  const projectLinkLabel = g.project ? "See the project's current picture" : isTool ? (resourcePage ? "See the tool page" : "Find it in Resources") : "Browse Workshop projects";
  const intro = g.html.match(/<section class="callout callout-tldr"[\s\S]*?<\/section>/)?.[0] ?? "";
  const story = buildLogStory(intro ? g.html.replace(intro, "") : g.html);
  const contents = [...story.matchAll(/<h2 id="([^"]+)">([\s\S]*?)<\/h2>|<h3 id="(update-\d{4}-\d{2}-\d{2}-[^"]+)">([\s\S]*?)<\/h3>/g)]
    .map(([, h2Id, h2Label, updateId, updateLabel]) => `<li><a href="#${escAttr(h2Id ?? updateId)}">${h2Label ?? updateLabel}</a></li>`)
    .join("");
  const related = g.relatedGuides.map((slug) => all.find((item) => item.slug === slug)).filter(Boolean);
  const tools = g.relatedTools.map((item) => {
    const [name, url] = item.split("|").map((part) => part.trim());
    return `<li><a href="${escAttr(url)}" rel="noopener" target="_blank">${esc(name)}</a></li>`;
  });
  const snapshot = `<section class="build-log-snapshot" aria-labelledby="checkpoint-title">
      <div class="build-log-checkpoint">
        <p class="build-log-side-label" id="checkpoint-title">Current checkpoint</p>
        ${projectStateBadge(g)}
        ${g.statusNote ? `<p class="build-log-status-note">${esc(g.statusNote)}</p>` : ""}
        <dl class="build-log-dates"><div><dt>Started</dt><dd><time datetime="${g.publishedAt}">${fmtDate(g.publishedAt)}</time></dd></div><div><dt>Updated</dt><dd><time datetime="${g.updatedAt}">${fmtDate(g.updatedAt)}</time></dd></div></dl>
      </div>
      ${intro ? `<div class="build-log-current">${intro}</div>` : ""}
    </section>`;
  const navigation = contents ? `<details class="build-log-index">
      <summary>Jump to a section</summary>
      <nav aria-label="In this log"><ul>${contents}</ul></nav>
    </details>` : "";
  const body = `      <article class="build-log">
        <header class="build-log-masthead">
          <p class="crumbs"><a href="/build-logs/">Build Logs</a> <span aria-hidden="true">/</span> <a href="${projectHref}">${esc(crumbLabel)}</a></p>
          <p class="build-log-kicker">Project journal <span aria-hidden="true">·</span> ${esc(catName(g.category))}</p>
          <h1>${esc(g.title)}</h1>
        <p class="guide-deck">${esc(g.description)}</p>
        <p class="build-log-project-link">This is the dated story. <a href="${projectHref}">${projectLinkLabel} <span aria-hidden="true">→</span></a></p>
        </header>
        ${snapshot}
        ${g.affiliateLinksPresent ? `        <p class="disclosure">${esc(AFFILIATE_DISCLOSURE)}</p>\n` : ""}
        ${navigation}
        <div class="build-log-layout">
          <div class="build-log-story">
            <div class="build-log-body">${story}</div>
            ${tools.length ? `<section class="guide-related"><h2 id="related-tools">Related Dracars tools</h2><ul>${tools.join("")}</ul></section>\n` : ""}${related.length ? `<section class="guide-related"><h2 id="related-guides">Related Dracars guides</h2><ul>${related.map((item) => `<li><a href="/guides/${item.slug}/">${esc(item.title)}</a></li>`).join("")}</ul></section>\n` : ""}
          </div>
        </div>
      </article>`;

  return page({
    title: `${g.title} — Dracars Build Logs`,
    description: g.description,
    path: articlePath,
    type: "article",
    body,
    bodyClass: "build-logs-site",
    image: g.heroImage ?? g.indexImage,
    imageAlt: g.heroImageAlt,
    jsonld: {
      "@context": "https://schema.org",
      "@type": "BlogPosting",
      headline: g.title,
      description: g.description,
      datePublished: g.publishedAt,
      dateModified: g.updatedAt,
      author: { "@type": "Person", name: g.author, url: SITE + "/" },
      mainEntityOfPage: `${SITE}${articlePath}`,
      keywords: g.tags.join(", "),
      ...(g.heroImage ? { image: SITE + g.heroImage } : {}),
    },
  });
}

const guidePage = (g, all) => articlePage(g, all);

function indexPage(guides) {
  const byUpdated = [...guides].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const featured = guides.find((g) => g.featured) ?? byUpdated[0];
  const ff = freshness(featured);
  const remaining = byUpdated.filter((g) => g.slug !== featured.slug);
  const categories = CATEGORIES.filter((c) => remaining.some((g) => g.category === c.slug));
  const topics = categories.length > 1 ? `<nav class="topic-links" aria-label="Guide topics">${categories.map((c) => `<a href="#topic-${c.slug}">${esc(c.name)}</a>`).join("")}</nav>` : "";
  const groups = categories.map((c) =>
    `<section class="topic-group" id="topic-${c.slug}" aria-labelledby="topic-${c.slug}-h"><h3 id="topic-${c.slug}-h">${esc(c.name)}</h3><div class="guide-grid">${remaining.filter((g) => g.category === c.slug).map(guideCard).join("\n")}</div></section>`).join("\n");

  const body = `      <section class="guides-hero" aria-labelledby="page-title">
        <h1 id="page-title">Guides.</h1>
        <p class="hero-intro">Notes from my workshop. Practical setups, useful workflows, and what I learn along the way.</p>
      </section>

      <section class="featured" aria-labelledby="featured-h">
        <h2 id="featured-h" class="section-label">Featured guide</h2>
        <a class="featured-card" href="/guides/${featured.slug}/">
          <p class="guide-card-meta"><span>${esc(catName(featured.category))}</span> ${statusBadge(ff)}</p>
          <h3>${esc(featured.title)}</h3>
          <p class="guide-card-desc">${esc(featured.description)}</p>
          <div class="featured-card-footer"><span class="guide-card-updated">Updated <time datetime="${featured.updatedAt}">${fmtDate(featured.updatedAt)}</time></span><span class="guide-read">${featured.status === "coming-soon" ? "See what’s planned" : "Read the guide"} <span aria-hidden="true">→</span></span></div>
        </a>
      </section>

${remaining.length ? `
      <section aria-labelledby="all-h" class="all-guides">
        <h2 id="all-h" class="section-label">More guides</h2>
        ${topics}
${groups}
      </section>` : ""}`;

  return page({
    title: "Guides — Dracars",
    description: "Practical 3D printing, resin printing, Klipper, and build guides from someone who actually uses the gear. Answer first, details after.",
    path: "/guides/",
    body,
    // Keep the section out of search until at least one guide is published.
    noindex: !hasPublishedGuide(guides),
    jsonld: {
      "@context": "https://schema.org",
      "@type": "CollectionPage",
      name: "Dracars Guides",
      url: SITE + "/guides/",
      hasPart: guides.map((g) => ({ "@type": "TechArticle", headline: g.title, url: `${SITE}/guides/${g.slug}/`, dateModified: g.updatedAt })),
    },
  });
}

function hasPublishedGuide(guides) {
  return guides.some((g) => g.status !== "coming-soon");
}

function buildLogIndexPage(logs) {
  const byUpdated = [...logs].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const cards = byUpdated.map((g) => {
    return `<a class="guide-card${g.indexImage ? " guide-card-with-image" : ""}" href="/build-logs/${g.slug}/">${g.indexImage ? `
  <img class="guide-card-image" ${imgAttrs(g.indexImage, { thumb: true })} alt="" loading="lazy" />` : ""}
  <div class="guide-card-content">
  <p class="guide-card-meta"><span>${esc(catName(g.category))}</span> ${projectStateBadge(g)}</p>
  <h3>${esc(g.title)}</h3>
  <p class="guide-card-desc">${esc(g.description)}</p>
  <p class="guide-card-updated">Updated <time datetime="${g.updatedAt}">${fmtDate(g.updatedAt)}</time></p>
  </div>
</a>`;
  }).join("\n");
  const body = `      <section class="guides-hero" aria-labelledby="page-title">
        <h1 id="page-title">Build Logs.</h1>
        <p class="hero-intro">The real work behind the guides: experiments, unfinished setups, mistakes, fixes, and what changes after the gear gets used.</p>
      </section>

      <section aria-labelledby="logs-h" class="all-guides">
        <h2 id="logs-h" class="section-label">All Build Logs</h2>
        <div class="guide-grid">${cards}</div>
      </section>`;
  return page({
    title: "Build Logs — Dracars",
    description: "Real workshop build logs from Cody Dracars, including experiments, mistakes, fixes, and the guides that come out of them.",
    path: "/build-logs/",
    body,
    jsonld: { "@context": "https://schema.org", "@type": "CollectionPage", name: "Dracars Build Logs", url: `${SITE}/build-logs/`, hasPart: logs.map((g) => ({ "@type": "BlogPosting", headline: g.title, url: `${SITE}/build-logs/${g.slug}/`, dateModified: g.updatedAt })) },
  });
}

// ---------- build ----------

const guides = loadGuides();
const buildLogs = loadBuildLogs();
const projects = loadProjects();
const allProjects = projects;
const projectSlugs = new Set(allProjects.map((project) => project.slug));
if (projects.filter((project) => project.launchGroup === "featured").length !== 1) fail("exactly one Workshop project must use launchGroup: featured");
for (const project of projects) {
  if (project.parentProject && !projectSlugs.has(project.parentProject)) fail(`${project.file}: parentProject references unknown Workshop slug "${project.parentProject}"`);
  for (const slug of project.relatedProjects) if (!projectSlugs.has(slug)) fail(`${project.file}: relatedProjects references unknown slug "${slug}"`);
  for (const slug of project.relatedLogs) if (!buildLogs.some((log) => log.slug === slug)) fail(`${project.file}: relatedLogs references unknown slug "${slug}"`);
  for (const slug of project.relatedGuides) if (!guides.some((guide) => guide.slug === slug)) fail(`${project.file}: relatedGuides references unknown slug "${slug}"`);
}
for (const log of buildLogs) {
  log.project = projects.find((project) => project.relatedLogs.includes(log.slug))?.slug ?? null;
}

// Keep the homepage's managed chrome blocks in sync with guide templates.
const homePath = join(PUBLIC, "index.html");
let home = readFileSync(homePath, "utf8");
for (const [name, markup] of [["header", siteHeader("/")], ["footer", siteFooter()]]) {
  const start = `    <!-- site-${name}:start -->`;
  const end = `    <!-- site-${name}:end -->`;
  const from = home.indexOf(start);
  const to = home.indexOf(end);
  if (from < 0 || to < from) fail(`homepage missing managed site-${name} markers`);
  home = home.slice(0, from) + start + "\n" + markup + "\n" + home.slice(to);
}
writeFileSync(homePath, home);
const featuredProject = projects.find((project) => project.launchGroup === "featured");
const homeWorkshop = `      <section class="home-workshop" id="workshop-home" aria-labelledby="home-workshop-heading">
        <div class="home-workshop-heading"><p class="home-workshop-label">Currently building</p><h2 id="home-workshop-heading">${esc(featuredProject.title)}</h2><p>${esc(featuredProject.purpose)}</p><a class="home-action-primary" href="/workshop/${featuredProject.slug}/">Open the Resin Workshop <span aria-hidden="true">→</span></a></div>
        <div class="home-workshop-image"><img ${imgAttrs(featuredProject.featuredImage, { thumb: true })} alt="" loading="lazy" decoding="async" /></div>
        <ul class="home-workshop-points"><li><span aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M12 3v3m0 12v3M3 12h3m12 0h3m-2.6-6.4-2.1 2.1M7.7 16.3l-2.1 2.1m12.8 0-2.1-2.1M7.7 7.7 5.6 5.6"/><circle cx="12" cy="12" r="5"/></svg></span><div><strong>Current status</strong><p>${esc(featuredProject.statusLabel ?? WORKSHOP_STATES[featuredProject.status])}</p></div></li><li><span aria-hidden="true"><svg viewBox="0 0 24 24"><path d="m12 3 9 5-9 5-9-5 9-5Zm-9 9 9 5 9-5m-18 5 9 5 9-5"/></svg></span><div><strong>Current phase</strong><p>${esc(featuredProject.phase)}</p></div></li><li><span aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M5 12h14m-6-6 6 6-6 6"/></svg></span><div><strong>Next step</strong><p>${esc(featuredProject.nextAction)}</p></div></li></ul>
      </section>`;
const homeStart = "      <!-- home-workshop:start -->";
const homeEnd = "      <!-- home-workshop:end -->";
const homeFrom = home.indexOf(homeStart);
const homeTo = home.indexOf(homeEnd);
if (homeFrom < 0 || homeTo < homeFrom) fail("homepage missing managed home-workshop markers");
home = home.slice(0, homeFrom) + homeStart + "\n" + homeWorkshop + "\n" + homeEnd + home.slice(homeTo + homeEnd.length);
writeFileSync(homePath, home);

const resourceStart = "      <!-- home-resources:start -->";
const resourceEnd = "      <!-- home-resources:end -->";
const homeResources = `      <section class="tools-section" id="tools" aria-labelledby="tools-heading">
        <div class="section-heading"><div><h2 id="tools-heading">Useful right now</h2><p>Practical tools and projects from the workbench.</p></div><a class="text-link" href="/resources/">View all <span aria-hidden="true">→</span></a></div>
        <div class="resource-grid resource-grid-featured">${resourceCards([RESOURCE_TOOLS[3], CLEARANCE_PRESS, RESOURCE_CODE[0], RESOURCE_CODE[2], RESOURCE_TOOLS[2]])}</div>
      </section>`;
const existingResourceStart = home.indexOf(resourceStart);
const existingResourceEnd = home.indexOf(resourceEnd);
if (existingResourceStart < 0 || existingResourceEnd < existingResourceStart) {
  const oldStart = '      <section class="tools-section" id="tools"';
  const toolsStart = home.indexOf(oldStart);
  const toolsEnd = home.indexOf('      </section>', toolsStart);
  if (toolsStart < 0 || toolsEnd < toolsStart) fail("homepage missing tools section");
  const end = toolsEnd + '      </section>'.length;
  home = home.slice(0, toolsStart) + resourceStart + "\n" + homeResources + "\n" + resourceEnd + home.slice(end);
} else {
  const end = existingResourceEnd + resourceEnd.length;
  home = home.slice(0, existingResourceStart) + resourceStart + "\n" + homeResources + "\n" + resourceEnd + home.slice(end);
}
const movedResourcesStart = home.indexOf(resourceStart);
const movedWorkshopStart = home.indexOf(homeStart);
if (movedResourcesStart < 0 || movedWorkshopStart < 0) fail("homepage section markers missing");
// Keep duplicate social fields aligned with the editable homepage title and
// description, and use the same featured-project image shown in the page body.
const homeTitle = home.match(/<title>([\s\S]*?)<\/title>/)?.[1];
const homeDescription = home.match(/<meta name="description" content="([^"]*)"\s*\/>/)?.[1];
if (!homeTitle || !homeDescription) fail("homepage title or description metadata missing");
const homeFeaturedImage = featuredProject.featuredImage;
const homeImage = /\.(?:png|jpe?g)$/i.test(homeFeaturedImage) ? homeFeaturedImage : SOCIAL_PREVIEW_PATH;
const isHomeUsingSocialPreview = homeImage === SOCIAL_PREVIEW_PATH;
const homeImageAlt = isHomeUsingSocialPreview
  ? "Dracars logo beside the workshop TunePrint scene, with the homepage message about software, hardware, and projects."
  : (featuredProject.featuredImageAlt ?? featuredProject.title);
const homeImageUrl = `${SITE}${homeImage}`;
const replaceMetaContent = (source, pattern, value) => source.replace(pattern, (_match, before, after) => `${before}${value}${after}`);
home = replaceMetaContent(home, /(<meta property="og:title" content=")[^"]*("\s*\/>)/, homeTitle);
home = replaceMetaContent(home, /(<meta name="twitter:title" content=")[^"]*("\s*\/>)/, homeTitle);
home = replaceMetaContent(home, /(<meta property="og:description" content=")[^"]*("\s*\/>)/, homeDescription);
home = replaceMetaContent(home, /(<meta name="twitter:description" content=")[^"]*("\s*\/>)/, homeDescription);
home = home
  .replace(/<meta property="og:image" content="[^"]*"\s*\/>/, `<meta property="og:image" content="${homeImageUrl}" />`)
  .replace(/\s*<meta property="og:image:width" content="[^"]*"\s*\/>/, "")
  .replace(/\s*<meta property="og:image:height" content="[^"]*"\s*\/>/, "")
  .replace(/\s*<meta property="og:image:type" content="[^"]*"\s*\/>/, "")
  .replace(/(<meta property="og:image:alt" content=")[^"]*("\s*\/>)/, `$1${escAttr(homeImageAlt)}$2`)
  .replace(/(<meta name="twitter:image" content=")[^"]*("\s*\/>)/, `$1${homeImageUrl}$2`)
  .replace(/(<meta name="twitter:image:alt" content=")[^"]*("\s*\/>)/, `$1${escAttr(homeImageAlt)}$2`);
writeFileSync(homePath, home);

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
writeFileSync(join(OUT, "index.html"), indexPage(guides));
for (const g of guides) {
  mkdirSync(join(OUT, g.slug), { recursive: true });
  writeFileSync(join(OUT, g.slug, "index.html"), guidePage(g, guides));
}
writeFileSync(join(PUBLIC, "404.html"), page({
  title: "Page not found — Dracars",
  description: "This page doesn't exist on dracars.com.",
  path: "/404",
  noindex: true,
  jsonld: { "@context": "https://schema.org", "@type": "WebPage", name: "Page not found" },
  bodyClass: "not-found-page",
  body: `      <section class="not-found" aria-labelledby="page-title">
        <p class="not-found-eyebrow">Error 404</p>
        <h1 id="page-title">Klipper says no.</h1>
        <p class="hero-intro">That page isn't here. It may have moved, or the link may be mistyped.</p>
        <div class="klipper-console">
          <p class="klipper-console-title"><span>Console</span><span class="klipper-state">Shutdown</span></p>
          <ol class="klipper-console-log">
            <li><time data-console-time></time><span>Send: GET <span data-requested-path>this page</span></span></li>
            <li class="klipper-error"><time data-console-time></time><span>!! Move out of range: <span data-requested-path>this page</span></span></li>
            <li class="klipper-error"><time data-console-time></time><span>!! MCU 'dracars' shutdown: Page not found</span></li>
            <li><time data-console-time></time><span>// Once the underlying issue is corrected, use the "FIRMWARE_RESTART" command to reset the firmware, reload the config, and restart the host software.</span></li>
            <li><time data-console-time></time><span>// Klipper state: Shutdown</span></li>
          </ol>
          <nav class="klipper-macros" aria-label="Ways out">
            <a class="klipper-restart" href="/">FIRMWARE_RESTART <span class="klipper-macro-note">→ home</span></a>
            <a href="/workshop/">WORKSHOP</a>
            <a href="/build-logs/">BUILD_LOGS</a>
            <a href="/resources/">RESOURCES</a>
          </nav>
        </div>
      </section>
    <script src="/not-found.js" defer></script>`,
}));
mkdirSync(RESOURCE_OUT, { recursive: true });
writeFileSync(join(RESOURCE_OUT, "index.html"), resourceIndexPage());
mkdirSync(join(RESOURCE_OUT, "tuneprint"), { recursive: true });
writeFileSync(join(RESOURCE_OUT, "tuneprint", "index.html"), tuneprintResourcePage());
rmSync(BUILD_LOG_OUT, { recursive: true, force: true });
mkdirSync(BUILD_LOG_OUT, { recursive: true });
writeFileSync(join(BUILD_LOG_OUT, "index.html"), buildLogIndexPage(buildLogs));
for (const g of buildLogs) {
  mkdirSync(join(BUILD_LOG_OUT, g.slug), { recursive: true });
  writeFileSync(join(BUILD_LOG_OUT, g.slug, "index.html"), buildLogPage(g, buildLogs));
}
rmSync(PROJECT_OUT, { recursive: true, force: true });
mkdirSync(PROJECT_OUT, { recursive: true });
writeFileSync(join(PROJECT_OUT, "index.html"), workshopPage(allProjects, buildLogs, guides));
for (const project of allProjects) {
  mkdirSync(join(PROJECT_OUT, project.slug), { recursive: true });
  writeFileSync(join(PROJECT_OUT, project.slug, "index.html"), projectPage(project, allProjects, buildLogs, guides));
}

const urls = [
  { loc: `${SITE}/` },
  { loc: `${SITE}/resources/` },
  { loc: `${SITE}/resources/tuneprint/` },
  ...(hasPublishedGuide(guides) ? [{ loc: `${SITE}/guides/`, lastmod: guides.map((g) => g.updatedAt).sort().at(-1) }] : []),
  ...guides.filter((g) => g.status !== "coming-soon").map((g) => ({ loc: `${SITE}/guides/${g.slug}/`, lastmod: g.updatedAt })),
  { loc: `${SITE}/build-logs/`, lastmod: buildLogs.map((g) => g.updatedAt).sort().at(-1) },
  ...buildLogs.map((g) => ({ loc: `${SITE}/build-logs/${g.slug}/`, lastmod: g.updatedAt })),
  { loc: `${SITE}/workshop/`, lastmod: allProjects.map((p) => p.updatedAt).sort().at(-1) },
  ...allProjects.map((p) => ({ loc: `${SITE}/workshop/${p.slug}/`, lastmod: p.updatedAt })),
];
writeFileSync(
  join(PUBLIC, "sitemap.xml"),
  `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls
    .map((u) => `  <url>\n    <loc>${u.loc}</loc>${u.lastmod ? `\n    <lastmod>${u.lastmod}</lastmod>` : ""}\n  </url>`)
    .join("\n")}\n</urlset>\n`,
);

console.log(`Built ${guides.length} guide(s):`);
for (const g of guides) console.log(`  /guides/${g.slug}/  [${freshness(g).label}]${g.affiliateLinksPresent ? " (affiliate)" : ""}`);
console.log(`Built ${buildLogs.length} build log(s):`);
for (const g of buildLogs) console.log(`  /build-logs/${g.slug}/  [${freshness(g).label}]`);
console.log(`Built ${allProjects.length} Workshop project(s):`);
for (const project of allProjects) console.log(`  /workshop/${project.slug}/  [${WORKSHOP_STATES[project.status]}]`);
