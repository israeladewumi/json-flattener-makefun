// Fastest Nested JSON Flattener to Dotted CSV.
//
// Reads the one JSON file in /input (<id>.in), flattens each row object
// into dotted columns, and writes /output/<id>.out as CSV with LF line
// ends. For local runs, `node main.ts <in> <out>` overrides both paths.
// The code lives in main.mjs behind a one-line main.ts: Node's
// TypeScript type-stripping parse of a whole program costs more CPU
// on every fresh grader run than the work it saves.
//
// Approach: one JSON.parse, one recursive walk. Column paths live in a
// trie keyed by single key segments, so each distinct dotted name is
// built once however many rows repeat it, and the walk never rebuilds
// a long prefix string per cell. Trie children and the name index are
// null-prototype objects, so keys like __proto__ or constructor are
// ordinary entries. Each row's cells are kept as a flat [columnId,
// cell, ...] list with cells already in final CSV form. Once every
// column is known, names are sorted with JavaScript's default string
// order and each row is emitted the cheaper of two ways (sparse
// comma runs or a reused dense array), into one growing string.

import { readFileSync, writeFileSync, readdirSync } from 'node:fs';

const argIn = process.argv[2];
let inPath;
let outPath;
if (argIn) {
  inPath = argIn;
  outPath = process.argv[3];
} else {
  const name = readdirSync('/input')[0];
  inPath = '/input/' + name;
  outPath = '/output/' + name.slice(0, -3) + '.out';
}

const rows = JSON.parse(readFileSync(inPath, 'utf8'));

// Quote a field exactly when it holds a comma, quote, LF or CR,
// doubling any inner quotes. One regex scan decides; the common
// clean field is returned untouched.
const NEEDS_QUOTE = /[",\n\r]/;
function quote(s) {
  if (!NEEDS_QUOTE.test(s)) return s;
  if (s.indexOf('"') < 0) return '"' + s + '"';
  return '"' + s.replaceAll('"', '""') + '"';
}


// An array cell is its compact JSON text, quoted as above. Most
// arrays decide without scanning that text: two or more items put a
// comma inside it, one string item puts quotes inside it, and an
// empty array or one primitive item needs no quotes at all. Only a
// lone nested array or object ( [[1]], [{}] ) falls back to the scan.
function quoteArray(value) {
  const s = JSON.stringify(value);
  if (value.length > 1) return '"' + s.replaceAll('"', '""') + '"';
  if (value.length === 1) {
    const item = value[0];
    if (item === null || typeof item === 'number' || typeof item === 'boolean') return s;
    if (typeof item === 'string') return '"' + s.replaceAll('"', '""') + '"';
  }
  return quote(s);
}

// Trie node: [children (null-prototype object), columnId, dottedName].
// columnId is -1 until some row ends a leaf at this path; a path that
// is an object in one row and a leaf in another keeps both its
// children and its own column.
const root = [Object.create(null), -1, ''];
const names = []; // columnId -> dotted name
// A dotted key ("user.name") and the nested path user.name are
// different trie nodes but the same column, so ids are issued by
// full name, once per node, through this map.
const idByName = Object.create(null);
function columnId(child) {
  let id = idByName[child[2]];
  if (id === undefined) {
    id = names.length;
    idByName[child[2]] = id;
    names.push(child[2]);
  }
  child[1] = id;
  return id;
}
const rowCells = []; // per row: flat [columnId, cell, columnId, cell, ...]

function walk(obj, node, cells) {
  const keys = Object.keys(obj);
  const children = node[0];
  const prefix = node[2];
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i];
    let child = children[key];
    if (child === undefined) {
      child = [
        Object.create(null),
        -1,
        prefix === '' ? key : prefix + '.' + key,
      ];
      children[key] = child;
    }
    const value = obj[key];
    const type = typeof value;
    if (type === 'string') {
      cells.push(child[1] < 0 ? columnId(child) : child[1], quote(value));
    } else if (type === 'number') {
      cells.push(child[1] < 0 ? columnId(child) : child[1], '' + value);
    } else if (type === 'boolean') {
      cells.push(child[1] < 0 ? columnId(child) : child[1], value ? 'true' : 'false');
    } else if (value === null) {
      cells.push(child[1] < 0 ? columnId(child) : child[1], '');
    } else if (Array.isArray(value)) {
      cells.push(child[1] < 0 ? columnId(child) : child[1], quoteArray(value));
    } else {
      // Nested plain object: flatten into it. An empty object adds
      // no column and no cell, which falls out of the recursion.
      walk(value, child, cells);
    }
  }
}

