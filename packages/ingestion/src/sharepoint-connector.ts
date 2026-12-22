/**
 * -------------------------------------------------------
 * SharePoint Connector — Microsoft Graph API Client
 *
 * Authenticates via OAuth2 client_credentials flow and
 * provides methods to:
 *   - List files in a SharePoint document library
 *   - Download file content
 *   - Retrieve file permissions
 *   - Track file versions for delta sync
 *
 * All credentials come from environment variables.
 * -------------------------------------------------------
 */

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface SharePointConfig {
  tenantId: string;
  clientId: string;
  clientSecret: string;
  siteId: string;
  driveId: string;
}

export interface SharePointDriveItem {
  id: string;
  name: string;
  webUrl: string;
  size: number;
  lastModifiedDateTime: string;
  createdDateTime: string;
  file?: {
    mimeType: string;
    hashes?: {
      sha256Hash?: string;
    };
  };
  folder?: {
    childCount: number;
  };
  /** The eTag is used for change detection (delta sync) */
  eTag?: string;
  /** Extracted from path or metadata */
  parentPath?: string;
}

export interface SharePointPermission {
  id: string;
  roles: string[]; // e.g. ['read'], ['write'], ['owner']
  /** Present for sharing links; scope is anonymous, organization or users. */
  link?: { scope?: string; type?: string };
  grantedToV2?: {
    user?: { displayName: string; email?: string };
    group?: { displayName: string };
    siteGroup?: { displayName: string };
  };
  grantedTo?: {
    user?: { displayName: string; email?: string };
  };
}

// ---------------------------------------------------------------------------
// Configuration loader
// ---------------------------------------------------------------------------

export function loadSharePointConfig(): SharePointConfig {
  const tenantId = process.env.SHAREPOINT_TENANT_ID;
  const clientId = process.env.SHAREPOINT_CLIENT_ID;
  const clientSecret = process.env.SHAREPOINT_CLIENT_SECRET;
  const siteId = process.env.SHAREPOINT_SITE_ID;
  const driveId = process.env.SHAREPOINT_DRIVE_ID;

  if (!tenantId || !clientId || !clientSecret || !siteId || !driveId) {
    throw new Error(
      'SharePoint configuration incomplete. Required env vars: ' +
        'SHAREPOINT_TENANT_ID, SHAREPOINT_CLIENT_ID, SHAREPOINT_CLIENT_SECRET, ' +
        'SHAREPOINT_SITE_ID, SHAREPOINT_DRIVE_ID',
    );
  }

  return { tenantId, clientId, clientSecret, siteId, driveId };
}

/**
 * Check if SharePoint integration is configured (all env vars present).
 */
export function isSharePointConfigured(): boolean {
  return !!(
    process.env.SHAREPOINT_TENANT_ID &&
    process.env.SHAREPOINT_CLIENT_ID &&
    process.env.SHAREPOINT_CLIENT_SECRET &&
    process.env.SHAREPOINT_SITE_ID &&
    process.env.SHAREPOINT_DRIVE_ID
  );
}

// ---------------------------------------------------------------------------
// OAuth2 Token
// ---------------------------------------------------------------------------

/** A cached token is reused only while it has more than this left. */
const TOKEN_REFRESH_MARGIN_MS = 5 * 60 * 1000;

/** Tokens per tenant and client, so that changing the credentials never reuses another app's token. */
const tokenCache = new Map<
  string,
  { accessToken: string; expiresAt: number }
>();

/** Forgets every cached token (tests, credential changes). */
export function clearTokenCache(): void {
  tokenCache.clear();
}

export async function getAccessToken(
  config: SharePointConfig,
): Promise<string> {
  const cacheKey = `${config.tenantId}/${config.clientId}`;
  const cachedToken = tokenCache.get(cacheKey);
  if (
    cachedToken &&
    cachedToken.expiresAt > Date.now() + TOKEN_REFRESH_MARGIN_MS
  ) {
    return cachedToken.accessToken;
  }

  const tokenUrl = `https://login.microsoftonline.com/${config.tenantId}/oauth2/v2.0/token`;

  const params = new URLSearchParams({
    client_id: config.clientId,
    client_secret: config.clientSecret,
    scope: 'https://graph.microsoft.com/.default',
    grant_type: 'client_credentials',
  });

  const response = await fetch(tokenUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: params.toString(),
  });

  if (!response.ok) {
    const body = await response.text();
    throw new Error(
      `SharePoint OAuth2 token request failed (${response.status}): ${body}`,
    );
  }

  const data = (await response.json()) as {
    access_token: string;
    expires_in: number;
  };

  tokenCache.set(cacheKey, {
    accessToken: data.access_token,
    expiresAt: Date.now() + data.expires_in * 1000,
  });

  return data.access_token;
}

// ---------------------------------------------------------------------------
// Microsoft Graph API calls
// ---------------------------------------------------------------------------

const GRAPH_BASE = 'https://graph.microsoft.com/v1.0';

const ITEM_FIELDS =
  'id,name,webUrl,size,lastModifiedDateTime,createdDateTime,file,folder,eTag,parentReference';
