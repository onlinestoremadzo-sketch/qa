/**
 * MADZO — daily Excel backup to Google Drive
 * ------------------------------------------------------------
 * Every day this copies all MADZO data from Supabase into one Excel file
 * (MADZO backup YYYY-MM-DD.xlsx) in the Google Drive folder "MADZO Backups".
 *
 * One-time setup (see the guide): paste this into script.google.com, add the two
 * Script properties SUPABASE_URL and SUPABASE_KEY, then run  setup  once.
 *
 * Optional Script properties:
 *   FOLDER_ID  – Drive folder to save into (default: creates/uses "MADZO Backups")
 *   KEEP_DAYS  – delete backups older than this many days (default 60; 0 = keep all)
 *   BACKUP_HOUR – hour of day to run, Qatar time (default 3 = 3 AM)
 */

const TZ = 'Asia/Qatar';

// Sheet name → Supabase table. Order = order of tabs in the Excel file.
const TABLES = [
  ['Products', 'products'],
  ['Stock movements', 'inventory_batches'],
  ['Stock audit', 'stock_audit'],
  ['Brands', 'brands'],
  ['Main categories', 'main_categories'],
  ['Subcategories', 'subcategories'],
  ['Sales orders', 'orders'],
  ['Customers', 'customers'],
  ['Platforms', 'platforms'],
  ['Returns', 'returns'],
  ['Purchase orders', 'purchase_orders'],
  ['GRN entries', 'grn_entries'],
  ['Order monitoring', 'order_monitor'],
  ['Suppliers', 'suppliers'],
  ['Expenses', 'expenses'],
  ['Ledger accounts', 'ledger_accounts'],
  ['Ledger entries', 'ledger_entries'],
  ['Partners', 'partners'],
  ['Partner money', 'partner_entries'],
  ['Account settings', 'account_settings'],
  ['Settings', 'settings'],
  ['Site images', 'site_images'],
  ['Notes', 'notes'],
];
// Tables whose item lists get their own "… lines" tab (one row per product line).
const LINE_COLS = { orders: 'lines', purchase_orders: 'items', grn_entries: 'items', order_monitor: 'items', returns: 'items' };

/** Run this once: makes the daily schedule and takes the first backup. */
function setup() {
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'dailyBackup').forEach(t => ScriptApp.deleteTrigger(t));
  const hour = Number(prop_('BACKUP_HOUR', '3'));
  ScriptApp.newTrigger('dailyBackup').timeBased().everyDays(1).atHour(hour).inTimezone(TZ).create();
  dailyBackup();
}

/** The daily job. You can also run it by hand any time. */
function dailyBackup() {
  const props = PropertiesService.getScriptProperties();
  const attempt = Number(props.getProperty('RETRY_ATTEMPT') || '0');
  try {
    const file = makeBackup_();
    cleanupOld_();
    props.deleteProperty('RETRY_ATTEMPT');
    console.log('Backup saved: ' + file.getName() + ' — ' + file.getUrl());
  } catch (e) {
    // Google services sometimes time out for a moment — try again later before reporting a failure.
    if (attempt < 3) {
      props.setProperty('RETRY_ATTEMPT', String(attempt + 1));
      ScriptApp.newTrigger('retryBackup').timeBased().after(20 * 60 * 1000).create();
      console.log('Backup failed (' + (e && e.message || e) + '), trying again in 20 minutes (attempt ' + (attempt + 2) + ' of 4).');
      return;
    }
    props.deleteProperty('RETRY_ATTEMPT');
    MailApp.sendEmail(Session.getEffectiveUser().getEmail(), 'MADZO backup FAILED',
      'The daily MADZO backup could not be made after 4 tries (20 minutes apart).\n\n' + (e && e.stack || e));
    throw e;
  }
}

/** Used by the automatic retry: removes its one-off schedule, then runs the backup again. */
function retryBackup() {
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'retryBackup').forEach(t => ScriptApp.deleteTrigger(t));
  dailyBackup();
}

/** Runs fn; if a Google service times out or is busy, waits and tries again (up to 5 times). */
function retry_(fn, label) {
  const waits = [2, 5, 10, 20];
  for (let i = 0; ; i++) {
    try { return fn(); }
    catch (e) {
      const msg = String(e && e.message || e);
      if (i >= waits.length || !/timed out|time out|timeout|try again|Service|busy|unavailable|Internal error|Rate Limit|quota/i.test(msg)) throw e;
      console.log((label || 'step') + ' failed (' + msg + '), waiting ' + waits[i] + 's');
      Utilities.sleep(waits[i] * 1000);
    }
  }
}

