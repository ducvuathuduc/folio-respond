/** Inspect and update regular XLSX workbooks inside the browser. */

const MAX_UPLOAD = 5 * 1024 * 1024;
const MAX_UNPACKED = 64 * 1024 * 1024;
const MAX_QUESTIONS = 200;
const MAX_ROW = 1048576;
const MAX_COLUMN = 16384;
const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const OFFICE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const REL = 'http://schemas.openxmlformats.org/package/2006/relationships';
const TYPES = 'http://schemas.openxmlformats.org/package/2006/content-types';
const MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const XLSX_TYPE = MIME + '.main+xml';
const QUESTION = new Set(['question', 'questions', 'question text', 'security question', 'requirement',
  'requirements', 'control question', 'control requirement', 'prompt']);
const ANSWER = new Set(['answer', 'answers', 'response', 'responses', 'vendor response', 'vendor answer',
  'supplier response', 'supplier answer', 'company response']);
const UNSAFE_PART = new Set(['activex', 'embeddings', 'externallinks', 'vbaproject.bin', '_xmlsignatures',
  'connections.xml', '__proto__', 'prototype', 'constructor']);
const UNSAFE_REL = new Set(['vbaproject', 'oleobject', 'package', 'externallink', 'connections',
  'control', 'attachedtemplate', 'querytable', 'xlmacrosheet', 'xlintlmacrosheet']);

function requireThat(condition, message = 'Invalid or unsupported XLSX workbook') {
  if (!condition) throw new Error(message);
}

function decode(data) {
  requireThat(typeof data === 'string' && data.length > 0 &&
    data.length <= 4 * Math.ceil(MAX_UPLOAD / 3), 'Upload an XLSX file of at most 5 MiB');
  requireThat(data.length % 4 === 0 && /^[A-Za-z0-9+/]+={0,2}$/.test(data), 'Upload a valid base64 file');
  const bytes = Uint8Array.from(atob(data), char => char.charCodeAt(0));
  requireThat(bytes.length <= MAX_UPLOAD, 'Upload an XLSX file of at most 5 MiB');
  return bytes;
}

// Inspect canonical ZIP headers before fflate reads any compressed member. The
// filter provides the decoded member names, compression, and announced sizes.
function checkZipHeaders(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = offset => view.getUint16(offset, true);
  const u32 = offset => view.getUint32(offset, true);
  let end = bytes.length - 22;
  const min = Math.max(0, end - 65535);
  for (; end >= min; end--) {
    if (u32(end) === 0x06054b50 && end + 22 + u16(end + 20) === bytes.length) break;
  }
  requireThat(end >= min && u16(end + 4) === 0 && u16(end + 6) === 0);
  const count = u16(end + 10);
  requireThat(count > 0 && count <= 4096 && count === u16(end + 8));
  let entry = u32(end + 16);
  requireThat(entry + u32(end + 12) === end);
  for (let i = 0; i < count; i++) {
    requireThat(entry + 46 <= end && u32(entry) === 0x02014b50);
    const flags = u16(entry + 8);
    const nameLength = u16(entry + 28);
    const extraLength = u16(entry + 30);
    const commentLength = u16(entry + 32);
    const next = entry + 46 + nameLength + extraLength + commentLength;
    const local = u32(entry + 42);
    requireThat(next <= end && nameLength > 0 && local + 30 <= u32(end + 16) &&
      !(flags & 0x2041) && u16(entry + 34) === 0 && u32(local) === 0x04034b50 &&
      u16(local + 6) === flags && u16(local + 8) === u16(entry + 10) &&
      u16(local + 26) === nameLength, 'Workbook contains an unsafe package entry');
    const compressed = u32(entry + 20);
    requireThat(local + 30 + nameLength + u16(local + 28) + compressed <= u32(end + 16));
    for (let nameByte = 0; nameByte < nameLength; nameByte++) {
      requireThat(bytes[local + 30 + nameByte] === bytes[entry + 46 + nameByte]);
    }
    entry = next;
  }
  requireThat(entry === end);
}