const PAGE_SIZE = 200;

/**
 * List every file in the document library, walking folders breadth-first
 * and following Graph paging links.
 */
export async function listDriveItems(
  config: SharePointConfig,
): Promise<SharePointDriveItem[]> {
  const token = await getAccessToken(config);
  const items: SharePointDriveItem[] = [];
  const drive = `${GRAPH_BASE}/sites/${config.siteId}/drives/${config.driveId}`;
  const folders: Array<{ id: string | null; path: string }> = [
    { id: null, path: '' },
  ];

  for (let folder = folders.shift(); folder; folder = folders.shift()) {
    const children =
      folder.id === null
        ? `${drive}/root/children`
        : `${drive}/items/${encodeURIComponent(folder.id)}/children`;
    let url: string | null =
      `${children}?$top=${PAGE_SIZE}&$select=${ITEM_FIELDS}`;

    while (url) {
      const response = await fetch(url, {
        headers: { Authorization: `Bearer ${token}` },
      });

      if (!response.ok) {
        const body = await response.text();
        throw new Error(
          `SharePoint listDriveItems failed (${response.status}): ${body}`,
        );
      }

      const data = (await response.json()) as {
        value: SharePointDriveItem[];
        '@odata.nextLink'?: string;
      };

      for (const item of data.value) {
        if (item.file) items.push({ ...item, parentPath: folder.path });
        else if (item.folder)
          folders.push({ id: item.id, path: `${folder.path}/${item.name}` });
      }

      url = data['@odata.nextLink'] ?? null;
    }
  }

  return items;
}

/**
 * Download file content as a Buffer.
 */
export async function downloadFile(
  config: SharePointConfig,
  itemId: string,
): Promise<Buffer> {
  const token = await getAccessToken(config);

  const response = await fetch(
    `${GRAPH_BASE}/sites/${config.siteId}/drives/${config.driveId}/items/${encodeURIComponent(itemId)}/content`,
    {
      headers: { Authorization: `Bearer ${token}` },
      redirect: 'follow',
    },
  );

  if (!response.ok) {
    const body = await response.text();
    throw new Error(
      `SharePoint downloadFile failed (${response.status}): ${body}`,
    );
  }

  const arrayBuffer = await response.arrayBuffer();
  return Buffer.from(arrayBuffer);
}

/**
 * Get permissions for a specific drive item. Throws when they cannot be
 * read: criticality is derived from them, and guessing would publish a
 * restricted file to everyone.
 */
export async function getFilePermissions(
  config: SharePointConfig,
  itemId: string,
): Promise<SharePointPermission[]> {
  const token = await getAccessToken(config);

  const response = await fetch(
    `${GRAPH_BASE}/sites/${config.siteId}/drives/${config.driveId}/items/${encodeURIComponent(itemId)}/permissions`,
    {
      headers: { Authorization: `Bearer ${token}` },
    },
  );

  if (!response.ok) {
    throw new Error(
      `SharePoint permissions for item ${itemId} could not be read (${response.status}); the file was not imported.`,
    );
  }

  const data = (await response.json()) as {
    value: SharePointPermission[];
  };

  return data.value;
}

/**
 * Test the SharePoint connection by attempting to list the drive root.
 */
export async function testConnection(
  config: SharePointConfig,
): Promise<{ success: boolean; message: string; fileCount?: number }> {
  try {
    const token = await getAccessToken(config);

    const response = await fetch(
      `${GRAPH_BASE}/sites/${config.siteId}/drives/${config.driveId}/root`,
      {
        headers: { Authorization: `Bearer ${token}` },
      },
    );

    if (!response.ok) {
      const body = await response.text();
      return {
        success: false,
        message: `Connection test failed (${response.status}): ${body}`,
      };
    }

    // Count files
    const items = await listDriveItems(config);

    return {
      success: true,
      message: 'Connected successfully to SharePoint.',
      fileCount: items.length,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    return { success: false, message };
  }
}

// ---------------------------------------------------------------------------
// Storage paths: the Graph item id is the stable identity of a synced file.
// ---------------------------------------------------------------------------

const STORAGE_PREFIX = 'sharepoint/';

/** Storage path of a synced file: sharepoint/<item id><extension>, unchanged by renames. */
export function sharePointStoragePath(
  item: Pick<SharePointDriveItem, 'id' | 'name'>,
): string {
  const dot = item.name.lastIndexOf('.');
  const ext =
    dot > 0
      ? item.name
          .slice(dot)
          .toLowerCase()
          .replace(/[^a-z0-9.]/g, '')
      : '';
  return `${STORAGE_PREFIX}${item.id}${ext}`;
}

/**
 * Graph item id recorded in a storage path, or null for any other path.
 * Reads the current form (sharepoint/<id><ext>) and the older one
 * (sharepoint/<id>_<file name>); Graph item ids contain neither '_' nor '.'.
 */
export function sharePointItemId(filePath: string | null): string | null {
  if (!filePath?.startsWith(STORAGE_PREFIX)) return null;
  const id = /^[^_./]+/.exec(filePath.slice(STORAGE_PREFIX.length))?.[0];
  return id ?? null;
}
