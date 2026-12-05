// Generated from src/modules/rooms/google-sheets-pin.ts. DO NOT EDIT.
/** Projection writes and explicit operator imports use separate configured documents. */
export const ROOM_PIN_SHEET_TAB = "객실_PIN_현황";
export const ROOM_PIN_SHEET_HEADERS = [
  "room_number",
  "current_pin",
  "pin_version",
  "sync_status",
  "effective_at",
  "last_synced_at",
  "reason_code",
  "environment",
] as const;
export interface RoomPinSheetFootprint {
  previousRoomCount: number;
  previousTail: readonly { sheetRow: number; roomNumbers: readonly string[] }[];
}
export const LOCAL_ROOM_PIN_SHEET_TARGET = Object.freeze({
  environment: "local",
  projectRef: "local",
  spreadsheetId: "test-room-pin-sheet-projection-00001",
  tab: ROOM_PIN_SHEET_TAB,
});

export interface RoomPinSheetTarget {
  environment: string;
  projectRef: string;
  spreadsheetId: string;
  tab: string;
}
export interface GoogleSheetsServiceAccount {
  email: string;
  privateKeyPem: string;
}
export interface GoogleSheetsPhotoOAuth {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
}
export type GoogleSheetsImportCredentials =
  | GoogleSheetsServiceAccount
  | GoogleSheetsPhotoOAuth;

/** Prefer the approved photo OAuth; partial configuration must not silently fall back. */
export function roomPinImportCredentials(
  env: (name: string) => string | undefined,
): GoogleSheetsImportCredentials {
  const oauth = {
    clientId: env("GOOGLE_DRIVE_CLIENT_ID") ?? "",
    clientSecret: env("GOOGLE_DRIVE_CLIENT_SECRET") ?? "",
    refreshToken: env("GOOGLE_DRIVE_REFRESH_TOKEN") ?? "",
  };
  return Object.values(oauth).some(Boolean) ? oauth : {
    email: env("GOOGLE_SHEETS_SERVICE_ACCOUNT_EMAIL") ?? "",
    privateKeyPem: env("GOOGLE_SHEETS_SERVICE_ACCOUNT_PRIVATE_KEY") ?? "",
  };
}
export interface RoomPinSheetRow {
  sheetRow: number;
  roomNumber: string;
  canonicalPin: string;
  pinVersion: number;
  effectiveAt: string;
  syncStatus: string;
  reasonCode: string;
  environment: string;
}
export interface SheetInspection {
  outcome: "current" | "write";
  sheetRow: number;
}
export class RoomPinSheetProviderError extends Error {
  constructor(
    readonly reason:
      | "AUTHENTICATION_FAILED"
      | "AUTHORIZATION_FAILED"
      | "PROVIDER_CONFIGURATION_ERROR"
      | "PROVIDER_RESPONSE_INVALID"
      | "WRITE_OUTCOME_UNCERTAIN"
      | "RATE_LIMITED"
      | "PROVIDER_UNAVAILABLE",
  ) {
    super("ROOM_PIN_SHEET_PROVIDER_FAILED");
    this.name = "RoomPinSheetProviderError";
  }
}
const fail = (reason: RoomPinSheetProviderError["reason"]): never => {
  throw new RoomPinSheetProviderError(reason);
};
class FetchTransportError extends Error {}
const bytes = (value: Uint8Array): ArrayBuffer => Uint8Array.from(value).buffer;
const b64url = (value: Uint8Array): string => {
  let raw = "";
  for (const part of value) raw += String.fromCharCode(part);
  return btoa(raw).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
};
const utf8 = (value: string) => new TextEncoder().encode(value);
const safeTimestamp = (value: string): string => {
  if (
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?Z$/.test(value) ||
    Number.isNaN(Date.parse(value))
  ) return fail("PROVIDER_RESPONSE_INVALID");
  return value;
};

