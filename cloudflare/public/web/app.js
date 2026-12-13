const SAMPLE_VIETINBANK_RAW =
  'Thời gian: 09/12/2026 07:47|Tài khoản: 100012345678|Giao dịch: -50,000 VND|Số dư hiện tại: .... VND|Nội dung: 990C00001234ABCD 0000ICBVC000DEMO QR - NGUYEN VAN A chuyen tien; tai iPay';

const SAMPLE_VIETINBANK_CONFIG = {
  bank_name: 'VietinBank',
  bank_code: 'vietinbank',
  account_number: '100012345678',
  account_holder: 'NGUYEN VAN A',
  priority: 100,
  enabled: true,
  ignore_unmatched_events: false,
  sample_raw: SAMPLE_VIETINBANK_RAW,
  regex_settings: {
    match_pattern: 'Tài khoản:.*\\|Giao dịch:.*\\|Số dư hiện tại:',
    flags: 'isu',
    extract_pattern:
      'Thời gian:\\s*(?<time>[^|]+?)\\|Tài khoản:\\s*(?<account>[^|]+?)\\|Giao dịch:\\s*(?<sign>[+-])?\\s*(?<amount>[\\d.,]+)\\s*(?<currency>[A-Z]{3})?\\|Số dư hiện tại:\\s*(?<balance>[^|]*?)\\|Nội dung:\\s*(?<content>.+)',
    field_patterns: {
      bank_txid: '^(?<value>[A-Z0-9]{10,24})\\b',
      bank_sender: 'QR\\s*-\\s*(?<value>[A-Z0-9 ]+?)\\s+(?:chuyen tien|CT|thanh toan)',
      code: '(?<value>(?:DH|ORD|INV|BK)[A-Z0-9]{4,20})',
    },
    field_sources: {
      bank_txid: 'content',
      bank_sender: 'content',
      code: 'content',
    },
    time_format: 'DD/MM/YYYY HH:mm',
    timezone_offset: '+07:00',
    direction_rules: {
      in_values: ['+', 'in', 'credit', 'cr', 'nhan', 'cong'],
      out_values: ['-', 'out', 'debit', 'dr', 'tru', 'chi'],
      default: 'out',
    },
    amount_options: {
      thousand_separator: 'auto',
      decimal_separator: 'auto',
      normalize_to_integer: true,
      integer_mode: 'round',
    },
  },
};

const state = {
  authenticated: false,
  activeTab: 'stats',
  settings: {
    normalize_amount_integer: true,
    default_timezone: '+07:00',
    default_currency: 'VND',
    ios_shortcut_icloud_url: '',
    ios_shortcut_name: 'TingTing-Forward',
  },
  iosShortcut: { info: null, baseUrl: '' },
  banks: [],
  vietqrBanks: [],
  stats: { preset: 'this_month', from: '', to: '', bank_code: '' },
  tx: { page: 1, limit: 30, q: '', bank_code: '', direction: '', preset: 'all' },
  awaiting: { page: 1, limit: 30, status: '', q: '' },
  events: { page: 1, limit: 30, status: '', q: '' },
  llms: { mode: 'full', baseUrl: '', includeBanks: true },
  lastPromptRaw: '',
};

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => [...document.querySelectorAll(sel)];

// ---- Safe HTML escaping ----
function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatMoney(amount, currency = 'VND') {
  if (amount === null || amount === undefined || Number.isNaN(Number(amount))) return '—';
  const num = Number(amount);
  const formatted = new Intl.NumberFormat('vi-VN', {
    maximumFractionDigits: Number.isInteger(num) ? 0 : 2,
  }).format(num);
  return currency ? `${formatted} ${currency}` : formatted;
}

function formatCompact(num) {
  const abs = Math.abs(Number(num || 0));
  if (abs >= 1_000_000_000) return `${(abs / 1_000_000_000).toFixed(1)}B`;
  if (abs >= 1_000_000) return `${(abs / 1_000_000).toFixed(1)}M`;
  if (abs >= 1_000) return `${Math.round(abs / 1_000)}k`;
  return String(Math.round(abs));
}

function formatDateTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return new Intl.DateTimeFormat('vi-VN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(d);
}

// ---- Toast notifications ----
function showToast(message, type = 'info') {
  const container = $('#toast-container');
  const clsMap = {
    success: 'alert-success',
    error: 'alert-error',
    warning: 'alert-warning',
    info: 'alert-info',
  };
  const el = document.createElement('div');
  el.className = `alert ${clsMap[type] || 'alert-info'} shadow-lg py-2 px-4 text-sm`;
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => el.remove(), 3600);
}

function legacyCopy(text) {
  const previousFocus = document.activeElement;
  const ta = Object.assign(document.createElement('textarea'), { value: text });
  ta.setAttribute('readonly', '');
  ta.style.cssText = 'position:fixed;inset-block-start:0;opacity:0';
  document.body.append(ta);
  ta.select();
  try {
    return document.execCommand('copy');
  } finally {
    ta.remove();
    previousFocus?.focus?.({ preventScroll: true });
  }
}

async function copyText(text, successMsg = 'Đã copy vào clipboard!') {
  try {
    await navigator.clipboard.writeText(text);
    showToast(successMsg, 'success');
    return true;
  } catch {
    const ok = legacyCopy(text);
    showToast(ok ? successMsg : 'Không thể copy vào clipboard.', ok ? 'success' : 'error');
    return ok;
  }
}

// ---- Modern Web Guidance: Invoker Commands copy-button + fallback ----
const copyTimers = new WeakMap();
let lastCopyStatusMsg = '';

function reportCopyStatus(button, ok) {
  const tip = button.nextElementSibling;
  clearTimeout(copyTimers.get(button));
  button.removeAttribute('data-copied');
  button.removeAttribute('data-failed');

  let message = ok ? 'Đã copy!' : 'Copy thất bại';
  if (message === lastCopyStatusMsg) message += '\u00A0';
  lastCopyStatusMsg = message;

  if (tip) tip.textContent = '';
  void button.offsetWidth;
  button.setAttribute(ok ? 'data-copied' : 'data-failed', '');
  if (tip) {
    requestAnimationFrame(() => {
      tip.textContent = message;
    });
  }

  copyTimers.set(
    button,
    setTimeout(() => {
      button.removeAttribute('data-copied');
      button.removeAttribute('data-failed');
      if (tip) tip.textContent = '';
    }, 2000),
  );
}

async function handleCopyCommand(button, target) {
  const text = target.matches('input, textarea') ? target.value : target.innerText;
  if (!text || !text.trim()) return;
  let ok = false;
  try {
    await navigator.clipboard.writeText(text);
    ok = true;
  } catch {
    ok = legacyCopy(text);
  }
  reportCopyStatus(button, ok);
  const msg =
    target.id === 'llms-doc-code'
      ? 'Đã copy tài liệu llms.txt vào clipboard!'
      : 'Đã copy vào clipboard!';
  showToast(ok ? msg : 'Không thể copy vào clipboard.', ok ? 'success' : 'error');
}

function setupCopyCommands() {
  if ('CommandEvent' in window) {
    document.addEventListener(
      'command',
      (event) => {
        if (event.command === '--copy' && event.source && event.target) {
          handleCopyCommand(event.source, event.target);
        }
      },
      true,
    );
  } else {
    document.addEventListener('click', (event) => {
      if (event.defaultPrevented) return;
      const button = event.target.closest('button[command="--copy"]');
      if (!button) return;
      const target = document.getElementById(button.getAttribute('commandfor'));
      if (target) handleCopyCommand(button, target);
    });
  }
}

// ---- Native Dialog light-dismiss fallback (Modern Web Guidance) ----
function setupDialogLightDismissFallback() {
  if ('closedBy' in HTMLDialogElement.prototype) return;
  const outside = (e, dialog) => {
    const r = dialog.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };
  for (const dialog of $$('dialog[closedby="any"]')) {
    let pressedOutside = false;
    dialog.addEventListener('pointerdown', (e) => {
      pressedOutside = outside(e, dialog);
    });
    dialog.addEventListener('pointerup', (e) => {
      if (pressedOutside && outside(e, dialog)) dialog.close();
    });
  }
}

function confirmAction(message) {
  const dialog = $('#dialog-confirm');
  $('#dialog-confirm-message').textContent = message;
  return new Promise((resolve) => {
    const onClose = () => {
      const confirmed = dialog.returnValue === 'confirm';
      dialog.returnValue = '';
      resolve(confirmed);
    };
    dialog.addEventListener('close', onClose, { once: true });
    dialog.showModal();
  });
}

function confirmCleanBank(bank) {
  const dialog = $('#dialog-clean-bank');
  $('#clean-bank-subtitle').textContent = `${bank.bank_name} (${bank.bank_code})`;
  $('#clean-bank-tx-count').textContent = String(bank.tx_count ?? 0);
  $('#clean-bank-ev-count').textContent = String(bank.event_count ?? 0);
  const defaultRadio = dialog.querySelector('input[name="clean-bank-scope"][value="transactions"]');
  if (defaultRadio) defaultRadio.checked = true;

  return new Promise((resolve) => {
    const onClose = () => {
      const confirmed = dialog.returnValue === 'confirm';
      dialog.returnValue = '';
      if (!confirmed) {
        resolve(null);
        return;
      }
      const checked = dialog.querySelector('input[name="clean-bank-scope"]:checked');
      resolve(checked ? checked.value : 'transactions');
    };
    dialog.addEventListener('close', onClose, { once: true });
    dialog.showModal();
  });
}

// ---- Auth View Switching ----
function showLoginScreen(errorMsg = '') {
  state.authenticated = false;
  $('#auth-loading').classList.add('hidden');
  $('#app-shell').classList.add('hidden');
  $('#login-screen').classList.remove('hidden');
  const errEl = $('#login-error-msg');
  if (errorMsg) {
    errEl.textContent = errorMsg;
    errEl.classList.remove('hidden');
  } else {
    errEl.classList.add('hidden');
  }
  $('#input-admin-password').focus();
}

function showAppShell() {
  state.authenticated = true;
  $('#auth-loading').classList.add('hidden');
  $('#login-screen').classList.add('hidden');
  $('#app-shell').classList.remove('hidden');
}

// ---- API Client (cookie-authenticated, zero localStorage secrets) ----
async function apiFetch(path, options = {}) {
  const res = await fetch(path, {
    credentials: 'same-origin',
    ...options,
  });
  const data = await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }));
  if (res.status === 401 || res.status === 503) {
    showLoginScreen(res.status === 503 ? data.error : '');
    throw new Error(data.error || 'Unauthorized');
  }
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

// ---- Theme ----
function initTheme() {
  const saved = localStorage.getItem('tingting_theme') || localStorage.getItem('bankooh_theme');
  const initial =
    saved === 'tingting-dark' || saved === 'bankooh-dark' || saved === 'dark'
      ? 'tingting-dark'
      : 'tingting-light';
  document.documentElement.setAttribute('data-theme', initial);

  for (const btn of $$('.js-theme-toggle')) {
    btn.addEventListener('click', () => {
      const cur = document.documentElement.getAttribute('data-theme');
      const next = cur === 'tingting-dark' ? 'tingting-light' : 'tingting-dark';
      document.documentElement.setAttribute('data-theme', next);
      localStorage.setItem('tingting_theme', next);
    });
  }
}

// ---- Tabs ----
function switchTab(tabName) {
  state.activeTab = tabName;
  for (const name of ['stats', 'transactions', 'awaiting', 'events', 'settings', 'llms']) {
    $(`#tab-${name}`).classList.toggle('hidden', name !== tabName);
  }
  for (const btn of $$('[data-tab]')) {
    const active = btn.dataset.tab === tabName;
    btn.classList.toggle('nav-pill-active', active);
    btn.classList.toggle('opacity-75', !active);
  }
  if (tabName === 'stats') loadStats();
  if (tabName === 'transactions') loadTransactions();
  if (tabName === 'awaiting') loadAwaitingTransactions();
  if (tabName === 'events') loadEvents();
  if (tabName === 'settings') loadSettingsAndBanks();
  if (tabName === 'llms') renderLlmsTab();
}

// ---- Banks dropdown sync ----
function syncBankDropdowns() {
  for (const [selId, emptyLabel] of [
    ['#stats-bank', 'Tất cả ngân hàng'],
    ['#tx-bank', 'Tất cả ngân hàng'],
    ['#aw-input-bank', 'Bất kỳ ngân hàng nào'],
  ]) {
    const sel = $(selId);
    if (!sel) continue;
    const prev = sel.value;
    sel.innerHTML = `<option value="">${emptyLabel}</option>`;
    for (const b of state.banks) {
      const opt = document.createElement('option');
      opt.value = b.bank_code;
      opt.textContent = b.account_number
        ? `${b.bank_name} (${b.bank_code}) — STK: ${b.account_number}`
        : `${b.bank_name} (${b.bank_code})`;
      sel.appendChild(opt);
    }
    sel.value = prev;
  }
}