function makeBackup_() {
  const day = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd');
  const stamp = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd HH:mm');
  const ss = retry_(() => SpreadsheetApp.create('MADZO backup ' + day + ' (temp)'), 'Create spreadsheet');
  const summary = [['MADZO backup', stamp + ' (Qatar time)'], ['', ''], ['Sheet', 'Rows']];
  try {
    const first = ss.getSheets()[0];
    first.setName('Summary');
    const data = {};
    TABLES.forEach(([title, table]) => {
      const rows = fetchAll_(table);
      if (rows === null) { summary.push([title, 'not in database']); return; }
      data[table] = rows;
      const lc = LINE_COLS[table];
      writeSheet_(ss, title, rows, lc ? [lc] : []);
      summary.push([title, rows.length]);
      if (lc) {
        const lines = expandLines_(rows, lc, table === 'orders' ? ['created_at', 'customer_name', 'phone', 'status'] : ['created_at']);
        writeSheet_(ss, title + ' — lines', lines, []);
        summary.push([title + ' — lines', lines.length]);
      }
    });
    // Customers as seen in the orders (name / phone / totals), alongside the Customers table.
    const custRows = customersFromOrders_(data.orders || []);
    writeSheet_(ss, 'Customers from orders', custRows, []);
    summary.push(['Customers from orders', custRows.length]);

    first.getRange(1, 1, summary.length, 2).setValues(summary);
    first.getRange(1, 1, 1, 2).setFontWeight('bold').setFontSize(13);
    first.getRange(3, 1, 1, 2).setFontWeight('bold');
    first.autoResizeColumns(1, 2);
    retry_(() => SpreadsheetApp.flush(), 'Finish spreadsheet');

    // Export the Google Sheet as a real .xlsx file into the backup folder.
    const url = 'https://docs.google.com/spreadsheets/d/' + ss.getId() + '/export?format=xlsx';
    const blob = retry_(() => {
      const res = UrlFetchApp.fetch(url, { headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }, muteHttpExceptions: true });
      if (res.getResponseCode() >= 400) throw new Error('Excel export busy (HTTP ' + res.getResponseCode() + '), try again');
      return res.getBlob();
    }, 'Export to Excel').setName('MADZO backup ' + day + '.xlsx');
    const folder = folder_();
    const same = folder.getFilesByName(blob.getName());
    while (same.hasNext()) same.next().setTrashed(true);            // re-running on the same day replaces that day's file
    return retry_(() => folder.createFile(blob), 'Save to Drive');
  } finally {
    try { retry_(() => DriveApp.getFileById(ss.getId()).setTrashed(true), 'Remove temp sheet'); } catch (e) { console.log('Could not remove the temporary sheet: ' + e); }
  }
}

// ---------- Supabase ----------
function fetchAll_(table) {
  const base = prop_('SUPABASE_URL').replace(/\/+$/, '');
  const key = prop_('SUPABASE_KEY');
  const headers = { apikey: key };
  if (!/^sb_/.test(key)) headers.Authorization = 'Bearer ' + key;   // old-style JWT keys also need this header
  const out = [];
  const page = 1000;
  for (let from = 0; ; from += page) {
    const res = retry_(() => UrlFetchApp.fetch(base + '/rest/v1/' + table + '?select=*', {
      headers: Object.assign({ Range: from + '-' + (from + page - 1), 'Range-Unit': 'items' }, headers),
      muteHttpExceptions: true
    }), 'Read ' + table);
    const code = res.getResponseCode();
    if (code === 404 || (code >= 400 && /does not exist|PGRST205|42P01/.test(res.getContentText()))) return from === 0 ? null : out;
    if (code >= 400) throw new Error('Supabase ' + table + ': HTTP ' + code + ' ' + res.getContentText().slice(0, 300));
    const rows = JSON.parse(res.getContentText() || '[]');
    out.push.apply(out, rows);
    if (rows.length < page) return out;
  }
}