/** Read-only operations with exact tab identity; OAuth grants are never expanded. */
export async function readRoomPinImportSheet(
  spreadsheetId: string,
  sheetId: number,
  serviceAccount: GoogleSheetsImportCredentials,
  fetcher: typeof fetch = fetch,
): Promise<unknown[][]> {
  const deadline = Date.now() + 15000;
  try {
    let authBody: URLSearchParams;
    if ("refreshToken" in serviceAccount) {
      if (
        Object.values(serviceAccount).some((value) =>
          !value || value.length > 4096 || /[\r\n]/.test(value)
        )
      ) return fail("PROVIDER_CONFIGURATION_ERROR");
      authBody = new URLSearchParams({
        grant_type: "refresh_token",
        client_id: serviceAccount.clientId,
        client_secret: serviceAccount.clientSecret,
        refresh_token: serviceAccount.refreshToken,
      });
    } else {
      const key = await importServiceAccountKey(serviceAccount),
        issued = Math.floor(Date.now() / 1000);
      const input = b64url(utf8(JSON.stringify({ alg: "RS256", typ: "JWT" }))) +
        "." + b64url(utf8(JSON.stringify({
          iss: serviceAccount.email,
          scope: "https://www.googleapis.com/auth/spreadsheets.readonly",
          aud: "https://oauth2.googleapis.com/token",
          iat: issued,
          exp: issued + 300,
        })));
      const signature = b64url(
        new Uint8Array(
          await crypto.subtle.sign(
            "RSASSA-PKCS1-v1_5",
            key,
            bytes(utf8(input)),
          ),
        ),
      );
      authBody = new URLSearchParams({
        grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
        assertion: input + "." + signature,
      });
    }
    const auth = await boundedFetch(
      fetcher,
      "https://oauth2.googleapis.com/token",
      {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: authBody,
      },
      deadline,
      Date.now,
    );
    if (auth.status === 429) return fail("RATE_LIMITED");
    if (auth.status >= 500) return fail("PROVIDER_UNAVAILABLE");
    if (!auth.ok) return fail("AUTHENTICATION_FAILED");
    const token = await boundedJson(auth, deadline, Date.now);
    if (
      typeof token.access_token !== "string" ||
      token.access_token.length < 20 || token.access_token.length > 4096 ||
      !/^[A-Za-z0-9._~+/-]+$/.test(token.access_token) ||
      token.token_type !== "Bearer"
    ) return fail("PROVIDER_RESPONSE_INVALID");
    const query = new URLSearchParams({
      ranges: "'시트 1'!B2:C1002",
      fields:
        "sheets(properties(sheetId,title,gridProperties(rowCount)),data(startRow,startColumn,rowData(values(userEnteredValue,formattedValue))))",
    });
    const response = await boundedFetch(
      fetcher,
      "https://sheets.googleapis.com/v4/spreadsheets/" +
        encodeURIComponent(spreadsheetId) + "?" + query,
      {
        method: "GET",
        headers: { authorization: "Bearer " + token.access_token },
      },
      deadline,
      Date.now,
    );
    if (response.status === 401) return fail("AUTHENTICATION_FAILED");
    if (response.status === 403 || response.status === 404) {
      return fail("AUTHORIZATION_FAILED");
    }
    if (response.status === 429) return fail("RATE_LIMITED");
    if (!response.ok) return fail("PROVIDER_UNAVAILABLE");
    const data = await boundedJson(response, deadline, Date.now, 256 * 1024);
    type Sheet = {
      properties?: {
        sheetId?: number;
        title?: string;
        gridProperties?: { rowCount?: number };
      };
      data?: Array<{
        startRow?: number;
        startColumn?: number;
        rowData?: Array<
          {
            values?: Array<
              {
                userEnteredValue?: {
                  stringValue?: unknown;
                  formulaValue?: unknown;
                  numberValue?: unknown;
                };
                formattedValue?: unknown;
              }
            >;
          }
        >;
      }>;
    };
    const sheets = data.sheets as Sheet[] | undefined, sheet = sheets?.[0];
    if (
      !Array.isArray(sheets) || sheets.length !== 1 || !sheet ||
      sheet.properties?.sheetId !== sheetId ||
      sheet.properties.title !== "시트 1" ||
      (sheet.properties.gridProperties?.rowCount ?? Infinity) > 1001 ||
      !Array.isArray(sheet.data) || sheet.data.length !== 1 ||
      sheet.data[0]?.startRow !== 1 ||
      sheet.data[0]?.startColumn !== 1 || !Array.isArray(sheet.data[0]?.rowData)
    ) return fail("PROVIDER_RESPONSE_INVALID");
    return sheet.data[0].rowData.map((row) =>
      (row.values ?? []).map((cell) => {
        const value = cell.userEnteredValue;
        // Formulas/numeric credentials cannot guarantee exact leading-zero preservation.
        if (
          value?.formulaValue !== undefined || value?.numberValue !== undefined
        ) return null;
        return value?.stringValue ?? "";
      })
    );
  } catch (error) {
    if (error instanceof RoomPinSheetProviderError) throw error;
    return fail("PROVIDER_UNAVAILABLE");
  }
}

