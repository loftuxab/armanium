import { afterEach, describe, expect, it, vi } from 'vitest';
import { onUnauthorized } from './client';
import { convertedContent, createDocument, downloadedAs, prepareEditor, prepareFailure } from './onlineEdit';

const failed = (status: number, body: string) => Object.assign(new Error(body), { status });

describe('prepareFailure', () => {
  it('tells the plugin\'s refusals (probed on plugin 8.4.0)', () => {
    expect(prepareFailure(failed(404, '{}'))).toBe('notFound');
    expect(prepareFailure(failed(403, '{"error":"User have no read access"}'))).toBe('noAccess');
    expect(prepareFailure(failed(500, '{"error":"File type is not supported"}'))).toBe('unsupported');
  });
  it('takes anything else for a failure', () => {
    expect(prepareFailure(failed(500, '{"error":"Something else"}'))).toBe('failed');
    expect(prepareFailure(failed(502, ''))).toBe('failed');
    expect(prepareFailure(new TypeError('Failed to fetch'))).toBe('failed');
    expect(prepareFailure(undefined)).toBe('failed');
  });
});

const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const CONTENT = '/repository/s/slingshot/node/content/';
const UUID = '0b1c2d3e-4f50-4a61-8b72-93a4b5c6d7e8';
const STORE = `slingshot/node/content/workspace/SpacesStore/${UUID}`;
/** download-as answers with `downloadUrl`, then the address read gets `file`. */
const plugin = (downloadUrl: string | undefined, file: Response | (() => Promise<Response>) = new Response('bytes', { headers: { 'Content-Type': `${DOCX};charset=UTF-8` } })) =>
  vi.fn(async (url: string) => (url.endsWith('download-as') ? new Response(JSON.stringify({ downloadUrl })) : typeof file === 'function' ? file() : file));