function unpack(bytes) {
  requireThat(globalThis.fflate?.unzipSync, 'The workbook library is unavailable');
  checkZipHeaders(bytes);
  const sizes = new Map();
  const lowerNames = new Set();
  let expanded = 0;
  const filter = ({name, compression, size, originalSize}) => {
    const lower = name.toLowerCase();
    const parts = lower.replace(/\/$/, '').split('/');
    requireThat(!/[\\:\x00-\x1f]/.test(name) && !lowerNames.has(lower) &&
      parts.every(part => part && part !== '.' && part !== '..' && !UNSAFE_PART.has(part)) &&
      (compression === 8 || (compression === 0 && size === originalSize)),
      'Workbook contains an unsafe package entry');
    lowerNames.add(lower);
    expanded += originalSize;
    requireThat(expanded <= MAX_UNPACKED, 'Workbook package is too large after decompression');
    sizes.set(name, originalSize);
    return false;
  };
  globalThis.fflate.unzipSync(bytes, {filter});
  const files = globalThis.fflate.unzipSync(bytes);
  for (const [name, size] of sizes) {
    requireThat(Object.hasOwn(files, name) && files[name].length === size);
  }
  return files;
}

function xml(bytes) {
  requireThat(bytes);
  const utf16le = bytes[0] === 0xff && bytes[1] === 0xfe || bytes[0] === 0x3c && bytes[1] === 0;
  const utf16be = bytes[0] === 0xfe && bytes[1] === 0xff || bytes[0] === 0 && bytes[1] === 0x3c;
  const charset = utf16le ? 'utf-16le' : utf16be ? 'utf-16be' : 'utf-8';
  const text = new TextDecoder(charset, {fatal: true}).decode(bytes);
  requireThat(!text.includes('<!DOCTYPE'), 'Workbook contains an XML document type');
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  requireThat(!doc.doctype && !doc.getElementsByTagNameNS(
    'http://www.mozilla.org/newlayout/xml/parsererror.xml', 'parsererror').length,
  'Invalid workbook XML');
  return doc;
}

function children(node, localName, namespace = MAIN) {
  if (!node) return [];
  return Array.from(node.children).filter(child => child.namespaceURI === namespace && child.localName === localName);
}

const child = (node, localName, namespace = MAIN) => children(node, localName, namespace)[0];