/** Hosted targets remain absent until a release approval adds an exact mapping. */
export function assertApprovedRoomPinSheetTarget(
  target: RoomPinSheetTarget,
): void {
  const approved =
    target.environment === LOCAL_ROOM_PIN_SHEET_TARGET.environment &&
    target.projectRef === LOCAL_ROOM_PIN_SHEET_TARGET.projectRef &&
    target.spreadsheetId === LOCAL_ROOM_PIN_SHEET_TARGET.spreadsheetId &&
    target.tab === LOCAL_ROOM_PIN_SHEET_TARGET.tab;
  if (!approved) fail("PROVIDER_CONFIGURATION_ERROR");
}

export function approvedRoomPinSheetTarget(
  environment: string,
  projectRef: string,
): RoomPinSheetTarget {
  if (
    environment !== LOCAL_ROOM_PIN_SHEET_TARGET.environment ||
    projectRef !== LOCAL_ROOM_PIN_SHEET_TARGET.projectRef
  ) {
    return fail("PROVIDER_CONFIGURATION_ERROR");
  }
  return { ...LOCAL_ROOM_PIN_SHEET_TARGET };
}

/** Safe immutable identity marker; no credential or PIN material is included. */
export async function roomPinSheetTargetDigest(
  target: RoomPinSheetTarget,
): Promise<string> {
  assertApprovedRoomPinSheetTarget(target);
  const canonical =
    `room-pin-sheet-target:v1\0${target.environment}\0${target.projectRef}\0${target.spreadsheetId}\0${target.tab}`;
  const digest = await crypto.subtle.digest("SHA-256", utf8(canonical));
  return [...new Uint8Array(digest)].map((byte) =>
    byte.toString(16).padStart(2, "0")
  ).join("");
}

function pemBytes(value: string): Uint8Array {
  const normalized = value.includes("\\n") && !value.includes("\n")
    ? value.replaceAll("\\n", "\n")
    : value;
  const header = ["-----BEGIN", "PRIVATE KEY-----"].join(" ");
  const footer = ["-----END", "PRIVATE KEY-----"].join(" ");
  const footerOffset = normalized.indexOf(`\n${footer}`);
  const trailing = footerOffset < 0
    ? ""
    : normalized.slice(footerOffset + footer.length + 1);
  if (
    !normalized.startsWith(`${header}\n`) || footerOffset < 0 ||
    (trailing !== "" && trailing !== "\n") ||
    utf8(normalized).length > 8192
  ) {
    return fail("PROVIDER_CONFIGURATION_ERROR");
  }
  try {
    const encodedBlock = normalized.slice(header.length + 1, footerOffset);
    if (!encodedBlock) return fail("PROVIDER_CONFIGURATION_ERROR");
    const encoded = encodedBlock.replace(/[\r\n]/g, "");
    const raw = atob(encoded);
    const decoded = Uint8Array.from(
      raw,
      (character) => character.charCodeAt(0),
    );
    if (
      decoded.length < 256 || btoa(String.fromCharCode(...decoded)) !== encoded
    ) return fail("PROVIDER_CONFIGURATION_ERROR");
    return decoded;
  } catch {
    return fail("PROVIDER_CONFIGURATION_ERROR");
  }
}

async function importServiceAccountKey(
  serviceAccount: GoogleSheetsServiceAccount,
): Promise<CryptoKey> {
  if (
    !/^[A-Za-z0-9._%+-]{1,128}@[A-Za-z0-9.-]+\.iam\.gserviceaccount\.com$/
      .test(serviceAccount.email)
  ) fail("PROVIDER_CONFIGURATION_ERROR");
  try {
    return await crypto.subtle.importKey(
      "pkcs8",
      bytes(pemBytes(serviceAccount.privateKeyPem)),
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["sign"],
    );
  } catch {
    return fail("PROVIDER_CONFIGURATION_ERROR");
  }
}

/** Performs bounded local syntax/import validation and never contacts Google. */
export async function validateGoogleSheetsServiceAccount(
  serviceAccount: GoogleSheetsServiceAccount,
): Promise<void> {
  await importServiceAccountKey(serviceAccount);
}