// ---- TAB 1: STATS ----
function renderStatsChart(series, currency) {
  const container = $('#stats-chart');
  if (!series || series.length === 0) {
    container.innerHTML =
      '<div class="text-center py-14 opacity-55 text-sm">Chưa có giao dịch trong khoảng thời gian này.</div>';
    return;
  }

  const maxVal = Math.max(
    1,
    ...series.flatMap((s) => [Number(s.total_in || 0), Number(s.total_out || 0)]),
  );

  const width = Math.max(540, series.length * 48 + 56);
  const height = 250;
  const padLeft = 46;
  const padRight = 14;
  const padTop = 18;
  const padBottom = 38;
  const chartW = width - padLeft - padRight;
  const chartH = height - padTop - padBottom;
  const groupW = chartW / series.length;
  const barW = Math.max(7, Math.min(18, groupW * 0.34));

  const yTicks = [0, 0.5, 1]
    .map((ratio) => {
      const y = padTop + chartH * (1 - ratio);
      const val = maxVal * ratio;
      return `
        <line x1="${padLeft}" y1="${y.toFixed(1)}" x2="${width - padRight}" y2="${y.toFixed(1)}" stroke="currentColor" stroke-opacity="${ratio === 0 ? '0.16' : '0.07'}" ${ratio === 0 ? '' : 'stroke-dasharray="4 4"'} />
        <text x="${padLeft - 8}" y="${(y + 3.5).toFixed(1)}" text-anchor="end" font-size="10" fill="currentColor" opacity="0.5">${escapeHtml(formatCompact(val))}</text>
      `;
    })
    .join('');

  const barsSvg = series
    .map((item, idx) => {
      const cx = padLeft + idx * groupW + groupW / 2;
      const inH = Math.round((Number(item.total_in || 0) / maxVal) * chartH);
      const outH = Math.round((Number(item.total_out || 0) / maxVal) * chartH);
      const inY = padTop + chartH - inH;
      const outY = padTop + chartH - outH;
      const shortLabel = item.bucket.length === 10 ? item.bucket.slice(5) : item.bucket;
      const tip = `${item.bucket} | Vào: ${formatMoney(item.total_in, currency)} | Ra: ${formatMoney(item.total_out, currency)} (${item.count} GD)`;

      return `
        <g>
          <title>${escapeHtml(tip)}</title>
          <rect x="${(cx - barW - 1.5).toFixed(1)}" y="${inY}" width="${barW.toFixed(1)}" height="${Math.max(inH, item.total_in > 0 ? 2 : 0)}" rx="3" fill="oklch(var(--su))" />
          <rect x="${(cx + 1.5).toFixed(1)}" y="${outY}" width="${barW.toFixed(1)}" height="${Math.max(outH, item.total_out > 0 ? 2 : 0)}" rx="3" fill="oklch(var(--er))" />
          <text x="${cx.toFixed(1)}" y="${height - 14}" text-anchor="middle" font-size="10" fill="currentColor" opacity="0.65">${escapeHtml(shortLabel)}</text>
        </g>
      `;
    })
    .join('');

  container.innerHTML = `
    <div class="w-full overflow-x-auto">
      <svg viewBox="0 0 ${width} ${height}" class="w-full h-64 min-w-[460px]" role="img" aria-label="Biểu đồ dòng tiền theo thời gian">
        ${yTicks}
        ${barsSvg}
      </svg>
    </div>
  `;
}

async function loadStats() {
  try {
    const params = new URLSearchParams();
    params.set('preset', state.stats.preset);
    if (state.stats.preset === 'custom') {
      if (state.stats.from) params.set('from', state.stats.from);
      if (state.stats.to) params.set('to', state.stats.to);
    }
    if (state.stats.bank_code) params.set('bank_code', state.stats.bank_code);
    params.set('tz', state.settings.default_timezone || '+07:00');

    const data = await apiFetch(`/api/stats?${params.toString()}`);
    const cur = state.settings.default_currency || 'VND';
    const s = data.summary;

    $('#kpi-in').textContent = `+${formatMoney(s.total_in, cur)}`;
    $('#kpi-in-count').textContent = `${s.count_in} giao dịch vào`;
    $('#kpi-out').textContent = `-${formatMoney(s.total_out, cur)}`;
    $('#kpi-out-count').textContent = `${s.count_out} giao dịch ra`;

    const netEl = $('#kpi-net');
    netEl.textContent = `${s.net >= 0 ? '+' : '-'}${formatMoney(Math.abs(s.net), cur)}`;
    netEl.className = `text-2xl font-bold tabular-nums tracking-tight ${s.net >= 0 ? 'text-success' : 'text-error'}`;

    $('#kpi-count').textContent = String(s.total_count);
    $('#kpi-range-label').textContent = `Preset: ${data.range.preset} (${data.range.tz})`;

    renderStatsChart(data.series, cur);

    const tbody = $('#stats-by-bank-body');
    if (!data.by_bank || data.by_bank.length === 0) {
      tbody.innerHTML = '<tr><td colspan="4" class="text-center opacity-55 py-8">Chưa có dữ liệu</td></tr>';
    } else {
      tbody.innerHTML = data.by_bank
        .map(
          (b) => `
          <tr>
            <td>
              <div class="font-medium text-xs">${escapeHtml(b.bank_name)}</div>
              <div class="text-[11px] opacity-55">${escapeHtml(b.bank_code)}</div>
            </td>
            <td class="text-right tabular-nums text-xs text-success font-medium">+${escapeHtml(formatMoney(b.total_in, ''))}</td>
            <td class="text-right tabular-nums text-xs text-error font-medium">-${escapeHtml(formatMoney(b.total_out, ''))}</td>
            <td class="text-right tabular-nums text-xs opacity-75">${escapeHtml(b.count)}</td>
          </tr>
        `,
        )
        .join('');
    }
  } catch (err) {
    if (err.message !== 'Unauthorized') showToast(err.message, 'error');
  }
}

// ---- TAB 2: TRANSACTIONS ----
async function loadTransactions() {
  try {
    const params = new URLSearchParams();
    params.set('page', String(state.tx.page));
    params.set('limit', String(state.tx.limit));
    if (state.tx.q) params.set('q', state.tx.q);
    if (state.tx.bank_code) params.set('bank_code', state.tx.bank_code);
    if (state.tx.direction) params.set('direction', state.tx.direction);
    if (state.tx.preset && state.tx.preset !== 'all') params.set('preset', state.tx.preset);
    params.set('tz', state.settings.default_timezone || '+07:00');

    const data = await apiFetch(`/api/transactions?${params.toString()}`);
    const cur = state.settings.default_currency || 'VND';

    $('#tx-sum-in').textContent = `+${formatMoney(data.totals.total_in, cur)}`;
    $('#tx-sum-out').textContent = `-${formatMoney(data.totals.total_out, cur)}`;
    $('#tx-sum-net').textContent = `${data.totals.net >= 0 ? '+' : '-'}${formatMoney(Math.abs(data.totals.net), cur)}`;
    $('#tx-total-label').textContent = `${data.pagination.total} giao dịch`;
    $('#tx-page-info').textContent = `Trang ${data.pagination.page} / ${data.pagination.total_pages}`;
    $('#tx-prev').disabled = data.pagination.page <= 1;
    $('#tx-next').disabled = data.pagination.page >= data.pagination.total_pages;

    const tbody = $('#tx-table-body');
    if (!data.items || data.items.length === 0) {
      tbody.innerHTML =
        '<tr><td colspan="6" class="text-center py-10 opacity-55">Không tìm thấy giao dịch nào.</td></tr>';
      return;
    }

    tbody.innerHTML = data.items
      .map((tx) => {
        const isIn = tx.direction === 'in';
        const metaBadges = [
          tx.code ? `<span class="badge badge-primary badge-outline badge-xs">code: ${escapeHtml(tx.code)}</span>` : '',
          tx.bank_sender ? `<span class="badge badge-ghost badge-xs">👤 ${escapeHtml(tx.bank_sender)}</span>` : '',
          tx.bank_txid ? `<span class="badge badge-ghost badge-xs mono-box">#${escapeHtml(tx.bank_txid)}</span>` : '',
          tx.account_number ? `<span class="badge badge-ghost badge-xs">STK: ${escapeHtml(tx.account_number)}</span>` : '',
        ]
          .filter(Boolean)
          .join(' ');

        return `
          <tr class="hover">
            <td class="whitespace-nowrap">
              <div class="font-medium text-xs tabular-nums">${escapeHtml(formatDateTime(tx.tx_time))}</div>
              ${tx.tx_time_raw ? `<div class="text-[11px] opacity-55">${escapeHtml(tx.tx_time_raw)}</div>` : ''}
            </td>
            <td class="whitespace-nowrap">
              <span class="badge badge-ghost border border-base-300 badge-sm font-medium">${escapeHtml(tx.bank_name)}</span>
            </td>
            <td class="text-right whitespace-nowrap font-semibold tabular-nums ${isIn ? 'text-success' : 'text-error'}">
              ${isIn ? '+' : '-'}${escapeHtml(formatMoney(tx.amount, tx.currency))}
            </td>
            <td class="max-w-md">
              <div class="text-xs line-clamp-2">${escapeHtml(tx.content || '—')}</div>
              ${metaBadges ? `<div class="flex flex-wrap gap-1 mt-1">${metaBadges}</div>` : ''}
            </td>
            <td class="text-right whitespace-nowrap text-xs tabular-nums opacity-75">
              ${tx.balance !== null && tx.balance !== undefined ? escapeHtml(formatMoney(tx.balance, tx.currency)) : '—'}
            </td>
            <td class="text-right whitespace-nowrap">
              <button type="button" class="btn btn-ghost btn-xs" data-action="view-tx" data-id="${tx.id}">Chi tiết</button>
              <button type="button" class="btn btn-ghost btn-xs text-error" data-action="del-tx" data-id="${tx.id}">Xóa</button>
            </td>
          </tr>
        `;
      })
      .join('');
  } catch (err) {
    if (err.message !== 'Unauthorized') showToast(err.message, 'error');
  }
}

