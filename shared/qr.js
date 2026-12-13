import zlib from 'node:zlib';

// Official VietQR (NAPAS) Bank Catalog (synced from https://api.vietqr.io/v2/banks)
export const VIETQR_BANKS = [
  { bin: '970415', code: 'ICB', shortName: 'VietinBank', name: 'Ngân hàng TMCP Công thương Việt Nam', aliases: ['vietin', 'ctg', 'ipay'] },
  { bin: '970436', code: 'VCB', shortName: 'Vietcombank', name: 'Ngân hàng TMCP Ngoại Thương Việt Nam', aliases: ['digibank'] },
  { bin: '970418', code: 'BIDV', shortName: 'BIDV', name: 'Ngân hàng TMCP Đầu tư và Phát triển Việt Nam' },
  { bin: '970405', code: 'VBA', shortName: 'Agribank', name: 'Ngân hàng Nông nghiệp và Phát triển Nông thôn Việt Nam', aliases: ['vbard'] },
  { bin: '970448', code: 'OCB', shortName: 'OCB', name: 'Ngân hàng TMCP Phương Đông', aliases: ['phuongdong'] },
  { bin: '970422', code: 'MB', shortName: 'MBBank', name: 'Ngân hàng TMCP Quân đội', aliases: ['mbbank', 'quandoi'] },
  { bin: '970407', code: 'TCB', shortName: 'Techcombank', name: 'Ngân hàng TMCP Kỹ thương Việt Nam', aliases: ['techcom'] },
  { bin: '970416', code: 'ACB', shortName: 'ACB', name: 'Ngân hàng TMCP Á Châu', aliases: ['achau'] },
  { bin: '970432', code: 'VPB', shortName: 'VPBank', name: 'Ngân hàng TMCP Việt Nam Thịnh Vượng' },
  { bin: '970423', code: 'TPB', shortName: 'TPBank', name: 'Ngân hàng TMCP Tiên Phong', aliases: ['tienphong'] },
  { bin: '970403', code: 'STB', shortName: 'Sacombank', name: 'Ngân hàng TMCP Sài Gòn Tài Lộc' },
  { bin: '970437', code: 'HDB', shortName: 'HDBank', name: 'Ngân hàng TMCP Phát triển Thành phố Hồ Chí Minh' },
  { bin: '970454', code: 'VCCB', shortName: 'VietCapitalBank', name: 'Ngân hàng TMCP Bản Việt', aliases: ['bvbank', 'banviet'] },
  { bin: '970429', code: 'SCB', shortName: 'SCB', name: 'Ngân hàng TMCP Sài Gòn' },
  { bin: '970441', code: 'VIB', shortName: 'VIB', name: 'Ngân hàng TMCP Quốc tế Việt Nam' },
  { bin: '970443', code: 'SHB', shortName: 'SHB', name: 'Ngân hàng TMCP Sài Gòn - Hà Nội' },
  { bin: '970431', code: 'EIB', shortName: 'Eximbank', name: 'Ngân hàng TMCP Xuất Nhập khẩu Việt Nam' },
  { bin: '970426', code: 'MSB', shortName: 'MSB', name: 'Ngân hàng TMCP Hàng Hải', aliases: ['maritimebank'] },
  { bin: '546034', code: 'CAKE', shortName: 'CAKE', name: 'TMCP Việt Nam Thịnh Vượng - Ngân hàng số CAKE by VPBank', aliases: ['cakebyvpbank'] },
  { bin: '546035', code: 'Ubank', shortName: 'Ubank', name: 'TMCP Việt Nam Thịnh Vượng - Ngân hàng số Ubank by VPBank', aliases: ['ubankbyvpbank'] },
  { bin: '971005', code: 'VTLMONEY', shortName: 'ViettelMoney', name: 'Tổng Công ty Dịch vụ số Viettel', aliases: ['viettelpay'] },
  { bin: '963388', code: 'TIMO', shortName: 'Timo', name: 'Ngân hàng số Timo by Ban Viet Bank' },
  { bin: '971011', code: 'VNPTMONEY', shortName: 'VNPTMoney', name: 'Trung tâm dịch vụ tài chính số VNPT', aliases: ['vnptpay'] },
  { bin: '970400', code: 'SGICB', shortName: 'SaigonBank', name: 'Ngân hàng TMCP Sài Gòn Công Thương', aliases: ['sgb'] },
  { bin: '970409', code: 'BAB', shortName: 'BacABank', name: 'Ngân hàng TMCP Bắc Á' },
  { bin: '970412', code: 'PVCB', shortName: 'PVcomBank', name: 'Ngân hàng TMCP Đại Chúng Việt Nam' },
  { bin: '971133', code: 'PVDB', shortName: 'PVcomBank Pay', name: 'Ngân hàng số PVcomBank' },
  { bin: '971025', code: 'momo', shortName: 'MoMo', name: 'CTCP Dịch Vụ Di Động Trực Tuyến' },
  { bin: '970414', code: 'MBV', shortName: 'MBV', name: 'Ngân hàng TNHH MTV Việt Nam Hiện Đại', aliases: ['oceanbank'] },
  { bin: '970419', code: 'NCB', shortName: 'NCB', name: 'Ngân hàng TMCP Quốc Dân' },
  { bin: '970424', code: 'SHBVN', shortName: 'ShinhanBank', name: 'Ngân hàng TNHH MTV Shinhan Việt Nam', aliases: ['shinhan'] },
  { bin: '970425', code: 'ABB', shortName: 'ABBANK', name: 'Ngân hàng TMCP An Bình' },
  { bin: '970427', code: 'VAB', shortName: 'VietABank', name: 'Ngân hàng TMCP Việt Á' },
  { bin: '970428', code: 'NAB', shortName: 'NamABank', name: 'Ngân hàng TMCP Nam Á' },
  { bin: '970430', code: 'PGB', shortName: 'PGBank', name: 'Ngân hàng TMCP Thịnh vượng và Phát triển' },
  { bin: '970433', code: 'VIETBANK', shortName: 'VietBank', name: 'Ngân hàng TMCP Việt Nam Thương Tín' },
  { bin: '970438', code: 'BVB', shortName: 'BaoVietBank', name: 'Ngân hàng TMCP Bảo Việt' },
  { bin: '970440', code: 'SEAB', shortName: 'SeABank', name: 'Ngân hàng TMCP Đông Nam Á' },
  { bin: '970446', code: 'COOPBANK', shortName: 'COOPBANK', name: 'Ngân hàng Hợp tác xã Việt Nam' },
  { bin: '970449', code: 'LPB', shortName: 'LPBank', name: 'Ngân hàng TMCP Lộc Phát Việt Nam', aliases: ['lienvietpostbank', 'lienviet'] },
  { bin: '970452', code: 'KLB', shortName: 'KienLongBank', name: 'Ngân hàng TMCP Kiên Long' },
  { bin: '668888', code: 'KBank', shortName: 'KBank', name: 'Ngân hàng Đại chúng TNHH Kasikornbank', aliases: ['kasikornbank'] },
  { bin: '970467', code: 'KEBHANAHN', shortName: 'KEBHANAHN', name: 'Ngân hàng KEB Hana – Chi nhánh Hà Nội' },
  { bin: '168999', code: 'CUBHCM', shortName: 'CUBHCM', name: 'Ngân hàng Cathay United Bank – Chi nhánh Hồ Chí Minh' },
  { bin: '977777', code: 'MAFC', shortName: 'MAFC', name: 'Công ty Tài chính TNHH MTV Mirae Asset (Việt Nam)' },
  { bin: '963326', code: 'TNEX', shortName: 'TNEX', name: 'TNEX by MSB' },
  { bin: '971101', code: 'ZALOPAY', shortName: 'ZaloPay', name: 'Ví điện tử ZaloPay' },
  { bin: '971022', code: 'BAOKIM', shortName: 'BaoKim', name: 'Công ty Cổ phần Thương mại Điện tử Bảo Kim' },
  { bin: '970466', code: 'KEBHANAHCM', shortName: 'KEBHanaHCM', name: 'Ngân hàng KEB Hana – Chi nhánh Thành phố Hồ Chí Minh' },
  { bin: '999888', code: 'VBSP', shortName: 'VBSP', name: 'Ngân hàng Chính sách Xã hội' },
  { bin: '971032', code: 'MVAS', shortName: 'MVAS', name: 'Trung tâm Dịch vụ số Mobifone' },
  { bin: '963669', code: 'ICBC', shortName: 'ICBC', name: 'Ngân hàng Công thương Trung Quốc – Chi nhánh Hà Nội' },
  { bin: '963686', code: 'ESUN', shortName: 'ESUN', name: 'Ngân hàng Thương mại TNHH E.SUN – Chi nhánh Đồng Nai' },
  { bin: '970465', code: 'BSP', shortName: 'BSP', name: 'Ngân hàng SinoPac - Chi nhánh Thành phố Hồ Chí Minh' },
  { bin: '963688', code: 'BOCHK', shortName: 'BOCHK', name: 'Ngân hàng Bank of China (Hong Kong) Limited – Chi nhánh HCM' },
  { bin: '963668', code: 'BNP HN', shortName: 'BNP HN', name: 'Ngân hàng BNP Paribas – Chi nhánh Hà Nội' },
  { bin: '555666', code: 'BIDC', shortName: 'BIDC', name: 'Ngân hàng Đầu Tư Và Phát Triển Campuchia - Chi nhánh Hà Nội' },
  { bin: '963666', code: 'BNP HCM', shortName: 'BNP HCM', name: 'Ngân hàng BNP Paribas – Chi nhánh Thành phố Hồ Chí Minh' },
  { bin: '971022', code: 'VICASSO', shortName: 'ViCasso', name: 'Ví Casso by Bảo Kim' },
  { bin: '970434', code: 'IVB', shortName: 'IndovinaBank', name: 'Ngân hàng TNHH Indovina' },
  { bin: '970444', code: 'CBB', shortName: 'CBBank', name: 'Ngân hàng Thương mại TNHH MTV Ngoại thương Công nghệ số (VCBNeo)', aliases: ['vcbneo'] },
  { bin: '422589', code: 'CIMB', shortName: 'CIMB', name: 'Ngân hàng TNHH MTV CIMB Việt Nam' },
  { bin: '796500', code: 'DBS', shortName: 'DBSBank', name: 'DBS Bank Ltd - Chi nhánh Thành phố Hồ Chí Minh' },
  { bin: '970406', code: 'Vikki', shortName: 'Vikki', name: 'Ngân hàng TNHH Một thành viên số Vikki', aliases: ['dongabank', 'dab'] },
  { bin: '970408', code: 'GPB', shortName: 'GPBank', name: 'Ngân hàng Thương mại TNHH MTV Dầu Khí Toàn Cầu' },
  { bin: '970442', code: 'HLBVN', shortName: 'HongLeong', name: 'Ngân hàng TNHH MTV Hong Leong Việt Nam', aliases: ['hlb'] },
  { bin: '458761', code: 'HSBC', shortName: 'HSBC', name: 'Ngân hàng TNHH MTV HSBC (Việt Nam)' },
  { bin: '970455', code: 'IBK - HN', shortName: 'IBKHN', name: 'Ngân hàng Công nghiệp Hàn Quốc - Chi nhánh Hà Nội' },
  { bin: '970456', code: 'IBK - HCM', shortName: 'IBKHCM', name: 'Ngân hàng Công nghiệp Hàn Quốc - Chi nhánh TP. Hồ Chí Minh' },
  { bin: '533948', code: 'CITIBANK', shortName: 'Citibank', name: 'Ngân hàng Citibank, N.A. - Chi nhánh Hà Nội' },
  { bin: '801011', code: 'NHB HN', shortName: 'Nonghyup', name: 'Ngân hàng Nonghyup - Chi nhánh Hà Nội' },
  { bin: '970439', code: 'PBVN', shortName: 'PublicBank', name: 'Ngân hàng TNHH MTV Public Việt Nam' },
  { bin: '970410', code: 'SCVN', shortName: 'StandardChartered', name: 'Ngân hàng TNHH MTV Standard Chartered Bank Việt Nam' },
  { bin: '970458', code: 'UOB', shortName: 'UnitedOverseas', name: 'Ngân hàng United Overseas - Chi nhánh TP. Hồ Chí Minh' },
  { bin: '970421', code: 'VRB', shortName: 'VRB', name: 'Ngân hàng Liên doanh Việt - Nga' },
  { bin: '970457', code: 'WVN', shortName: 'Woori', name: 'Ngân hàng TNHH MTV Woori Việt Nam', aliases: ['wooribank'] },
  { bin: '970462', code: 'KBHN', shortName: 'KookminHN', name: 'Ngân hàng Kookmin - Chi nhánh Hà Nội' },
  { bin: '970463', code: 'KBHCM', shortName: 'KookminHCM', name: 'Ngân hàng Kookmin - Chi nhánh Thành phố Hồ Chí Minh' },
];