async function boundedFetch(
  fetcher: typeof fetch,
  url: string,
  init: RequestInit,
  deadlineAt: number,
  clock: () => number,
): Promise<Response> {
  const remaining = Math.floor(deadlineAt - clock());
  if (remaining <= 0) throw new FetchTransportError();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), remaining);
  try {
    return await fetcher(url, {
      ...init,
      redirect: "error",
      signal: controller.signal,
    });
  } catch {
    throw new FetchTransportError();
  } finally {
    clearTimeout(timer);
  }
}
async function boundedJson(
  response: Response,
  deadlineAt: number,
  clock: () => number,
  limit = 65536,
): Promise<Record<string, unknown>> {
  if (!response.body) return fail("PROVIDER_RESPONSE_INVALID");
  const reader = response.body.getReader(), chunks: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      const remaining = Math.floor(deadlineAt - clock());
      if (remaining <= 0) throw new FetchTransportError();
      let timer: ReturnType<typeof setTimeout> | undefined;
      const part = await Promise.race([
        reader.read(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new FetchTransportError()),
            remaining,
          );
        }),
      ]).finally(() => {
        if (timer) clearTimeout(timer);
      });
      if (part.done) break;
      length += part.value.byteLength;
      if (length > limit) {
        void reader.cancel();
        return fail("PROVIDER_RESPONSE_INVALID");
      }
      chunks.push(part.value);
    }
  } catch (error) {
    try {
      await reader.cancel();
    } catch { /* preserve the stable classified error */ }
    throw error;
  } finally {
    reader.releaseLock();
  }
  const joined = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    joined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(joined);
  } catch {
    return fail("PROVIDER_RESPONSE_INVALID");
  }
  try {
    const value: unknown = JSON.parse(text);
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      return fail("PROVIDER_RESPONSE_INVALID");
    }
    return value as Record<string, unknown>;
  } catch {
    return fail("PROVIDER_RESPONSE_INVALID");
  }
}

