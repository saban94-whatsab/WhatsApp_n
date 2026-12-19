import type { OrdersSheetRowMap } from '../types/index.ts';
import { validateExternalHttpsUrl } from './dynamic-config.ts';

export const DEFAULT_ORDERS_SHEET_ID = '1FsLseQrKbIj_AvlE6-dW4J12Gr88P3uaoFVBjEcUjsw';
export const DEFAULT_ORDERS_SHEET_TAB = 'הזמנות';

export const ORDERS_SHEET_HEADERS = [
  'תאריך קליטה',
  'תאריך אספקה',
  'שעה',
  "מס' הזמנה",
  "מס' לקוח",
  'שם לקוח',
  'איש קשר וטלפון',
  'כתובת אספקה',
  'מחסן מוצא',
  'נהג / משאית',
  'פירוט מוצרים',
  'משקל (טון)',
  'פקדון בלות (60002)',
  'פקדון משטחים (60060/60006)',
  "מס' תעודת משלוח",
  'סטטוס סידור',
  'קישור Waze',
  'הערות',
] as const satisfies ReadonlyArray<keyof OrdersSheetRowMap>;

export function toOrderedRowValues(row: OrdersSheetRowMap): Array<string | number> {
  return ORDERS_SHEET_HEADERS.map((col) => row[col] ?? '');
}

export interface GoogleSheetsInjectResult {
  ok: boolean;
  injected: boolean;
  mode: 'sheets_api_v4' | 'webhook' | 'not_configured';
  sheetId: string;
  sheetTab: string;
  headers: ReadonlyArray<string>;
  rowValues: Array<string | number>;
  rowObject: OrdersSheetRowMap;
  error?: string;
}

export interface GoogleSheetsOrdersConfig {
  sheetId?: string;
  sheetTab?: string;
  accessToken?: string;
  webhookUrl?: string;
}

export class GoogleSheetsOrdersClient {
  readonly sheetId: string;
  readonly sheetTab: string;
  private readonly accessToken: string;
  private readonly webhookUrl: string;

  constructor(config: GoogleSheetsOrdersConfig = {}) {
    this.sheetId = String(config.sheetId || process.env.GOOGLE_SHEETS_ORDERS_SHEET_ID || DEFAULT_ORDERS_SHEET_ID).trim();
    this.sheetTab = String(config.sheetTab || process.env.GOOGLE_SHEETS_ORDERS_TAB || DEFAULT_ORDERS_SHEET_TAB).trim();
    this.accessToken = String(config.accessToken || process.env.GOOGLE_SHEETS_ACCESS_TOKEN || '').trim();
    this.webhookUrl = String(config.webhookUrl || process.env.GOOGLE_SHEETS_ORDERS_WEBHOOK_URL || '').trim();
  }

  async appendOrderRow(rowObject: OrdersSheetRowMap): Promise<GoogleSheetsInjectResult> {
    const rowValues = toOrderedRowValues(rowObject);

    // 1. Official Google Sheets API v4 (Bearer access token)
    if (this.accessToken) {
      const range = encodeURIComponent(`${this.sheetTab}!A:R`);
      const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(this.sheetId)}/values/${range}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`;
      try {
        const res = await fetch(url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${this.accessToken}`,
          },
          body: JSON.stringify({
            majorDimension: 'ROWS',
            values: [rowValues],
          }),
          signal: AbortSignal.timeout(15_000),
        });
        if (!res.ok) {
          const text = await res.text().catch(() => '');
          return {
            ok: false,
            injected: false,
            mode: 'sheets_api_v4',
            sheetId: this.sheetId,
            sheetTab: this.sheetTab,
            headers: ORDERS_SHEET_HEADERS,
            rowValues,
            rowObject,
            error: `sheets_api_http_${res.status}:${text.slice(0, 200)}`,
          };
        }
        return {
          ok: true,
          injected: true,
          mode: 'sheets_api_v4',
          sheetId: this.sheetId,
          sheetTab: this.sheetTab,
          headers: ORDERS_SHEET_HEADERS,
          rowValues,
          rowObject,
        };
      } catch (err) {
        return {
          ok: false,
          injected: false,
          mode: 'sheets_api_v4',
          sheetId: this.sheetId,
          sheetTab: this.sheetTab,
          headers: ORDERS_SHEET_HEADERS,
          rowValues,
          rowObject,
          error: err instanceof Error ? err.message : String(err),
        };
      }
    }

    // 2. Configured HTTPS Apps Script / backend webhook
    if (this.webhookUrl) {
      const safeUrl = validateExternalHttpsUrl(this.webhookUrl);
      if (!safeUrl) {
        return {
          ok: false,
          injected: false,
          mode: 'webhook',
          sheetId: this.sheetId,
          sheetTab: this.sheetTab,
          headers: ORDERS_SHEET_HEADERS,
          rowValues,
          rowObject,
          error: 'invalid_or_blocked_webhook_url',
        };
      }
      try {
        const res = await fetch(safeUrl.toString(), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            sheetId: this.sheetId,
            tab: this.sheetTab,
            headers: ORDERS_SHEET_HEADERS,
            row: rowObject,
            values: rowValues,
          }),
          signal: AbortSignal.timeout(15_000),
        });
        if (!res.ok) {
          return {
            ok: false,
            injected: false,
            mode: 'webhook',
            sheetId: this.sheetId,
            sheetTab: this.sheetTab,
            headers: ORDERS_SHEET_HEADERS,
            rowValues,
            rowObject,
            error: `webhook_http_${res.status}`,
          };
        }
        return {
          ok: true,
          injected: true,
          mode: 'webhook',
          sheetId: this.sheetId,
          sheetTab: this.sheetTab,
          headers: ORDERS_SHEET_HEADERS,
          rowValues,
          rowObject,
        };
      } catch (err) {
        return {
          ok: false,
          injected: false,
          mode: 'webhook',
          sheetId: this.sheetId,
          sheetTab: this.sheetTab,
          headers: ORDERS_SHEET_HEADERS,
          rowValues,
          rowObject,
          error: err instanceof Error ? err.message : String(err),
        };
      }
    }

    // 3. Honest not-configured result (never pretend injection succeeded!)
    return {
      ok: false,
      injected: false,
      mode: 'not_configured',
      sheetId: this.sheetId,
      sheetTab: this.sheetTab,
      headers: ORDERS_SHEET_HEADERS,
      rowValues,
      rowObject,
      error: 'google_sheets_credentials_not_configured',
    };
  }
}