// ---------- Sheet helpers (pure functions are testable outside Google) ----------
function toTable_(rows, skipCols) {
  const cols = [];
  rows.forEach(r => Object.keys(r).forEach(k => { if (cols.indexOf(k) < 0 && skipCols.indexOf(k) < 0) cols.push(k); }));
  const values = rows.map(r => cols.map(c => cell_(r[c])));
  return { cols, values };
}
function cell_(v) {
  if (v === null || v === undefined) return '';
  if (typeof v === 'object') v = JSON.stringify(v);
  if (typeof v === 'string') {
    if (v.length > 45000) v = v.slice(0, 45000) + '…';               // Google Sheets cell limit is 50,000 characters
    if (/^[=+\-@]/.test(v) && !/^-?\d+(\.\d+)?$/.test(v)) v = "'" + v; // never let text become a formula
  }
  return v;
}
function expandLines_(rows, col, keep) {
  const out = [];
  rows.forEach(r => {
    let items = r[col];
    if (typeof items === 'string') { try { items = JSON.parse(items); } catch (e) { items = []; } }
    (Array.isArray(items) ? items : []).forEach((it, i) => {
      const row = { parent_id: r.id, line_no: i + 1 };
      keep.forEach(k => { if (k in r) row[k] = r[k]; });
      Object.keys(it || {}).forEach(k => { row[k] = it[k]; });
      out.push(row);
    });
  });
  return out;
}
function customersFromOrders_(orders) {
  const m = {};
  orders.forEach(o => {
    const phone = String(o.phone || '').replace(/\s+/g, '');
    const key = phone || String(o.customer_name || '').trim().toLowerCase();
    if (!key) return;
    const c = m[key] || (m[key] = { customer_name: o.customer_name || '', phone: o.phone || '', zone: '', address: '', orders: 0, total_spent: 0, first_order: o.created_at, last_order: o.created_at });
    c.orders += 1;
    c.total_spent = Math.round((c.total_spent + (Number(o.total) || 0)) * 100) / 100;
    if (o.created_at < c.first_order) c.first_order = o.created_at;
    if (o.created_at >= c.last_order) { c.last_order = o.created_at; c.zone = o.zone || c.zone; c.address = o.address || c.address; c.customer_name = o.customer_name || c.customer_name; }
  });
  return Object.keys(m).map(k => m[k]).sort((a, b) => b.total_spent - a.total_spent);
}
function writeSheet_(ss, title, rows, skipCols) {
  const sh = retry_(() => ss.insertSheet(title.slice(0, 99)), 'Add sheet ' + title);
  const t = toTable_(rows, skipCols);
  if (!t.cols.length) { sh.getRange(1, 1).setValue('(no rows)'); return; }
  const all = [t.cols].concat(t.values);
  for (let i = 0; i < all.length; i += 5000) {                         // write in chunks to stay within limits
    const chunk = all.slice(i, i + 5000);
    retry_(() => sh.getRange(i + 1, 1, chunk.length, t.cols.length).setValues(chunk), 'Write ' + title);
  }
  sh.getRange(1, 1, 1, t.cols.length).setFontWeight('bold').setBackground('#EADFCB');
  sh.setFrozenRows(1);
}

// ---------- Drive ----------
function folder_() {
  const id = prop_('FOLDER_ID', '');
  if (id) return DriveApp.getFolderById(id);
  const it = DriveApp.getFoldersByName('MADZO Backups');
  if (it.hasNext()) return it.next();
  const f = DriveApp.createFolder('MADZO Backups');
  PropertiesService.getScriptProperties().setProperty('FOLDER_ID', f.getId());
  return f;
}
function cleanupOld_() {
  const keep = Number(prop_('KEEP_DAYS', '60'));
  if (!(keep > 0)) return;
  const cutoff = Date.now() - keep * 86400000;
  const files = folder_().getFiles();
  while (files.hasNext()) {
    const f = files.next();
    if (/^MADZO backup \d{4}-\d{2}-\d{2}\.xlsx$/.test(f.getName()) && f.getDateCreated().getTime() < cutoff) f.setTrashed(true);
  }
}
function prop_(name, dflt) {
  const v = PropertiesService.getScriptProperties().getProperty(name);
  if (v === null || v === '') { if (dflt !== undefined) return dflt; throw new Error('Missing Script property ' + name + ' (Project Settings → Script properties).'); }
  return v;
}