export class GoogleSheetsPinProvider {
  #token: { value: string; expiresAt: number } | undefined;
  #signingKey: Promise<CryptoKey> | undefined;
  readonly #inspected = new WeakMap<SheetInspection, {
    roomNumber: string;
    sheetRow: number;
    pinVersion: number;
    grid: { sheetId: number; rowCount: number };
  }>();
  readonly #target: RoomPinSheetTarget;
  readonly #serviceAccount: GoogleSheetsServiceAccount;
  readonly #fetcher: typeof fetch;
  readonly #clock: () => number;
  constructor(
    target: RoomPinSheetTarget,
    serviceAccount: GoogleSheetsServiceAccount,
    fetcher: typeof fetch = fetch,
    clock: () => number = Date.now,
  ) {
    assertApprovedRoomPinSheetTarget(target);
    this.#target = { ...target };
    this.#serviceAccount = { ...serviceAccount };
    this.#fetcher = fetcher;
    this.#clock = clock;
  }
  async validateConfiguration(_deadlineAt: number): Promise<void> {
    this.#signingKey ??= importServiceAccountKey(this.#serviceAccount);
    await this.#signingKey;
  }
  async #accessToken(deadlineAt: number): Promise<string> {
    // Target approval remains constructor-time, but credential validation must
    // happen after the worker owns a claim so invalid hosted configuration is
    // durably settled as operator-blocked instead of returning false-green.
    await this.validateConfiguration(deadlineAt);
    if (this.#token && this.#token.expiresAt - this.#clock() > 60000) {
      return this.#token.value;
    }
    const issued = Math.floor(this.#clock() / 1000),
      header = b64url(utf8(JSON.stringify({ alg: "RS256", typ: "JWT" })));
    const claim = b64url(
      utf8(
        JSON.stringify({
          iss: this.#serviceAccount.email,
          scope: "https://www.googleapis.com/auth/spreadsheets",
          aud: "https://oauth2.googleapis.com/token",
          iat: issued,
          exp: issued + 3600,
        }),
      ),
    );
    const input = `${header}.${claim}`;
    const key = await this.#signingKey;
    if (!key) return fail("PROVIDER_CONFIGURATION_ERROR");
    const signature = new Uint8Array(
      await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, bytes(utf8(input))),
    );
    const body = new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: `${input}.${b64url(signature)}`,
    });
    let response: Response;
    try {
      response = await boundedFetch(
        this.#fetcher,
        "https://oauth2.googleapis.com/token",
        {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body,
        },
        deadlineAt,
        this.#clock,
      );
    } catch {
      return fail("PROVIDER_UNAVAILABLE");
    }
    if (response.status === 401) return fail("AUTHENTICATION_FAILED");
    if (response.status === 403) return fail("AUTHORIZATION_FAILED");
    if (response.status === 429 || response.status >= 500) {
      return fail(
        response.status === 429 ? "RATE_LIMITED" : "PROVIDER_UNAVAILABLE",
      );
    }
    if (!response.ok) return fail("PROVIDER_CONFIGURATION_ERROR");
    let value: Record<string, unknown>;
    try {
      value = await boundedJson(response, deadlineAt, this.#clock);
    } catch (error) {
      if (error instanceof RoomPinSheetProviderError) throw error;
      return fail("PROVIDER_UNAVAILABLE");
    }
    if (
      typeof value.access_token !== "string" ||
      value.access_token.length < 20 || value.access_token.length > 4096 ||
      value.token_type !== "Bearer" || typeof value.expires_in !== "number" ||
      value.expires_in < 60 || value.expires_in > 3600
    ) return fail("PROVIDER_RESPONSE_INVALID");
    this.#token = {
      value: value.access_token,
      expiresAt: this.#clock() + value.expires_in * 1000,
    };
    return value.access_token;
  }
  #range(first: number, last = first, finalColumn = "H"): string {
    return `'${
      this.#target.tab.replaceAll("'", "''")
    }'!A${first}:${finalColumn}${last}`;
  }
  async #sheets(
    path: string,
    init: RequestInit,
    deadlineAt: number,
    writeStarted = false,
  ): Promise<Response> {
    const token = await this.#accessToken(deadlineAt);
    try {
      const response = await boundedFetch(
        this.#fetcher,
        `https://sheets.googleapis.com/v4/spreadsheets/${
          encodeURIComponent(this.#target.spreadsheetId)
        }${path.startsWith("?") || path.startsWith(":") ? "" : "/"}${path}`,
        {
          ...init,
          headers: { ...init.headers, authorization: `Bearer ${token}` },
        },
        deadlineAt,
        this.#clock,
      );
      if (response.status === 401) return fail("AUTHENTICATION_FAILED");
      if (response.status === 403) return fail("AUTHORIZATION_FAILED");
      if (response.status === 429) return fail("RATE_LIMITED");
      if (response.status === 408 || response.status >= 500) {
        // A gateway/server failure can arrive after Google committed the mutation.
        return fail(
          writeStarted ? "WRITE_OUTCOME_UNCERTAIN" : "PROVIDER_UNAVAILABLE",
        );
      }
      if (!response.ok) return fail("PROVIDER_CONFIGURATION_ERROR");
      return response;
    } catch (error) {
      if (error instanceof RoomPinSheetProviderError) throw error;
      return fail(
        writeStarted ? "WRITE_OUTCOME_UNCERTAIN" : "PROVIDER_UNAVAILABLE",
      );
    }
  }
  async #read(path: string, deadlineAt: number, maxBytes?: number) {
    const response = await this.#sheets(path, { method: "GET" }, deadlineAt);
    try {
      return await boundedJson(response, deadlineAt, this.#clock, maxBytes);
    } catch (error) {
      if (error instanceof RoomPinSheetProviderError) throw error;
      return fail("PROVIDER_UNAVAILABLE");
    }
  }
  async #grid(deadlineAt: number) {
    const query = new URLSearchParams({
      ranges: this.#range(1, 1, "A"),
      fields:
        "spreadsheetId,sheets(properties(sheetId,title,sheetType,gridProperties(rowCount,columnCount)))",
    });
    const meta = await this.#read(`?${query}`, deadlineAt);
    const sheet = Array.isArray(meta.sheets) && meta.sheets.length === 1
      ? meta.sheets[0]?.properties
      : null;
    const size = sheet?.gridProperties;
    if (
      meta.spreadsheetId !== this.#target.spreadsheetId ||
      sheet?.title !== this.#target.tab || sheet.sheetType !== "GRID" ||
      !Number.isSafeInteger(sheet.sheetId) || sheet.sheetId < 0 ||
      !Number.isSafeInteger(size?.rowCount) || size.rowCount < 1 ||
      !Number.isSafeInteger(size.columnCount) ||
      size.columnCount < ROOM_PIN_SHEET_HEADERS.length
    ) return fail("PROVIDER_CONFIGURATION_ERROR");
    return {
      sheetId: sheet.sheetId as number,
      rowCount: size.rowCount as number,
    };
  }
  async #cells(
    range: string,
    maxRows: number,
    deadlineAt: number,
  ): Promise<unknown[][]> {
    // Read only requested rows. FORMULA prevents accepting a formula as its displayed identity.
    const query = new URLSearchParams({
      ranges: range,
      majorDimension: "ROWS",
      valueRenderOption: "FORMULA",
      prettyPrint: "false",
    });
    const body = await this.#read(
      `values:batchGet?${query}`,
      deadlineAt,
      Math.max(65536, maxRows * 1024),
    );
    if (
      body.spreadsheetId !== this.#target.spreadsheetId ||
      !Array.isArray(body.valueRanges) || body.valueRanges.length !== 1
    ) return fail("PROVIDER_RESPONSE_INVALID");
    const value = body.valueRanges[0];
    const separator = range.lastIndexOf("!");
    const tab = range.slice(0, separator);
    const requestedCells = range.slice(separator + 1);
    const actualRange = typeof value?.range === "string"
      ? value.range.split("!")
      : [];
    const [first, last] = requestedCells.split(":");
    if (
      value?.majorDimension !== "ROWS" || actualRange.length !== 2 ||
      (actualRange[0] !== tab && actualRange[0] !== this.#target.tab) ||
      (actualRange[1] !== requestedCells &&
        !(first === last && actualRange[1] === first))
    ) return fail("PROVIDER_RESPONSE_INVALID");
    const rows: unknown = value.values === undefined ? [] : value.values;
    if (
      !Array.isArray(rows) || rows.length > maxRows ||
      rows.some((cells) => !Array.isArray(cells) || cells.length > 8)
    ) {
      return fail("PROVIDER_RESPONSE_INVALID");
    }
    return rows;
  }
  async #checkHeader(deadlineAt: number) {
    const [header = []] = await this.#cells(this.#range(1), 1, deadlineAt);
    if (
      header.length && (header.length !== ROOM_PIN_SHEET_HEADERS.length ||
        header.some((value, i) => value !== ROOM_PIN_SHEET_HEADERS[i]))
    ) return fail("PROVIDER_CONFIGURATION_ERROR");
  }
  #inspectWrite(
    row: RoomPinSheetRow,
    sheetRow: number,
    grid: { sheetId: number; rowCount: number },
  ): SheetInspection {
    const inspection: SheetInspection = { outcome: "write", sheetRow };
    this.#inspected.set(inspection, {
      roomNumber: row.roomNumber,
      sheetRow,
      pinVersion: row.pinVersion,
      grid,
    });
    return inspection;
  }
  async inspect(
    row: RoomPinSheetRow,
    deadlineAt: number,
  ): Promise<SheetInspection> {
    if (!Number.isSafeInteger(row.sheetRow) || row.sheetRow < 2) {
      return fail("PROVIDER_CONFIGURATION_ERROR");
    }
    const grid = await this.#grid(deadlineAt);
    await this.#checkHeader(deadlineAt);
    // Scan only column A for duplicates, then read A:H for the one affected row.
    // Fixed transport pages bound each response, not the number of supported rooms.
    let match: number | undefined;
    for (let first = 2; first <= grid.rowCount; first += 2048) {
      const last = Math.min(first + 2047, grid.rowCount);
      const identities = await this.#cells(
        this.#range(first, last, "A"),
        last - first + 1,
        deadlineAt,
      );
      for (const [offset, identity] of identities.entries()) {
        if (identity.length > 1) return fail("PROVIDER_RESPONSE_INVALID");
        if (identity[0] !== row.roomNumber) continue;
        if (match !== undefined) return fail("PROVIDER_CONFIGURATION_ERROR");
        match = first + offset;
      }
    }
    const sheetRow = match ?? row.sheetRow;
    const [cells = []] = sheetRow <= grid.rowCount
      ? await this.#cells(this.#range(sheetRow), 1, deadlineAt)
      : [];
    if (match === undefined) {
      if (cells.some((value) => value !== "")) {
        return fail("PROVIDER_CONFIGURATION_ERROR");
      }
      return this.#inspectWrite(row, sheetRow, grid);
    }
    if (cells.some((value) => typeof value !== "string")) {
      return fail("PROVIDER_RESPONSE_INVALID");
    }
    if (cells[0] !== row.roomNumber || cells[7] !== row.environment) {
      return fail("PROVIDER_CONFIGURATION_ERROR");
    }
    if (!/^\d+$/.test(String(cells[2] ?? ""))) {
      return fail("PROVIDER_RESPONSE_INVALID");
    }
    const sheetVersion = Number(cells[2]);
    if (!Number.isSafeInteger(sheetVersion) || sheetVersion > row.pinVersion) {
      return fail(
        sheetVersion > row.pinVersion
          ? "PROVIDER_CONFIGURATION_ERROR"
          : "PROVIDER_RESPONSE_INVALID",
      );
    }
    const current = sheetVersion === row.pinVersion &&
      cells[1] === row.canonicalPin &&
      cells[3] === row.syncStatus && cells[4] === row.effectiveAt &&
      (cells[6] ?? "") === row.reasonCode;
    return current
      ? { outcome: "current", sheetRow }
      : this.#inspectWrite(row, sheetRow, grid);
  }
  async write(
    row: RoomPinSheetRow,
    deadlineAt: number,
    inspected?: SheetInspection,
  ): Promise<void> {
    const inspection = inspected ?? await this.inspect(row, deadlineAt);
    if (!inspected && inspection.outcome === "current") return;
    const pending = this.#inspected.get(inspection);
    this.#inspected.delete(inspection);
    if (
      !pending || pending.roomNumber !== row.roomNumber ||
      pending.sheetRow !== row.sheetRow ||
      pending.pinVersion !== row.pinVersion ||
      row.environment !== this.#target.environment
    ) {
      return fail("PROVIDER_CONFIGURATION_ERROR");
    }
    // Use the observed numeric sheet ID even if someone replaces the named tab after inspection.
    const grid = pending.grid;
    const requests = this.#expand(grid, row.sheetRow);
    requests.push(
      this.#updateCells(grid.sheetId, 1, [ROOM_PIN_SHEET_HEADERS]),
      this.#updateCells(grid.sheetId, row.sheetRow, [
        this.#rowValues(row, new Date(this.#clock()).toISOString()),
      ]),
    );
    await this.#commit(requests, deadlineAt);
  }
  #rowValues(row: RoomPinSheetRow, syncedAt: string): readonly string[] {
    return [
      row.roomNumber,
      row.canonicalPin,
      String(row.pinVersion),
      row.syncStatus,
      safeTimestamp(row.effectiveAt),
      syncedAt,
      row.reasonCode,
      row.environment,
    ];
  }
  #expand(
    grid: { sheetId: number; rowCount: number },
    endRow: number,
  ): Record<string, unknown>[] {
    return endRow <= grid.rowCount ? [] : [{
      appendDimension: {
        sheetId: grid.sheetId,
        dimension: "ROWS",
        length: endRow - grid.rowCount,
      },
    }];
  }
  #updateCells(
    sheetId: number,
    first: number,
    values: readonly (readonly string[])[],
    last = first + values.length - 1,
  ) {
    return {
      updateCells: {
        range: {
          sheetId,
          startRowIndex: first - 1,
          endRowIndex: last,
          startColumnIndex: 0,
          endColumnIndex: ROOM_PIN_SHEET_HEADERS.length,
        },
        rows: values.map((cells) => ({
          values: cells.map((stringValue) => ({
            userEnteredValue: { stringValue },
          })),
        })),
        fields: "userEnteredValue",
      },
    };
  }
  async #commit(
    requests: Record<string, unknown>[],
    deadlineAt: number,
  ): Promise<void> {
    const response = await this.#sheets(
      ":batchUpdate",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ requests, includeSpreadsheetInResponse: false }),
      },
      deadlineAt,
      true,
    );
    let body: Record<string, unknown>;
    try {
      body = await boundedJson(response, deadlineAt, this.#clock);
    } catch {
      return fail("WRITE_OUTCOME_UNCERTAIN");
    }
    if (
      body.spreadsheetId !== this.#target.spreadsheetId ||
      !Array.isArray(body.replies) ||
      body.replies.length !== requests.length ||
      body.replies.some((reply) =>
        !reply || typeof reply !== "object" || Array.isArray(reply) ||
        Object.keys(reply).length !== 0
      )
    ) return fail("WRITE_OUTCOME_UNCERTAIN");
  }

  /** The caller obtains its final DB permit after the ownership preflight and immediately before this atomic write. */
  async prepareFullBoard(
    rows: readonly RoomPinSheetRow[],
    deadlineAt: number,
    footprint: RoomPinSheetFootprint,
  ): Promise<() => Promise<void>> {
    const numbers = new Set(rows.map((row) => row.roomNumber));
    if (
      !rows.length || numbers.size !== rows.length ||
      rows.some((row, index) =>
        row.sheetRow !== index + 2 ||
        row.environment !== this.#target.environment ||
        !/^[A-Za-z0-9]{1,32}$/.test(row.roomNumber) ||
        row.reasonCode !== "FULL_RESYNC_REPAIR" ||
        !Number.isSafeInteger(row.pinVersion) || row.pinVersion < 0 ||
        (row.pinVersion === 0) !== (row.canonicalPin === "")
      ) ||
      !Number.isSafeInteger(footprint.previousRoomCount) ||
      footprint.previousRoomCount < 0
    ) return fail("PROVIDER_CONFIGURATION_ERROR");
    // Only this prefix is owned in every possible outcome of earlier writes.
    const firstToInspect = Math.min(footprint.previousRoomCount, rows.length) +
      2;
    const historic = new Map<number, ReadonlySet<string>>();
    for (const [index, proof] of footprint.previousTail.entries()) {
      if (
        proof.sheetRow !== firstToInspect + index ||
        !proof.roomNumbers.length ||
        proof.roomNumbers.some((number) =>
          typeof number !== "string" || !/^[A-Za-z0-9]{1,32}$/.test(number)
        )
      ) return fail("PROVIDER_CONFIGURATION_ERROR");
      historic.set(proof.sheetRow, new Set(proof.roomNumbers));
    }
    if (footprint.previousRoomCount > rows.length + historic.size) {
      return fail("PROVIDER_CONFIGURATION_ERROR");
    }
    const grid = await this.#grid(deadlineAt);
    await this.#checkHeader(deadlineAt);
    const lastCurrentRow = rows.length + 1;
    const lastHistoricRow = firstToInspect - 1 + historic.size;
    const lastManagedRow = Math.min(
      grid.rowCount,
      Math.max(lastCurrentRow, lastHistoricRow),
    );
    for (let first = firstToInspect; first <= lastManagedRow; first += 256) {
      const last = Math.min(first + 255, lastManagedRow);
      const board = await this.#cells(
        this.#range(first, last),
        last - first + 1,
        deadlineAt,
      );
      for (const [offset, cells] of board.entries()) {
        if (!cells.some((value) => value !== "")) continue;
        const sheetRow = first + offset;
        const roomNumber = cells[0];
        const owned = typeof roomNumber === "string" &&
          ((sheetRow <= lastCurrentRow && numbers.has(roomNumber)) ||
            historic.get(sheetRow)?.has(roomNumber));
        if (!owned || !this.#isManagedRow(cells)) {
          return fail("PROVIDER_CONFIGURATION_ERROR");
        }
      }
    }
    const requests = this.#expand(grid, lastCurrentRow);
    const syncedAt = new Date(this.#clock()).toISOString();
    // updateCells clears only the masked value fields in the verified trailing portion of its range;
    // everything after that range and all formatting, notes and other columns remain untouched.
    requests.push(
      this.#updateCells(grid.sheetId, 1, [
        ROOM_PIN_SHEET_HEADERS,
        ...rows.map((row) => this.#rowValues(row, syncedAt)),
      ], Math.max(lastCurrentRow, lastManagedRow)),
    );
    return () => this.#commit(requests, deadlineAt);
  }
  #isManagedRow(cells: unknown[]) {
    if (
      cells.length !== ROOM_PIN_SHEET_HEADERS.length ||
      !cells.every((value): value is string =>
        typeof value === "string" && !value.startsWith("=")
      )
    ) return false;
    const [
      number = "",
      pin = "",
      version = "",
      status = "",
      effectiveAt = "",
      syncedAt = "",
      reason = "",
      env,
    ] = cells;
    return env === this.#target.environment &&
      /^(0|[1-9]\d*)$/.test(version) &&
      Number.isSafeInteger(Number(version)) &&
      (version === "0" ? pin === "" : pin.startsWith(`${number}-`)) &&
      /^[a-z_]{2,40}$/.test(status) &&
      Number.isFinite(Date.parse(effectiveAt)) &&
      Number.isFinite(Date.parse(syncedAt)) &&
      /^[A-Z0-9_]{2,80}$/.test(reason);
  }
}
