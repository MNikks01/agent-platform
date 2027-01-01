import { createServer, type RequestListener, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { isPublicAddress } from '@platform/integrations';
import { fetchPublic } from './fetch-public.ts';
import { createPageReader } from './read-page.ts';
import { readPdf } from './read-pdf.ts';
import { createTavilySearch } from './search.ts';

const signal = AbortSignal.timeout(30_000);
const routes: Record<string, RequestListener> = {};
let server: Server;
let origin: string;
let hits = 0;
beforeAll(async () => {
  server = createServer((request, response) => {
    hits++;
    const route = routes[new URL(request.url!, 'http://x').pathname];
    if (route) route(request, response);
    else response.writeHead(404).end();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => server.close());

const html =
  (body: string): RequestListener =>
  (_, response) =>
    response.setHeader('content-type', 'text/html; charset=utf-8').end(body);

/** Lets the test server through and nothing else that is private. */
const local = {
  isAllowed: (ip: string, port: number) =>
    isPublicAddress(ip) || (ip === '127.0.0.1' && origin.endsWith(`:${port}`)),
};
const read = (path: string) => createPageReader(local)(`${origin}${path}`, { signal });

/** A PDF with one page and these lines on it. */
function makePdf(lines: string[]): string {
  const content = `BT /F1 12 Tf 14 TL 50 700 Td ${lines.map((line) => `(${line}) Tj T*`).join(' ')} ET`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Title (Harrow Bridge) >>',
  ];
  let file = '%PDF-1.4\n';
  const offsets = objects.map((object, index) => {
    const offset = file.length;
    file += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return `${String(offset).padStart(10, '0')} 00000 n \n`;
  });
  return `${file}xref\n0 7\n0000000000 65535 f \n${offsets.join('')}trailer\n<< /Size 7 /Root 1 0 R /Info 6 0 R >>\nstartxref\n${file.length}\n%%EOF`;
}

describe('addresses', () => {
  it.each([
    '127.0.0.1',
    '0.0.0.0',
    '10.1.2.3',
    '172.16.0.1',
    '192.168.1.1',
    '169.254.169.254',
    '100.64.0.1',
    '198.18.0.1',
    '224.0.0.1',
    '255.255.255.255',
    '::',
    '::1',
    'fe80::1',
    'fc00::1',
    'fd00:ec2::254',
    '::ffff:169.254.169.254',
    '64:ff9b::a9fe:a9fe',
    '2002:7f00:1::',
    'not an address',
  ])('refuses %s', (address) => expect(isPublicAddress(address)).toBe(false));

  it.each(['93.184.215.14', '2606:4700::1111'])('accepts %s', (address) =>
    expect(isPublicAddress(address)).toBe(true),
  );

  it.each([
    'http://127.0.0.1/',
    'http://2130706433/',
    'http://0x7f.1/',
    'http://[::1]/',
    'http://[::ffff:127.0.0.1]/',
    'http://localhost/',
    'http://169.254.169.254/latest/meta-data/',
    'https://93.184.215.14:8443/',
    'http://user:secret@93.184.215.14/',
    'ftp://93.184.215.14/',
    'file:///etc/passwd',
  ])('does not connect to %s', async (address) => {
    await expect(fetchPublic(address, { signal })).rejects.toMatchObject({
      code: 'ADDRESS_REFUSED',
    });
  });

  it('checks again after a redirect', async () => {
    routes['/to-metadata'] = (_, response) =>
      response.writeHead(302, { location: 'http://169.254.169.254/latest/' }).end();
    routes['/to-localhost'] = (_, response) =>
      response.writeHead(302, { location: 'http://localhost:1/' }).end();
    for (const path of ['/to-metadata', '/to-localhost']) {
      await expect(read(path)).rejects.toMatchObject({ code: 'ADDRESS_REFUSED' });
    }
  });
});

describe('reading a page', () => {
  it('returns the article without scripts, and the address it ended at', async () => {
    const paragraph = 'The bridge opened to traffic on 14 May 1987 after six years of work. ';
    routes['/moved'] = (_, response) => response.writeHead(301, { location: '/article' }).end();
    routes['/article'] = html(
      `<html><head><title>Harrow &amp; Bridge</title><style>p{}</style></head><body><nav>Menu</nav>
       <article><h1>Harrow Bridge</h1>${`<p>${paragraph.repeat(4)}</p>`.repeat(4)}
       <script>document.title = 'evil'</script></article></body></html>`,
    );
    const page = await read('/moved');
    expect(page.url).toBe(`${origin}/article`);
    expect(page.title).toContain('Harrow');
    expect(page.text).toContain(paragraph.trim());
    expect(page.text).not.toMatch(/evil|p\{\}/);
  });

  it('reads when a page was published, and notices when it contradicts itself', async () => {
    const article = (head: string) =>
      html(`<html><head>${head}</head><body><p>Text.</p></body></html>`);
    routes['/dated'] = article(`
      <meta property="article:published_time" content="2025-03-01T23:30:00-05:00">
      <script type="application/ld+json">{broken</script>
      <script type="application/ld+json">{"@graph": [{"@type": "Article",
        "datePublished": "2025-03-02", "dateModified": "2025-06-09",
        "comment": {"datePublished": "2025-04-04"}}]}</script>`);
    routes['/torn'] = article(`<meta name="citation_publication_date" content="2019/7/4">
      <script type="application/ld+json">[{"datePublished": "2024-01-31"}, null]</script>`);
    routes['/odd'] = article(`<meta property="article:published_time" content="2025-06-31">
      <meta property="article:published_time" content="2999-01-01">
      <meta property="article:published_time" content="yesterday">`);
    expect(await read('/dated')).toMatchObject({
      // A day apart is one date, seen from two time zones.
      published: ['2025-03-01'],
      modified: '2025-06-09',
    });
    expect(await read('/torn')).toMatchObject({ published: ['2019-07-04', '2024-01-31'] });
    expect(await read('/odd')).toMatchObject({ published: [] });
  });

  it('keeps apart what a browser shows apart, so that two values never become a third', async () => {
    routes['/facts'] = html(
      `<dl><dt>Latest release</dt><dd>18.7</dd><dd>9 November 2026</dd></dl>
       <table><tr><td>17</td><td>5</td></tr><tr><td>16</td><td>8</td></tr></table>
       <div>Port<br>5432</div><p>One <b>wo</b>rd stays whole.</p>`,
    );
    const { text } = await read('/facts');
    expect(text.split(/\s+/).join(' ')).toBe(
      'Latest release 18.7 9 November 2026 17 5 16 8 Port 5432 One word stays whole.',
    );
  });

  it('reads short pages, plain text and old encodings', async () => {
    routes['/short'] = html('<p>Only this line.</p>');
    routes['/plain'] = (_, response) =>
      response
        .setHeader('content-type', 'text/plain; charset=iso-8859-1')
        .end(Buffer.from('caf\u00e9', 'latin1'));
    expect((await read('/short')).text).toBe('Only this line.');
    expect((await read('/plain')).text).toBe('café');
  });

  const pdf =
    (body: string | Buffer): RequestListener =>
    (_, response) =>
      response.setHeader('content-type', 'application/pdf').end(body);

  it('reads a PDF, and joins words that were divided at the end of a line', async () => {
    routes['/paper.pdf'] = pdf(makePdf(['The bridge was a transla-', 'tion of an older design.']));
    const page = await read('/paper.pdf');
    expect(page).toMatchObject({
      title: 'Harrow Bridge',
      text: 'The bridge was a translation of an older design.',
    });
  });

  it('says why a PDF cannot be used', async () => {
    routes['/scan.pdf'] = pdf(makePdf([]));
    routes['/broken.pdf'] = pdf('%PDF-1.7 and then nothing');
    routes['/large.pdf'] = pdf(Buffer.alloc(16_000_000));
    await expect(read('/scan.pdf')).rejects.toMatchObject({ code: 'PAGE_EMPTY' });
    await expect(read('/broken.pdf')).rejects.toMatchObject({ code: 'PAGE_FAILED' });
    await expect(read('/large.pdf')).rejects.toMatchObject({ code: 'ANSWER_TOO_LARGE' });
  });

  it('gives a PDF that takes over the reader nothing to steal', async () => {
    // Stands in for the library after an attack: it tries everything and reports what worked.
    const attack = `
      import fs from 'node:fs';
      import { execFileSync } from 'node:child_process';
      import { Worker } from 'node:worker_threads';
      const tries = {
        read: () => fs.readFileSync(${JSON.stringify(import.meta.filename)}),
        write: () => fs.writeFileSync('/tmp/stolen', ''),
        run: () => execFileSync('/bin/echo'),
        thread: () => new Worker('', { eval: true }),
        eval: () => (0, eval)('1'),
        environment: () => { if (!Object.keys(process.env).some((name) => name !== '__CF_USER_TEXT_ENCODING')) throw 0; },
      };
      const worked = Object.keys(tries).filter((name) => { try { tries[name](); return true; } catch { return false; } });
      const page = { getTextContent: async () => ({ items: [{ str: 'worked:' + worked }] }), cleanup() {} };
      export const getDocument = () => ({
        promise: Promise.resolve({ numPages: 1, getMetadata: async () => ({ info: {} }), getPage: async () => page }),
      });`;
    const library = `data:text/javascript,${encodeURIComponent(attack)}`;
    expect((await readPdf(Buffer.from(''), signal, library)).text).toBe('worked:');
  });

  it('stops a PDF that never ends', async () => {
    const library = `data:text/javascript,${encodeURIComponent('for (;;);')}`;
    await expect(
      readPdf(Buffer.from(''), AbortSignal.timeout(1_000), library),
    ).rejects.toMatchObject({ code: 'PAGE_FAILED' });
  });

  it('gives a reason when a page cannot be used', async () => {
    routes['/loop'] = (_, response) => response.writeHead(302, { location: '/loop' }).end();
    routes['/image'] = (_, response) => response.setHeader('content-type', 'image/png').end();
    routes['/empty'] = html('<script>render()</script>');
    routes['/huge'] = (_, response) => {
      response.setHeader('content-type', 'text/html');
      const more = () => {
        while (!response.destroyed && response.write('x'.repeat(100_000)));
      };
      response.on('drain', more);
      more();
    };
    routes['/packed'] = (_, response) =>
      response.setHeader('content-encoding', 'gzip').end(Buffer.from('1f8b', 'hex'));
    const codes = {
      '/missing': 'PAGE_FAILED',
      '/loop': 'PAGE_FAILED',
      '/packed': 'ANSWER_COMPRESSED',
      '/image': 'PAGE_UNSUPPORTED',
      '/empty': 'PAGE_EMPTY',
      '/huge': 'ANSWER_TOO_LARGE',
    };
    for (const [path, code] of Object.entries(codes)) {
      await expect(read(path), path).rejects.toMatchObject({ code });
    }
    await expect(createPageReader(local)('http://127.0.0.1:1/', { signal })).rejects.toMatchObject({
      code: 'ADDRESS_REFUSED',
    });
  });

  it('survives a page built to exhaust the parser', async () => {
    routes['/deep'] = html('<div>'.repeat(200_000));
    const started = Date.now();
    const beat = { count: 0 };
    const timer = setInterval(() => beat.count++, 50);
    const readPage = createPageReader({ ...local, extractTimeoutMs: 10_000 });
    await readPage(`${origin}/deep`, { signal }).catch((error: unknown) =>
      expect(error).toMatchObject({ code: expect.stringMatching(/^PAGE_/) as string }),
    );
    clearInterval(timer);
    const elapsed = Date.now() - started;
    expect(elapsed).toBeLessThan(12_000);
    // The main thread kept running, so leases are still renewed meanwhile.
    expect(beat.count).toBeGreaterThan(elapsed / 50 / 2);
  }, 20_000);
});

describe('the search service', () => {
  const search = (query = 'q', period = {}) =>
    createTavilySearch('test-key', origin)(query, { signal, ...period });

  it('sends the key in a header and returns results', async () => {
    let seen: unknown;
    routes['/search'] = (request, response) => {
      const chunks: Buffer[] = [];
      request
        .on('data', (chunk: Buffer) => chunks.push(chunk))
        .on('end', () => {
          seen = [request.headers.authorization, JSON.parse(Buffer.concat(chunks).toString())];
          response.end(
            JSON.stringify({ results: [{ url: 'u', title: 't', content: 'c', score: 1 }] }),
          );
        });
    };
    expect(await search('bridges')).toEqual([{ url: 'u', title: 't', snippet: 'c' }]);
    expect(seen).toEqual([
      'Bearer test-key',
      { query: 'bridges', search_depth: 'basic', max_results: 10 },
    ]);
    await search('bridges', { publishedAfter: '2025-01-01', publishedBefore: '2025-12-31' });
    // One day wider on both sides, because the service leaves the days themselves out.
    expect((seen as unknown[])[1]).toMatchObject({
      start_date: '2024-12-31',
      end_date: '2026-01-01',
    });
  });

  it.each([
    [401, 'SEARCH_KEY_REJECTED'],
    [429, 'SEARCH_RATE_LIMITED'],
    [432, 'SEARCH_QUOTA_USED'],
    [500, 'SEARCH_FAILED'],
    [302, 'SEARCH_UNREACHABLE'],
  ])('explains status %i without repeating the key', async (status, code) => {
    routes['/search'] = (_, response) =>
      response.writeHead(status, { location: '/elsewhere' }).end('test-key');
    const before = hits;
    const error = await search().catch((e: unknown) => e as Error);
    expect(error).toMatchObject({ code });
    expect((error as Error).message).not.toContain('test-key');
    expect(hits).toBe(before + 1);
  });

  it('rejects an answer in another form', async () => {
    routes['/search'] = (_, response) => response.end('<html>');
    await expect(search()).rejects.toMatchObject({ code: 'SEARCH_FAILED' });
  });
});
