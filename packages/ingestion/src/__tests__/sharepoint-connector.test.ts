import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  type SharePointConfig,
  clearTokenCache,
  downloadFile,
  getAccessToken,
  getFilePermissions,
  isSharePointConfigured,
  listDriveItems,
  loadSharePointConfig,
  sharePointItemId,
  sharePointStoragePath,
  testConnection,
} from '../sharepoint-connector';

const config: SharePointConfig = {
  tenantId: 'tenant-a',
  clientId: 'client-a',
  clientSecret: 'secret',
  siteId: 'site',
  driveId: 'drive',
};
const ENV = [
  'SHAREPOINT_TENANT_ID',
  'SHAREPOINT_CLIENT_ID',
  'SHAREPOINT_CLIENT_SECRET',
  'SHAREPOINT_SITE_ID',
  'SHAREPOINT_DRIVE_ID',
] as const;

type Route = (url: string, init?: RequestInit) => Response | undefined;
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
const tokenRoute: Route = (url, init) =>
  url.includes('login.microsoftonline.com')
    ? json({
        access_token: `token-for-${new URLSearchParams(String(init?.body)).get('client_id')}`,
        expires_in: 3600,
      })
    : undefined;

let calls: Array<{ url: string; init?: RequestInit }>;
function stubFetch(...routes: Route[]) {
  calls = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, init });
      for (const route of [tokenRoute, ...routes]) {
        const response = route(url, init);
        if (response) return response;
      }
      throw new Error(`Unexpected request ${url}`);
    }),
  );
}

const file = (id: string, name = `${id}.pdf`) => ({
  id,
  name,
  webUrl: '',
  size: 1,
  lastModifiedDateTime: '',
  createdDateTime: '',
  file: { mimeType: 'application/pdf' },
});
const folder = (id: string, name: string) => ({
  id,
  name,
  webUrl: '',
  size: 0,
  lastModifiedDateTime: '',
  createdDateTime: '',
  folder: { childCount: 1 },
});

beforeEach(() => clearTokenCache());
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('configuration', () => {
  it('loads a complete configuration from the environment', () => {
    ENV.forEach((name, i) => vi.stubEnv(name, `value-${i}`));
    expect(isSharePointConfigured()).toBe(true);
    expect(loadSharePointConfig()).toEqual({
      tenantId: 'value-0',
      clientId: 'value-1',
      clientSecret: 'value-2',
      siteId: 'value-3',
      driveId: 'value-4',
    });
  });

  it.each(ENV)(
    'reports an incomplete configuration when %s is missing',
    (missing) => {
      ENV.forEach((name) => vi.stubEnv(name, name === missing ? '' : 'x'));
      expect(isSharePointConfigured()).toBe(false);
      expect(() => loadSharePointConfig()).toThrow(/configuration incomplete/);
    },
  );
});

describe('getAccessToken', () => {
  it('requests a client-credentials token and caches it per tenant and client', async () => {
    stubFetch();
    expect(await getAccessToken(config)).toBe('token-for-client-a');
    expect(await getAccessToken(config)).toBe('token-for-client-a');
    expect(calls).toHaveLength(1);
    const body = new URLSearchParams(String(calls[0]!.init?.body));
    expect(calls[0]!.url).toBe(
      'https://login.microsoftonline.com/tenant-a/oauth2/v2.0/token',
    );
    expect(body.get('grant_type')).toBe('client_credentials');
    expect(body.get('scope')).toBe('https://graph.microsoft.com/.default');

    // New credentials never reuse the previous application's token.
    expect(await getAccessToken({ ...config, clientId: 'client-b' })).toBe(
      'token-for-client-b',
    );
    expect(calls).toHaveLength(2);
  });

  it('refreshes a token that is about to expire', async () => {
    stubFetch();
    vi.mocked(fetch).mockResolvedValueOnce(
      json({ access_token: 'short', expires_in: 60 }),
    );
    expect(await getAccessToken(config)).toBe('short');
    expect(await getAccessToken(config)).toBe('token-for-client-a');
  });

  it('reports the status and body of a failed token request', async () => {
    stubFetch();
    vi.mocked(fetch).mockResolvedValueOnce(
      new Response('invalid_client', { status: 401 }),
    );
    await expect(getAccessToken(config)).rejects.toThrow(
      'token request failed (401): invalid_client',
    );
  });
});

