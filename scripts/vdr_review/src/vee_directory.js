// Danelec LongTerm. All offsets below are inferred from the sector directory,
// its independent index at the end of the file and the stored CRCs.
(function (root) {
'use strict';
const project = () => typeof module !== 'undefined' && module.exports ? require('./project.js') : root.VDRProject;
const u16 = (b, o) => b[o] | b[o + 1] << 8;
const u32 = (b, o) => (u16(b, o) | u16(b, o + 2) << 16) >>> 0;
const SECTOR = 512, MAX_PERIOD = 16 * 1024 * 1024;
const alloc = n => Math.ceil(n / SECTOR) * SECTOR;
const tag = low => 0x4afc0000 + low;

// Physical order. Directory entry = byte allocation, relative sector, sector count.
// Wrapper id, begin word, inner offset, inner begin, inner end, outer end.
const BLOCKS = [
  ['images', 80, 0x31, 0x4afc0720, 476, 0x062f, 0x063f, 0x0730],
  ['nmea', 128, 0x33, 0x4afc0160, 488, 0x016f, 0x017f, 0x0170],
  ['audio', 92, 0x32, 0x5afc0140, 492, 0x014f, 0x015f, 0x0150],
  ['diagnostic', 140, 0x35, 0x4afc8060, 492, 0x806f, 0x807f, 0x8070],
  ['slots32', 104, 0x34, 0x4afc4180, 36, 0x018f, 0x01af, 0x41a0],
  ['slots128', 116, 0x36, 0x4afc40c0, 36, 0x00cf, 0x00df, 0x40d0],
  ['network', 152, 0x37, 0x4afc01b0, 488, 0x01bf, 0x01cf, 0x01c0],
  ['reserved', 432, 0x38, 0x4afc01d0, 488, 0x01df, 0x01ef, 0x01e0]
];

// Omit the checksum word itself. Use the same streaming CRC-32 as the ZIP writer.
function crcOk(b) {
  const { extendCrc32 } = project();
  const c = extendCrc32(0xffffffff, b.subarray(0, 8));
  return ((extendCrc32(c, b.subarray(12)) ^ 0xffffffff) >>> 0) === u32(b, 8);
}

// null: legacy/unobserved layout. A recognizable but inconsistent directory
// must never authorize reads or suppress the legacy scan.
function directory(b, available) {
  if (b.length < SECTOR || u32(b, 0) !== tag(0x4df0) || u32(b, 4) !== tag(0x3000) || u32(b, 20) !== 0x300) return null;
  const size = u32(b, 16), slot = u16(b, 166);
  if (!crcOk(b.subarray(0, SECTOR))) return { error: 'crc' };
  if (u32(b, 508) !== tag(0x3001)) return { error: 'marker' };
  if (size > available || size > MAX_PERIOD || slot > 9) return { error: 'bounds' };
  let pos = SECTOR;
  const blocks = [];
  for (const [kind, offset] of BLOCKS) {
    const length = u32(b, offset);
    if (length < SECTOR || u32(b, offset + 4) * SECTOR !== pos || u32(b, offset + 8) * SECTOR !== length) return { error: 'extent' };
    blocks.push({ kind, pos, length });
    pos += length;
  }
  if (pos !== size) return { error: 'extent' };
  return { size, slot, blocks, sequence: u32(b, 12), indexWord: u32(b, 480) };
}

// Nonzero bytes in padding or in a currently empty area are evidence of
// unfamiliar data. Account for them even when the enclosing checksum is good.
function gap(bytes, unread, padding) {
  let a = 0, z = bytes.length;
  while (a < z && !bytes[a]) a++;
  while (z > a && !bytes[z - 1]) z--;
  if (padding) unread.padding += bytes.length - (z - a);
  if (z > a) { unread.unknown += z - a; unread.places++; }
}

// The first four bytes of each 36-byte record precede the old reader's
// 32-byte slice. The stored length excludes the header and includes padding.
function imageRecords(b, base, screenHeadAt, out) {
  const count = u32(b, 476 + 20), length = u32(b, 476 + 12);
  let pos = SECTOR;
  if (pos + length + 36 * count !== b.length - 8) return false;
  const records = [];
  for (let j = 0; j < count; j++) {
    const o = pos + 4, padded = u32(b, o + 4), end = pos + 36 + padded;
    if (end > b.length - 8 || end % SECTOR || u16(b, o + 2) !== 36) return false;
    records.push({ o, end }); pos = end;
  }
  if (pos !== b.length - 8) return false;
  for (const { o, end } of records) {
    const h = screenHeadAt(b, o);
    if (!h || alloc(36 + h.len) !== end - o + 4) {
      out.bad++; out.unread.unknown += end - o + 4; out.unread.places++; continue;
    }
    gap(b.subarray(o - 4, o), out.unread, false);
    gap(b.subarray(o + 32 + h.len, end), out.unread, true);
    const { ds, unit, len, meta } = h;
    out[h.mime === 'text/plain' ? 'texts' : 'screens'].push({ at: base + o, end: base + o + 32 + len, ds, unit, len, meta });
  }
  return true;
}

function sections(bytes, at, dir, screenHeadAt) {
  const unread = { padding: 0, known: 0, unknown: 0, places: 0, outside: 0 };
  const out = { screens: [], texts: [], audio: [], nmea: [], unread, bad: 0, crcChecked: 1, crcFailed: 0 };
  for (let i = 0; i < BLOCKS.length; i++) {
    const [kind, , id, start, inner, first, last, stop] = BLOCKS[i];
    const { pos, length } = dir.blocks[i], block = bytes.subarray(pos, pos + length);
    const used = u32(block, 12);
    if (block.length !== length || used < inner + 24 || alloc(used) !== length) {
      out.bad++; unread.unknown += length; unread.places++; continue;
    }
    gap(block.subarray(used), unread, true);
    const b = block.subarray(0, used);
    // Audio may have been redacted. Its framing and per-slice SHA-256 are
    // handled by the audio reader independently of these non-audio CRCs.
    const failed = kind !== 'audio' && !crcOk(b);
    if (kind !== 'audio') out.crcChecked++;
    if (failed) out.crcFailed++;
    if (failed || u32(b, 0) !== 0x4afb0000 + id * 256 + dir.slot || u32(b, 4) !== start ||
        u32(b, inner) !== tag(first) || u32(b, used - 8) !== tag(last) || u32(b, used - 4) !== tag(stop)) {
      out.bad++; unread.unknown += used; unread.places++; continue;
    }
    const base = at + pos, n = u32(b, inner + 12);
    if (kind === 'images') {
      if (!imageRecords(b, base, screenHeadAt, out)) { out.bad++; unread.unknown += used; unread.places++; }
    } else if (kind === 'slots32' || kind === 'slots128') {
      if (n !== (kind === 'slots32' ? 32 : 128)) {
        out.bad++; unread.unknown += used; unread.places++; continue;
      }
      gap(b.subarray(inner + 16, used - 8), unread, false);
    } else if (used !== n + 520) {
      out.bad++; unread.unknown += used; unread.places++;
    } else if (kind === 'reserved') {
      if (n !== 64 || u32(b, inner + 16) !== 0 || u32(b, inner + 20) !== 1 ||
          u16(b, inner + 28) !== 0 || u16(b, inner + 30) !== n) {
        out.bad++; unread.unknown += used; unread.places++; continue;
      }
      gap(b.subarray(inner + 32, used - 8), unread, false);
    } else if (kind === 'nmea' || kind === 'audio') {
      if (n) out[kind].push(base + inner);   // nothing was received: an empty section is no damage
    } else {
      out[kind] = { at: base + inner, end: base + used - 8 };
    }
  }
  return out;
}

const u64 = (b, o) => u32(b, o) + u32(b, o + 4) * 4294967296;
const checkFirst = b => b.length >= 4 && project().crc32(b.subarray(4)) === u32(b, 0);
const get = async (file, at, n) => new Uint8Array(await file.slice(at, at + n).arrayBuffer());
const MAX_TABLE = 8 * 1024 * 1024;
// Two kinds of file, told apart by the footer. A download holds the periods, the index and the settings in this order.
// A file from the long-term medium holds the settings first, then the periods, a directory of other records and the index.
const DOWNLOAD = 0x5afcbb00, LONG_TERM = 0x5afcbb10;
const SETTINGS = new Map([[tag(0xf100), 'recorder'], [tag(0xf000), 'explorer']]);
function checked(info, ok) {
  info.crc_checked++;
  if (!ok) info.crc_failed++;
  return ok;
}

// Independent cross-check only. No offsets taken from the table itself are
// followed. There are eight 60-byte entries per sector after a 32-byte header. In a
// long-term file the header repeats the number of entries instead of the room for them,
// an entry gives the size in sectors, and its last word is not the one of the period.
function checkTable(b, periods, start, info, long) {
  for (let o = 0; o < b.length; o += SECTOR) {
    checked(info, checkFirst(b.subarray(o, o + SECTOR)));
  }
  const count = u32(b, 48), capacity = (b.length / SECTOR - 1) * 8;
  if (u32(b, 68) !== 0x5afcef00 || u32(b, 60) !== (long ? count : capacity) || count > capacity || count !== periods.length) {
    info.errors++; return;
  }
  info.index_entries = count;
  for (let i = 0; i < count; i++) {
    const o = SECTOR * (1 + Math.floor(i / 8)) + 32 + (i % 8) * 60;
    const p = periods[i], d = p.dir;
    if (!d?.blocks || u32(b, o) !== d.sequence || u32(b, o + 4) * SECTOR + start !== p.at ||
        u32(b, o + 8) * (long ? SECTOR : 1) !== d.size || u32(b, o + 12) !== d.blocks[0].length ||
        u32(b, o + 16) !== d.blocks[2].length || u32(b, o + 20) !== d.blocks[1].length ||
        u32(b, o + 44) * 1000 + u32(b, o + 48) / 1000 !== p.t || !long && u32(b, o + 56) !== d.indexWord) info.disagreements++;
  }
}

// Each settings record has its own header and payload CRC. FF00 uses a
// shorter header. Never decode, retain or expose that record's contents.
async function settings(b, base, hash, trailer) {
  const { info, files } = trailer;
  if (!checked(info, checkFirst(b.subarray(0, SECTOR)))) return;
  if (u32(b, 4) !== 0x5afcb900) { info.errors++; return; }
  const found = new Set();
  for (let o = SECTOR; o + SECTOR <= b.length; o += SECTOR) {
    const marker = u32(b, o + 4), n = u32(b, o + 8);
    const short = marker === tag(0xff00), kind = SETTINGS.get(marker);
    if (!short && !kind) continue;
    const data = o + (short ? 24 : SECTOR), end = data + n;
    if (!checked(info, checkFirst(b.subarray(o, data)))) continue;
    if (!n || end > b.length) { info.errors++; continue; }
    if (checked(info, project().crc32(b.subarray(data, end)) === u32(b, o + 20)) && kind) {
      if (found.has(kind)) { info.errors++; delete files[kind]; }
      else {
        found.add(kind);
        files[kind] = { at: base + o, end: base + end, sha256: await hash(b.buffer.slice(o, end)) };
      }
    }
    o = alloc(end) - SECTOR;
  }
}

async function readTrailer(file, size, periods, hash) {
  if (size < SECTOR * 2 || size % SECTOR || !periods.some(p => p.layout)) return null;
  const f = await get(file, size - SECTOR, SECTOR);
  const long = u32(f, 8) === LONG_TERM;
  if (!long && u32(f, 8) !== DOWNLOAD) return null;
  const info = { index_entries: 0, disagreements: 0, crc_checked: 0, crc_failed: 0, errors: 0 };
  const trailer = { info, files: {} };
  if (!checked(info, f.length === SECTOR && checkFirst(f))) return trailer;
  const cfg = u64(f, 24), length = u64(f, 32), index = u64(f, 40), table = u64(f, 48);
  const start = u64(f, 56), bytes = u64(f, 64), end = start + bytes;
  if (u32(f, 4) !== SECTOR || ![start, bytes, index, table, cfg, length].every(x => Number.isSafeInteger(x) && x >= 0 && x % SECTOR === 0)
      || !bytes || !table || !length || table > MAX_TABLE || length > MAX_TABLE
      || start !== periods[0].at || end !== periods[periods.length - 1].layout?.end
      || !(long ? cfg === 0 && start === length + SECTOR && end < index && index + table === size - SECTOR
        : start > 0 && end === index && index + table === cfg && cfg + length <= size - SECTOR)) {
    info.errors++; return trailer;
  }
  const preamble = await get(file, long ? length : 0, SECTOR);
  checked(info, checkFirst(preamble));
  if (u32(preamble, 4) !== 0x5afcbc00) info.errors++;
  const entries = await get(file, index, table);
  if (entries.length === table) checkTable(entries, periods, start, info, long);
  else info.errors++;
  const config = await get(file, cfg, length);
  if (config.length === length) await settings(config, cfg, hash, trailer);
  else info.errors++;
  // Optional last directory. Only the single-entry form was observed.
  const after = cfg + length;
  if (!long && size - after === 4 * SECTOR) {
    const suffix = await get(file, after, 3 * SECTOR);
    const entry = suffix.subarray(SECTOR, 2 * SECTOR);
    checked(info, checkFirst(suffix.subarray(0, SECTOR)));
    checked(info, checkFirst(entry));
    if (suffix.length !== 3 * SECTOR || u32(suffix, 4) !== SECTOR || u32(entry, 4) !== SECTOR ||
        u32(suffix, 8) !== 0x5afcc004 || u32(entry, 8) !== 0x5afcc00f || u64(f, 128) !== after + SECTOR ||
        u64(f, 136) !== 2 * SECTOR || u64(entry, 16) !== SECTOR || u64(entry, 24) !== 2 * SECTOR) info.errors++;
    else checked(info, project().crc32(suffix.subarray(2 * SECTOR)) === u32(entry, 12));
  }
  return trailer;
}

// Only selected channel fields and numeric versions are display data.
// Never build a general dictionary of the recorder configuration.
// In particular the section number
// on a serial input is local to its controller and can recur several times.
// Audio inputs are listed as AUDC/AUD_CH; older recorder settings only have the
// same fields under SC/SND_CH, and newer ones can hold both.
const CARD = { COM_CH: 'CC', AUD_CH: 'AUDC', SND_CH: 'SC', IMG_CH: 'IC' };
const FIELDS = {
  VERSION: ['ver_system', 'ver_config'],
  CC: ['state', 'no_of_ch'], AUDC: ['state', 'no_of_ch'], SC: ['state', 'no_of_ch'], IC: ['state', 'no_of_ch'],
  COM_CH: ['cc_id', 'cch_state', 'cch_ch_id', 'cch_src_type'],
  NMEA_TCP_CH: ['NMEA_TCP_CH_STATE', 'NMEA_TCP_CH_NO', 'NMEA_TCP_CH_ID', 'NMEA_TCP_CH_SRC_TYPE'],
  AUD_CH: ['sc_id', 'sch_state', 'sch_ch_id', 'sch_src_type'],
  SND_CH: ['sc_id', 'sch_state', 'sch_ch_id', 'sch_src_type'],
  IMG_CH: ['ic_id', 'ich_state', 'ich_ch_id', 'ich_src_type']
};
function channels(b) {
  const decoder = new TextDecoder(), controllers = new Map(), rows = [];
  let row = null, version = null;
  for (let i = 0; i < b.length;) {
    const a = i, nl = b.indexOf(10, a), end = nl < 0 ? b.length : nl;
    i = end + 1;
    if (b[a] === 91) {
      row = null;
      if (end - a > 40) continue;
      const header = decoder.decode(b.subarray(a, end)).trim();
      if (header === '[VERSION]') {
        if (version) version.invalid = true;
        else row = version = { kind: 'VERSION' };
        continue;
      }
      const m = /^\[([A-Z_]+)_(\d{1,3})\]$/.exec(header);
      if (!m || m[1] === 'VERSION' || !Object.hasOwn(FIELDS, m[1])) continue;
      row = { kind: m[1], input: +m[2] };
      if (Object.values(CARD).includes(row.kind)) {
        const key = row.kind + row.input;
        controllers.set(key, controllers.has(key) ? null : row);
      } else rows.push(row);
      continue;
    }
    if (!row || end - a > 256) continue;
    const line = b.subarray(a, end), colon = line.indexOf(58);
    if (colon <= 0) continue;
    const key = decoder.decode(line.subarray(0, colon)).trim();
    if (!FIELDS[row.kind].includes(key)) continue;
    if (Object.hasOwn(row, key)) { row.invalid = true; continue; }
    row[key] = decoder.decode(line.subarray(colon + 1)).replace(/[\x00-\x1f\x7f]/g, ' ').trim().slice(0, 80);
  }
  const number = s => /^\d{1,3}$/.test(s) ? Number(s) : -1;
  const serial = new Map(), audio = new Map(), older = new Map(), image = new Map();
  // Refuse ambiguous mappings instead of silently taking the last label.
  const add = (map, key, item) => map.set(key, map.has(key) ? null : item);
  for (const r of rows) {
    if (r.invalid) continue;
    if (r.kind === 'NMEA_TCP_CH') {
      const n = number(r.NMEA_TCP_CH_NO), port = 'd' + n;
      if (r.NMEA_TCP_CH_STATE === '1' && n >= 0 && n <= 255) {
        add(serial, port, { key: port, port, name: r.NMEA_TCP_CH_ID || '', equipment: r.NMEA_TCP_CH_SRC_TYPE || '' });
      }
      continue;
    }
    const input = r.input, isSerial = r.kind === 'COM_CH', isAudio = r.kind === 'AUD_CH' || r.kind === 'SND_CH';
    const id = number(isSerial ? r.cc_id : isAudio ? r.sc_id : r.ic_id);
    const card = controllers.get(CARD[r.kind] + id);
    if (id < 1 || id > 32 || !card || card.invalid || card.state !== '1' || input < 1 || input > number(card.no_of_ch)) continue;
    if (isSerial) {
      if (input > 8 || r.cch_state !== '1') continue;
      const port = 'c' + (8 * (id - 1) + input - 1);
      add(serial, port, { key: port, port, name: r.cch_ch_id || '', equipment: r.cch_src_type || '' });
    } else {
      const state = isAudio ? r.sch_state : r.ich_state;
      if (state !== '0' && state !== '1') continue;
      add(r.kind === 'AUD_CH' ? audio : isAudio ? older : image, id + '/' + input, { controller: id, input, off: state === '0',
        name: (isAudio ? r.sch_ch_id : r.ich_ch_id) || '', equipment: (isAudio ? r.sch_src_type : r.ich_src_type) || '' });
    }
  }
  // Where both forms describe an input, a disagreement leaves it out.
  for (const [key, item] of audio) if (older.has(key) && JSON.stringify(older.get(key)) !== JSON.stringify(item)) audio.set(key, null);
  const current = rows.some(r => r.kind === 'AUD_CH') ? audio : older;
  const unique = m => [...m.values()].filter(Boolean);
  const out = { nmea: unique(serial), audio: unique(current), image: unique(image) };
  if (version && !version.invalid && FIELDS.VERSION.every(k => /^\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(version[k]))) {
    out.veeVersions = { system: version.ver_system, config: version.ver_config };
  }
  return out;
}

// Count a pair of typed properties per source in the observed flat XML.
// Omit the whole comparison for ambiguous, missing or unfamiliar fields.
// These settings never change the sentence decoder's checksum policy.
function checksumSettings(xml, expected) {
  const inputs = new Map();
  let unassigned = 0, enabled = 0, disabled = 0;
  const starts = /<DATASOURCE(?=[\s>])/g;
  while (starts.exec(xml)) {
    const end = xml.indexOf('</DATASOURCE>', starts.lastIndex);
    if (end < 0) return null;
    const source = xml.slice(starts.lastIndex, end);
    starts.lastIndex = end + '</DATASOURCE>'.length;
    const channel = /<PROPERTY name="Serial\.Channel">\s*(-1|\d{1,3})\s*<\/PROPERTY>/.exec(source);
    const check = /<PROPERTY name="Serial\.UseChecksum">\s*(true|false)\s*<\/PROPERTY>/i.exec(source);
    if (!channel || +channel[1] > 255 || !check ||
        (source.match(/<PROPERTY name="Serial\.(?:Channel|UseChecksum)"/g) || []).length !== 2) return null;
    const input = +channel[1], verify = check[1].toLowerCase() === 'true';
    if (verify) enabled++; else disabled++;
    if (input === -1) { unassigned++; continue; }
    if (!inputs.has(input)) inputs.set(input, { input, enabled: 0, disabled: 0 });
    inputs.get(input)[verify ? 'enabled' : 'disabled']++;
  }
  if (!expected || enabled + disabled !== expected) return null;
  return { enabled, disabled, unassigned, inputs: [...inputs.values()].sort((a, b) => a.input - b.input) };
}

// The steering values that only the recording's own display layout explains: the analogue input
// that carries the rudder order and the Modbus registers behind a rudder gauge, with their two-point
// scales, and the state fields of the steering gear pumps. Scripts are compared with one exact form
// each and never run. A layout can be wired wrongly, so items that contradict each other are dropped,
// and the sentences stay raw.
const ORDER_SCRIPT = /^Search for "PDANA" If #2 <> "(\d\d)" Break Endif Print #(\d{1,2}) Value #\2$/i;
const PUMP_SCRIPT = /^Search for "PRMS" If #4 <> "([A-Z0-9])" (?:Break|Stop) Endif If #(\d{1,2}) = "0" Print "([A-Z]+)" Stop Endif If #\2 = "1" Print "([A-Z]+)" Stop Endif$/i;
// An engine speed sent as XDR, with the name the display gives that field. The name was typed in on board; the identifier in the sentence stays beside it.
const SPEED_SCRIPT = /^Search for "XDR" If #(\d{1,2}) <> "R" (?:Break|Stop) Endif (?:Value #(\d{1,2}) Print #\2|Print #(\d{1,2}) Value #\3)(?: "[^"]{0,12}")?$/i;
// A rudder gauge that reads one signed Modbus register. Only the gauge type says that the scaled value is a rudder angle.
// The status bits of the same devices are not read: the layout at hand gives one bit two or three different names.
const REGISTER_SCRIPT = /^Search for "MTMRDRM" If #3 1:1 <> "A" Break Endif If Mreg \(#2,(\d{1,5})\) < 0 Break Endif Value Msreg \(#2,\1\) Print Msreg \(#2,\1\)$/i;
const RUDDER_LABELS = { rudder: /^(?:RUDDER )?RESPON(?:DS?|SE)$/i, order: /^(?:RUDDER )?ORDER(?: [\x20-\x7e]{1,40})?$/i };
const PUMP_STATES = { 'STOP/RUN': 'run', 'STOP/PORT': 'toPort', 'STOP/STBD': 'toStbd', 'NORMAL/ABNORMAL': 'alarm' };
const ENTITIES = { quot: '"', lt: '<', gt: '>', amp: '&' };
// The items of a layout that name one of these sentences: each with its label and first data source.
function* layoutItems(xml, words) {
  for (let at = xml.indexOf('<SUBITEM'), next; at >= 0; at = next) {
    next = xml.indexOf('<SUBITEM', at + 8);
    const end = xml.indexOf('</DATASOURCE>', at);
    if (end < 0 || (next >= 0 && end > next)) continue;
    const item = xml.slice(at, end); // the label and the first data source
    if (!words.test(item)) continue;
    // A property that is missing or given twice counts as not given.
    const get = name => {
      const found = [...item.matchAll(new RegExp('<PROPERTY name="' + name.replace(/\./g, '\\.') + '">([^<]*)</PROPERTY>', 'g'))];
      return found.length === 1 ? found[0][1].replace(/&(quot|lt|gt|amp);/g, (_, k) => ENTITIES[k]).trim() : '';
    };
    yield { at, get };
  }
}
// A script on one line. Some have remarks after the code as well as on lines of their own.
const plainScript = (source, remarks) => source.split(/\r?\n/).map(l => (remarks ? l.replace(/\/\/.*$/, '') : l).trim()).filter(l => l && !l.startsWith('//')).join(' ').replace(/\s+/g, ' ');
const serialPort = input => Number.isInteger(input) && input >= 0 && input <= 255 ? (input < 200 ? 'c' : 'd') + input : ''; // network inputs are numbered from 200
function steeringLayout(xml) {
  const orders = new Set(), pumps = new Map(), speeds = new Map(), registers = new Map();
  for (const { at, get } of layoutItems(xml, /PDANA|PRMS|XDR|MTMRDRM/)) {
    const number = name => /^-?\d{1,9}(?:\.\d{1,9})?$/.test(get(name)) ? Number(get(name)) : NaN;
    const twoPoints = () => {
      const scale = [1, 2].map(n => 'Data.CalibrationPoint' + n)
        .map(p => get(p + 'Set') === 'True' ? [number(p + 'UncalibratedValue'), number(p + 'CalibratedValue')] : [NaN, NaN]);
      return get('Data.UseCalibration') === 'True' && get('Data.CalibrationMethod') === 'TWO-POINT' &&
        scale.flat().every(Number.isFinite) && scale[0][0] !== scale[1][0] && scale[0][1] !== scale[1][1] ? scale : null;
    };
    const source = get('DecoderScript'), modbus = source.includes('MTMRDRM'), script = plainScript(source, modbus);
    const port = serialPort(number('Serial.Channel')), label = get('Label') || get('Label.Name');
    if (get('Source Type') !== 'Serial' || !port) continue;
    const pump = PUMP_SCRIPT.exec(script);
    if (pump) {
      const id = pump[1].toUpperCase(), field = +pump[2], state = PUMP_STATES[(pump[3] + '/' + pump[4]).toUpperCase()];
      if (!state || field < 5 || (state === 'alarm' && !/^[\x20-\x7e]{1,40}$/.test(label))) continue;
      if (!pumps.has(id)) pumps.set(id, { port, id, fields: new Map(), names: new Map() });
      const p = pumps.get(id), name = state === 'alarm' ? 'alarm ' + label : state;
      if (p.port !== port || (p.fields.has(field) && p.fields.get(field) !== name) || (p.names.has(name) && p.names.get(name) !== field)) p.conflict = true;
      p.fields.set(field, name); p.names.set(name, field);
      continue;
    }
    const speed = SPEED_SCRIPT.exec(script);
    if (speed) {
      const field = +(speed[2] || speed[3]), name = get('Label.Top') || label;
      if (field % 4 === 3 && +speed[1] === field + 1 && /^[\x20-\x7e]{1,40}$/.test(name)) speeds.set(port + '|' + field, speeds.has(port + '|' + field) && speeds.get(port + '|' + field) !== name ? '' : name);
      continue;
    }
    if (modbus) {
      const kind = Object.keys(RUDDER_LABELS).find(k => RUDDER_LABELS[k].test(label));
      if (!kind || !/^<CONTROL type="Rudder"/.test(xml.slice(xml.lastIndexOf('<CONTROL', at), at))) continue;
      const register = REGISTER_SCRIPT.exec(script), scale = twoPoints();
      if (!registers.has(kind)) registers.set(kind, new Set());
      registers.get(kind).add(register && scale ? JSON.stringify({ kind, port, register: +register[1], scale, name: label }) : '');
      continue;
    }
    if (!/^RUDDER ORDER$/i.test(label) || !/PDANA/.test(script)) continue;
    const order = ORDER_SCRIPT.exec(script), scale = twoPoints();
    orders.add(order && +order[2] >= 5 && /^deg/i.test(get('Unit')) && scale ? JSON.stringify({ port, group: order[1], field: +order[2], scale }) : '');
  }
  const order = orders.size === 1 ? [...orders][0] : '';
  const known = [...pumps.values()].filter(p => !p.conflict && p.names.has('run')).sort((a, b) => a.id < b.id ? -1 : 1)
    .map(({ port, id, names }) => ({ port, id, run: names.get('run'), toPort: names.get('toPort') ?? null, toStbd: names.get('toStbd') ?? null,
      alarms: [...names].filter(([name]) => name.startsWith('alarm ')).map(([name, field]) => [field, name.slice(6)]).sort((a, b) => a[0] - b[0]) }));
  const named = [...speeds].filter(([, name]) => name).sort((a, b) => a[0] < b[0] ? -1 : 1).map(([id, name]) => ({ port: id.split('|')[0], field: +id.split('|')[1], name }));
  // Two gauges that disagree about a register or its scale leave that angle unread.
  const held = [...registers.values()].filter(x => x.size === 1 && !x.has('')).map(x => JSON.parse([...x][0]))
    .filter(x => x.kind !== 'order' || !order).sort((a, b) => a.register - b.register); // one source for the order is enough
  return order || known.length || named.length || held.length ? { order: order ? JSON.parse(order) : null, pumps: known,
    ...(named.length ? { speeds: named } : {}), ...(held.length ? { registers: held } : {}) } : null;
}

// Contacts. Only the layout says what each contact is and what its two states mean. The same rules apply: a script
// counts only in one of these exact forms, and two different readings of one contact leave it unread.
const STATE = '= "?([01])"? Print "([^"]{1,40})"(?: Value [01])? Stop Endif', contactForm = text => new RegExp('^Search for ' + text + '$', 'i');
const CONTACT_SCRIPTS = [
  // $PDAND: one bit of a group.
  [contactForm(`"(PDAND)" If #2 <> "([0-9A-F]{2})" (?:Break|Stop) Endif If Bit ?\\(#5, ?(\\d{1,2})\\) ${STATE} If Bit ?\\(#5, ?\\3\\) ${STATE}`),
    m => ({ word: 'PDAND', key: m[2].toUpperCase(), at: +m[3] }), 4],
  // XDR: a switch (type S) found by its identifier.
  [contactForm(`"(XDR)" If Find\\(%2, 5, 4, "([!#-~]{1,20})"\\) <> 1 Break Endif If FieldAt\\(%2, -3\\) <> "S" Break Endif Value FieldAt\\(%2, -2\\) If FieldAt\\(%2, -2\\) ${STATE} If FieldAt\\(%2, -2\\) ${STATE}(?: Break)?`),
    m => ({ word: 'XDR', key: m[2], at: 0 }), 3],
  // A field with one digit for each contact, in a sentence of any maker.
  [contactForm(`"([A-Z]{3,8})" If #(\\d{1,2}) (\\d{1,2}):1 ?${STATE} If #\\2 \\3:1 ?${STATE}`),
    m => ({ word: m[1].toUpperCase(), key: +m[2], at: +m[3] }), 4],
];
function contactLayout(xml) {
  const found = new Map();
  for (const { get } of layoutItems(xml, /PDAND|XDR| \d{1,2}:1 ?=/)) {
    const name = get('Label') || get('Label.Name'), source = plainScript(get('DecoderScript'), true);
    const port = /^\d{1,3}$/.test(get('Serial.Channel')) ? serialPort(+get('Serial.Channel')) : '';
    if (!port || get('Source Type') !== 'Serial') continue;
    for (const [form, read, first] of CONTACT_SCRIPTS) {
      const m = form.exec(source);
      if (!m || m[first] === m[first + 2]) continue;
      const words = { [m[first]]: m[first + 1].trim(), [m[first + 2]]: m[first + 3].trim() };
      if (![name, words[0], words[1]].every(text => /^[\x20-\x7e\xa1-\xff]{1,40}$/.test(text))) continue;
      const place = { port, ...read(m) }, id = [port, place.word, String(place.key).padStart(2, '0'), String(place.at).padStart(2, '0')].join('|');
      const contact = JSON.stringify({ ...place, name, off: words[0], on: words[1] });
      found.set(id, found.has(id) && found.get(id) !== contact ? '' : contact);
    }
  }
  const contacts = [...found].filter(([, contact]) => contact).sort((a, b) => a[0] < b[0] ? -1 : 1).map(([, contact]) => JSON.parse(contact));
  return contacts.length ? contacts : null;
}

// Passive reading only: no DOM, external references or scripts. Apart from the steering, engine
// speed and contact items above, no Explorer property is used to interpret the evidence.
async function explorerXml(bytes) {
  if (bytes[0] !== 31 || bytes[1] !== 139 || bytes[2] !== 8 || typeof DecompressionStream !== 'function') return null;
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip')).getReader();
  // The observed declaration is ISO-8859-1. Apart from the names of contacts, every property that is read is ASCII;
  // no other property value is retained or shown.
  const decoder = new TextDecoder('iso-8859-1');
  let xml = '', n = 0;
  while (true) {
    const { done, value } = await stream.read();
    if (done) break;
    n += value.length;
    if (n > 4 * 1024 * 1024) { await stream.cancel(); return null; }
    xml += decoder.decode(value, { stream: true });
  }
  xml += decoder.decode();
  return xml.includes('<!') || !/<VDR_EXPLORER_CONFIG[\s>]/.test(xml) || !/<\/VDR_EXPLORER_CONFIG>\s*$/.test(xml) ? null : xml;
}
function explorerCounts(xml) {
  const count = pattern => (xml.match(pattern) || []).length;
  const sources = count(/<DATASOURCE[\s/>]/g);
  return { sources, decoders: count(/<NMEA-DECODER[\s/>]/g),
    panels: count(/<PANEL[\s/>]/g), controls: count(/<CONTROL[\s/>]/g), loggers: count(/<DATALOGGER[\s/>]/g),
    scripts: count(/<PROPERTY name="DecoderScript">\s*[^<\s]/g), alarms: count(/<USERALARM[\s/>]/g),
    checksums: checksumSettings(xml, sources) };
}

// Name the recorded channels from the settings. Input n of controller 1 is A<n>: in the
// real files its disabled input is the silent channel and its VHF inputs are the ones
// quiet between calls. No file has shown where a second controller's inputs are recorded.
function nameChannels(channelInfo, audio) {
  for (const a of audio || []) {
    const info = a.controller === 1 && channelInfo['A' + a.input];
    if (info) Object.assign(info, { position: a.name, enabled: !a.off });
  }
}

async function inventory(files, verifiedBytes) {
  const out = { nmea: [], audio: [], image: [], explorer: null, steering: null, contacts: null, errors: 0 }, layouts = new Set(), contacts = new Set();
  for (const f of files) {
    const b = await verifiedBytes(f);
    const data = b.subarray(SECTOR);
    if (SETTINGS.get(u32(b, 4)) !== f.kind || !checkFirst(b.subarray(0, SECTOR)) ||
        data.length !== u32(b, 8) || project().crc32(data) !== u32(b, 20)) { out.errors++; continue; }
    if (f.kind === 'recorder') Object.assign(out, channels(data));
    else {
      let xml = null;
      try { xml = await explorerXml(data); } catch (_) { /* malformed gzip */ }
      out.explorer = xml && explorerCounts(xml);
      if (!xml) out.errors++;
      layouts.add(JSON.stringify(xml && steeringLayout(xml)));
      contacts.add(JSON.stringify(xml && contactLayout(xml)));
    }
  }
  // Several files loaded together must agree, because one scale is applied to all of them.
  if (layouts.size === 1) out.steering = JSON.parse([...layouts][0]);
  if (contacts.size === 1) out.contacts = JSON.parse([...contacts][0]);
  return out;
}

const api = { SECTOR, MAX_PERIOD, directory, sections, readTrailer, inventory, nameChannels };
root.VDRVeeDirectory = api;
if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
