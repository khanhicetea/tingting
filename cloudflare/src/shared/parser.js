import { parseTimezoneOffsetMinutes, slugifyBankCode } from './utils.js';

const ALLOWED_FLAGS = new Set(['i', 'm', 's', 'u']);

export function sanitizeRegexFlags(flags = 'isu') {
  const chars = String(flags || 'isu')
    .split('')
    .filter((ch) => ALLOWED_FLAGS.has(ch));
  const unique = [...new Set(chars)];
  return unique.length > 0 ? unique.join('') : 'isu';
}

export function compileRegex(pattern, flags = 'isu') {
  if (typeof pattern !== 'string' || !pattern.trim()) {
    throw new Error('Regex pattern must be a non-empty string');
  }
  return new RegExp(pattern, sanitizeRegexFlags(flags));
}

export function validateBankConfig(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new Error('Bank configuration must be a JSON object');
  }

  const bankName = String(input.bank_name || '').trim();
  if (!bankName) {
    throw new Error('bank_name is required');
  }

  const bankCode = slugifyBankCode(input.bank_code || bankName);
  if (!bankCode) {
    throw new Error('bank_code is required and must contain alphanumeric characters');
  }

  const settings = input.regex_settings;
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) {
    throw new Error('regex_settings must be an object');
  }

  if (typeof settings.extract_pattern !== 'string' || !settings.extract_pattern.trim()) {
    throw new Error('regex_settings.extract_pattern is required');
  }

  const flags = sanitizeRegexFlags(settings.flags || 'isu');

  // Validate syntax of all regexes
  try {
    compileRegex(settings.extract_pattern, flags);
  } catch (err) {
    throw new Error(`Invalid extract_pattern regex: ${err.message}`);
  }

  if (settings.match_pattern) {
    try {
      compileRegex(settings.match_pattern, flags);
    } catch (err) {
      throw new Error(`Invalid match_pattern regex: ${err.message}`);
    }
  }

  const fieldPatterns = {};
  if (settings.field_patterns && typeof settings.field_patterns === 'object') {
    for (const [field, pattern] of Object.entries(settings.field_patterns)) {
      if (pattern === null || pattern === undefined || String(pattern).trim() === '') {
        fieldPatterns[field] = null;
        continue;
      }
      try {
        compileRegex(String(pattern), flags);
      } catch (err) {
        throw new Error(`Invalid field_patterns.${field} regex: ${err.message}`);
      }
      fieldPatterns[field] = String(pattern);
    }
  }

  const fieldSources = {};
  if (settings.field_sources && typeof settings.field_sources === 'object') {
    for (const [field, source] of Object.entries(settings.field_sources)) {
      fieldSources[field] = source === 'raw' ? 'raw' : 'content';
    }
  }

  const directionRules = {
    in_values: Array.isArray(settings.direction_rules?.in_values)
      ? settings.direction_rules.in_values.map((v) => String(v).trim().toLowerCase())
      : ['+', 'in', 'credit', 'cr', 'nhan', 'cong'],
    out_values: Array.isArray(settings.direction_rules?.out_values)
      ? settings.direction_rules.out_values.map((v) => String(v).trim().toLowerCase())
      : ['-', 'out', 'debit', 'dr', 'tru', 'chi'],
    default: settings.direction_rules?.default === 'in' ? 'in' : 'out',
  };

  const amountOptions = {
    thousand_separator: settings.amount_options?.thousand_separator ?? 'auto',
    decimal_separator: settings.amount_options?.decimal_separator ?? 'auto',
    normalize_to_integer:
      typeof settings.amount_options?.normalize_to_integer === 'boolean'
        ? settings.amount_options.normalize_to_integer
        : null,
    integer_mode: ['round', 'trunc', 'floor', 'ceil'].includes(
      settings.amount_options?.integer_mode,
    )
      ? settings.amount_options.integer_mode
      : 'round',
  };

  const normalizedSettings = {
    match_pattern: settings.match_pattern ? String(settings.match_pattern) : null,
    flags,
    extract_pattern: String(settings.extract_pattern),
    field_patterns: fieldPatterns,
    field_sources: fieldSources,
    time_format: String(settings.time_format || 'auto'),
    timezone_offset: String(settings.timezone_offset || '+07:00'),
    direction_rules: directionRules,
    amount_options: amountOptions,
  };

  const bankBin =
    input.bank_bin !== undefined && input.bank_bin !== null && String(input.bank_bin).trim()
      ? String(input.bank_bin).trim()
      : null;
  if (bankBin && !/^\d{6}$/.test(bankBin)) {
    throw new Error('Invalid bank_bin: must be a 6-digit NAPAS BIN');
  }

  const accountNumber =
    input.account_number !== undefined && input.account_number !== null && String(input.account_number).trim()
      ? String(input.account_number).trim()
      : null;

  const accountHolder =
    input.account_holder !== undefined && input.account_holder !== null && String(input.account_holder).trim()
      ? String(input.account_holder).trim()
      : null;

  return {
    bank_code: bankCode,
    bank_name: bankName,
    bank_bin: bankBin,
    account_number: accountNumber,
    account_holder: accountHolder,
    priority: Number.isFinite(Number(input.priority)) ? Math.trunc(Number(input.priority)) : 100,
    enabled: input.enabled === undefined ? 1 : input.enabled ? 1 : 0,
    ignore_unmatched_events: input.ignore_unmatched_events ? 1 : 0,
    sample_raw: input.sample_raw ? String(input.sample_raw) : null,
    regex_settings: normalizedSettings,
  };
}

