# Fastest Nested JSON Flattener to Dotted CSV

[![make.fun bounty](https://make.fun/badge/u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce.svg)](https://make.fun/competitions/u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce) [![rank](https://make.fun/badge/u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce/israeladewumi/json-flattener-makefun/rank.svg)](https://make.fun/competitions/u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce) [![reward](https://make.fun/badge/u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce/israeladewumi/json-flattener-makefun/reward.svg)](https://make.fun/competitions/u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce)

`main.ts` (a one-line import of `main.mjs`) reads the one JSON file in `/input` (`<id>.in`), flattens each
row object into dotted columns, and writes `/output/<id>.out` as CSV:
columns sorted in JavaScript's default string order, nested plain
objects flattened with `.` keys, arrays kept as compact JSON, null and
missing fields as empty cells, fields quoted only when they hold a
comma, a double quote, a line feed or a carriage return, and every
line ended with one LF.

## Why it works

One `JSON.parse`, then one recursive walk. Column paths live in a trie
keyed by single key segments, so each distinct dotted name is built
once however many rows repeat it, and the walk never rebuilds a long
prefix string per cell, which matters most on the deep-nesting shape.
Trie children and the name index are null-prototype objects, so keys
like `__proto__` or `constructor` are ordinary entries. A dotted key
(`"user.name"`) and the nested path `user.name` are different trie
nodes but the same column, so column ids are issued by full name. A
path that is an object in one row and a leaf in another keeps both its
children and its own column; an empty object adds no column at all.

Each row's cells are kept as a flat `[columnId, cell, ...]` list with
cells already in final CSV form, quoting done once at the leaf with a
single regex scan. Once every column is known, names are sorted with
the default string order and each row is emitted the cheaper of two
ways: sparse rows (under an eighth of columns filled) order their
cells by column position, insertion-sorting small rows in place, and
lay down cached comma runs between cells; dense rows fill a reused
array, join it, and reset only the slots they touched. The output
grows as one string, which timed faster than joining a list of
lines.

## Revision rationale

The first build issued a column id per trie node, which split a
dotted key and the same nested path into two columns; the kit's edge
example caught it, and ids are now issued by full dotted name. Later
revisions were driven by timing the practice example and generated
shapes matching the hidden tests (log, wide sparse, arrays, deep
nesting, key order, long values, mixed shapes, numbers, API records,
quote-heavy text), keeping only changes that won on those shapes
without changing any output byte. The sparse comma-run emission was
the largest single win, about a fifth of the practice example's time,
since that table fills roughly 11 of its 912 columns per row; dense
emission is kept for log-like tables where most columns are filled.
The largest cold-start finding was the file format itself: with the
whole program in `main.ts`, Node's TypeScript type-stripping parse
cost more CPU per fresh process than the sparse emission saved, so
the program moved to `main.mjs` behind the one-line `main.ts` the
kit allows. A packed typed-array sort timed faster warm but slower
cold and was dropped; the array-quote shortcut, which decides most
array cells from length and first item without scanning their JSON
text, stayed.

## Run

On the grader: `node main.ts` (Node.js 22, standard library only).
Locally: `node main.ts <input.in> <output.out>`.

## Licence

MIT, see `LICENSE`.