describe('convertedContent', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('asks download-as for the target, then reads the file at the answer\'s address (no redirects), both with the ticket in the header', async () => {
    const fetchMock = plugin(`${STORE}/My+report+%C3%A5.docx`);
    vi.stubGlobal('fetch', fetchMock);
    const blob = await convertedContent('n1', 'docx');
    expect(await blob.text()).toBe('bytes');
    const [[url, init], [file, fileInit]] = fetchMock.mock.calls as unknown as [string, RequestInit][];
    expect(url).toBe('/repository/s/parashift/onlyoffice/download-as');
    expect(init).toMatchObject({ method: 'POST', body: '[{"nodeRef":"workspace://SpacesStore/n1","outputType":"docx"}]' });
    expect(file).toBe(`${CONTENT}workspace/SpacesStore/${UUID}/My+report+%C3%A5.docx`);
    expect(fileInit.redirect).toBe('error');
    for (const i of [init, fileInit]) expect(Object.keys(i.headers as object)).toContain('Authorization');
  });

  it('the Blob has the target\'s type without the charset', async () => {
    vi.stubGlobal('fetch', plugin(`${STORE}/a.docx`));
    expect((await convertedContent('n1', 'docx')).type).toBe(DOCX);
  });

  it.each([
    ['%C3%85rs+rapport+100%25.docx', '"Års rapport 100%.odt" as the plugin encodes it'],
    ['%C3%96l+%26+vin+50%25+%231.docx', '"Öl & vin 50% #1.odt"'],
    ['a%3Bb.docx', 'a name with ;'],
    ['report.docx', 'a plain name'],
    ['a..b.docx', 'dots inside a name'],
  ])('reads the file at the plugin\'s own answer %s (%s) as it is, not encoded again', async (name) => {
    const fetchMock = plugin(`${STORE}/${name}`);
    vi.stubGlobal('fetch', fetchMock);
    await convertedContent('n1', 'docx');
    expect((fetchMock.mock.calls as unknown as [string][])[1][0]).toBe(`${CONTENT}workspace/SpacesStore/${UUID}/${name}`);
  });

  it.each([
    ['Test%20(kopia)%20~%20%c3%a5!%27%2b%3d%2c%3b%40%24%5b%5d%7b%7d.docx', 'the real answer for "Test (kopia) ~ å!\'+=,;@$[]{}.odt"'],
    ['Report%20(1).docx', '"Report (1).doc"'],
    ['a%3bb.docx', 'a decoded ; inside a name'],
    ['.hidden.docx', 'a name starting with one dot'],
    ['..%20x.docx', 'two dots, then a space'],
    ["a~!()*'+-_.docx", 'every raw character of the pattern'],
  ])('reads the file at the real plugin\'s address %s (%s) unchanged', async (name) => {
    const fetchMock = plugin(`${STORE}/${name}`);
    vi.stubGlobal('fetch', fetchMock);
    await convertedContent('n1', 'docx');
    expect((fetchMock.mock.calls as unknown as [string][])[1][0]).toBe(`${CONTENT}workspace/SpacesStore/${UUID}/${name}`);
  });

  it.each([
    '/../../../x',
    '../../x',
    'slingshot/node/content/../../../x',
    'slingshot/node/content/%2e%2e/%2e%2e/x',
    'slingshot/node/content/..%2f..%2fx',
    'slingshot/node/content/..%5c..%5cx',
    'slingshot\\node\\content\\..\\..\\x',
    '//evil.example/repository/s/slingshot/node/content/a.docx',
    'https://evil.example/repository/s/slingshot/node/content/a.docx',
    '/x',
    '/repository/s/parashift/onlyoffice/download-as',
    'parashift/onlyoffice/prepare?nodeRef=x',
    'slingshot/node/content',
    '',
    // Tomcat strips ;params from each segment and only then resolves "..": the verifier's values.
    'slingshot/node/content/..;/..;/..;/api/-default-/public/alfresco/versions/1/nodes/other/content',
    'slingshot/node/content/..;/..;/..;/api/x',
    'x/..;jsessionid=1/..;/api/x',
    '%2e%2e;/%2e%2e;/api/x',
    `${STORE}/..;/x`,
    `${STORE}/a;b`,
    `${STORE}/a;b.docx`,
    // The one shape only: this file name segment, nothing else.
    `${STORE}/%2e%2e`,
    `${STORE}/%2E%2e`,
    `${STORE}/%2E%2E`,
    `${STORE}/..`,
    `${STORE}/.`,
    `${STORE}/%2e`,
    `${STORE}/a/b`,
    `${STORE}/a?b`,
    `${STORE}/a#b`,
    `${STORE}/a\\b`,
    `${STORE}/a%2Fb.docx`,
    `${STORE}/a%5Cb.docx`,
    `${STORE}/a b.docx`,
    `${STORE}/a\nb.docx`,
    `${STORE}/%C3%.docx`,
    `${STORE}/%FF.docx`,
    `${STORE}/å.docx`,
    `${STORE}/..%3bx`,
    `${STORE}/.%3bx`,
    `${STORE}/%2e%2e%3b`,
    `${STORE}/.%3B`,
    `${STORE}/..%3B/`,
    `${STORE}/a$b.docx`,
    `${STORE}/a,b.docx`,
    `${STORE}/a=b.docx`,
    `${STORE}/a@b.docx`,
    `${STORE}/a[b].docx`,
    `${STORE}/a\tb.docx`,
    `${STORE}/a%00b.docx`,
    `${STORE}/`,
    `${STORE}`,
    `${STORE}/a.docx/`,
    `${STORE}/a/../../../x`,
    `slingshot/node/content/archive/SpacesStore/${UUID}/a.docx`,
    `slingshot/node/content/workspace/OtherStore/${UUID}/a.docx`,
    'slingshot/node/content/workspace/SpacesStore/a.docx',
    'slingshot/node/content/workspace/SpacesStore/not-a-uuid/a.docx',
    `slingshot/node/content/workspace/SpacesStore/${UUID}0/a.docx`,
    `/${STORE}/a.docx`,
  ])('anything but the plugin\'s one shape (%j) is a failed conversion and nothing is fetched', async (downloadUrl) => {
    const fetchMock = plugin(downloadUrl);
    vi.stubGlobal('fetch', fetchMock);
    await expect(convertedContent('n1', 'docx')).rejects.toMatchObject({ status: 500 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('a very long address is a failed conversion', async () => {
    const fetchMock = plugin(`${STORE}/${'a'.repeat(3000)}.docx`);
    vi.stubGlobal('fetch', fetchMock);
    await expect(convertedContent('n1', 'docx')).rejects.toMatchObject({ status: 500 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('an answer without a string address is a failed conversion', async () => {
    for (const downloadUrl of [undefined, null, 5, ['a'], {}]) {
      vi.stubGlobal('fetch', plugin(downloadUrl as never));
      await expect(convertedContent('n1', 'docx')).rejects.toMatchObject({ status: 500 });
    }
  });

  it('an answer that is not the converted file (an HTML page, no type, an empty body) is a failed conversion', async () => {
    for (const file of [
      new Response('<html>app</html>', { headers: { 'Content-Type': 'text/html;charset=UTF-8' } }),
      new Response('bytes'),
      new Response('bytes', { headers: { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' } }),
      new Response('', { headers: { 'Content-Type': DOCX } }),
    ]) {
      vi.stubGlobal('fetch', plugin(`${STORE}/a.docx`, file));
      await expect(convertedContent('n1', 'docx')).rejects.toMatchObject({ status: 500 });
    }
  });

  it('the content type must be the target\'s media type, not one that only starts with it', async () => {
    for (const type of [`${DOCX}x`, `${DOCX}+xml`, `${DOCX}.template`, `x${DOCX}`, '']) {
      vi.stubGlobal('fetch', plugin(`${STORE}/a.docx`, new Response('bytes', { headers: { 'Content-Type': type } })));
      await expect(convertedContent('n1', 'docx')).rejects.toMatchObject({ status: 500 });
    }
    // The real answer, and the same type in other letter case or with spaces around it.
    for (const type of [`${DOCX};charset=UTF-8`, DOCX, ` ${DOCX.toUpperCase()} ; charset=utf-8`]) {
      vi.stubGlobal('fetch', plugin(`${STORE}/a.docx`, new Response('bytes', { headers: { 'Content-Type': type } })));
      expect((await convertedContent('n1', 'docx')).type).toBe(DOCX);
    }
  });

  it('any failure of the file request but a 401 is a failed conversion (500): a refusal, a missing file, a server error, a redirect, the network', async () => {
    const failures: (() => Promise<Response>)[] = [
      async () => new Response('', { status: 403 }),
      async () => new Response('', { status: 404 }),
      async () => new Response('', { status: 502 }),
      async () => { throw new TypeError('Failed to fetch'); },
    ];
    for (const file of failures) {
      vi.stubGlobal('fetch', plugin(`${STORE}/a.docx`, file));
      await expect(convertedContent('n1', 'docx')).rejects.toMatchObject({ status: 500 });
    }
  });

  it('a stopped conversion stays the abort, not a failed conversion', async () => {
    const controller = new AbortController();
    vi.stubGlobal('fetch', plugin(`${STORE}/a.docx`, async () => {
      controller.abort();
      throw new DOMException('aborted', 'AbortError');
    }));
    await expect(convertedContent('n1', 'docx', controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('the file request\'s 401 stays a 401', async () => {
    onUnauthorized(() => {});
    vi.stubGlobal('fetch', plugin(`${STORE}/a.docx`, async () => new Response('', { status: 401 })));
    await expect(convertedContent('n1', 'docx')).rejects.toMatchObject({ status: 401 });
  });

  it('fails with the status for an HTML error page, and when the answer has no address', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('<html>endConvert</html>', { status: 500 })));
    await expect(convertedContent('n1', 'docx')).rejects.toMatchObject({ status: 500 });
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}')));
    await expect(convertedContent('n1', 'docx')).rejects.toMatchObject({ status: 500 });
  });

  it('a download-as answer that is not a JSON object (an HTML page, null, empty) is a failed conversion, not a lost connection', async () => {
    for (const body of ['<html><body>OK</body></html>', 'null', '', '[]', '"text"']) {
      const fetchMock = vi.fn(async () => new Response(body));
      vi.stubGlobal('fetch', fetchMock);
      await expect(convertedContent('n1', 'docx')).rejects.toMatchObject({ status: 500 });
      await expect(downloadedAs('n1', 'pdf')).rejects.toMatchObject({ status: 500 });
      expect(fetchMock).toHaveBeenCalledTimes(2);
    }
  });
});

describe('downloadedAs', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('asks download-as for the output type and gives the bytes under the name in the answer, whatever their type (a zip for an image)', async () => {
    const fetchMock = plugin(`${STORE}/My%20report%20%c3%a5.zip`, new Response('zipped', { headers: { 'Content-Type': 'application/zip;charset=UTF-8' } }));
    vi.stubGlobal('fetch', fetchMock);
    const { blob, name } = await downloadedAs('n1', 'png');
    expect([await blob.text(), name]).toEqual(['zipped', 'My report å.zip']);
    const [[, init], [file, fileInit]] = fetchMock.mock.calls as unknown as [string, RequestInit][];
    expect(init).toMatchObject({ method: 'POST', body: '[{"nodeRef":"workspace://SpacesStore/n1","outputType":"png"}]' });
    expect(file).toBe(`${CONTENT}workspace/SpacesStore/${UUID}/My%20report%20%c3%a5.zip`);
    expect(fileInit.redirect).toBe('error');
  });

  it('refuses an address of another shape without a second request, and an empty file', async () => {
    const fetchMock = plugin('slingshot/node/content/../../../x');
    vi.stubGlobal('fetch', fetchMock);
    await expect(downloadedAs('n1', 'pdf')).rejects.toMatchObject({ status: 500 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    vi.stubGlobal('fetch', plugin(`${STORE}/a.pdf`, new Response('', { headers: { 'Content-Type': 'application/pdf' } })));
    await expect(downloadedAs('n1', 'pdf')).rejects.toMatchObject({ status: 500 });
  });

  it('keeps a 401 and a stopped request as they are', async () => {
    onUnauthorized(() => {});
    vi.stubGlobal('fetch', plugin(`${STORE}/a.pdf`, new Response('', { status: 401 })));
    await expect(downloadedAs('n1', 'pdf')).rejects.toMatchObject({ status: 401 });
  });
});

describe('a 401 from the plugin', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('ends the session as a 401 from js-api does (create, prepare, download-as and the file), and still fails with the status', async () => {
    const ended = vi.fn();
    onUnauthorized(ended);
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 401 })));
    await expect(createDocument('f1', 'application/pdf')).rejects.toMatchObject({ status: 401 });
    await expect(prepareEditor('n1')).rejects.toMatchObject({ status: 401 });
    await expect(convertedContent('n1', 'docx')).rejects.toMatchObject({ status: 401 });
    vi.stubGlobal('fetch', plugin(`${STORE}/a.docx`, new Response('', { status: 401 })));
    await expect(convertedContent('n1', 'docx')).rejects.toMatchObject({ status: 401 });
    expect(ended).toHaveBeenCalledTimes(4);
  });

  it('is not raised for other failures', async () => {
    const ended = vi.fn();
    onUnauthorized(ended);
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 403 })));
    await expect(prepareEditor('n1')).rejects.toMatchObject({ status: 403 });
    expect(ended).not.toHaveBeenCalled();
  });
});

describe('createDocument', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('asks prepare for a new document in the folder, once, and gives the new node id', async () => {
    const fetchMock = vi.fn(async () => new Response('{"nodeRef":"workspace://SpacesStore/new-1"}'));
    vi.stubGlobal('fetch', fetchMock);
    expect(await createDocument('f1', 'application/pdf')).toBe('new-1');
    expect(fetchMock.mock.calls).toHaveLength(1);
    expect((fetchMock.mock.calls as unknown as [string][])[0][0]).toBe('/repository/s/parashift/onlyoffice/prepare?parentNodeRef=workspace%3A%2F%2FSpacesStore%2Ff1&new=application%2Fpdf');
  });
});