function applyIntegerMode(num, mode = 'round') {
  if (mode === 'floor') return Math.floor(num);
  if (mode === 'ceil') return Math.ceil(num);
  if (mode === 'trunc') return Math.trunc(num);
  return Math.round(num);
}

export function parseNumericValue(raw, amountOptions = {}, globalNormalizeInt = true) {
  if (raw === null || raw === undefined) {
    return { value: null, detectedSign: null };
  }
  const str = String(raw).trim();
  if (!str) return { value: null, detectedSign: null };

  // Detect leading + or -
  const signMatch = /^([+-])/.exec(str);
  const detectedSign = signMatch ? signMatch[1] : null;

  // Keep only digits, comma, dot
  const numericTokenMatch = /[\d][\d.,\s]*[\d]|[\d]/.exec(str);
  if (!numericTokenMatch) {
    // Masked values like ".... VND" or "***" contain no digits -> null
    return { value: null, detectedSign };
  }

  let cleaned = numericTokenMatch[0].replace(/\s+/g, '');

  const thousandSep = amountOptions?.thousand_separator ?? 'auto';
  const decimalSep = amountOptions?.decimal_separator ?? 'auto';

  if (thousandSep !== 'auto' || decimalSep !== 'auto') {
    if (thousandSep && thousandSep !== 'auto') {
      cleaned = cleaned.split(thousandSep).join('');
    }
    if (decimalSep && decimalSep !== 'auto' && decimalSep !== '.') {
      cleaned = cleaned.split(decimalSep).join('.');
    }
  } else {
    const hasComma = cleaned.includes(',');
    const hasDot = cleaned.includes('.');

    if (hasComma && hasDot) {
      const lastComma = cleaned.lastIndexOf(',');
      const lastDot = cleaned.lastIndexOf('.');
      if (lastDot > lastComma) {
        // 1,234,567.89
        cleaned = cleaned.replace(/,/g, '');
      } else {
        // 1.234.567,89
        cleaned = cleaned.replace(/\./g, '').replace(',', '.');
      }
    } else if (hasComma) {
      if (/^\d{1,3}(,\d{3})+$/.test(cleaned)) {
        cleaned = cleaned.replace(/,/g, '');
      } else {
        cleaned = cleaned.replace(',', '.');
      }
    } else if (hasDot) {
      if (/^\d{1,3}(\.\d{3})+$/.test(cleaned)) {
        cleaned = cleaned.replace(/\./g, '');
      }
      // else keep dot as decimal separator
    }
  }

  let num = Number.parseFloat(cleaned);
  if (!Number.isFinite(num)) {
    return { value: null, detectedSign };
  }
  num = Math.abs(num);

  const shouldNormalizeInt =
    typeof amountOptions?.normalize_to_integer === 'boolean'
      ? amountOptions.normalize_to_integer
      : Boolean(globalNormalizeInt);

  if (shouldNormalizeInt) {
    num = applyIntegerMode(num, amountOptions?.integer_mode || 'round');
  }

  return { value: num, detectedSign };
}

function buildIsoFromParts(year, month, day, hour, minute, second, tzOffset) {
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 59) {
    return null;
  }
  const offsetMinutes = parseTimezoneOffsetMinutes(tzOffset);
  const utcMs = Date.UTC(year, month - 1, day, hour, minute, second, 0) - offsetMinutes * 60_000;
  const date = new Date(utcMs);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString();
}

