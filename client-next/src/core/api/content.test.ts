import { afterEach, describe, expect, it, vi } from 'vitest';
import { storeSession } from './client';
import { contentPath, readObjectUrl, renditionPath, thumbnailPath } from './content';

describe('content paths', () => {
  it('carry no session ticket', () => {
    for (const path of [contentPath('a', '2026-01-01'), renditionPath('a', 'pdf'), thumbnailPath('a', 'x')]) {
      expect(path).not.toMatch(/ticket/i);
    }
  });
  it('read the inline content of the node or its rendition, with the stamp that changes with the content', () => {
    expect(contentPath('a b')).toBe('/repository/api/-default-/public/alfresco/versions/1/nodes/a%20b/content?attachment=false');
    expect(renditionPath('n', 'imgpreview', '2026-01-01T10:00:00.000+0000')).toBe(
      '/repository/api/-default-/public/alfresco/versions/1/nodes/n/renditions/imgpreview/content?attachment=false&v=2026-01-01T10%3A00%3A00.000%2B0000',
    );
    expect(thumbnailPath('n')).toBe('/repository/api/-default-/public/alfresco/versions/1/nodes/n/renditions/doclib/content?attachment=false');
  });
});

describe('readObjectUrl', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('reads the address with the ticket in the Authorization header and gives an object URL of the content', async () => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k) });
    storeSession('TICKET_1', 'alice');
    const fetch = vi.fn(async () => new Response('png bytes', { headers: { 'Content-Type': 'image/png' } }));
    vi.stubGlobal('fetch', fetch);
    const made = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:made');

    await expect(readObjectUrl(thumbnailPath('n'))).resolves.toBe('blob:made');
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(thumbnailPath('n'));
    expect((init.headers as Record<string, string>).Authorization).toBe(`Basic ${btoa('TICKET_1')}`);
    expect(await (made.mock.calls[0][0] as Blob).text()).toBe('png bytes');
  });

  it('fails without making an object URL when the repository refuses', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 404 })));
    const made = vi.spyOn(URL, 'createObjectURL');
    await expect(readObjectUrl(thumbnailPath('n'))).rejects.toMatchObject({ status: 404 });
    expect(made).not.toHaveBeenCalled();
  });
});