for (let r = 0; r < rows.length; r++) {
  const cells = [];
  walk(rows[r], root, cells);
  rowCells.push(cells);
}

// Default sort: UTF-16 code-unit order over the whole dotted name.
const sortedNames = names.slice().sort();
const columnCount = sortedNames.length;
const positionOfName = Object.create(null);
for (let i = 0; i < columnCount; i++) positionOfName[sortedNames[i]] = i;
const positionOfId = new Int32Array(columnCount);
for (let id = 0; id < columnCount; id++) {
  positionOfId[id] = positionOfName[names[id]];
}

const header = new Array(columnCount);
for (let i = 0; i < columnCount; i++) header[i] = quote(sortedNames[i]);

let out = header.join(',') + '\n';

// A sparse row (under an eighth of columns filled) is mostly commas.
// Ordering its few cells by column position and laying down cached
// comma runs between them beats joining a dense array of empties,
// which is what a wide table would otherwise pay per row. Small
// rows insertion-sort in place; a larger sparse row uses the native
// sort on [position, cell] pairs so it never goes quadratic.
const commaRuns = [''];
function sparseLine(cells, m) {
  if (m === 0) {
    return columnCount
      ? (commaRuns[columnCount - 1] ??= ','.repeat(columnCount - 1))
      : '';
  }
  if (m > 32) {
    const pairs = new Array(m);
    for (let i = 0; i < m; i++) {
      pairs[i] = [positionOfId[cells[2 * i]], cells[2 * i + 1]];
    }
    pairs.sort((a, b) => a[0] - b[0]);
    let line = '';
    let prev = -1;
    for (let i = 0; i < m; i++) {
      const pos = pairs[i][0];
      const gap = prev < 0 ? pos : pos - prev;
      line += (commaRuns[gap] ??= ','.repeat(gap)) + pairs[i][1];
      prev = pos;
    }
    const tail = columnCount - 1 - prev;
    return line + (commaRuns[tail] ??= ','.repeat(tail));
  }
  for (let i = 0; i < m; i++) cells[2 * i] = positionOfId[cells[2 * i]];
  for (let i = 1; i < m; i++) {
    const pos = cells[2 * i];
    const cell = cells[2 * i + 1];
    let j = i - 1;
    while (j >= 0 && cells[2 * j] > pos) {
      cells[2 * j + 2] = cells[2 * j];
      cells[2 * j + 3] = cells[2 * j + 1];
      j--;
    }
    cells[2 * j + 2] = pos;
    cells[2 * j + 3] = cell;
  }
  let line = '';
  let prev = -1;
  for (let i = 0; i < m; i++) {
    const pos = cells[2 * i];
    const gap = prev < 0 ? pos : pos - prev;
    line += (commaRuns[gap] ??= ','.repeat(gap)) + cells[2 * i + 1];
    prev = pos;
  }
  const tail = columnCount - 1 - prev;
  return line + (commaRuns[tail] ??= ','.repeat(tail));
}
// Dense rows fill a reused array, join it, and reset only the slots
// they touched.
const dense = new Array(columnCount).fill('');
for (let r = 0; r < rowCells.length; r++) {
  const cells = rowCells[r];
  const m = cells.length / 2;
  if (m * 8 < columnCount) {
    out += sparseLine(cells, m) + '\n';
  } else {
    for (let i = 0; i < cells.length; i += 2) {
      dense[positionOfId[cells[i]]] = cells[i + 1];
    }
    out += dense.join(',') + '\n';
    for (let i = 0; i < cells.length; i += 2) {
      dense[positionOfId[cells[i]]] = '';
    }
  }
}

writeFileSync(outPath, out);