export function parseTransactionTime(rawTime, timeFormat = 'auto', tzOffset = '+07:00', fallbackIso) {
  if (!rawTime || !String(rawTime).trim()) {
    return { iso: fallbackIso || new Date().toISOString(), raw: null, parsedFromRaw: false };
  }
  const str = String(rawTime).trim();
  const fmt = String(timeFormat || 'auto').trim();

  // ISO check first if string has 'T' and timezone marker
  if (fmt.toUpperCase() === 'ISO' || /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(str)) {
    const d = new Date(str);
    if (!Number.isNaN(d.getTime())) {
      return { iso: d.toISOString(), raw: str, parsedFromRaw: true };
    }
  }

  // DD/MM/YYYY HH:mm(:ss)? or DD-MM-YYYY HH:mm(:ss)?
  const dmyTime =
    /^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})(?:[,\s]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(str);
  if (dmyTime && (fmt === 'auto' || fmt.toUpperCase().startsWith('DD'))) {
    const iso = buildIsoFromParts(
      Number(dmyTime[3]),
      Number(dmyTime[2]),
      Number(dmyTime[1]),
      Number(dmyTime[4] || 0),
      Number(dmyTime[5] || 0),
      Number(dmyTime[6] || 0),
      tzOffset,
    );
    if (iso) return { iso, raw: str, parsedFromRaw: true };
  }

  // HH:mm(:ss)? DD/MM/YYYY or DD-MM-YYYY
  const timeDmy =
    /^(\d{1,2}):(\d{2})(?::(\d{2}))?[,\s]+(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/.exec(str);
  if (timeDmy && (fmt === 'auto' || fmt.toUpperCase().startsWith('HH'))) {
    const iso = buildIsoFromParts(
      Number(timeDmy[6]),
      Number(timeDmy[5]),
      Number(timeDmy[4]),
      Number(timeDmy[1]),
      Number(timeDmy[2]),
      Number(timeDmy[3] || 0),
      tzOffset,
    );
    if (iso) return { iso, raw: str, parsedFromRaw: true };
  }

  // YYYY-MM-DD HH:mm(:ss)? or YYYY/MM/DD HH:mm(:ss)?
  const ymdTime =
    /^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})(?:[,\sT]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(str);
  if (ymdTime && (fmt === 'auto' || fmt.toUpperCase().startsWith('YYYY'))) {
    const iso = buildIsoFromParts(
      Number(ymdTime[1]),
      Number(ymdTime[2]),
      Number(ymdTime[3]),
      Number(ymdTime[4] || 0),
      Number(ymdTime[5] || 0),
      Number(ymdTime[6] || 0),
      tzOffset,
    );
    if (iso) return { iso, raw: str, parsedFromRaw: true };
  }

  // Last resort native Date parse
  const fallbackDate = new Date(str);
  if (!Number.isNaN(fallbackDate.getTime())) {
    return { iso: fallbackDate.toISOString(), raw: str, parsedFromRaw: true };
  }

  return { iso: fallbackIso || new Date().toISOString(), raw: str, parsedFromRaw: false };
}

function cleanNullable(value) {
  if (value === null || value === undefined) return null;
  const s = String(value).trim();
  return s ? s : null;
}

function resolveDirection(rawDirection, detectedSign, directionRules) {
  const inVals = new Set((directionRules?.in_values || ['+', 'in', 'credit']).map((v) => v.toLowerCase()));
  const outVals = new Set((directionRules?.out_values || ['-', 'out', 'debit']).map((v) => v.toLowerCase()));

  const candidates = [rawDirection, detectedSign].filter(Boolean).map((v) => String(v).trim().toLowerCase());
  for (const c of candidates) {
    if (inVals.has(c)) return 'in';
    if (outVals.has(c)) return 'out';
  }
  return directionRules?.default === 'in' ? 'in' : 'out';
}