describe('listDriveItems', () => {
  it('walks folders, follows paging links and returns only files with their folder path', async () => {
    stubFetch((url) => {
      if (url.includes('/root/children'))
        return json({
          value: [file('a'), folder('f1', 'Procedures')],
          '@odata.nextLink': 'https://graph.microsoft.com/v1.0/page-2',
        });
      if (url.endsWith('/page-2')) return json({ value: [file('b')] });
      if (url.includes('/items/f1/children'))
        return json({ value: [file('c'), folder('f2', 'Archive')] });
      if (url.includes('/items/f2/children'))
        return json({ value: [file('d')] });
      return undefined;
    });
    const items = await listDriveItems(config);
    expect(items.map((i) => [i.id, i.parentPath])).toEqual([
      ['a', ''],
      ['b', ''],
      ['c', '/Procedures'],
      ['d', '/Procedures/Archive'],
    ]);
    const graph = calls.filter((c) => c.url.includes('graph.microsoft.com'));
    expect(
      graph.every(
        (c) =>
          (c.init?.headers as Record<string, string>).Authorization ===
          'Bearer token-for-client-a',
      ),
    ).toBe(true);
    expect(graph[0]!.url).toContain(
      '/sites/site/drives/drive/root/children?$top=200&$select=id,name',
    );
  });

  it('throws with the status when Graph refuses the listing', async () => {
    stubFetch((url) =>
      url.includes('/children')
        ? new Response('denied', { status: 403 })
        : undefined,
    );
    await expect(listDriveItems(config)).rejects.toThrow(
      'listDriveItems failed (403): denied',
    );
  });
});

describe('downloadFile and getFilePermissions', () => {
  it('downloads the content of an item as a buffer', async () => {
    stubFetch((url) =>
      url.endsWith('/items/a%2Fb/content')
        ? new Response('PDF bytes')
        : undefined,
    );
    expect((await downloadFile(config, 'a/b')).toString()).toBe('PDF bytes');
  });

  it('throws when a download fails', async () => {
    stubFetch((url) =>
      url.endsWith('/content')
        ? new Response('gone', { status: 404 })
        : undefined,
    );
    await expect(downloadFile(config, 'x')).rejects.toThrow(
      'downloadFile failed (404): gone',
    );
  });

  it('returns the permissions of an item', async () => {
    const value = [{ id: 'p', roles: ['owner'] }];
    stubFetch((url) =>
      url.endsWith('/items/x/permissions') ? json({ value }) : undefined,
    );
    expect(await getFilePermissions(config, 'x')).toEqual(value);
  });

  it('throws instead of guessing when permissions cannot be read', async () => {
    stubFetch((url) =>
      url.endsWith('/permissions')
        ? new Response('', { status: 403 })
        : undefined,
    );
    await expect(getFilePermissions(config, 'x')).rejects.toThrow(
      /could not be read \(403\); the file was not imported/,
    );
  });
});

describe('testConnection', () => {
  it('reports success with the number of files', async () => {
    stubFetch((url) =>
      url.endsWith('/root')
        ? json({ id: 'root' })
        : url.includes('/root/children')
          ? json({ value: [file('a'), file('b')] })
          : undefined,
    );
    expect(await testConnection(config)).toEqual({
      success: true,
      message: 'Connected successfully to SharePoint.',
      fileCount: 2,
    });
  });

  it('reports a refused drive', async () => {
    stubFetch((url) =>
      url.endsWith('/root')
        ? new Response('no site', { status: 404 })
        : undefined,
    );
    expect(await testConnection(config)).toEqual({
      success: false,
      message: 'Connection test failed (404): no site',
    });
  });

  it('reports authentication and network failures without throwing', async () => {
    stubFetch();
    vi.mocked(fetch).mockRejectedValueOnce(new Error('getaddrinfo ENOTFOUND'));
    expect(await testConnection(config)).toEqual({
      success: false,
      message: 'getaddrinfo ENOTFOUND',
    });
    vi.mocked(fetch).mockRejectedValueOnce('not an error');
    expect(await testConnection(config)).toEqual({
      success: false,
      message: 'Unknown error',
    });
  });
});

describe('storage paths', () => {
  it('keys files by item id and extension, whatever the file name', () => {
    expect(
      sharePointStoragePath({ id: '01BYE5RZ', name: 'QP-07 MSA #2?.PDF' }),
    ).toBe('sharepoint/01BYE5RZ.pdf');
    expect(sharePointStoragePath({ id: '01BYE5RZ', name: 'README' })).toBe(
      'sharepoint/01BYE5RZ',
    );
    for (const name of ['QP-07 MSA.pdf', 'a_b_c.docx', '_.md', 'noext']) {
      expect(
        sharePointItemId(sharePointStoragePath({ id: '01BYE5RZ', name })),
      ).toBe('01BYE5RZ');
    }
  });

  it('reads the id from paths written by older syncs', () => {
    expect(sharePointItemId('sharepoint/01BYE5RZ_QP-07 MSA.pdf')).toBe(
      '01BYE5RZ',
    );
    expect(sharePointItemId('sharepoint/D4648F06C91D9D3D!54927_x.pdf')).toBe(
      'D4648F06C91D9D3D!54927',
    );
  });

  it('ignores paths that were not written by the sync', () => {
    for (const path of [
      null,
      '',
      'uploads/x_y.pdf',
      'sharepoint/',
      'sharepoint/_name.pdf',
      'sharepoint/.pdf',
    ]) {
      expect(sharePointItemId(path)).toBeNull();
    }
  });
});
