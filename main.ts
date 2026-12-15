// Entrypoint shim: all flattening logic lives in main.mjs so Node does not
// pay type-stripping cost on a large .ts file at judge startup.
// Protocol is file-based (/input/<id>.in -> /output/<id>.out); stdin/stdout do not count.
import './main.mjs';
