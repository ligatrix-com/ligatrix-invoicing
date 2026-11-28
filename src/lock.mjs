// One writer at a time on a folder of books, across processes.
//
// The lock is a file created with O_EXCL ("wx"), which the operating system
// creates for exactly one caller. It records the holder's process id and a
// random token. A waiting process backs off and retries. A lock whose holder
// has died is broken, but only by one waiter at a time (a second O_EXCL file
// guards the break) and only if it still carries the dead holder's token, so a
// fresh lock taken in the meantime is never removed by mistake.

import { closeSync, openSync, readFileSync, statSync, unlinkSync, writeSync } from "node:fs";
import { hostname } from "node:os";
import { randomBytes } from "node:crypto";
import { InvoiceError } from "./errors.mjs";

const pause = new Int32Array(new SharedArrayBuffer(4));
const sleep = (ms) => Atomics.wait(pause, 0, 0, ms);

function readHolder(path) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null; // missing, or created a moment ago and not yet written
  }
}

function ageMs(path) {
  try {
    return Date.now() - statSync(path).mtimeMs;
  } catch {
    return 0;
  }
}

function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM"; // it exists, under another user
  }
}

function isStale(path, holder, staleMs) {
  if (!holder) return ageMs(path) > staleMs;
  if (holder.host !== hostname()) return false; // never guess about another machine's process
  return !isAlive(holder.pid);
}

function tryCreate(path, content) {
  try {
    const fd = openSync(path, "wx", 0o644);
    try {
      writeSync(fd, content);
    } finally {
      closeSync(fd);
    }
    return true;
  } catch (error) {
    if (error.code === "EEXIST") return false;
    throw error;
  }
}

function breakStale(path, seen, staleMs) {
  const guard = `${path}.break`;
  if (!tryCreate(guard, String(process.pid))) {
    if (ageMs(guard) > staleMs) removeIfThere(guard); // a breaker that died mid-break
    return false;
  }
  try {
    const now = readHolder(path);
    const same = seen ? now && now.token === seen.token : !now;
    if (same) removeIfThere(path);
    return true;
  } finally {
    removeIfThere(guard);
  }
}

function removeIfThere(path) {
  try {
    unlinkSync(path);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
}

/**
 * Run `fn` while holding the lock at `path`. Waits up to `timeoutMs`.
 * @template T
 * @param {string} path
 * @param {() => T} fn
 * @returns {T}
 */
export function withLock(path, fn, { timeoutMs = 15_000, staleMs = 10_000 } = {}) {
  const token = randomBytes(12).toString("hex");
  const content = JSON.stringify({ pid: process.pid, host: hostname(), token, since: new Date().toISOString() });
  const deadline = Date.now() + timeoutMs;
  let wait = 1;
  while (!tryCreate(path, content)) {
    const holder = readHolder(path);
    if (isStale(path, holder, staleMs) && breakStale(path, holder, staleMs)) continue;
    if (Date.now() >= deadline) {
      const who = holder ? `process ${holder.pid} on ${holder.host} since ${holder.since}` : "another process";
      throw new InvoiceError(`the books are locked by ${who} (${path}); try again, or remove the file if that process is gone`);
    }
    sleep(wait + Math.floor(Math.random() * wait));
    wait = Math.min(wait * 2, 25);
  }
  try {
    return fn();
  } finally {
    const holder = readHolder(path);
    if (holder && holder.token === token) removeIfThere(path);
  }
}