function normalizeKey(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '');
}

export function resolveBankBin(bankCode, bankName = '', explicitBin = null) {
  const cleanBin = String(explicitBin || '').trim();
  if (/^\d{6}$/.test(cleanBin)) return cleanBin;

  const candidates = [normalizeKey(bankCode), normalizeKey(bankName)].filter(Boolean);
  for (const c of candidates) {
    if (/^\d{6}$/.test(c)) return c;
  }

  // Pass 1: exact match on code, shortName, or aliases
  for (const entry of VIETQR_BANKS) {
    const keys = [entry.code, entry.shortName, ...(entry.aliases || [])].map(normalizeKey);
    if (candidates.some((c) => keys.includes(c))) {
      return entry.bin;
    }
  }

  // Pass 2: substring match for longer names/aliases (>= 4 chars)
  for (const entry of VIETQR_BANKS) {
    const keys = [entry.code, entry.shortName, ...(entry.aliases || [])]
      .map(normalizeKey)
      .filter((k) => k.length >= 4);
    if (candidates.some((c) => keys.some((k) => c.includes(k)))) {
      return entry.bin;
    }
  }

  return null;
}

function tlv(id, value) {
  const str = String(value);
  return `${id}${String(str.length).padStart(2, '0')}${str}`;
}

export function crc16CcittFalse(input) {
  const bytes = Buffer.from(String(input), 'utf8');
  let crc = 0xffff;
  for (const b of bytes) {
    crc ^= b << 8;
    for (let i = 0; i < 8; i++) {
      if (crc & 0x8000) {
        crc = ((crc << 1) ^ 0x1021) & 0xffff;
      } else {
        crc = (crc << 1) & 0xffff;
      }
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

export function sanitizeAsciiText(value, maxLen = 50) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .replace(/[^\x20-\x7E]/g, '')
    .trim()
    .slice(0, maxLen);
}

/**
 * Build EMVCo / NAPAS VietQR payload string.
 * Verified against sample:
 *   bankBin=970415, accountNumber=123456789, amount=1234567, description=NOIDUNG
 *   => 00020101021138530010A0000007270123000697041501091234567890208QRIBFTTA5303704540712345675802VN62110807NOIDUNG630478B1
 */
export function buildVietQrPayload({ bankBin, accountNumber, amount, description }) {
  const bin = String(bankBin || '').trim();
  const acc = String(accountNumber || '').trim();
  if (!bin || !acc) {
    throw new Error('bankBin and accountNumber are required to build VietQR payload');
  }

  const beneficiary = tlv('00', bin) + tlv('01', acc);
  const merchantAccountInfo =
    tlv('00', 'A000000727') + tlv('01', beneficiary) + tlv('02', 'QRIBFTTA');

  let payload =
    tlv('00', '01') +
    tlv('01', '11') +
    tlv('38', merchantAccountInfo) +
    tlv('53', '704');

  if (amount !== null && amount !== undefined && Number(amount) > 0) {
    const num = Number(amount);
    const amountStr = Number.isInteger(num) ? String(num) : String(num);
    payload += tlv('54', amountStr);
  }

  payload += tlv('58', 'VN');

  const desc = sanitizeAsciiText(description, 50);
  if (desc) {
    payload += tlv('62', tlv('08', desc));
  }

  const bodyWithCrcTag = `${payload}6304`;
  return `${bodyWithCrcTag}${crc16CcittFalse(bodyWithCrcTag)}`;
}

// ============================================================================
// Pure-JS ISO/IEC 18004 QR Code Generator (Byte mode, EC Level M, Versions 1..14)
// ============================================================================

// [version, totalCodewords, ecPerBlock, [[numBlocks, dataCodewordsPerBlock], ...]]
const QR_VERSIONS_M = [
  null,
  [1, 26, 10, [[1, 16]]],
  [2, 44, 16, [[1, 28]]],
  [3, 70, 26, [[1, 44]]],
  [4, 100, 18, [[2, 32]]],
  [5, 134, 24, [[2, 43]]],
  [6, 172, 16, [[4, 27]]],
  [7, 196, 18, [[4, 31]]],
  [8, 242, 22, [[2, 38], [2, 39]]],
  [9, 292, 22, [[3, 36], [2, 37]]],
  [10, 346, 26, [[4, 43], [1, 44]]],
  [11, 404, 30, [[1, 50], [4, 51]]],
  [12, 466, 22, [[6, 36], [2, 37]]],
  [13, 532, 22, [[8, 37], [1, 38]]],
  [14, 581, 24, [[4, 40], [5, 41]]],
];

const ALIGNMENT_COORDS = [
  [],
  [],
  [6, 18],
  [6, 22],
  [6, 26],
  [6, 30],
  [6, 34],
  [6, 22, 38],
  [6, 24, 42],
  [6, 26, 46],
  [6, 28, 50],
  [6, 30, 54],
  [6, 32, 58],
  [6, 34, 62],
  [6, 26, 46, 66],
];

// GF(256) with primitive polynomial 0x11d
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
{
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) {
    GF_EXP[i] = GF_EXP[i - 255];
  }
}

function gfMul(a, b) {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(degree) {
  let poly = [1];
  for (let i = 0; i < degree; i++) {
    const next = new Array(poly.length + 1).fill(0);
    const factor = GF_EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], factor);
    }
    poly = next;
  }
  return poly;
}

