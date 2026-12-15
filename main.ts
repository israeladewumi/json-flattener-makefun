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
// cell, ...] list; once every column is known, names are sorted with
// JavaScript's default string order and rows are emitted through a
// reused dense array that is reset only where a row touched it.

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
// doubling any inner quotes. The common clean field pays only the
// four indexOf scans and is returned untouched.
function quote(s) {
  if (
    s.indexOf(',') < 0 &&
    s.indexOf('"') < 0 &&
    s.indexOf('\n') < 0 &&
    s.indexOf('\r') < 0
  ) {
    return s;
  }
  if (s.indexOf('"') < 0) return '"' + s + '"';
  return '"' + s.replaceAll('"', '""') + '"';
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
      cells.push(child[1] < 0 ? columnId(child) : child[1], quote(JSON.stringify(value)));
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

const lines = [header.join(',')];
const dense = new Array(columnCount).fill('');
for (let r = 0; r < rowCells.length; r++) {
  const cells = rowCells[r];
  for (let i = 0; i < cells.length; i += 2) {
    dense[positionOfId[cells[i]]] = cells[i + 1];
  }
  lines.push(dense.join(','));
  for (let i = 0; i < cells.length; i += 2) {
    dense[positionOfId[cells[i]]] = '';
  }
}

writeFileSync(outPath, lines.join('\n') + '\n');