export function parseWithBank(rawText, bank, globalSettings = {}, receivedAtIso) {
  const settings =
    typeof bank.regex_settings === 'string' ? JSON.parse(bank.regex_settings) : bank.regex_settings;
  const flags = sanitizeRegexFlags(settings.flags || 'isu');

  // Step 1: Optional quick match_pattern check
  if (settings.match_pattern) {
    let matchRe;
    try {
      matchRe = compileRegex(settings.match_pattern, flags);
    } catch (err) {
      return { matched: true, ok: false, error: `Invalid match_pattern: ${err.message}` };
    }
    if (!matchRe.test(rawText)) {
      return { matched: false };
    }
  }

  // Step 2: Primary extract_pattern
  let extractRe;
  try {
    extractRe = compileRegex(settings.extract_pattern, flags);
  } catch (err) {
    return { matched: true, ok: false, error: `Invalid extract_pattern: ${err.message}` };
  }

  const execResult = extractRe.exec(rawText);
  if (!execResult) {
    if (settings.match_pattern) {
      return {
        matched: true,
        ok: false,
        unmatchedExtract: true,
        error: 'match_pattern matched, but extract_pattern failed to extract fields',
      };
    }
    return { matched: false };
  }

  const groups = execResult.groups || {};
  const globalNormalizeInt =
    globalSettings.normalize_amount_integer === undefined
      ? true
      : String(globalSettings.normalize_amount_integer) === 'true' ||
        globalSettings.normalize_amount_integer === true;

  const amountParsed = parseNumericValue(groups.amount, settings.amount_options, globalNormalizeInt);
  if (amountParsed.value === null) {
    return {
      matched: true,
      ok: false,
      error: `Could not parse numeric amount from "${groups.amount ?? ''}"`,
    };
  }

  const direction = resolveDirection(
    groups.direction ?? groups.sign,
    amountParsed.detectedSign,
    settings.direction_rules,
  );

  const balanceParsed = parseNumericValue(
    groups.balance,
    settings.amount_options,
    globalNormalizeInt,
  );

  const tzOffset = settings.timezone_offset || globalSettings.default_timezone || '+07:00';
  const timeParsed = parseTransactionTime(
    groups.time,
    settings.time_format || 'auto',
    tzOffset,
    receivedAtIso,
  );

  const content = cleanNullable(groups.content);
  const baseFields = {
    content,
    code: cleanNullable(groups.code),
    bank_txid: cleanNullable(groups.bank_txid),
    bank_sender: cleanNullable(groups.bank_sender),
    account_number: cleanNullable(groups.account_number ?? groups.account),
  };

  // Step 3: Secondary field_patterns
  const fieldPatterns = settings.field_patterns || {};
  const fieldSources = settings.field_sources || {};
  const contentDefaultFields = new Set(['code', 'bank_txid', 'bank_sender']);

  for (const [field, pattern] of Object.entries(fieldPatterns)) {
    if (!pattern) continue;
    const sourceType = fieldSources[field] || (contentDefaultFields.has(field) ? 'content' : 'raw');
    const sourceText = sourceType === 'content' ? content || '' : rawText;
    if (!sourceText) continue;

    try {
      const re = compileRegex(pattern, flags);
      const m = re.exec(sourceText);
      if (m) {
        const extracted = cleanNullable(
          m.groups?.value ?? m.groups?.[field] ?? m[1] ?? m[0],
        );
        if (extracted !== null) {
          baseFields[field] = extracted;
        }
      }
    } catch (err) {
      return {
        matched: true,
        ok: false,
        error: `Invalid field_patterns.${field}: ${err.message}`,
      };
    }
  }

  const currency =
    cleanNullable(groups.currency)?.toUpperCase() ||
    globalSettings.default_currency ||
    'VND';

  const transaction = {
    bank_code: bank.bank_code,
    bank_name: bank.bank_name,
    tx_time: timeParsed.iso,
    tx_time_raw: timeParsed.raw,
    amount: amountParsed.value,
    currency,
    direction,
    content: baseFields.content,
    code: baseFields.code,
    balance: balanceParsed.value,
    bank_txid: baseFields.bank_txid,
    bank_sender: baseFields.bank_sender,
    account_number: baseFields.account_number,
  };

  return {
    matched: true,
    ok: true,
    transaction,
    warnings: timeParsed.parsedFromRaw ? [] : ['Could not parse time strictly; fell back to received timestamp'],
  };
}

export function parseRawText(rawText, banks, globalSettings = {}, receivedAtIso) {
  let firstMatchedFailure = null;
  for (const bank of banks) {
    if (!bank.enabled) continue;
    const result = parseWithBank(rawText, bank, globalSettings, receivedAtIso);
    if (result.matched && result.ok) {
      return {
        ...result,
        bank,
      };
    }
    if (result.matched && !result.ok && !firstMatchedFailure) {
      firstMatchedFailure = {
        ...result,
        bank,
      };
    }
  }
  if (firstMatchedFailure) {
    return firstMatchedFailure;
  }
  return { matched: false, ok: false, bank: null };
}