function rsEncode(data, ecLen) {
  const gen = rsGeneratorPoly(ecLen);
  const res = new Uint8Array(ecLen);
  for (const byte of data) {
    const factor = byte ^ res[0];
    for (let i = 0; i < ecLen - 1; i++) {
      res[i] = res[i + 1] ^ gfMul(gen[i + 1], factor);
    }
    res[ecLen - 1] = gfMul(gen[ecLen], factor);
  }
  return res;
}

function selectVersion(byteLen) {
  for (let v = 1; v < QR_VERSIONS_M.length; v++) {
    const [, , , groups] = QR_VERSIONS_M[v];
    const dataCapBytes = groups.reduce((acc, [n, k]) => acc + n * k, 0);
    const countBits = v <= 9 ? 8 : 16;
    const totalBitsNeeded = 4 + countBits + byteLen * 8;
    if (totalBitsNeeded <= dataCapBytes * 8) {
      return { version: v, dataCapBytes };
    }
  }
  throw new Error('QR payload exceeds supported version capacity');
}

function buildCodewords(bytes, version, dataCapBytes) {
  const bits = [];
  const pushBits = (val, len) => {
    for (let i = len - 1; i >= 0; i--) {
      bits.push((val >>> i) & 1);
    }
  };

  // Mode: Byte (0100)
  pushBits(0b0100, 4);
  pushBits(bytes.length, version <= 9 ? 8 : 16);
  for (const b of bytes) pushBits(b, 8);

  // Terminator (up to 4 zero bits)
  const capBits = dataCapBytes * 8;
  const termLen = Math.min(4, capBits - bits.length);
  pushBits(0, termLen);

  // Pad to byte boundary
  while (bits.length % 8 !== 0) bits.push(0);

  const dataBytes = [];
  for (let i = 0; i < bits.length; i += 8) {
    let val = 0;
    for (let j = 0; j < 8; j++) val = (val << 1) | bits[i + j];
    dataBytes.push(val);
  }

  // Pad bytes alternating 0xEC, 0x11
  let padToggle = 0;
  while (dataBytes.length < dataCapBytes) {
    dataBytes.push(padToggle === 0 ? 0xec : 0x11);
    padToggle ^= 1;
  }

  // Split into blocks and compute RS EC codewords
  const [, , ecPerBlock, groups] = QR_VERSIONS_M[version];
  const dataBlocks = [];
  const ecBlocks = [];
  let offset = 0;
  for (const [numBlocks, blockDataLen] of groups) {
    for (let b = 0; b < numBlocks; b++) {
      const slice = dataBytes.slice(offset, offset + blockDataLen);
      offset += blockDataLen;
      dataBlocks.push(slice);
      ecBlocks.push(rsEncode(slice, ecPerBlock));
    }
  }

  // Interleave data codewords, then EC codewords
  const interleaved = [];
  const maxDataLen = Math.max(...dataBlocks.map((b) => b.length));
  for (let i = 0; i < maxDataLen; i++) {
    for (const block of dataBlocks) {
      if (i < block.length) interleaved.push(block[i]);
    }
  }
  for (let i = 0; i < ecPerBlock; i++) {
    for (const block of ecBlocks) {
      interleaved.push(block[i]);
    }
  }
  return interleaved;
}

