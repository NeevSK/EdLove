/**
 * Reads an RSS 2.0 or Atom feed into plain items. It never expands entities beyond the five XML
 * ones and never follows a DOCTYPE, so a hostile feed can't blow up memory or read files, and it
 * keeps at most `maxItems`. What it returns is a copy labelled with its source and time, which can
 * always be thrown away and fetched again.
 */
export interface FeedItem {
  readonly id: string;
  readonly title: string;
  readonly link: string | null;
  readonly published: string | null;
}

export interface FeedCopy {
  readonly source: string;
  readonly fetchedAt: string;
  readonly items: readonly FeedItem[];
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function text(fragment: string | undefined): string {
  if (!fragment) return '';
  const cdata = /^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/.exec(fragment);
  const raw = cdata ? (cdata[1] ?? '') : fragment;
  return raw
    .replace(/<[^>]*>/g, '')
    .replace(/&(amp|lt|gt|quot|apos);/g, (_, name: string) => ENTITIES[name] ?? '')
    .replace(/&#(\d{1,6});/g, (_, n: string) => String.fromCodePoint(Math.min(Number(n), 0x10ffff)))
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 500);
}

function tag(block: string, name: string): string | undefined {
  return new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'i').exec(block)?.[1];
}

function safeLink(value: string): string | null {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null;
  } catch {
    return null;
  }
}

export function readFeed(
  xml: string,
  source: string,
  options: { maxItems?: number; now?: Date } = {},
): FeedCopy {
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new Error('Feed refused: a DOCTYPE is not allowed');
  const maxItems = options.maxItems ?? 50;
  const blocks = [...xml.matchAll(/<(item|entry)(?:\s[^>]*)?>([\s\S]*?)<\/\1>/gi)].slice(
    0,
    maxItems,
  );
  const items = blocks.map(([, , block = '']) => {
    const atomHref = /<link[^>]*href="([^"]+)"/i.exec(block)?.[1];
    const link = safeLink(atomHref ?? text(tag(block, 'link')));
    const title = text(tag(block, 'title')) || '(untitled)';
    const id = text(tag(block, 'guid')) || text(tag(block, 'id')) || link || title;
    const published = text(tag(block, 'pubDate')) || text(tag(block, 'updated')) || null;
    return { id, title, link, published };
  });
  return { source, fetchedAt: (options.now ?? new Date()).toISOString(), items };
}
