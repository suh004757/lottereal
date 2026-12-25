import fs from 'node:fs';
import path from 'node:path';

// Keep the authored markup byte-for-byte except for the reversible attributes.
const htmlTokens = /<!--[\s\S]*?-->|<(script|style|textarea|title)\b(?:[^'">]|"[^"]*"|'[^']*')*>[\s\S]*?<\/\1\s*>|<\/?[a-z][\w:-]*(?:[^'">]|"[^"]*"|'[^']*')*>/gi;
const attributes = /\s+([^\s=/>]+)(?:\s*=\s*("[^"]*"|'[^']*'|[^\s>]+))?/g;

function attrs(tag) {
  const nameEnd = tag.search(/[\s/>]/);
  return [...tag.slice(nameEnd).matchAll(attributes)].map((match) => ({
    name: match[1].toLowerCase(),
    offset: nameEnd + match.index + match[0].indexOf(match[1]),
    length: match[1].length,
    value: (match[2] || '').replace(/^("|')([\s\S]*)\1$/, '$2'),
  }));
}

function unescapeUrl(text) {
  return text.replace(/&(?:amp|sol|period|colon|Tab|NewLine);|&#(?:x[0-9a-f]+|[0-9]+);?/gi, (entity) => {
    if (entity[1] === '#') {
      const hex = entity[2].toLowerCase() === 'x';
      const code = parseInt(entity.slice(hex ? 3 : 2), hex ? 16 : 10);
      return code <= 0x10ffff ? String.fromCodePoint(code) : '\ufffd';
    }
    return { '&amp;': '&', '&sol;': '/', '&period;': '.', '&colon;': ':',
      '&tab;': '\t', '&newline;': '\n' }[entity.toLowerCase()];
  });
}

function reportFilename(value, page, siteUrl, baseHref) {
  if (!value) return null;
  try {
    const site = new URL(siteUrl);
    const document = new URL(`/${page.split(path.sep).map(encodeURIComponent).join('/')}`, site);
    const url = new URL(unescapeUrl(value), baseHref ? new URL(unescapeUrl(baseHref), document) : document);
    if (!['http:', 'https:'].includes(url.protocol) || url.host !== site.host) return null;
    return /^\/reports\/([a-z0-9]+(?:-[a-z0-9]+)*\.html)$/.exec(decodeURIComponent(url.pathname))?.[1] || null;
  } catch {
    return null;
  }
}

function resolveReportLinks(html, page, siteUrl) {
  const base = [...html.matchAll(htmlTokens)].find(([tag]) => /^<base[\s>]/i.test(tag));
  const baseHref = base && attrs(base[0]).find(({ name }) => name === 'href')?.value;
  return (value) => reportFilename(value, page, siteUrl, baseHref);
}

export function editReportLinks(html, page, { siteUrl, expected, removed, withdrawn }) {
  const resolve = resolveReportLinks(html, page, siteUrl);
  let stripClosingAnchor = false;
  return html.replace(htmlTokens, (tag) => {
    if (withdrawn && /^<\/a\s*>$/i.test(tag) && stripClosingAnchor) {
      stripClosingAnchor = false;
      return '';
    }
    if (!/^<(?:a|area)[\s>]/i.test(tag)) return tag;
    const properties = attrs(tag);
    const href = properties.find(({ name }) => name === 'href');
    const marker = properties.find(({ name }) => ['data-withdrawn-href', 'data-withdrawn-card-href'].includes(name));
    const replaceNames = (...edits) => edits.sort(([a], [b]) => b.offset - a.offset)
      .reduce((text, [attr, name]) => text.slice(0, attr.offset) + name + text.slice(attr.offset + attr.length), tag);
    if (!href && marker && expected.has(resolve(marker.value))) {
      const savedClass = properties.find(({ name }) => name === 'data-withdrawn-card-class');
      if (marker.name === 'data-withdrawn-card-href' || /^report\.html$/.test(page)) {
        // The older archive format also inserted a hidden directly before its marker.
        const prefix = tag.slice(0, marker.offset);
        if (/(?:^|\s)hidden $/.test(prefix)) {
          const edit = [{ offset: marker.offset - 7, length: marker.length + 7 }, 'href'];
          return savedClass ? replaceNames(edit, [savedClass, 'class']) : replaceNames(edit);
        }
      }
      return replaceNames([marker, 'href']);
    }
    const filename = href && resolve(href.value);
    if (!filename || (filename !== removed && !withdrawn?.has(filename))) return tag;
    if (withdrawn) {
      stripClosingAnchor = /^<a[\s>]/i.test(tag);
      return '';
    }
    const className = properties.find(({ name }) => name === 'class');
    const card = /(?:^|[\s_-])card(?:$|[\s_-])/i.test(className?.value || '')
      && !properties.some(({ name }) => name === 'hidden');
    // Removing the styling class also avoids CSS display rules overriding hidden.
    return card ? replaceNames([href, 'hidden data-withdrawn-card-href'], [className, 'data-withdrawn-card-class'])
      : replaceNames([href, 'data-withdrawn-href']);
  });
}

export function* publicTextFiles(root) {
  for (const entry of fs.readdirSync(root, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (entry.name.startsWith('.')) continue; // Do not inspect private publication staging data.
    const file = path.join(root, entry.name);
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) yield* publicTextFiles(file);
    else if (entry.isFile() && /\.(?:html?|m?js|cjs|xml|json|svg|css|webmanifest)$/i.test(entry.name)) yield file;
  }
}

function literalReport(text, filename) {
  // JS URLs may be resolved by a consumer page rather than the module file.
  return new RegExp(`(?:^|[^a-z0-9_-])reports/${filename.replace('.', '\\.')}($|[^a-z0-9_.-])`, 'i')
    .test(unescapeUrl(text.replaceAll('\\/', '/')));
}

export function remainingReportLinks(root, files, filename, siteUrl) {
  const scripts = [];
  const links = [];
  for (const [file, text] of files) {
    const page = path.relative(root, file);
    if (/\.(?:m?js|cjs)$/i.test(file)) {
      if (literalReport(text, filename)) scripts.push(page);
    } else if (/\.(?:html?|svg)$/i.test(file)) {
      const resolve = resolveReportLinks(text, page, siteUrl);
      for (const [tag] of text.matchAll(htmlTokens)) {
        if (tag.startsWith('<!--')) continue;
        if (/^<script\b/i.test(tag) && literalReport(tag, filename)) scripts.push(page);
        const startTag = tag.match(/^<[a-z][\w:-]*(?:[^'">]|"[^"]*"|'[^']*')*>/i)?.[0];
        if (!startTag) continue;
        for (const { name, value } of attrs(startTag)) {
          if (name.startsWith('on') && literalReport(value, filename)) scripts.push(page);
          if (['href', 'xlink:href', 'src', 'action', 'formaction', 'data', 'poster'].includes(name) && resolve(value) === filename) links.push(page);
          if (name === 'content' && /^<meta\b/i.test(startTag)
              && (resolve(value) === filename || resolve(value.match(/(?:^|;)\s*url\s*=\s*['"]?([^'"]+)/i)?.[1]) === filename)) links.push(page);
        }
      }
    } else if (/\.xml$/i.test(file)) {
      for (const match of text.matchAll(/<(loc|link|guid)\b[^>]*>\s*([^<]+?)\s*<\/\1>/gi)) {
        if (reportFilename(match[2], page, siteUrl) === filename) links.push(page);
      }
      for (const [tag] of text.matchAll(/<(?:atom:)?link\b[^>]*>/gi)) {
        if (attrs(tag).some(({ name, value }) => name === 'href' && reportFilename(value, page, siteUrl) === filename)) links.push(page);
      }
    } else if (literalReport(text, filename)) {
      links.push(page);
    }
  }
  if (scripts.length) throw new Error(`hardcoded report URL; edit separately before takedown: ${[...new Set(scripts)].join(', ')}`);
  if (links.length) throw new Error(`live report links remain: ${[...new Set(links)].join(', ')}`);
}