function computeFormatBits(mask) {
  // EC Level M = 00
  const data = (0b00 << 3) | (mask & 0b111);
  let rem = data << 10;
  for (let i = 14; i >= 10; i--) {
    if (rem & (1 << i)) rem ^= 0x537 << (i - 10);
  }
  return ((data << 10) | rem) ^ 0x5412;
}

function computeVersionBits(version) {
  let rem = version << 12;
  for (let i = 17; i >= 12; i--) {
    if (rem & (1 << i)) rem ^= 0x1f25 << (i - 12);
  }
  return (version << 12) | rem;
}

function maskCondition(mask, r, c) {
  switch (mask) {
    case 0: return (r + c) % 2 === 0;
    case 1: return r % 2 === 0;
    case 2: return c % 3 === 0;
    case 3: return (r + c) % 3 === 0;
    case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
    case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
    case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
    case 7: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
    default: return false;
  }
}

function scoreMatrix(grid, size) {
  let penalty = 0;
  // Rule 1: adjacent modules in row/col of same color
  for (let r = 0; r < size; r++) {
    let runColor = grid[r][0];
    let runLen = 1;
    for (let c = 1; c < size; c++) {
      if (grid[r][c] === runColor) {
        runLen++;
      } else {
        if (runLen >= 5) penalty += 3 + (runLen - 5);
        runColor = grid[r][c];
        runLen = 1;
      }
    }
    if (runLen >= 5) penalty += 3 + (runLen - 5);
  }
  for (let c = 0; c < size; c++) {
    let runColor = grid[0][c];
    let runLen = 1;
    for (let r = 1; r < size; r++) {
      if (grid[r][c] === runColor) {
        runLen++;
      } else {
        if (runLen >= 5) penalty += 3 + (runLen - 5);
        runColor = grid[r][c];
        runLen = 1;
      }
    }
    if (runLen >= 5) penalty += 3 + (runLen - 5);
  }
  // Rule 2: 2x2 blocks of same color
  for (let r = 0; r < size - 1; r++) {
    for (let c = 0; c < size - 1; c++) {
      const v = grid[r][c];
      if (v === grid[r][c + 1] && v === grid[r + 1][c] && v === grid[r + 1][c + 1]) {
        penalty += 3;
      }
    }
  }
  // Rule 4: dark/light balance
  let dark = 0;
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) if (grid[r][c]) dark++;
  }
  const ratio = Math.abs((dark * 100) / (size * size) - 50);
  penalty += Math.floor(ratio / 5) * 10;
  return penalty;
}

