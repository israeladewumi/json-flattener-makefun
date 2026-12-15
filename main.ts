// Fastest Nested JSON Flattener to Dotted CSV.
//
// Reads the one JSON file in /input (<id>.in), flattens each row object
// into dotted columns, and writes /output/<id>.out as CSV with LF line
// ends. For local runs, `node main.ts <in> <out>` overrides both paths.
//
// Approach: one JSON.parse, one recursive walk. Column paths live in a
// trie keyed by single key segments, so each distinct dotted name is
// built once however many rows repeat it, and the walk never rebuilds
// a long prefix string per cell. Trie children and the name index are
// null-prototype objects, so keys like __proto__ or constructor are
// ordinary entries. Each row's cells are kept as a flat [columnId,
// cell, ...] list with cells already in final CSV form. Once every
// column is known, names are sorted with JavaScript's default string
// order and rows are emitted sparsely or densely, whichever the row's
// fill rate makes cheaper, into one growing output string.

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
    if (item === null || typeof item === 'number' || typeof item === 'boolean') {
      return s;
    }
    if (typeof item === 'string') return '"' + s.replaceAll('"', '""') + '"';
  }
  return quote(s);
}

// Trie node: [children (null-prototype object), columnId, dottedName].
// columnId is -1 until some row ends a leaf at this path; a path that
// is an object in one row and a leaf in another keeps both its
// children and its own column.
const root = [Object.create(null), -1, ''];
const names = []; // columnId -> dotted name, sorted in place later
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
      // String(number) matches JSON.stringify(number) for every
      // finite value, including 1e+21, 1e-7 and -0.
      cells.push(child[1] < 0 ? columnId(child) : child[1], '' + value);
    } else if (type === 'object') {
      if (value === null) {
        // A null field names its column but writes an empty cell.
        cells.push(child[1] < 0 ? columnId(child) : child[1], '');
      } else if (Array.isArray(value)) {
        cells.push(child[1] < 0 ? columnId(child) : child[1], quoteArray(value));
      } else {
        // Nested plain object: flatten into it. An empty object adds
        // no column and no cell, which falls out of the recursion.
        walk(value, child, cells);
      }
    } else {
      cells.push(child[1] < 0 ? columnId(child) : child[1], value ? 'true' : 'false');
    }
  }
}

for (let r = 0; r < rows.length; r++) {
  const cells = [];
  walk(rows[r], root, cells);
  rowCells.push(cells);
}

// Default sort: UTF-16 code-unit order over the whole dotted name.
// Sorting names in place is safe because idByName still maps each
// name back to the id the walk issued for it.
names.sort();
const columnCount = names.length;
const positionOfId = new Int32Array(columnCount);
for (let i = 0; i < columnCount; i++) positionOfId[idByName[names[i]]] = i;

const header = new Array(columnCount);
for (let i = 0; i < columnCount; i++) header[i] = quote(names[i]);
let out = header.join(',') + '\n';

// Cached runs of commas for sparse rows: a row with a handful of
// cells among hundreds of columns is mostly commas, and emitting
// them as cached runs beats joining a dense array of empty strings.
const commaRuns = [''];
function commaRun(n) {
  return commaRuns[n] ?? (commaRuns[n] = ','.repeat(n));
}

const dense = new Array(columnCount).fill('');
for (let r = 0; r < rowCells.length; r++) {
  const cells = rowCells[r];
  const m = cells.length / 2;
  if (m * 4 < columnCount) {
    // Sparse row: order its cells by column position, then lay down
    // comma runs and cells. Small rows insertion-sort in place;
    // larger sparse rows pack (position, index) into a Float64Array
    // whose sort is numeric and native.
    if (m === 0) {
      out += (columnCount ? commaRun(columnCount - 1) : '') + '\n';
      continue;
    }
    let line = '';
    let prev = -1;
    if (m <= 32) {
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
      for (let i = 0; i < m; i++) {
        const pos = cells[2 * i];
        line += commaRun(prev < 0 ? pos : pos - prev) + cells[2 * i + 1];
        prev = pos;
      }
    } else {
      const packed = new Float64Array(m);
      for (let i = 0; i < m; i++) {
        packed[i] = positionOfId[cells[2 * i]] * 1048576 + i;
      }
      packed.sort();
      for (let i = 0; i < m; i++) {
        const p = packed[i];
        const pos = Math.floor(p / 1048576);
        line += commaRun(prev < 0 ? pos : pos - prev) + cells[2 * (p - pos * 1048576) + 1];
        prev = pos;
      }
    }
    out += line + commaRun(columnCount - 1 - prev) + '\n';
  } else {
    // Dense row: fill a reused array, join it, reset only the slots
    // this row touched.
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
