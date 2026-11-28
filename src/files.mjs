// Plain files written so a crash can never leave half a record: the new content
// goes to a temporary file in the same folder, is flushed to disk, and is then
// renamed over the old one. A rename within one folder is atomic.

import { closeSync, existsSync, fsyncSync, openSync, readFileSync, renameSync, writeSync, unlinkSync } from "node:fs";
import { dirname, basename, join } from "node:path";
import { randomBytes } from "node:crypto";
import { InvoiceError } from "./errors.mjs";

function syncFolder(folder) {
  let fd;
  try {
    fd = openSync(folder, "r");
    fsyncSync(fd);
  } catch {
    // Some platforms cannot open a folder for syncing; the rename is still atomic.
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

/** Replace `path` with `content` in one step. */
export function writeFileAtomic(path, content) {
  const temp = join(dirname(path), `.${basename(path)}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`);
  const fd = openSync(temp, "wx", 0o644);
  try {
    writeSync(fd, content);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  try {
    renameSync(temp, path);
  } catch (error) {
    unlinkSync(temp);
    throw error;
  }
  syncFolder(dirname(path));
}

/** Records from a JSON-lines file, one object per line. A damaged line stops the read. */
export function readLines(path) {
  if (!existsSync(path)) return [];
  const text = readFileSync(path, "utf8");
  if (text !== "" && !text.endsWith("\n")) throw new InvoiceError(`${path}: the last record is cut short`);
  return text.split("\n").filter(Boolean).map((line, i) => {
    try {
      return JSON.parse(line);
    } catch {
      throw new InvoiceError(`${path}:${i + 1}: the record is damaged and cannot be read`);
    }
  });
}

/** The JSON-lines text for a list of records. */
export function toLines(records) {
  return records.map((record) => `${JSON.stringify(record)}\n`).join("");
}