export function generateQrMatrix(text) {
  const bytes = Buffer.from(String(text), 'utf8');
  const { version, dataCapBytes } = selectVersion(bytes.length);
  const codewords = buildCodewords(bytes, version, dataCapBytes);
  const size = version * 4 + 17;

  const isFunc = Array.from({ length: size }, () => new Uint8Array(size));
  const base = Array.from({ length: size }, () => new Uint8Array(size));

  const setFunc = (r, c, val) => {
    if (r < 0 || r >= size || c < 0 || c >= size) return;
    isFunc[r][c] = 1;
    base[r][c] = val ? 1 : 0;
  };

  // Finder patterns + separators
  const drawFinder = (top, left) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const r = top + dr;
        const c = left + dc;
        if (r < 0 || r >= size || c < 0 || c >= size) continue;
        const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        const onBorder = dr === 0 || dr === 6 || dc === 0 || dc === 6;
        const inCenter = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
        setFunc(r, c, inOuter && (onBorder || inCenter) ? 1 : 0);
      }
    }
  };
  drawFinder(0, 0);
  drawFinder(0, size - 7);
  drawFinder(size - 7, 0);

  // Alignment patterns
  const coords = ALIGNMENT_COORDS[version];
  for (const ar of coords) {
    for (const ac of coords) {
      if (isFunc[ar][ac]) continue;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const dist = Math.max(Math.abs(dr), Math.abs(dc));
          setFunc(ar + dr, ac + dc, dist === 2 || dist === 0 ? 1 : 0);
        }
      }
    }
  }

  // Timing patterns
  for (let i = 8; i < size - 8; i++) {
    if (!isFunc[6][i]) setFunc(6, i, i % 2 === 0 ? 1 : 0);
    if (!isFunc[i][6]) setFunc(i, 6, i % 2 === 0 ? 1 : 0);
  }

  // Dark module
  setFunc(4 * version + 9, 8, 1);

  // Reserve format info areas
  for (let i = 0; i <= 8; i++) {
    if (!isFunc[8][i]) setFunc(8, i, 0);
    if (!isFunc[i][8]) setFunc(i, 8, 0);
  }
  for (let i = size - 8; i < size; i++) {
    if (!isFunc[8][i]) setFunc(8, i, 0);
    if (!isFunc[i][8]) setFunc(i, 8, 0);
  }

  // Version info areas (versions >= 7)
  if (version >= 7) {
    const vBits = computeVersionBits(version);
    for (let i = 0; i < 18; i++) {
      const bit = (vBits >>> i) & 1;
      const a = Math.floor(i / 3);
      const b = size - 11 + (i % 3);
      setFunc(a, b, bit);
      setFunc(b, a, bit);
    }
  }

  // Place data bits
  const dataBits = [];
  for (const cw of codewords) {
    for (let i = 7; i >= 0; i--) dataBits.push((cw >>> i) & 1);
  }

  let bitIdx = 0;
  let upward = true;
  for (let col = size - 1; col >= 1; col -= 2) {
    if (col === 6) col = 5;
    for (let step = 0; step < size; step++) {
      const r = upward ? size - 1 - step : step;
      for (let dx = 0; dx < 2; dx++) {
        const c = col - dx;
        if (!isFunc[r][c]) {
          base[r][c] = bitIdx < dataBits.length ? dataBits[bitIdx++] : 0;
        }
      }
    }
    upward = !upward;
  }

  // Evaluate all 8 masks and pick the best one
  let bestGrid = null;
  let bestScore = Infinity;

  for (let mask = 0; mask < 8; mask++) {
    const grid = base.map((row) => Uint8Array.from(row));
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (!isFunc[r][c] && maskCondition(mask, r, c)) {
          grid[r][c] ^= 1;
        }
      }
    }

    // Write format info
    const fmt = computeFormatBits(mask);
    // Copy 1: around top-left finder
    for (let i = 0; i <= 5; i++) grid[8][i] = (fmt >>> (14 - i)) & 1;
    grid[8][7] = (fmt >>> 8) & 1;
    grid[8][8] = (fmt >>> 7) & 1;
    grid[7][8] = (fmt >>> 6) & 1;
    for (let i = 9; i < 15; i++) grid[14 - i][8] = (fmt >>> (14 - i)) & 1;

    // Copy 2: top-right & bottom-left
    for (let i = 0; i < 8; i++) grid[8][size - 1 - i] = (fmt >>> i) & 1;
    for (let i = 0; i < 7; i++) grid[size - 1 - i][8] = (fmt >>> (14 - i)) & 1;

    const score = scoreMatrix(grid, size);
    if (score < bestScore) {
      bestScore = score;
      bestGrid = grid;
    }
  }

  return bestGrid;
}

