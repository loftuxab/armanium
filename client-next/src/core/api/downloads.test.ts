import { afterEach, describe, expect, it, vi } from 'vitest';
import { storeSession } from './client';
import { downloadPath, fetchFile, fileNameOf, versionDownloadPath } from './downloads';

describe('download paths', () => {
  it('ask for an attachment and carry no session ticket', () => {
    expect(downloadPath('a b')).toBe('/repository/api/-default-/public/alfresco/versions/1/nodes/a%20b/content?attachment=true');
    expect(versionDownloadPath('n', '1.2')).toBe('/repository/api/-default-/public/alfresco/versions/1/nodes/n/versions/1.2/content?attachment=true');
    for (const path of [downloadPath('n'), versionDownloadPath('n', '1.0')]) expect(path).not.toMatch(/ticket/i);
  });
});

describe('fileNameOf', () => {
  it('takes filename* (UTF-8) before filename', () => {
    expect(fileNameOf(`attachment; filename="Arbetskopia.docx"; filename*=UTF-8''%C3%85rsrapport%202026.docx`, 'x')).toBe('Årsrapport 2026.docx');
  });
  it('reads a quoted or a bare filename', () => {
    expect(fileNameOf('attachment; filename="report \\"final\\".pdf"', 'x')).toBe('report "final".pdf');
    expect(fileNameOf('attachment; filename=archive.zip', 'x')).toBe('archive.zip');
  });
  it('keeps only the last path segment and drops control characters', () => {
    expect(fileNameOf('attachment; filename="../../etc/passwd"', 'x')).toBe('passwd');
    expect(fileNameOf(`attachment; filename*=UTF-8''..%5C..%5Cevil%0A.exe`, 'x')).toBe('evil.exe');
  });
  it('falls back when there is no usable name', () => {
    expect(fileNameOf(null, 'photo.png')).toBe('photo.png');
    expect(fileNameOf('attachment', 'photo.png')).toBe('photo.png');
    expect(fileNameOf(`attachment; filename*=UTF-8''%E0%A4%A`, 'photo.png')).toBe('photo.png');
    expect(fileNameOf('attachment; filename="/"', 'photo.png')).toBe('photo.png');
  });
});

describe('fetchFile', () => {
  afterEach(() => vi.unstubAllGlobals());

  const session = () => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k) });
    storeSession('TICKET_1', 'alice');
  };

  it('reads with the ticket in the Authorization header and reports progress against the length', async () => {
    session();
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(new Uint8Array(3));
        c.enqueue(new Uint8Array(5));
        c.close();
      },
    });
    const fetch = vi.fn(async () => new Response(body, {
      headers: { 'Content-Type': 'application/pdf', 'Content-Length': '8', 'Content-Disposition': 'attachment; filename="report.pdf"' },
    }));
    vi.stubGlobal('fetch', fetch);
    const progress: unknown[] = [];

    const { blob, name } = await fetchFile(downloadPath('report'), 'fallback.pdf', { onProgress: (p) => progress.push(p) });
    expect(name).toBe('report.pdf');
    expect(blob.size).toBe(8);
    expect(blob.type).toBe('application/pdf');
    expect(progress).toEqual([{ loaded: 0, total: 8 }, { loaded: 3, total: 8 }, { loaded: 8, total: 8 }]);
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(downloadPath('report'));
    expect((init.headers as Record<string, string>).Authorization).toBe(`Basic ${btoa('TICKET_1')}`);
  });

  it('gives no total when the answer has no length, and fails as the repository refuses', async () => {
    session();
    vi.stubGlobal('fetch', vi.fn(async () => new Response('abc')));
    const progress: { total: number | null }[] = [];
    await fetchFile(downloadPath('n'), 'n.txt', { onProgress: (p) => progress.push(p) });
    expect(progress.every((p) => p.total === null)).toBe(true);

    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 403 })));
    await expect(fetchFile(downloadPath('n'), 'n.txt')).rejects.toMatchObject({ status: 403 });
  });
});