async function openTransactionDetail(id) {
  try {
    const data = await apiFetch(`/api/transactions/${id}`);
    const tx = data.transaction;
    const isIn = tx.direction === 'in';
    const rows = [
      ['ID', `#${tx.id}`],
      ['Ngân hàng', `${tx.bank_name} (${tx.bank_code})`],
      ['Thời gian (ISO)', `${formatDateTime(tx.tx_time)} (${tx.tx_time})`],
      ['Thời gian gốc', tx.tx_time_raw || '—'],
      ['Số tiền', `${isIn ? '+' : '-'}${formatMoney(tx.amount, tx.currency)} (${tx.direction})`],
      ['Số dư hiện tại', tx.balance !== null && tx.balance !== undefined ? formatMoney(tx.balance, tx.currency) : '—'],
      ['Số tài khoản', tx.account_number || '—'],
      ['Mã đặc thù (code)', tx.code || '—'],
      ['Mã GD ngân hàng (bank_txid)', tx.bank_txid || '—'],
      ['Người gửi / đối tác (bank_sender)', tx.bank_sender || '—'],
      ['Nội dung', tx.content || '—'],
      ['SHA-256 Hash', tx.raw_hash],
    ];

    $('#tx-detail-body').innerHTML = `
      <div class="divide-y divide-base-300/70 border border-base-300 rounded-box">
        ${rows
          .map(
            ([k, v]) => `
          <div class="grid grid-cols-3 gap-2 px-3 py-2 text-xs">
            <div class="opacity-65 font-medium">${escapeHtml(k)}</div>
            <div class="col-span-2 break-all">${escapeHtml(v)}</div>
          </div>
        `,
          )
          .join('')}
      </div>
      ${
        data.hook_event
          ? `
        <div class="pt-2">
          <div class="text-xs font-medium opacity-70 mb-1">Raw Notification (Hook Event #${data.hook_event.id})</div>
          <pre class="bg-base-200 p-3 rounded-box mono-box whitespace-pre-wrap break-all text-xs border border-base-300">${escapeHtml(data.hook_event.raw_text)}</pre>
        </div>
      `
          : ''
      }
    `;
    $('#dialog-tx-detail').showModal();
  } catch (err) {
    showToast(err.message, 'error');
  }
}

// ---- TAB 2.5: AWAITING TRANSACTIONS ----
function updateAwaitingBadges(counts) {
  const n = Number(counts?.pending || 0);
  for (const id of ['#nav-awaiting-badge', '#mobile-awaiting-badge']) {
    const el = $(id);
    if (!el) continue;
    el.textContent = String(n);
    el.classList.toggle('hidden', n === 0);
  }
  $('#aw-cnt-total').textContent = String(counts?.total || 0);
  $('#aw-cnt-pending').textContent = String(counts?.pending || 0);
  $('#aw-cnt-matched').textContent = String(counts?.matched || 0);
  $('#aw-cnt-expired').textContent = String(counts?.expired || 0);
  $('#aw-cnt-cancelled').textContent = String(counts?.cancelled || 0);
}

function awaitingStatusBadgeHtml(status) {
  const map = {
    pending: 'badge-info',
    matched: 'badge-success',
    expired: 'badge-warning',
    cancelled: 'badge-ghost',
  };
  return `<span class="badge ${map[status] || 'badge-ghost'} badge-sm font-medium">${escapeHtml(status)}</span>`;
}

function showAwaitingQrModal(res) {
  const aw = res.awaiting_transaction || res;
  $('#aw-qr-image').src = res.qr_code || '';
  $('#aw-qr-amount').textContent = formatMoney(res.expected_amount ?? aw.expected_amount, aw.currency || 'VND');
  $('#aw-qr-code').textContent = res.code || aw.code || '';
  const badge = $('#aw-qr-badge');
  badge.textContent = res.is_vietqr ? 'VietQR chuẩn NAPAS' : 'QR thanh toán';
  badge.className = `badge badge-sm ${res.is_vietqr ? 'badge-success' : 'badge-warning'}`;

  const bankAcc = res.bank_account;
  const rows = [
    ['Trạng thái', aw.status || 'pending'],
    ['Hết hạn lúc', formatDateTime(res.expires_at || aw.expires_at)],
    ['Ngân hàng', bankAcc ? `${bankAcc.bank_name} (${bankAcc.bank_code}${bankAcc.bank_bin ? ` · BIN ${bankAcc.bank_bin}` : ''})` : (aw.bank_code || 'Bất kỳ')],
    ['Số tài khoản (STK)', bankAcc?.account_number || 'Chưa cấu hình STK'],
    ['Chủ tài khoản', bankAcc?.account_holder || '—'],
    ['Webhook URL', aw.webhook_url ? `${aw.webhook_method || 'POST'} ${aw.webhook_url}` : 'Không cấu hình'],
  ];

  $('#aw-qr-meta').innerHTML = rows
    .map(
      ([k, v]) => `
      <div class="grid grid-cols-3 gap-2 px-3 py-2">
        <div class="opacity-65 font-medium">${escapeHtml(k)}</div>
        <div class="col-span-2 break-all">${escapeHtml(v)}</div>
      </div>
    `,
    )
    .join('');

  $('#dialog-awaiting-qr').showModal();
}

async function loadAwaitingTransactions() {
  try {
    const params = new URLSearchParams();
    params.set('page', String(state.awaiting.page));
    params.set('limit', String(state.awaiting.limit));
    if (state.awaiting.status) params.set('status', state.awaiting.status);
    if (state.awaiting.q) params.set('q', state.awaiting.q);

    const data = await apiFetch(`/api/awaiting-transactions?${params.toString()}`);
    updateAwaitingBadges(data.counts);

    $('#awaiting-page-info').textContent = `Trang ${data.pagination.page} / ${data.pagination.total_pages}`;
    $('#awaiting-prev').disabled = data.pagination.page <= 1;
    $('#awaiting-next').disabled = data.pagination.page >= data.pagination.total_pages;

    const tbody = $('#awaiting-table-body');
    if (!data.items || data.items.length === 0) {
      tbody.innerHTML =
        '<tr><td colspan="7" class="text-center py-10 opacity-55">Chưa có lệnh chờ chuyển khoản nào. Bấm "+ Tạo lệnh chờ CK" để tạo mới!</td></tr>';
      return;
    }

    tbody.innerHTML = data.items
      .map((aw) => {
        const whInfo = aw.webhook_url
          ? `<div class="mono-box text-[11px] truncate max-w-[220px]" title="${escapeHtml(aw.webhook_url)}"><span class="font-semibold">${escapeHtml(aw.webhook_method)}</span> ${escapeHtml(aw.webhook_url)}</div>
             ${aw.webhook_status ? `<div class="text-[11px] ${aw.webhook_status >= 200 && aw.webhook_status < 300 ? 'text-success' : 'text-error'}">HTTP ${escapeHtml(aw.webhook_status)}</div>` : ''}
             ${aw.webhook_error ? `<div class="text-[11px] text-error truncate max-w-[220px]" title="${escapeHtml(aw.webhook_error)}">⚠ ${escapeHtml(aw.webhook_error)}</div>` : ''}`
          : '<span class="text-xs opacity-50">—</span>';

        return `
          <tr class="hover">
            <td class="whitespace-nowrap text-xs opacity-60 tabular-nums">#${aw.id}</td>
            <td class="whitespace-nowrap">
              <code class="px-1.5 py-0.5 rounded bg-base-200 border border-base-300 font-mono text-xs font-semibold">${escapeHtml(aw.code)}</code>
              ${aw.matched_transaction_id ? `<div class="text-[11px] text-success mt-0.5">→ TX #${aw.matched_transaction_id}</div>` : ''}
            </td>
            <td class="text-right whitespace-nowrap font-semibold tabular-nums text-xs">
              ${escapeHtml(formatMoney(aw.expected_amount, aw.currency))}
            </td>
            <td class="whitespace-nowrap text-xs">
              ${aw.bank_code ? `<span class="badge badge-ghost border border-base-300 badge-sm mono-box">${escapeHtml(aw.bank_code)}</span>` : '<span class="opacity-55">Bất kỳ</span>'}
            </td>
            <td class="whitespace-nowrap">
              ${awaitingStatusBadgeHtml(aw.status)}
              <div class="text-[11px] opacity-60 mt-0.5 tabular-nums">Hết hạn: ${escapeHtml(formatDateTime(aw.expires_at))}</div>
            </td>
            <td>${whInfo}</td>
            <td class="text-right whitespace-nowrap">
              <div class="flex justify-end gap-1">
                <button type="button" class="btn btn-outline border-base-300 btn-xs" data-action="view-aw-qr" data-id="${aw.id}">QR</button>
                ${aw.status === 'pending' ? `<button type="button" class="btn btn-ghost btn-xs text-warning" data-action="cancel-aw" data-id="${aw.id}">Hủy</button>` : ''}
                <button type="button" class="btn btn-ghost btn-xs text-error" data-action="del-aw" data-id="${aw.id}">Xóa</button>
              </div>
            </td>
          </tr>
        `;
      })
      .join('');
  } catch (err) {
    if (err.message !== 'Unauthorized') showToast(err.message, 'error');
  }
}

// ---- TAB 3: HOOK EVENTS ----
function updateUnmatchedBadges(counts) {
  const n = Number(counts?.unmatched || 0);
  for (const id of ['#nav-unmatched-badge', '#mobile-unmatched-badge']) {
    const el = $(id);
    if (!el) continue;
    el.textContent = String(n);
    el.classList.toggle('hidden', n === 0);
  }
  $('#ev-cnt-total').textContent = String(counts?.total || 0);
  $('#ev-cnt-unmatched').textContent = String(counts?.unmatched || 0);
  $('#ev-cnt-parsed').textContent = String(counts?.parsed || 0);
  $('#ev-cnt-duplicate').textContent = String(counts?.duplicate || 0);
  $('#ev-cnt-error').textContent = String(counts?.error || 0);
}

function statusBadgeHtml(status) {
  const map = {
    parsed: 'badge-success',
    unmatched: 'badge-warning',
    duplicate: 'badge-info',
    error: 'badge-error',
  };
  return `<span class="badge ${map[status] || 'badge-ghost'} badge-sm font-medium">${escapeHtml(status)}</span>`;
}

async function loadEvents() {
  try {
    const params = new URLSearchParams();
    params.set('page', String(state.events.page));
    params.set('limit', String(state.events.limit));
    if (state.events.status) params.set('status', state.events.status);
    if (state.events.q) params.set('q', state.events.q);

    const data = await apiFetch(`/api/events?${params.toString()}`);
    updateUnmatchedBadges(data.counts);

    $('#events-page-info').textContent = `Trang ${data.pagination.page} / ${data.pagination.total_pages}`;
    $('#events-prev').disabled = data.pagination.page <= 1;
    $('#events-next').disabled = data.pagination.page >= data.pagination.total_pages;

    const tbody = $('#events-table-body');
    if (!data.items || data.items.length === 0) {
      tbody.innerHTML =
        '<tr><td colspan="5" class="text-center py-10 opacity-55">Chưa có hook event nào. Hãy bấm "+ Test gửi Webhook" để thử ngay!</td></tr>';
      return;
    }

    tbody.innerHTML = data.items
      .map(
        (ev) => `
        <tr class="hover">
          <td class="whitespace-nowrap text-xs opacity-60 tabular-nums">#${ev.id}</td>
          <td class="whitespace-nowrap text-xs tabular-nums">${escapeHtml(formatDateTime(ev.received_at))}</td>
          <td class="whitespace-nowrap">
            ${statusBadgeHtml(ev.status)}
            ${ev.matched_bank_code ? `<div class="text-[11px] opacity-60 mt-0.5">${escapeHtml(ev.matched_bank_code)}</div>` : ''}
          </td>
          <td class="max-w-lg">
            <div class="mono-box text-xs break-all line-clamp-2">${escapeHtml(ev.raw_text)}</div>
            ${ev.error_message ? `<div class="text-xs text-error mt-1">⚠ ${escapeHtml(ev.error_message)}</div>` : ''}
            ${ev.transaction_id ? `<div class="text-[11px] opacity-55 mt-0.5">→ Transaction #${ev.transaction_id}</div>` : ''}
          </td>
          <td class="text-right whitespace-nowrap">
            <div class="flex justify-end flex-wrap gap-1">
              <button type="button" class="btn btn-primary btn-xs" data-action="copy-prompt" data-id="${ev.id}" title="Copy AI Prompt để dán vào ChatGPT/Gemini/Claude">📋 Copy AI Prompt</button>
              <button type="button" class="btn btn-ghost btn-xs" data-action="view-prompt" data-id="${ev.id}">Xem</button>
              <button type="button" class="btn btn-outline border-base-300 btn-xs" data-action="reparse-event" data-id="${ev.id}">↻ Parse</button>
              <button type="button" class="btn btn-ghost btn-xs text-error" data-action="del-event" data-id="${ev.id}">✕</button>
            </div>
          </td>
        </tr>
      `,
      )
      .join('');
  } catch (err) {
    if (err.message !== 'Unauthorized') showToast(err.message, 'error');
  }
}

async function handleEventPrompt(eventId, copyImmediately) {
  try {
    const data = await apiFetch(`/api/events/${eventId}/prompt`);
    state.lastPromptRaw = data.raw_text;
    if (copyImmediately) {
      await copyText(data.prompt, 'Đã copy AI Prompt! Dán vào ChatGPT/Gemini/Claude rồi copy JSON vào Cài đặt.');
    } else {
      $('#prompt-modal-text').value = data.prompt;
      $('#dialog-prompt').showModal();
    }
  } catch (err) {
    showToast(err.message, 'error');
  }
}

// ---- TAB 4: SETTINGS & BANKS ----
function isAppleMobileDevice() {
  const ua = navigator.userAgent || '';
  return /iPhone|iPad|iPod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

function updateIosBaseUrlWarning() {
  const input = $('#ios-shortcut-base-url');
  const warn = $('#ios-baseurl-warning');
  if (!input || !warn) return;
  const val = input.value.trim();
  const isLocal = /^https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0)(:\d+)?(\/|$)/i.test(val);
  warn.classList.toggle('hidden', !isLocal);
}

function renderIosShortcutCard(info) {
  if (!info) return;
  const isAppleMobile = isAppleMobileDevice();
  const deviceBadge = $('#ios-device-badge');
  if (deviceBadge) {
    deviceBadge.textContent = isAppleMobile
      ? '✓ Đang mở trên iPhone/iPad'
      : 'Mở trên iPhone để cài 1 chạm';
    deviceBadge.className = isAppleMobile
      ? 'badge badge-success badge-xs font-medium'
      : 'badge badge-primary badge-outline badge-xs font-medium';
  }

  const qrBox = $('#ios-desktop-qr-box');
  if (qrBox) {
    qrBox.classList.toggle('hidden', isAppleMobile);
  }
  const qrImg = $('#ios-setup-qr-img');
  if (qrImg) {
    if (info.setup_qr_code) {
      qrImg.src = info.setup_qr_code;
      qrImg.classList.remove('hidden');
    } else {
      qrImg.classList.add('hidden');
    }
  }
  const setupPageEl = $('#ios-setup-page-url');
  if (setupPageEl) {
    setupPageEl.textContent = info.setup_page_url || '';
  }

  const keyStatus = $('#ios-apikey-status');
  if (keyStatus) {
    keyStatus.textContent = info.api_key_configured ? 'API_KEY sẵn sàng' : 'Chưa có API_KEY';
    keyStatus.className = info.api_key_configured
      ? 'badge badge-success badge-outline badge-xs font-medium'
      : 'badge badge-error badge-xs font-medium';
  }

  const shortcutName = info.shortcut_name || 'TingTing-Forward';
  for (const sel of ['#ios-shortcut-name-inline', '#ios-step1-name', '#ios-copy-shortcut-name']) {
    const el = $(sel);
    if (el) el.textContent = shortcutName;
  }

  const nameInput = $('#ios-shortcut-name-input');
  if (nameInput && document.activeElement !== nameInput) {
    nameInput.value = shortcutName;
  }
  const icloudInput = $('#ios-shortcut-icloud-url');
  if (icloudInput && document.activeElement !== icloudInput) {
    icloudInput.value = info.icloud_url || '';
  }

  const baseUrlInput = $('#ios-shortcut-base-url');
  if (baseUrlInput && !baseUrlInput.value.trim()) {
    state.iosShortcut.baseUrl = info.recommended_base_url || window.location.origin;
    baseUrlInput.value = state.iosShortcut.baseUrl;
  }
  updateIosBaseUrlWarning();

  const installBtn = $('#btn-ios-install-primary');
  const fallbackBtn = $('#btn-ios-download-fallback');
  const modeBadge = $('#ios-install-mode-badge');
  const step1Desc = $('#ios-step1-desc');
  const configDetails = $('#ios-icloud-config-details');

  if (info.icloud_url) {
    if (modeBadge) {
      modeBadge.textContent = 'iCloud Link · 1 chạm';
      modeBadge.className = 'badge badge-success badge-outline badge-xs font-medium';
    }
    if (step1Desc) {
      step1Desc.textContent =
        'Bấm nút bên dưới trên Safari iPhone để mở thẳng màn hình Thêm phím tắt (Apple iCloud Link).';
    }
    if (installBtn) {
      installBtn.href = info.icloud_url;
      installBtn.target = '_blank';
      installBtn.rel = 'noopener noreferrer';
      installBtn.removeAttribute('download');
      installBtn.textContent = '📲 Cài đặt Shortcut (iCloud Link)';
    }
    if (fallbackBtn) {
      fallbackBtn.href = info.fallback_download_url || '/web/assets/TingTing-Forward.shortcut';
      fallbackBtn.classList.toggle('hidden', !info.fallback_available);
    }
  } else {
    if (modeBadge) {
      modeBadge.textContent = 'File .shortcut đã ký';
      modeBadge.className = 'badge badge-warning badge-outline badge-xs font-medium';
    }
    if (step1Desc) {
      step1Desc.textContent =
        'Chưa gắn iCloud Link — bạn có thể tải trực tiếp file .shortcut đã ký Apple bên dưới (chạm mở trong Tệp/Files), hoặc dán iCloud Share Link ở hộp cấu hình để cài 1 chạm trực tiếp từ Safari.';
    }
    if (installBtn) {
      installBtn.href = info.fallback_download_url || '/web/assets/TingTing-Forward.shortcut';
      installBtn.removeAttribute('target');
      installBtn.removeAttribute('rel');
      installBtn.setAttribute('download', 'TingTing-Forward.shortcut');
      installBtn.textContent = '📲 Tải TingTing-Forward.shortcut';
    }
    if (fallbackBtn) {
      fallbackBtn.classList.add('hidden');
    }
    if (configDetails && !configDetails.dataset.userToggled) {
      configDetails.open = true;
    }
  }

  const autoBtn = $('#btn-ios-autoconfig');
  const testBtn = $('#btn-ios-test-run');
  if (autoBtn) autoBtn.disabled = !info.api_key_configured;
  if (testBtn) testBtn.disabled = !info.api_key_configured;
}

async function loadIosShortcutInfo(explicitBaseUrl = '') {
  try {
    const base = (explicitBaseUrl || state.iosShortcut.baseUrl || window.location.origin || '').trim();
    const params = new URLSearchParams();
    if (base) params.set('base_url', base);
    const data = await apiFetch(`/api/ios-shortcut/info?${params.toString()}`);
    state.iosShortcut.info = data;
    renderIosShortcutCard(data);
  } catch (err) {
    if (err.message !== 'Unauthorized') showToast(err.message, 'error');
  }
}

async function triggerIosShortcutUrl(mode = 'autoconfig') {
  const baseUrl = ($('#ios-shortcut-base-url')?.value || window.location.origin || '').trim();
  const shortcutName =
    ($('#ios-shortcut-name-input')?.value || state.settings.ios_shortcut_name || 'TingTing-Forward').trim();
  if (!baseUrl) {
    showToast('Vui lòng nhập Base URL trước.', 'warning');
    return;
  }
  try {
    const data = await apiFetch('/api/ios-shortcut/autoconfig', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        base_url: baseUrl,
        shortcut_name: shortcutName,
      }),
    });
    const targetUrl = mode === 'test' ? data.test_run_url : data.autoconfig_url;
    showToast(
      mode === 'test'
        ? `Đang mở "${data.shortcut_name}" để gửi thử 1 tin nhắn về Hook Events...`
        : `Đang mở "${data.shortcut_name}" để tự động lưu Webhook URL & API_KEY...`,
      'info',
    );
    window.location.href = targetUrl;
  } catch (err) {
    showToast(err.message, 'error');
  }
}

function renderWebhookSnippet() {
  const origin = window.location.origin;
  $('#webhook-curl-snippet').textContent = `# Cách 1: Header X-Api-Key
curl -X POST "${origin}/webhook/raw" \\
  -H "X-Api-Key: <YOUR_API_KEY>" \\
  -H "Content-Type: text/plain; charset=utf-8" \\
  --data-raw '${SAMPLE_VIETINBANK_RAW}'

# Cách 2: Bearer Token
curl -X POST "${origin}/webhook/raw" \\
  -H "Authorization: Bearer <YOUR_API_KEY>" \\
  -H "Content-Type: application/json" \\
  -d '{"raw": "..."}'

# Cách 3: Query param (?api_key=)
curl -X POST "${origin}/webhook/raw?api_key=<YOUR_API_KEY>" \\
  -H "Content-Type: text/plain; charset=utf-8" \\
  --data-raw '...'`;
}

async function loadSettingsAndBanks() {
  try {
    const reqs = [apiFetch('/api/settings'), apiFetch('/api/banks')];
    if (state.vietqrBanks.length === 0) {
      reqs.push(apiFetch('/api/vietqr-banks'));
    }
    const [settingsRes, banksRes, vietqrRes] = await Promise.all(reqs);
    state.settings = settingsRes.settings;
    state.banks = banksRes.items || [];
    if (vietqrRes?.items) {
      state.vietqrBanks = vietqrRes.items;
      const binSel = $('#bank-account-bin');
      if (binSel) {
        binSel.innerHTML = '<option value="">Tự động nhận diện theo bank_code</option>';
        for (const vb of state.vietqrBanks) {
          const opt = document.createElement('option');
          opt.value = vb.bin;
          opt.textContent = `${vb.shortName} (${vb.code}) — BIN ${vb.bin}`;
          binSel.appendChild(opt);
        }
      }
    }
    syncBankDropdowns();

    $('#setting-normalize-int').checked = Boolean(state.settings.normalize_amount_integer);
    $('#setting-tz').value = state.settings.default_timezone || '+07:00';
    $('#setting-currency').value = state.settings.default_currency || 'VND';
    renderWebhookSnippet();
    loadIosShortcutInfo();

    $('#banks-count-label').textContent = `${state.banks.length} bank`;
    const tbody = $('#banks-table-body');
    if (state.banks.length === 0) {
      tbody.innerHTML =
        '<tr><td colspan="8" class="text-center py-8 opacity-55">Chưa có ngân hàng nào. Copy AI Prompt từ Hook Events hoặc bấm "Nạp mẫu VietinBank" ở trên!</td></tr>';
      return;
    }

    tbody.innerHTML = state.banks
      .map((b) => {
        const normOpt = b.regex_settings?.amount_options?.normalize_to_integer;
        const normLabel =
          normOpt === true ? 'Có (riêng)' : normOpt === false ? 'Không (riêng)' : 'Mặc định';
        const accHtml = b.account_number
          ? `<div class="mono-box text-xs font-medium">${escapeHtml(b.account_number)}</div>
             <div class="text-[11px] opacity-65">${escapeHtml(b.account_holder || '—')}${b.bank_bin ? ` · <span class="text-success">VietQR</span>` : ''}</div>`
          : `<span class="text-xs opacity-50">Chưa cấu hình</span>`;
        return `
          <tr class="hover">
            <td>
              <div class="font-medium">${escapeHtml(b.bank_name)}</div>
              <div class="text-[11px] opacity-55 tabular-nums">${escapeHtml(b.tx_count ?? 0)} GD · ${escapeHtml(b.event_count ?? 0)} events</div>
            </td>
            <td class="mono-box text-xs">${escapeHtml(b.bank_code)}</td>
            <td>${accHtml}</td>
            <td class="tabular-nums text-xs">${escapeHtml(b.priority)}</td>
            <td class="text-xs opacity-80">${escapeHtml(normLabel)}</td>
            <td>
              <input
                type="checkbox"
                class="toggle toggle-warning toggle-xs"
                data-action="toggle-ignore-unmatched"
                data-id="${b.id}"
                ${b.ignore_unmatched_events ? 'checked' : ''}
                title="Bỏ qua events khớp nhận diện bank này nhưng không khớp regex giao dịch"
                aria-label="Bỏ qua events unmatch cho ${escapeHtml(b.bank_name)}"
              />
            </td>
            <td>
              <input
                type="checkbox"
                class="toggle toggle-primary toggle-xs"
                data-action="toggle-bank"
                data-id="${b.id}"
                ${b.enabled ? 'checked' : ''}
                aria-label="Bật/tắt ${escapeHtml(b.bank_name)}"
              />
            </td>
            <td class="text-right whitespace-nowrap">
              <button type="button" class="btn btn-outline border-base-300 btn-xs" data-action="edit-bank-account" data-id="${b.id}">Tài khoản</button>
              <button type="button" class="btn btn-ghost btn-xs" data-action="edit-bank" data-id="${b.id}">Sửa JSON</button>
              <button type="button" class="btn btn-ghost btn-xs text-warning" data-action="clean-bank" data-id="${b.id}">Dọn dẹp</button>
              <button type="button" class="btn btn-ghost btn-xs text-error" data-action="del-bank" data-id="${b.id}">Xóa</button>
            </td>
          </tr>
        `;
      })
      .join('');
  } catch (err) {
    if (err.message !== 'Unauthorized') showToast(err.message, 'error');
  }
}

async function testBankRegexJson() {
  const jsonText = $('#bank-import-json').value.trim();
  const rawText = $('#bank-test-raw').value.trim();
  const resultBox = $('#bank-test-result');
  if (!jsonText) {
    showToast('Vui lòng dán JSON cấu hình bank trước.', 'warning');
    return;
  }
  try {
    const data = await apiFetch('/api/banks/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ config: jsonText, raw_text: rawText }),
    });
    resultBox.classList.remove('hidden');

    if (!data.matched) {
      resultBox.innerHTML = `<div class="text-warning font-semibold">⚠ Không khớp regex với raw text mẫu.</div>`;
      return;
    }
    if (!data.ok) {
      resultBox.innerHTML = `<div class="text-error font-semibold">✕ Lỗi parse: ${escapeHtml(data.error)}</div>`;
      return;
    }

    const tx = data.transaction;
    const rows = [
      ['Ngân hàng', `${tx.bank_name} (${tx.bank_code})`],
      ['Thời gian', `${formatDateTime(tx.tx_time)} (raw: ${tx.tx_time_raw || '—'})`],
      ['Chiều & Số tiền', `${tx.direction === 'in' ? '+' : '-'}${formatMoney(tx.amount, tx.currency)} (${tx.direction})`],
      ['Số dư', tx.balance !== null && tx.balance !== undefined ? formatMoney(tx.balance, tx.currency) : 'null (đã che / không có)'],
      ['Số tài khoản', tx.account_number || 'null'],
      ['Nội dung', tx.content || 'null'],
      ['Code đặc thù', tx.code || 'null'],
      ['Bank TxID', tx.bank_txid || 'null'],
      ['Người gửi', tx.bank_sender || 'null'],
    ];

    resultBox.innerHTML = `
      <div class="text-success font-semibold">✓ Parse thành công!</div>
      <div class="grid grid-cols-1 gap-1 pt-1">
        ${rows
          .map(
            ([k, v]) => `
          <div class="flex gap-2">
            <span class="opacity-65 min-w-[110px]">${escapeHtml(k)}:</span>
            <span class="font-medium break-all">${escapeHtml(v)}</span>
          </div>
        `,
          )
          .join('')}
      </div>
      ${
        data.warnings?.length
          ? `<div class="text-warning pt-1">⚠ ${escapeHtml(data.warnings.join('; '))}</div>`
          : ''
      }
    `;
  } catch (err) {
    resultBox.classList.remove('hidden');
    resultBox.innerHTML = `<div class="text-error font-semibold">✕ ${escapeHtml(err.message)}</div>`;
  }
}

async function importBankJson({ reparseAfter = false } = {}) {
  const jsonText = $('#bank-import-json').value.trim();
  if (!jsonText) {
    showToast('Vui lòng dán JSON cấu hình bank trước.', 'warning');
    return;
  }
  try {
    const res = await apiFetch('/api/banks/import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ json: jsonText }),
    });
    const summary = res.results.map((r) => `${r.bank.bank_name} (${r.action})`).join(', ');
    showToast(`Đã lưu bank: ${summary}`, 'success');
    await loadSettingsAndBanks();

    if (reparseAfter) {
      const rp = await apiFetch('/api/events/reparse-unmatched', { method: 'POST' });
      showToast(
        `Re-parse xong ${rp.processed} events: ${rp.parsed} parsed, ${rp.duplicate} duplicate, ${rp.unmatched} unmatched.`,
        'info',
      );
      await loadEvents();
    }
  } catch (err) {
    showToast(err.message, 'error');
  }
}

// ---- TAB 5: LLMS / API INTEGRATION GUIDE ----
function getEffectiveLlmsBaseUrl() {
  const raw = (state.llms.baseUrl || window.location.origin || 'http://localhost:3000').trim();
  return raw.replace(/\/+$/, '') || 'http://localhost:3000';
}

function buildBanksContextSection(banks) {
  if (!banks || banks.length === 0) {
    return `## Configured Banks in This Instance\n\n- No banks configured yet. Import one via \`POST /api/banks/import\` or in WebUI (\`/web\` -> Settings).\n`;
  }
  const lines = banks.map((b) => {
    const accPart = b.account_number
      ? `, account_number: \`${b.account_number}\`${b.account_holder ? ` (${b.account_holder})` : ''}${b.bank_bin ? `, bank_bin: \`${b.bank_bin}\`` : ''}`
      : '';
    return `- \`${b.bank_code}\` (${b.bank_name}) — priority: ${b.priority}, enabled: ${b.enabled ? 'true' : 'false'}, ignore_unmatched_events: ${b.ignore_unmatched_events ? 'true' : 'false'}${accPart}`;
  });
  return `## Configured Banks in This Instance\n\n${lines.join('\n')}\n`;
}

function buildLlmsIntegrationDoc() {
  const baseUrl = getEffectiveLlmsBaseUrl();
  const mode = state.llms.mode || 'full';
  const tz = state.settings.default_timezone || '+07:00';
  const cur = state.settings.default_currency || 'VND';
  const banksSection = state.llms.includeBanks ? `\n${buildBanksContextSection(state.banks)}` : '';

  if (mode === 'webhook') {
    return `# TingTing — Webhook Ingestion API (llms.txt)

> Forward raw bank SMS, email, or mobile app notifications into TingTing for automatic parsing, deduplication, and storage.

## Base URL & Authentication
- Base URL: \`${baseUrl}\`
- Endpoint: \`POST ${baseUrl}/webhook/raw\`
- Auth secret: \`TINGTING_API_KEY\` (server env \`API_KEY\`). Do NOT use \`ADMIN_PASSWORD\` here.
- Accepted auth locations (checked in order):
  1. Header: \`X-Api-Key: <API_KEY>\` (recommended)
  2. Header: \`Authorization: Bearer <API_KEY>\`
  3. Query param: \`?api_key=<API_KEY>\`

## Request Formats
Send the raw notification text using any of these \`Content-Type\` values:
- \`text/plain; charset=utf-8\` — raw message as request body (recommended)
- \`application/json\` — JSON string or object containing one of \`raw\`, \`text\`, \`message\`, \`body\`, \`content\`
- \`application/x-www-form-urlencoded\` — form field \`raw\`, \`text\`, \`message\`, \`body\`, or \`content\`

## Response Semantics (Idempotent & Safe for Retries)
TingTing normalizes \`\\r\\n -> \\n\`, trims outer whitespace, and hashes with SHA-256 (\`raw_hash\`).
- \`201 Created\` \`{ "ok": true, "status": "parsed", "event_id": 12, "transaction_id": 8, "transaction": { ... } }\`
- \`200 OK\` \`{ "ok": true, "status": "duplicate", "duplicate": true, "event_id": 13, "transaction_id": 8 }\` — safe, do NOT retry.
- \`200 OK\` \`{ "ok": true, "status": "ignored", "ignored": true, "bank_code": "..." }\` — non-transaction message (e.g. OTP/promo) ignored by bank rule.
- \`202 Accepted\` \`{ "ok": true, "status": "unmatched", "event_id": 14 }\` — stored in \`hook_events\` for AI parser onboarding.
- \`200 OK\` \`{ "ok": true, "status": "error", "event_id": 15, "error": "..." }\` — bank matched but extract regex failed.
- \`401 Unauthorized\` — wrong/missing \`API_KEY\`.
- \`400 Bad Request\` — empty body.
${banksSection}
## Code Examples

### cURL
\`\`\`bash
curl -X POST "${baseUrl}/webhook/raw" \\
  -H "X-Api-Key: \${TINGTING_API_KEY}" \\
  -H "Content-Type: text/plain; charset=utf-8" \\
  --data-raw 'Thời gian: 09/12/2026 07:47|Tài khoản: 100012345678|Giao dịch: -50,000 VND|Số dư hiện tại: .... VND|Nội dung: 990C00001234ABCD QR - NGUYEN VAN A chuyen tien'
\`\`\`

### Node.js / TypeScript (fetch)
\`\`\`js
export async function forwardBankNotification(rawText) {
  const res = await fetch(\`\${process.env.TINGTING_BASE_URL || '${baseUrl}'}/webhook/raw\`, {
    method: 'POST',
    headers: {
      'X-Api-Key': process.env.TINGTING_API_KEY,
      'Content-Type': 'text/plain; charset=utf-8',
    },
    body: rawText,
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || \`TingTing HTTP \${res.status}\`);
  return data; // { ok, status: 'parsed' | 'duplicate' | 'unmatched' | 'ignored' | 'error', ... }
}
\`\`\`

### Python (requests)
\`\`\`python
import os, requests

def forward_bank_notification(raw_text: str) -> dict:
    base_url = os.environ.get("TINGTING_BASE_URL", "${baseUrl}").rstrip("/")
    resp = requests.post(
        f"{base_url}/webhook/raw",
        headers={
            "X-Api-Key": os.environ["TINGTING_API_KEY"],
            "Content-Type": "text/plain; charset=utf-8",
        },
        data=raw_text.encode("utf-8"),
        timeout=10,
    )
    resp.raise_for_status()
    return resp.json()
\`\`\`

## Coding Agent Rules
1. Never hardcode \`API_KEY\`; read from environment variable \`TINGTING_API_KEY\`.
2. Treat HTTP \`200\`, \`201\`, and \`202\` as successful deliveries (do NOT retry \`duplicate\`, \`ignored\`, or \`unmatched\`).
3. Always send the original unmodified notification text so SHA-256 deduplication remains deterministic.
`;
  }

  if (mode === 'payments') {
    return `# TingTing — Transactions & Payment Verification API (llms.txt)

> Query parsed bank transactions, verify incoming transfers by order/payment code, and fetch cash-flow statistics from TingTing.

## Base URL & Authentication
- Base URL: \`${baseUrl}\`
- Admin API endpoints (\`/api/*\`) require \`ADMIN_PASSWORD\` (NOT webhook \`API_KEY\`):
  - Header: \`X-Admin-Password: <ADMIN_PASSWORD>\` (recommended for backend services/scripts)
  - OR Header: \`Authorization: Bearer <ADMIN_PASSWORD>\`
  - OR Cookie: \`tingting_session\` (obtained via \`POST /api/auth/login\`)
- Default timezone: \`${tz}\` | Default currency: \`${cur}\`
${banksSection}
## Key Endpoints

### 1. List & Search Transactions
\`GET ${baseUrl}/api/transactions\`

Query parameters:
- \`code\` — exact/substring match on extracted special payment code (e.g. \`DH12345\`, \`ORD9988\`)
- \`q\` — full-text search across \`content\`, \`code\`, \`bank_txid\`, \`bank_sender\`, \`account_number\`
- \`direction\` — \`in\` (credit / money received) or \`out\` (debit / money sent)
- \`bank_code\` — filter by bank slug (e.g. \`vietinbank\`)
- \`preset\` — \`today\` | \`yesterday\` | \`7d\` | \`30d\` | \`this_month\` | \`last_month\` | \`this_year\` | \`all\` | \`custom\`
- \`from\`, \`to\` — ISO date/time bounds when \`preset=custom\` (e.g. \`2026-12-01\`)
- \`tz\` — timezone offset (default \`${tz}\`)
- \`page\` (default \`1\`), \`limit\` (default \`50\`, max \`200\`)

Response \`200 OK\`:
\`\`\`json
{
  "ok": true,
  "items": [
    {
      "id": 1,
      "bank_code": "vietinbank",
      "bank_name": "VietinBank",
      "tx_time": "2026-12-09T00:47:00.000Z",
      "tx_time_raw": "09/12/2026 07:47",
      "raw_hash": "sha256...",
      "amount": 50000,
      "currency": "${cur}",
      "direction": "in",
      "content": "Thanh toan don hang DH1024",
      "code": "DH1024",
      "balance": null,
      "bank_txid": "990C00001234ABCD",
      "bank_sender": "NGUYEN VAN A",
      "account_number": "100012345678"
    }
  ],
  "pagination": { "page": 1, "limit": 50, "total": 1, "total_pages": 1 },
  "totals": { "total_in": 50000, "total_out": 0, "net": 50000, "count": 1 }
}
\`\`\`

### 2. Get Single Transaction (with raw webhook event)
\`GET ${baseUrl}/api/transactions/:id\` -> \`{ "ok": true, "transaction": { ... }, "hook_event": { ... } }\`

### 3. Cash-Flow Statistics
\`GET ${baseUrl}/api/stats?preset=this_month&tz=${encodeURIComponent(tz)}&bank_code=\`
Returns \`{ ok, range, summary: { total_in, total_out, net, count_in, count_out, total_count }, by_bank, series }\`.

### 4. Pre-Create Awaiting Transfer Order (VietQR + Auto-Webhook)
\`POST ${baseUrl}/api/awaiting-transactions\` *(Admin Auth — Recommended for Checkout / Payment Flows)*

Creates an awaiting incoming transfer with an active time window (default **1 hour** / \`3600\` seconds), generates a VietQR base64 PNG image (using the configured bank's \`account_number\` & NAPAS BIN), and automatically fires your callback webhook when a matching incoming transfer arrives within the active window.

Request JSON:
\`\`\`json
{
  "code": "ORDER123456",
  "expected_amount": 150000,
  "currency": "${cur}",
  "bank_code": "vietinbank",
  "ttl_seconds": 3600,
  "webhook_url": "https://your-app.example.com/webhooks/tingting",
  "webhook_method": "POST",
  "webhook_headers": {
    "X-Webhook-Secret": "your-secret"
  }
}
\`\`\`
- \`code\` *(optional)*: Custom transfer code \`X\` (3–64 chars \`[A-Za-z0-9_-]\`). If omitted, TingTing auto-generates a 12-char uppercase alphanumeric code (\`Alphanum{12}\`).
- \`expected_amount\` *(required)*: Exact incoming transfer amount (\`> 0\`).
- \`bank_code\` *(optional / nullable)*: Restrict matching to a specific bank slug; omit or \`null\` to accept from any enabled bank.
- \`ttl_seconds\` *(optional, default \`3600\`)*: Active duration in seconds (also supports \`expires_in_minutes\` or ISO \`expires_at\`).
- \`webhook_url\`, \`webhook_method\` (default \`POST\`, supports \`POST\`|\`PUT\`|\`PATCH\`|\`GET\`), \`webhook_headers\` *(optional JSON object)*: Outgoing callback triggered immediately when matched.

Response \`201 Created\`:
\`\`\`json
{
  "ok": true,
  "code": "A7B9K2M4P6Q8",
  "expected_amount": 150000,
  "currency": "${cur}",
  "bank_code": "vietinbank",
  "qr_code": "data:image/png;base64,iVBORw0KGgo...",
  "qr_payload": "000201010211...",
  "is_vietqr": true,
  "bank_account": {
    "bank_code": "vietinbank",
    "bank_name": "VietinBank",
    "bank_bin": "970415",
    "account_number": "100012345678",
    "account_holder": "NGUYEN VAN A"
  },
  "expires_at": "2026-12-12T15:31:25.000Z",
  "awaiting_transaction": { "id": 1, "status": "pending", "..." : "..." }
}
\`\`\`

Other Awaiting Endpoints:
- \`GET ${baseUrl}/api/awaiting-transactions?status=pending&q=\` — List awaiting orders (auto-expires overdue rows).
- \`GET ${baseUrl}/api/awaiting-transactions/:id\` | \`GET ${baseUrl}/api/awaiting-transactions/code/:code\` — Fetch order status & QR.
- \`POST ${baseUrl}/api/awaiting-transactions/:id/cancel\` — Cancel a \`pending\` order.
- \`DELETE ${baseUrl}/api/awaiting-transactions/:id\` — Delete an awaiting order.

Outgoing Webhook Payload (sent to \`webhook_url\` on match):
\`\`\`json
{
  "event": "awaiting_transaction.matched",
  "awaiting_transaction_id": 1,
  "code": "A7B9K2M4P6Q8",
  "expected_amount": 150000,
  "currency": "${cur}",
  "bank_code": "vietinbank",
  "matched_at": "2026-12-12T14:40:12.000Z",
  "hook_event_id": 12,
  "transaction": { "id": 8, "amount": 150000, "direction": "in", "..." : "..." }
}
\`\`\`

## Code Examples

### Create Awaiting Transfer & Render QR (Node.js / TypeScript)
\`\`\`js
export async function createPaymentOrder({ expectedAmount, code, bankCode = null, webhookUrl, webhookSecret }) {
  const baseUrl = (process.env.TINGTING_BASE_URL || '${baseUrl}').replace(/\\/+$/, '');
  const res = await fetch(\`\${baseUrl}/api/awaiting-transactions\`, {
    method: 'POST',
    headers: {
      'X-Admin-Password': process.env.TINGTING_ADMIN_PASSWORD,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      code, // optional: omit to auto-generate Alphanum{12}
      expected_amount: expectedAmount,
      bank_code: bankCode,
      ttl_seconds: 3600,
      webhook_url: webhookUrl,
      webhook_method: 'POST',
      webhook_headers: webhookSecret ? { 'X-Webhook-Secret': webhookSecret } : undefined,
    }),
  });
  const data = await res.json();
  if (!res.ok || !data.ok) throw new Error(data.error || \`TingTing HTTP \${res.status}\`);
  // data.code (X), data.expected_amount, data.qr_code ("data:image/png;base64,...")
  return data;
}
\`\`\`

### Verify Payment by Order Code (Node.js / TypeScript)
\`\`\`js
export async function verifyIncomingPayment({ orderCode, expectedAmount, bankCode = '' }) {
  const baseUrl = (process.env.TINGTING_BASE_URL || '${baseUrl}').replace(/\\/+$/, '');
  const params = new URLSearchParams({
    q: orderCode,
    direction: 'in',
    preset: '7d',
    limit: '20',
  });
  if (bankCode) params.set('bank_code', bankCode);

  const res = await fetch(\`\${baseUrl}/api/transactions?\${params}\`, {
    headers: { 'X-Admin-Password': process.env.TINGTING_ADMIN_PASSWORD },
  });
  const data = await res.json();
  if (!res.ok || !data.ok) throw new Error(data.error || \`TingTing HTTP \${res.status}\`);

  const upperCode = orderCode.toUpperCase();
  const match = data.items.find((tx) => {
    const codeHit = (tx.code || '').toUpperCase() === upperCode;
    const contentHit = (tx.content || '').toUpperCase().includes(upperCode);
    return (codeHit || contentHit) && Number(tx.amount) >= Number(expectedAmount);
  });

  return match ? { paid: true, transaction: match } : { paid: false, transaction: null };
}
\`\`\`

### Verify Payment by Order Code (Python)
\`\`\`python
import os, requests

def verify_incoming_payment(order_code: str, expected_amount: float) -> dict | None:
    base_url = os.environ.get("TINGTING_BASE_URL", "${baseUrl}").rstrip("/")
    resp = requests.get(
        f"{base_url}/api/transactions",
        headers={"X-Admin-Password": os.environ["TINGTING_ADMIN_PASSWORD"]},
        params={"q": order_code, "direction": "in", "preset": "7d", "limit": 20},
        timeout=10,
    )
    resp.raise_for_status()
    code_up = order_code.upper()
    for tx in resp.json().get("items", []):
        if (code_up == (tx.get("code") or "").upper() or code_up in (tx.get("content") or "").upper()):
            if float(tx["amount"]) >= float(expected_amount):
                return tx
    return None
\`\`\`

## Coding Agent Rules
1. \`amount\` is ALWAYS a positive number (\`>= 0\`); always check \`direction === "in"\` for incoming money and \`direction === "out"\` for outgoing money.
2. \`balance\` can be \`null\` when the bank masks balances (e.g. \`.... VND\`). Never assume \`balance\` is a number.
3. Timestamps (\`tx_time\`) are ISO-8601 UTC strings (\`YYYY-MM-DDTHH:mm:ss.sssZ\`).
4. Never expose \`TINGTING_ADMIN_PASSWORD\` in client-side/browser code; call \`/api/*\` from your backend only.
`;
  }

  // Full API (llms.txt)
  return `# TingTing API — Integration Guide for Coding Agents (llms.txt)

> TingTing is a personal bank transaction manager that ingests raw bank SMS/email/app notifications via webhook, parses them with per-bank regex configs, deduplicates by SHA-256 hash, and exposes a REST JSON API for querying transactions, cash-flow stats, hook events, and bank parsers.

## Instance Info
- Base URL: \`${baseUrl}\`
- Admin WebUI: \`${baseUrl}/web\`
- Health Check (public): \`GET ${baseUrl}/health\` -> \`{ "ok": true, "runtime": "node", "version": "1.0.0" }\`
- Default Timezone: \`${tz}\`
- Default Currency: \`${cur}\`

## Authentication (Strictly Separated)
TingTing separates **Webhook Ingestion** from **Admin API** credentials:

1. **Webhook routes (\`/webhook/*\`)** require \`API_KEY\` (env: \`TINGTING_API_KEY\`):
   - \`X-Api-Key: <API_KEY>\` (recommended)
   - OR \`Authorization: Bearer <API_KEY>\`
   - OR query parameter \`?api_key=<API_KEY>\`
2. **Admin API routes (\`/api/*\`)** require \`ADMIN_PASSWORD\` (env: \`TINGTING_ADMIN_PASSWORD\`):
   - \`X-Admin-Password: <ADMIN_PASSWORD>\` (recommended for backend/CLI integrations)
   - OR \`Authorization: Bearer <ADMIN_PASSWORD>\`
   - OR \`HttpOnly\` cookie \`tingting_session\` via \`POST /api/auth/login\` with \`{ "password": "<ADMIN_PASSWORD>" }\`
   - Note: Webhook \`API_KEY\` CANNOT access \`/api/*\`.
${banksSection}
## HTTP API Reference

### 1. Webhook Ingestion
- \`POST /webhook/raw\` *(Webhook Auth)*
  - Accepts \`text/plain\`, \`application/json\` (string or \`{ raw | text | message | body | content }\`), or \`application/x-www-form-urlencoded\`.
  - Normalizes \`\\r\\n -> \\n\`, trims, computes \`raw_hash = sha256(raw_text)\`.
  - Responses:
    - \`201 Created\`: \`{ ok: true, status: "parsed", event_id, raw_hash, transaction_id, transaction }\`
    - \`200 OK\`: \`{ ok: true, status: "duplicate", duplicate: true, event_id, transaction_id, raw_hash }\`
    - \`200 OK\`: \`{ ok: true, status: "ignored", ignored: true, bank_code, raw_hash, event_id: null }\`
    - \`202 Accepted\`: \`{ ok: true, status: "unmatched", event_id, raw_hash }\`
    - \`200 OK\`: \`{ ok: true, status: "error", event_id, bank_code, error }\`

### 2. Transactions
- \`GET /api/transactions\` *(Admin Auth)*
  - Query: \`preset\` (\`today\`|\`yesterday\`|\`7d\`|\`30d\`|\`this_month\`|\`last_month\`|\`this_year\`|\`all\`|\`custom\`), \`from\`, \`to\`, \`tz\`, \`bank_code\`, \`direction\` (\`in\`|\`out\`), \`q\` (searches \`content\`, \`code\`, \`bank_txid\`, \`bank_sender\`, \`account_number\`), \`code\`, \`page\` (default \`1\`), \`limit\` (default \`50\`, max \`200\`).
  - Returns: \`{ ok: true, items: Transaction[], pagination: { page, limit, total, total_pages }, totals: { total_in, total_out, net, count } }\`.
- \`GET /api/transactions/:id\` *(Admin Auth)* -> \`{ ok: true, transaction, hook_event }\`
- \`DELETE /api/transactions/:id\` *(Admin Auth)* -> \`{ ok: true, deleted: true }\`

### 3. Statistics
- \`GET /api/stats\` *(Admin Auth)*
  - Query: \`preset\` (default \`this_month\`), \`from\`, \`to\`, \`tz\` (default \`${tz}\`), \`bank_code\`.
  - Returns: \`{ ok: true, range, summary: { total_in, total_out, net, count_in, count_out, total_count }, by_bank: [...], series: [...] }\`.

### 4. Hook Events & Parser Testing
- \`GET /api/events\` *(Admin Auth)* — Query: \`status\` (\`parsed\`|\`unmatched\`|\`duplicate\`|\`error\`), \`q\`, \`page\`, \`limit\`.
- \`GET /api/events/:id/prompt\` *(Admin Auth)* — Returns ready-to-paste AI prompt to build a bank regex parser for that event.
- \`POST /api/events/simulate\` *(Admin Auth)* — Runs raw text through the exact \`/webhook/raw\` pipeline using Admin Auth.
- \`POST /api/events/:id/reparse\` *(Admin Auth)* — Re-evaluates a single event.
- \`POST /api/events/reparse-unmatched\` *(Admin Auth)* — Re-evaluates all \`unmatched\` and \`error\` events.
- \`DELETE /api/events/:id\` *(Admin Auth)* — Deletes a hook event.

### 5. Banks & Global Settings
- \`GET /api/banks\` *(Admin Auth)* — Lists all banks with \`bank_bin\`, \`account_number\`, \`account_holder\`, \`tx_count\`, and \`event_count\`.
- \`GET /api/vietqr-banks\` *(Admin Auth)* — Lists all 78 official VietQR / NAPAS banks (\`bin\`, \`code\`, \`shortName\`, \`name\`).
- \`POST /api/banks\` | \`PUT /api/banks/:id\` | \`DELETE /api/banks/:id\` *(Admin Auth)* — Supports configuring \`bank_bin\` (6-digit NAPAS BIN), \`account_number\` (STK), and \`account_holder\` (Tên chủ TK) for VietQR generation.
- \`POST /api/banks/import\` *(Admin Auth)* — Upserts bank config(s) by \`bank_code\`; accepts JSON object, array, or \`{ "json": "..." }\` (supports markdown \`\`\`json fences). Preserves existing \`account_number\`/\`account_holder\` when omitted.
- \`POST /api/banks/test\` *(Admin Auth)* — Dry-run \`{ config, raw_text }\` without writing to DB.
- \`POST /api/banks/:id/clean\` *(Admin Auth)* — Deletes data for a bank while keeping regex config. Body: \`{ "scope": "transactions" | "events" | "both" }\`.
- \`GET /api/settings\` | \`PUT /api/settings\` *(Admin Auth)* — Reads/updates \`normalize_amount_integer\`, \`default_timezone\`, \`default_currency\`.

### 6. Awaiting Transactions (Pre-Created Transfers, VietQR & Auto-Webhook)
- \`POST /api/awaiting-transactions\` *(Admin Auth)*
  - Body: \`{ expected_amount, code?, currency?, bank_code?, ttl_seconds? (default 3600), expires_in_minutes?, expires_at?, webhook_url?, webhook_method? ("POST"|"PUT"|"PATCH"|"GET"), webhook_headers? }\`.
  - If \`code\` is omitted, auto-generates an \`Alphanum{12}\` code.
  - Returns \`201 Created\`: \`{ ok: true, code, expected_amount, currency, bank_code, qr_code ("data:image/png;base64,..."), qr_payload, is_vietqr, bank_account, expires_at, awaiting_transaction }\`.
  - When an incoming transaction (\`direction === "in"\`) arrives within the active window matching \`code\` (in \`transaction.code\` or \`transaction.content\`, case-insensitive), \`expected_amount\`, and \`bank_code\` (if specified), TingTing marks the awaiting order \`matched\` and dispatches the configured \`webhook_url\` with \`webhook_method\` and \`webhook_headers\`.
- \`GET /api/awaiting-transactions\` *(Admin Auth)* — Query: \`status\` (\`pending\`|\`matched\`|\`expired\`|\`cancelled\`), \`bank_code\`, \`q\`, \`page\`, \`limit\`.
- \`GET /api/awaiting-transactions/:id\` | \`GET /api/awaiting-transactions/code/:code\` *(Admin Auth)* — Returns order details + \`qr_code\`.
- \`POST /api/awaiting-transactions/:id/cancel\` *(Admin Auth)* — Cancels a \`pending\` awaiting order.
- \`DELETE /api/awaiting-transactions/:id\` *(Admin Auth)* — Deletes an awaiting order.

## Core Data Model (\`Transaction\`)
\`\`\`json
{
  "id": 1,
  "bank_code": "vietinbank",
  "bank_name": "VietinBank",
  "tx_time": "2026-12-09T00:47:00.000Z",
  "tx_time_raw": "09/12/2026 07:47",
  "raw_hash": "e3b0c442...",
  "amount": 50000,
  "currency": "${cur}",
  "direction": "out",
  "content": "990C00001234ABCD QR - NGUYEN VAN A chuyen tien",
  "code": null,
  "balance": null,
  "bank_txid": "990C00001234ABCD",
  "bank_sender": "NGUYEN VAN A",
  "account_number": "100012345678",
  "hook_event_id": 1
}
\`\`\`

## Quickstart Code Snippets

### Send a Raw Bank Notification (cURL)
\`\`\`bash
curl -X POST "${baseUrl}/webhook/raw" \\
  -H "X-Api-Key: \${TINGTING_API_KEY}" \\
  -H "Content-Type: text/plain; charset=utf-8" \\
  --data-raw 'Thời gian: 09/12/2026 07:47|Tài khoản: 100012345678|Giao dịch: -50,000 VND|Số dư hiện tại: .... VND|Nội dung: 990C00001234ABCD QR - NGUYEN VAN A chuyen tien'
\`\`\`

### Query Incoming Transactions (Node.js / TypeScript)
\`\`\`js
const baseUrl = process.env.TINGTING_BASE_URL || '${baseUrl}';

export async function listIncomingTransactions({ q = '', preset = '7d', bankCode = '' } = {}) {
  const params = new URLSearchParams({ direction: 'in', preset, limit: '50' });
  if (q) params.set('q', q);
  if (bankCode) params.set('bank_code', bankCode);

  const res = await fetch(\`\${baseUrl}/api/transactions?\${params}\`, {
    headers: { 'X-Admin-Password': process.env.TINGTING_ADMIN_PASSWORD },
  });
  const data = await res.json();
  if (!res.ok || !data.ok) throw new Error(data.error || \`HTTP \${res.status}\`);
  return data; // { ok, items, pagination, totals }
}
\`\`\`

### Query Monthly Cash-Flow Stats (Python)
\`\`\`python
import os, requests

base_url = os.environ.get("TINGTING_BASE_URL", "${baseUrl}").rstrip("/")
resp = requests.get(
    f"{base_url}/api/stats",
    headers={"X-Admin-Password": os.environ["TINGTING_ADMIN_PASSWORD"]},
    params={"preset": "this_month", "tz": "${tz}"},
    timeout=10,
)
resp.raise_for_status()
stats = resp.json()
print(stats["summary"])  # total_in, total_out, net, count_in, count_out, total_count
\`\`\`

## Integration Rules for Coding Agents
1. **Use env vars**: store \`TINGTING_BASE_URL\`, \`TINGTING_API_KEY\` (for \`/webhook/raw\`), and \`TINGTING_ADMIN_PASSWORD\` (for \`/api/*\`) in environment variables. Never embed \`ADMIN_PASSWORD\` in frontend code.
2. **Positive amounts + direction**: \`transaction.amount\` is always \`>= 0\`. Always inspect \`transaction.direction\` (\`"in"\` vs \`"out"\`) for sign.
3. **Nullable fields**: \`balance\`, \`code\`, \`bank_txid\`, \`bank_sender\`, \`account_number\`, and \`content\` may be \`null\`. Always handle nulls safely.
4. **Idempotent webhooks**: duplicate calls to \`POST /webhook/raw\` return HTTP \`200\` with \`status: "duplicate"\`. Do not treat \`200\`/\`202\` as errors.
5. **ISO-8601 UTC times**: \`tx_time\` is always UTC (\`...Z\`). Pass \`tz=${tz}\` when querying \`/api/stats\` or \`/api/transactions\` with date presets.
`;
}

function renderLlmsTab() {
  const urlInput = $('#llms-base-url');
  if (urlInput && !urlInput.value) {
    state.llms.baseUrl = window.location.origin;
    urlInput.value = state.llms.baseUrl;
  }

  const doc = buildLlmsIntegrationDoc();
  const codeEl = $('#llms-doc-code');
  if (codeEl) codeEl.textContent = doc;

  const lineCount = doc.split('\n').length;
  const charCount = doc.length;
  const metaBadge = $('#llms-meta-badge');
  if (metaBadge) metaBadge.textContent = `${lineCount} lines · ${charCount.toLocaleString('en-US')} chars`;

  const filenameMap = {
    full: 'llms.txt',
    payments: 'llms-payments.txt',
    webhook: 'llms-webhook.txt',
  };
  const fnEl = $('#llms-filename');
  if (fnEl) fnEl.textContent = filenameMap[state.llms.mode] || 'llms.txt';
}

function downloadLlmsDoc() {
  const doc = buildLlmsIntegrationDoc();
  const filename = $('#llms-filename')?.textContent || 'llms.txt';
  const blob = new Blob([doc], { type: 'text/plain;charset=utf-8' });
  const blobUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = blobUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(blobUrl);
  showToast(`Đã tải xuống ${filename}`, 'success');
}

// ---- Boot & Event Wiring ----
async function refreshAll() {
  await loadSettingsAndBanks();
  await Promise.all([loadStats(), loadEvents(), loadAwaitingTransactions()]);
  if (state.activeTab === 'transactions') await loadTransactions();
  if (state.activeTab === 'llms') renderLlmsTab();
}

function wireEvents() {
  // Login form
  $('#form-login').addEventListener('submit', async (e) => {
    e.preventDefault();
    const password = $('#input-admin-password').value;
    const btn = $('#btn-login-submit');
    const errEl = $('#login-error-msg');
    errEl.classList.add('hidden');
    btn.disabled = true;

    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password }),
      });
      const data = await res.json().catch(() => ({ ok: false, error: 'Đăng nhập thất bại' }));
      if (!res.ok || !data.ok) {
        errEl.textContent = data.error || 'Mật khẩu quản trị không đúng.';
        errEl.classList.remove('hidden');
        return;
      }
      $('#input-admin-password').value = '';
      showAppShell();
      showToast('Đăng nhập thành công!', 'success');
      await refreshAll();
      handleHashNavigation();
    } catch (err) {
      errEl.textContent = err.message || 'Lỗi kết nối máy chủ.';
      errEl.classList.remove('hidden');
    } finally {
      btn.disabled = false;
    }
  });

  // Logout
  $('#btn-logout').addEventListener('click', async () => {
    try {
      await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' });
    } catch {
      // ignore
    }
    showLoginScreen();
    showToast('Đã đăng xuất', 'info');
  });

  // Navigation tabs
  for (const btn of $$('[data-tab]')) {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  }

  $('#btn-refresh-all').addEventListener('click', () => {
    refreshAll().then(() => showToast('Đã làm mới dữ liệu', 'info'));
  });

  // Stats presets & filters
  $('#stats-presets').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-preset]');
    if (!btn) return;
    state.stats.preset = btn.dataset.preset;
    for (const b of $$('#stats-presets [data-preset]')) {
      b.classList.toggle('btn-primary', b === btn);
      b.classList.toggle('btn-ghost', b !== btn);
    }
    loadStats();
  });

  $('#btn-stats-apply').addEventListener('click', () => {
    const from = $('#stats-from').value;
    const to = $('#stats-to').value;
    state.stats.bank_code = $('#stats-bank').value;
    if (from || to) {
      state.stats.preset = 'custom';
      state.stats.from = from;
      state.stats.to = to;
      for (const b of $$('#stats-presets [data-preset]')) {
        b.classList.remove('btn-primary');
        b.classList.add('btn-ghost');
      }
    }
    loadStats();
  });

  $('#stats-bank').addEventListener('change', () => {
    state.stats.bank_code = $('#stats-bank').value;
    loadStats();
  });

  // Transactions filters & actions
  const applyTxFilter = () => {
    state.tx.page = 1;
    state.tx.q = $('#tx-search').value.trim();
    state.tx.bank_code = $('#tx-bank').value;
    state.tx.direction = $('#tx-direction').value;
    state.tx.preset = $('#tx-preset').value;
    loadTransactions();
  };
  $('#btn-tx-filter').addEventListener('click', applyTxFilter);
  $('#tx-search').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') applyTxFilter();
  });
  $('#tx-bank').addEventListener('change', applyTxFilter);
  $('#tx-direction').addEventListener('change', applyTxFilter);
  $('#tx-preset').addEventListener('change', applyTxFilter);
  $('#tx-prev').addEventListener('click', () => {
    if (state.tx.page > 1) {
      state.tx.page -= 1;
      loadTransactions();
    }
  });
  $('#tx-next').addEventListener('click', () => {
    state.tx.page += 1;
    loadTransactions();
  });

  $('#tx-table-body').addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-action]');
    if (!btn) return;
    const id = btn.dataset.id;
    if (btn.dataset.action === 'view-tx') {
      await openTransactionDetail(id);
    } else if (btn.dataset.action === 'del-tx') {
      if (await confirmAction(`Xóa giao dịch #${id}?`)) {
        await apiFetch(`/api/transactions/${id}`, { method: 'DELETE' });
        showToast(`Đã xóa giao dịch #${id}`, 'success');
        await Promise.all([loadTransactions(), loadStats()]);
      }
    }
  });

  // Awaiting Transactions filters & actions
  $('#awaiting-status-filters').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-awaiting-status]');
    if (!btn) return;
    state.awaiting.status = btn.dataset.awaitingStatus;
    state.awaiting.page = 1;
    for (const b of $$('#awaiting-status-filters [data-awaiting-status]')) {
      b.classList.toggle('btn-primary', b === btn);
      b.classList.toggle('btn-ghost', b !== btn);
    }
    loadAwaitingTransactions();
  });

  $('#btn-awaiting-search').addEventListener('click', () => {
    state.awaiting.q = $('#awaiting-search').value.trim();
    state.awaiting.page = 1;
    loadAwaitingTransactions();
  });
  $('#awaiting-search').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      state.awaiting.q = $('#awaiting-search').value.trim();
      state.awaiting.page = 1;
      loadAwaitingTransactions();
    }
  });
  $('#awaiting-prev').addEventListener('click', () => {
    if (state.awaiting.page > 1) {
      state.awaiting.page -= 1;
      loadAwaitingTransactions();
    }
  });
  $('#awaiting-next').addEventListener('click', () => {
    state.awaiting.page += 1;
    loadAwaitingTransactions();
  });

  $('#btn-open-create-awaiting').addEventListener('click', () => {
    $('#form-create-awaiting').reset();
    $('#aw-input-ttl').value = '60';
    $('#dialog-create-awaiting').showModal();
  });
  $('#btn-cancel-create-awaiting').addEventListener('click', () => {
    $('#dialog-create-awaiting').close();
  });

  $('#form-create-awaiting').addEventListener('submit', async (e) => {
    e.preventDefault();
    const expectedAmount = Number($('#aw-input-amount').value);
    const code = $('#aw-input-code').value.trim();
    const bankCode = $('#aw-input-bank').value;
    const ttlMinutes = Number($('#aw-input-ttl').value || 60);
    const webhookUrl = $('#aw-input-wh-url').value.trim();
    const webhookMethod = $('#aw-input-wh-method').value || 'POST';
    const webhookHeadersRaw = $('#aw-input-wh-headers').value.trim();

    let webhookHeaders = null;
    if (webhookHeadersRaw) {
      try {
        webhookHeaders = JSON.parse(webhookHeadersRaw);
      } catch {
        showToast('Webhook Headers phải là JSON object hợp lệ.', 'error');
        return;
      }
    }

    const body = {
      expected_amount: expectedAmount,
      ttl_seconds: Math.round(ttlMinutes * 60),
      webhook_method: webhookMethod,
    };
    if (code) body.code = code;
    if (bankCode) body.bank_code = bankCode;
    if (webhookUrl) body.webhook_url = webhookUrl;
    if (webhookHeaders) body.webhook_headers = webhookHeaders;

    try {
      const res = await apiFetch('/api/awaiting-transactions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      $('#dialog-create-awaiting').close();
      showToast(`Đã tạo lệnh chờ CK: ${res.code}`, 'success');
      await loadAwaitingTransactions();
      showAwaitingQrModal(res);
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  $('#btn-copy-aw-code').addEventListener('click', () => {
    copyText($('#aw-qr-code').textContent, 'Đã copy mã chuyển khoản!');
  });

  $('#awaiting-table-body').addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-action]');
    if (!btn) return;
    const id = Number(btn.dataset.id);
    if (btn.dataset.action === 'view-aw-qr') {
      try {
        const res = await apiFetch(`/api/awaiting-transactions/${id}`);
        showAwaitingQrModal(res);
      } catch (err) {
        showToast(err.message, 'error');
      }
    } else if (btn.dataset.action === 'cancel-aw') {
      if (await confirmAction(`Hủy lệnh chờ chuyển khoản #${id}?`)) {
        try {
          await apiFetch(`/api/awaiting-transactions/${id}/cancel`, { method: 'POST' });
          showToast(`Đã hủy lệnh chờ #${id}`, 'info');
          await loadAwaitingTransactions();
        } catch (err) {
          showToast(err.message, 'error');
        }
      }
    } else if (btn.dataset.action === 'del-aw') {
      if (await confirmAction(`Xóa lệnh chờ chuyển khoản #${id}?`)) {
        try {
          await apiFetch(`/api/awaiting-transactions/${id}`, { method: 'DELETE' });
          showToast(`Đã xóa lệnh chờ #${id}`, 'success');
          await loadAwaitingTransactions();
        } catch (err) {
          showToast(err.message, 'error');
        }
      }
    }
  });

  // Hook Events filters & actions
  $('#event-status-filters').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-status]');
    if (!btn) return;
    state.events.status = btn.dataset.status;
    state.events.page = 1;
    for (const b of $$('#event-status-filters [data-status]')) {
      b.classList.toggle('btn-primary', b === btn);
      b.classList.toggle('btn-ghost', b !== btn);
    }
    loadEvents();
  });

  $('#btn-event-search').addEventListener('click', () => {
    state.events.q = $('#event-search').value.trim();
    state.events.page = 1;
    loadEvents();
  });
  $('#event-search').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      state.events.q = $('#event-search').value.trim();
      state.events.page = 1;
      loadEvents();
    }
  });
  $('#events-prev').addEventListener('click', () => {
    if (state.events.page > 1) {
      state.events.page -= 1;
      loadEvents();
    }
  });
  $('#events-next').addEventListener('click', () => {
    state.events.page += 1;
    loadEvents();
  });

  $('#events-table-body').addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-action]');
    if (!btn) return;
    const id = btn.dataset.id;
    if (btn.dataset.action === 'copy-prompt') {
      await handleEventPrompt(id, true);
    } else if (btn.dataset.action === 'view-prompt') {
      await handleEventPrompt(id, false);
    } else if (btn.dataset.action === 'reparse-event') {
      try {
        const res = await apiFetch(`/api/events/${id}/reparse`, { method: 'POST' });
        showToast(`Event #${id}: ${res.status}`, res.status === 'parsed' ? 'success' : 'info');
        await Promise.all([loadEvents(), loadStats()]);
      } catch (err) {
        showToast(err.message, 'error');
      }
    } else if (btn.dataset.action === 'del-event') {
      if (await confirmAction(`Xóa hook event #${id}?`)) {
        await apiFetch(`/api/events/${id}`, { method: 'DELETE' });
        showToast(`Đã xóa event #${id}`, 'success');
        await loadEvents();
      }
    }
  });

  $('#btn-modal-copy-prompt').addEventListener('click', () => {
    copyText($('#prompt-modal-text').value, 'Đã copy AI Prompt!');
  });
  $('#btn-modal-go-import').addEventListener('click', () => {
    $('#dialog-prompt').close();
    if (state.lastPromptRaw) {
      $('#bank-test-raw').value = state.lastPromptRaw;
    }
    switchTab('settings');
    $('#bank-import-json').focus();
  });

  $('#btn-reparse-all').addEventListener('click', async () => {
    try {
      const rp = await apiFetch('/api/events/reparse-unmatched', { method: 'POST' });
      showToast(
        `Đã xử lý ${rp.processed} events: ${rp.parsed} parsed, ${rp.duplicate} duplicate, ${rp.unmatched} unmatched, ${rp.error} error.`,
        'success',
      );
      await Promise.all([loadEvents(), loadStats()]);
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  // Test Webhook Modal (calls admin /api/events/simulate)
  $('#btn-open-test-webhook').addEventListener('click', () => {
    $('#dialog-test-webhook').showModal();
  });
  $('#btn-fill-sample-raw').addEventListener('click', () => {
    $('#test-webhook-raw').value = SAMPLE_VIETINBANK_RAW;
  });
  $('#btn-send-test-webhook').addEventListener('click', async () => {
    const raw = $('#test-webhook-raw').value.trim();
    if (!raw) {
      showToast('Vui lòng nhập nội dung raw text.', 'warning');
      return;
    }
    try {
      const res = await apiFetch('/api/events/simulate', {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain; charset=utf-8' },
        body: raw,
      });
      $('#dialog-test-webhook').close();
      if (res.status === 'ignored') {
        showToast(
          `Event đã bị bỏ qua (ignored) theo cấu hình ignore_unmatched_events của bank ${res.bank_code}.`,
          'warning',
        );
      } else {
        showToast(
          `Webhook nhận thành công: status = ${res.status} (Event #${res.event_id})`,
          res.status === 'parsed' ? 'success' : 'info',
        );
      }
      await Promise.all([loadEvents(), loadStats(), loadSettingsAndBanks(), loadAwaitingTransactions()]);
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  // Settings & Banks actions
  $('#btn-load-sample-vietinbank').addEventListener('click', () => {
    $('#bank-import-json').value = JSON.stringify(SAMPLE_VIETINBANK_CONFIG, null, 2);
    $('#bank-test-raw').value = SAMPLE_VIETINBANK_RAW;
    showToast('Đã điền cấu hình mẫu VietinBank. Bấm Test Regex hoặc Lưu!', 'info');
  });

  $('#btn-test-bank-json').addEventListener('click', testBankRegexJson);
  $('#btn-save-bank-json').addEventListener('click', () => importBankJson({ reparseAfter: false }));
  $('#btn-save-and-reparse').addEventListener('click', () => importBankJson({ reparseAfter: true }));

  $('#banks-table-body').addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-action]');
    if (!btn) return;
    const id = Number(btn.dataset.id);
    const bank = state.banks.find((b) => b.id === id);
    if (!bank) return;

    if (btn.dataset.action === 'edit-bank-account') {
      $('#bank-account-id').value = String(bank.id);
      $('#bank-account-subtitle').textContent = `${bank.bank_name} (${bank.bank_code})`;
      $('#bank-account-bin').value = bank.bank_bin || '';
      $('#bank-account-number').value = bank.account_number || '';
      $('#bank-account-holder').value = bank.account_holder || '';
      $('#bank-account-bin-hint').textContent = bank.bank_bin
        ? `✓ NAPAS Bank BIN hiện tại: ${bank.bank_bin} (hỗ trợ sinh VietQR chuẩn).`
        : `ℹ Chưa nhận diện được NAPAS Bank BIN từ "${bank.bank_code}". Hãy chọn ngân hàng thụ hưởng ở trên để sinh VietQR chuẩn.`;
      $('#dialog-bank-account').showModal();
    } else if (btn.dataset.action === 'edit-bank') {
      const exportObj = {
        bank_name: bank.bank_name,
        bank_code: bank.bank_code,
        bank_bin: bank.bank_bin ?? null,
        account_number: bank.account_number ?? null,
        account_holder: bank.account_holder ?? null,
        priority: bank.priority,
        enabled: bank.enabled,
        ignore_unmatched_events: Boolean(bank.ignore_unmatched_events),
        sample_raw: bank.sample_raw,
        regex_settings: bank.regex_settings,
      };
      $('#bank-import-json').value = JSON.stringify(exportObj, null, 2);
      $('#bank-test-raw').value = bank.sample_raw || '';
      $('#bank-import-json').scrollIntoView({ behavior: 'smooth', block: 'center' });
      showToast(`Đã nạp JSON của ${bank.bank_name} vào khung soạn thảo`, 'info');
    } else if (btn.dataset.action === 'clean-bank') {
      const scope = await confirmCleanBank(bank);
      if (!scope) return;
      try {
        const res = await apiFetch(`/api/banks/${id}/clean`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ scope }),
        });
        showToast(
          `Đã dọn ${bank.bank_name}: xóa ${res.deleted_transactions} giao dịch, ${res.deleted_events} hook events.`,
          'success',
        );
        await Promise.all([loadSettingsAndBanks(), loadStats(), loadEvents()]);
      } catch (err) {
        showToast(err.message, 'error');
      }
    } else if (btn.dataset.action === 'del-bank') {
      if (await confirmAction(`Xóa cấu hình ngân hàng "${bank.bank_name}" (${bank.bank_code})?`)) {
        await apiFetch(`/api/banks/${id}`, { method: 'DELETE' });
        showToast(`Đã xóa bank ${bank.bank_name}`, 'success');
        await loadSettingsAndBanks();
      }
    }
  });

  $('#btn-cancel-bank-account').addEventListener('click', () => {
    $('#dialog-bank-account').close();
  });

  $('#form-bank-account').addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = Number($('#bank-account-id').value);
    const bank_bin = $('#bank-account-bin').value.trim() || null;
    const account_number = $('#bank-account-number').value.trim() || null;
    const account_holder = $('#bank-account-holder').value.trim() || null;
    try {
      await apiFetch(`/api/banks/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bank_bin, account_number, account_holder }),
      });
      $('#dialog-bank-account').close();
      showToast('Đã lưu thông tin tài khoản VietQR!', 'success');
      await loadSettingsAndBanks();
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  $('#banks-table-body').addEventListener('change', async (e) => {
    const toggle = e.target.closest('[data-action="toggle-bank"], [data-action="toggle-ignore-unmatched"]');
    if (!toggle) return;
    const id = Number(toggle.dataset.id);
    const isIgnoreToggle = toggle.dataset.action === 'toggle-ignore-unmatched';
    const body = isIgnoreToggle
      ? { ignore_unmatched_events: toggle.checked }
      : { enabled: toggle.checked };
    try {
      await apiFetch(`/api/banks/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      showToast(
        isIgnoreToggle
          ? `Đã ${toggle.checked ? 'bật' : 'tắt'} bỏ qua events unmatch regex`
          : 'Đã cập nhật trạng thái ngân hàng',
        'success',
      );
      await loadSettingsAndBanks();
    } catch (err) {
      toggle.checked = !toggle.checked;
      showToast(err.message, 'error');
    }
  });

  $('#btn-save-settings').addEventListener('click', async () => {
    try {
      const res = await apiFetch('/api/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          normalize_amount_integer: $('#setting-normalize-int').checked,
          default_timezone: $('#setting-tz').value.trim() || '+07:00',
          default_currency: $('#setting-currency').value.trim().toUpperCase() || 'VND',
        }),
      });
      state.settings = res.settings;
      showToast('Đã lưu cài đặt chung!', 'success');
      await loadStats();
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  $('#btn-copy-curl').addEventListener('click', () => {
    copyText($('#webhook-curl-snippet').textContent, 'Đã copy cURL snippet!');
  });

  // iOS Shortcut Quick Setup actions
  let iosQrTimer = null;
  $('#ios-shortcut-base-url')?.addEventListener('input', (e) => {
    state.iosShortcut.baseUrl = e.target.value.trim();
    updateIosBaseUrlWarning();
    clearTimeout(iosQrTimer);
    iosQrTimer = setTimeout(() => {
      if (/^https?:\/\/.+/i.test(state.iosShortcut.baseUrl)) {
        loadIosShortcutInfo(state.iosShortcut.baseUrl);
      }
    }, 400);
  });

  $('#ios-icloud-config-details')?.addEventListener('toggle', (e) => {
    e.currentTarget.dataset.userToggled = '1';
  });

  $('#btn-ios-autoconfig')?.addEventListener('click', () => triggerIosShortcutUrl('autoconfig'));
  $('#btn-ios-test-run')?.addEventListener('click', () => triggerIosShortcutUrl('test'));

  $('#btn-save-ios-shortcut-settings')?.addEventListener('click', async () => {
    const icloudUrl = ($('#ios-shortcut-icloud-url')?.value || '').trim();
    const shortcutName = ($('#ios-shortcut-name-input')?.value || '').trim() || 'TingTing-Forward';
    try {
      const res = await apiFetch('/api/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ios_shortcut_icloud_url: icloudUrl,
          ios_shortcut_name: shortcutName,
        }),
      });
      state.settings = res.settings;
      if (icloudUrl && $('#ios-icloud-config-details')) {
        $('#ios-icloud-config-details').open = false;
      }
      await loadIosShortcutInfo();
      showToast('Đã lưu cấu hình iOS Shortcut!', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  window.addEventListener('hashchange', () => {
    if (state.authenticated) handleHashNavigation();
  });

  // LLMs / API Integration Guide tab
  $('#llms-mode-presets').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-llms-mode]');
    if (!btn) return;
    state.llms.mode = btn.dataset.llmsMode;
    for (const b of $$('#llms-mode-presets [data-llms-mode]')) {
      b.classList.toggle('btn-primary', b === btn);
      b.classList.toggle('btn-ghost', b !== btn);
    }
    renderLlmsTab();
  });

  $('#llms-base-url').addEventListener('input', (e) => {
    state.llms.baseUrl = e.target.value;
    renderLlmsTab();
  });

  $('#llms-include-banks').addEventListener('change', (e) => {
    state.llms.includeBanks = e.target.checked;
    renderLlmsTab();
  });

  $('#btn-download-llms').addEventListener('click', downloadLlmsDoc);
}

function handleHashNavigation() {
  if (window.location.hash === '#ios-shortcut') {
    switchTab('settings');
    requestAnimationFrame(() => {
      $('#ios-shortcut-card')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  }
}

async function init() {
  initTheme();
  setupDialogLightDismissFallback();
  setupCopyCommands();
  wireEvents();
  renderWebhookSnippet();
  renderLlmsTab();

  try {
    await apiFetch('/api/auth/check');
    showAppShell();
    await refreshAll();
    handleHashNavigation();
  } catch {
    // Login screen already displayed
  }
}

init();