// ============================================================================
// Pure-JS PNG Encoder (8-bit Grayscale using node:zlib.deflateSync)
// ============================================================================

const CRC32_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC32_TABLE[n] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC32_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

export function encodeQrMatrixToPngBase64(matrix, { scale = 6, margin = 4 } = {}) {
  const modCount = matrix.length;
  const imgSize = (modCount + margin * 2) * scale;
  const rowLen = 1 + imgSize;
  const raw = Buffer.alloc(rowLen * imgSize, 0xff);

  for (let y = 0; y < imgSize; y++) {
    const rowStart = y * rowLen;
    raw[rowStart] = 0; // PNG filter type 0 (None)
    const mr = Math.floor(y / scale) - margin;
    if (mr < 0 || mr >= modCount) continue;
    const mRow = matrix[mr];
    for (let x = 0; x < imgSize; x++) {
      const mc = Math.floor(x / scale) - margin;
      if (mc >= 0 && mc < modCount && mRow[mc]) {
        raw[rowStart + 1 + x] = 0x00;
      }
    }
  }

  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(imgSize, 0);
  ihdr.writeUInt32BE(imgSize, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 0; // grayscale
  ihdr[10] = 0; // deflate
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // no interlace

  const idat = zlib.deflateSync(raw, { level: 6 });
  const png = Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);

  return `data:image/png;base64,${png.toString('base64')}`;
}

export function generateQrDataUrl(text, { scale = 5, margin = 3 } = {}) {
  const matrix = generateQrMatrix(String(text || ''));
  return encodeQrMatrixToPngBase64(matrix, { scale, margin });
}

export function generatePaymentQr({ bank, amount, code }) {
  const bankBin = bank ? resolveBankBin(bank.bank_code, bank.bank_name, bank.bank_bin) : null;
  const accountNumber = bank?.account_number ? String(bank.account_number).trim() : '';

  let payload;
  let isVietQr = false;

  if (bankBin && accountNumber) {
    payload = buildVietQrPayload({
      bankBin,
      accountNumber,
      amount,
      description: code,
    });
    isVietQr = true;
  } else {
    payload = accountNumber
      ? `BANK:${bank?.bank_code || ''}|ACC:${accountNumber}|AMT:${amount}|CODE:${code}`
      : `CODE:${code}|AMT:${amount}`;
  }

  const matrix = generateQrMatrix(payload);
  const qrCode = encodeQrMatrixToPngBase64(matrix, { scale: 6, margin: 4 });

  return {
    qr_code: qrCode,
    qr_payload: payload,
    is_vietqr: isVietQr,
    bank_bin: bankBin,
  };
}