function target(owner, relative) {
  requireThat(relative && !/^[a-z][\w+.-]*:|^\/\/|[?#]/i.test(relative), 'Invalid workbook relationship');
  const path = decodeURIComponent(relative);
  requireThat(!/[\\:\x00-\x1f]/.test(path), 'Invalid workbook relationship');
  const base = path.startsWith('/') ? [] : owner.split('/').slice(0, -1);
  for (const part of path.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') {
      requireThat(base.length, 'Invalid workbook relationship');
      base.pop();
    } else {
      base.push(part);
    }
  }
  requireThat(base.length, 'Invalid workbook relationship');
  return base.join('/');
}

function relations(doc, owner) {
  const root = doc.documentElement;
  requireThat(root.localName === 'Relationships' && root.namespaceURI === REL);
  const links = new Map();
  const ids = new Set();
  for (const relation of children(root, 'Relationship', REL)) {
    const kind = relation.getAttribute('Type');
    const path = relation.getAttribute('Target');
    const id = relation.getAttribute('Id');
    requireThat(kind && path && id && !ids.has(id), 'Invalid workbook relationship');
    ids.add(id);
    requireThat(!UNSAFE_REL.has(kind.split('/').at(-1).toLowerCase()), 'Workbook contains an unsafe relationship');
    if ((relation.getAttribute('TargetMode') ?? 'Internal') !== 'Internal') {
      requireThat(kind === OFFICE + '/hyperlink' && /^(https?|mailto):/i.test(path),
        'Workbook contains an unsafe external relationship');
      continue;
    }
    links.set(id, [kind, target(owner, path)]);
  }
  return links;
}

function readPackage(data) {
  const bytes = decode(data);
  const files = unpack(bytes);
  const documents = new Map();
  const getXml = path => {
    requireThat(Object.hasOwn(files, path));
    return documents.get(path) ?? xml(files[path]);
  };
  const bookLinks = new Map();
  for (const path of Object.keys(files)) {
    if (!/\.(xml|rels|vml)$/i.test(path)) continue;
    const doc = xml(files[path]);
    if (/\.rels$/i.test(path)) {
      const owner = path === '_rels/.rels' ? '' : path.replace(/(^|\/)_rels\/([^/]+)\.rels$/i, '$1$2');
      requireThat(owner !== path && !bookLinks.has(owner));
      bookLinks.set(owner, relations(doc, owner));
    }
    if (path === '[Content_Types].xml') documents.set(path, doc);
  }
  const paths = Array.from(bookLinks.get('')?.values() ?? []).filter(([kind]) =>
    kind === OFFICE + '/officeDocument');
  requireThat(paths.length === 1);
  const [, bookPath] = paths[0];
  requireThat(children(getXml('[Content_Types].xml').documentElement, 'Override', TYPES)
    .some(item => item.getAttribute('PartName') === '/' + bookPath &&
      item.getAttribute('ContentType') === XLSX_TYPE), 'Only regular XLSX workbooks are supported');
  const root = getXml(bookPath).documentElement;
  requireThat(root.namespaceURI === MAIN && root.localName === 'workbook', 'Unsupported spreadsheet format');
  const links = bookLinks.get(bookPath);
  requireThat(links);
  const sheets = new Map();
  for (const sheet of children(child(root, 'sheets'), 'sheet')) {
    const relation = links.get(sheet.getAttributeNS(OFFICE, 'id'));
    const name = sheet.getAttribute('name');
    requireThat(relation && name && !sheets.has(name));
    if (relation[0] === OFFICE + '/worksheet') sheets.set(name, relation[1]);
  }
  requireThat(sheets.size, 'Workbook has no worksheets');
  const shared = Array.from(links.values()).find(([kind]) => kind === OFFICE + '/sharedStrings');
  const strings = shared ? children(getXml(shared[1]).documentElement, 'si').map(richText) : [];
  return {files, sheets, strings, getXml};
}

function richText(node) {
  return [...children(node, 't'), ...children(node, 'r').flatMap(run => children(run, 't'))]
    .map(text => text.textContent).join('');
}

function cellText(cell, strings) {
  const value = child(cell, 'v')?.textContent ?? '';
  const kind = cell?.getAttribute('t');
  if (kind === 'inlineStr') return richText(child(cell, 'is'));
  if (kind === 'b') return value === '1' ? 'TRUE' : 'FALSE';
  if (kind !== 's') return value;
  requireThat(/^\d+$/.test(value) && Number(value) < strings.length, 'Invalid shared string in workbook');
  return strings[Number(value)];
}

function worksheet(book, name) {
  requireThat(book.sheets.has(name), 'Choose an available worksheet');
  const doc = book.getXml(book.sheets.get(name));
  const root = doc.documentElement;
  requireThat(root.namespaceURI === MAIN && root.localName === 'worksheet' && child(root, 'sheetData'),
    'Invalid worksheet');
  return doc;
}

function columnNumber(text) {
  requireThat(typeof text === 'string' && /^[a-z]{1,3}$/i.test(text), 'Use Excel column letters A through XFD');
  let number = 0;
  for (const letter of text.toUpperCase()) number = number * 26 + letter.charCodeAt(0) - 64;
  requireThat(number <= MAX_COLUMN, 'Use Excel column letters A through XFD');
  return number;
}

function letters(column) {
  let name = '';
  while (column > 0) {
    column--;
    name = String.fromCharCode(65 + column % 26) + name;
    column = Math.floor(column / 26);
  }
  return name;
}

function checkRow(row) {
  requireThat(Number.isInteger(row) && row >= 1 && row <= MAX_ROW,
    'Use an Excel row number from 1 through 1048576');
}

function* worksheetRows(root) {
  let lastRow = 0;
  for (const row of children(child(root, 'sheetData'), 'row')) {
    const rawNumber = row.getAttribute('r');
    requireThat(rawNumber === null || /^\d+$/.test(rawNumber));
    const number = rawNumber === null ? lastRow + 1 : Number(rawNumber);
    checkRow(number);
    requireThat(number > lastRow, 'Invalid worksheet row order');
    lastRow = number;
    const cells = new Map();
    let lastColumn = 0;
    for (const cell of children(row, 'c')) {
      const coordinate = cell.getAttribute('r');
      let column = lastColumn + 1;
      if (coordinate !== null) {
        const match = /^([A-Z]{1,3})([1-9][0-9]{0,6})$/.exec(coordinate);
        requireThat(match && Number(match[2]) === number, 'Invalid worksheet cell coordinate');
        column = columnNumber(match[1]);
      }
      requireThat(column > lastColumn && column <= MAX_COLUMN, 'Invalid worksheet cell order');
      lastColumn = column;
      cells.set(column, cell);
    }
    yield {number, row, cells};
  }
}

export function inspect({data}) {
  const book = readPackage(data);
  return Array.from(book.sheets.keys(), name => {
    const preview = [];
    let question = 1;
    let answer = 2;
    let start = 1;
    let foundQuestion = false;
    let foundPair = false;
    for (const {number, cells} of worksheetRows(worksheet(book, name).documentElement)) {
      if (number > 30 || (foundPair && number > 10)) break;
      const values = new Map(Array.from(cells, ([column, cell]) => [column, cellText(cell, book.strings)]));
      if (number <= 10) {
        while (preview.length < number - 1) preview.push([]);
        const width = Math.min(12, Math.max(0, ...cells.keys()));
        preview.push(Array.from({length: width}, (_, index) => (values.get(index + 1) ?? '').slice(0, 500)));
      }
      if (foundPair) continue;
      let q;
      let a;
      for (const [column, value] of values) {
        const label = value.trim().toLowerCase().replace(/[?:]+$/, '');
        if (QUESTION.has(label)) q ??= column;
        if (ANSWER.has(label)) a ??= column;
      }
      if (q && (!foundQuestion || a)) {
        question = q;
        answer = a ?? (q < MAX_COLUMN ? q + 1 : q - 1);
        start = number + 1;
        foundQuestion = true;
        foundPair = a !== undefined;
      }
    }
    return {name, preview, question_col: letters(question), answer_col: letters(answer), start_row: start};
  });
}

function bounds(ref) {
  const match = /^\$?([A-Z]{1,3})\$?([1-9]\d{0,6})(?::\$?([A-Z]{1,3})\$?([1-9]\d{0,6}))?$/i.exec(ref);
  requireThat(match, 'Invalid worksheet range');
  const left = columnNumber(match[1]);
  const top = Number(match[2]);
  const right = match[3] ? columnNumber(match[3]) : left;
  const bottom = match[4] ? Number(match[4]) : top;
  requireThat(left <= right && top <= bottom && bottom <= MAX_ROW, 'Invalid worksheet range');
  return [left, top, right, bottom];
}

function mapped(payload) {
  const question = columnNumber(payload.question_col);
  const answer = columnNumber(payload.answer_col);
  const start = payload.start_row;
  checkRow(start);
  requireThat(question !== answer, 'Choose different question and answer columns');
  const book = readPackage(payload.data);
  const doc = worksheet(book, payload.sheet);
  const root = doc.documentElement;
  requireThat(!child(root, 'sheetProtection'), 'Choose an unprotected worksheet');
  const ranges = [];
  for (const merge of children(child(root, 'mergeCells'), 'mergeCell')) {
    ranges.push({rect: bounds(merge.getAttribute('ref')), kind: 'merged'});
  }
  for (const formula of root.getElementsByTagNameNS(MAIN, 'f')) {
    if (formula.hasAttribute('ref')) ranges.push({rect: bounds(formula.getAttribute('ref')), kind: 'formula'});
  }
  const entries = [];
  for (const entry of worksheetRows(root)) {
    if (entry.number < start) continue;
    const text = cellText(entry.cells.get(question), book.strings).trim();
    if (!text) continue;
    const coordinate = letters(answer) + entry.number;
    const cell = entry.cells.get(answer);
    requireThat(!child(cell, 'f'), 'Answer cell ' + coordinate + ' contains a formula');
    for (const {rect: [left, top, right, bottom], kind} of ranges) {
      requireThat(answer < left || answer > right || entry.number < top || entry.number > bottom,
        'Answer cell ' + coordinate + ' is in a ' + kind + ' range');
    }
    entries.push({...entry, result: {row: entry.number, question: text, answer: cellText(cell, book.strings)}});
    requireThat(entries.length <= MAX_QUESTIONS, 'A questionnaire can contain at most 200 questions');
  }
  requireThat(entries.length, 'No questions found in the selected mapping');
  return {book, doc, entries, answer};
}

export function rows(payload) {
  return mapped(payload).entries.map(entry => entry.result);
}

function writeText(doc, entry, column, text) {
  let cell = entry.cells.get(column);
  const prefix = entry.row.prefix ? entry.row.prefix + ':' : '';
  if (!cell) {
    cell = doc.createElementNS(MAIN, prefix + 'c');
    cell.setAttribute('r', letters(column) + entry.number);
    const following = Array.from(entry.cells).find(([index]) => index > column)?.[1];
    entry.row.insertBefore(cell, following ?? child(entry.row, 'extLst') ?? null);
  }
  cell.setAttribute('t', 'inlineStr');
  for (const node of [...children(cell, 'is'), ...children(cell, 'v')]) node.remove();
  const inline = doc.createElementNS(MAIN, prefix + 'is');
  const value = doc.createElementNS(MAIN, prefix + 't');
  if (text !== text.trim()) value.setAttributeNS('http://www.w3.org/XML/1998/namespace', 'xml:space', 'preserve');
  value.textContent = text;
  inline.append(value);
  cell.prepend(inline);
}

export function exportBook(payload) {
  const {book, doc, entries, answer} = mapped(payload);
  const reviews = payload.reviews;
  const message = 'Provide one approved answer or recorded gap for every question.';
  requireThat(Array.isArray(reviews) && reviews.length === entries.length, message);
  const pending = new Set(entries.map(entry => entry.number));
  const approved = new Map();
  for (const review of reviews) {
    requireThat(review && ['approved', 'gap'].includes(review.status) && pending.delete(review.row), message);
    requireThat(typeof review.answer === 'string' && review.answer.trim() && review.answer.length <= 32767,
      'Every approved answer or recorded gap needs text of at most 32767 characters.');
    requireThat(!/[\x00-\x08\x0b\x0c\x0e-\x1f\uFFFE\uFFFF]|[\uD800-\uDFFF]/u.test(review.answer),
      'An answer contains unsupported characters.');
    approved.set(review.row, review.answer);
  }
  for (const entry of entries) writeText(doc, entry, answer, approved.get(entry.number));
  const dimension = child(doc.documentElement, 'dimension');
  if (dimension) {
    const [left, top, right, bottom] = bounds(dimension.getAttribute('ref'));
    const first = letters(Math.min(left, answer)) + Math.min(top, entries[0].number);
    const last = letters(Math.max(right, answer)) + Math.max(bottom, entries.at(-1).number);
    dimension.setAttribute('ref', first === last ? first : first + ':' + last);
  }
  const updated = new XMLSerializer().serializeToString(doc.documentElement).replaceAll('\r', '&#13;');
  book.files[book.sheets.get(payload.sheet)] = new TextEncoder().encode(updated);
  return new Blob([globalThis.fflate.zipSync(book.files, {level: 1})], {type: MIME});
}
