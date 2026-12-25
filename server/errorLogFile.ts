import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addEntry, redact, type LoggedError } from '../src/core/errorLog';

const dataDir = () => path.resolve(process.env['VIEWER_DATA_DIR'] || process.cwd());
const file = () => path.join(dataDir(), '.viewer-errors.json');

/** A file and not a setting: this has to be known when the rest of the app does not work. */
export const errorLogOn = () => !fs.existsSync(path.join(dataDir(), '.viewer-errors-off'));

/** This choice belongs to the device, so it is not part of the synced settings. */
export function setServerErrorLog(on: boolean): void {
  const flag = path.join(dataDir(), '.viewer-errors-off');
  if (on) fs.rmSync(flag, { force: true });
  else {
    fs.writeFileSync(flag, '');
    clearServerErrors();
  }
}

export function readServerErrors(): LoggedError[] {
  try {
    return JSON.parse(fs.readFileSync(file(), 'utf8')) as LoggedError[];
  } catch {
    return [];
  }
}

export function clearServerErrors(): void {
  fs.rmSync(file(), { force: true });
}

export function logServerError(error: unknown, from: LoggedError['from'] = 'server'): void {
  try {
    if (!errorLogOn()) return;
    const text = redact(error instanceof Error ? error.stack || error.message : String(error));
    const target = file();
    const tmp = `${target}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(addEntry(readServerErrors(), { at: Date.now(), from, text })), 'utf8');
    fs.renameSync(tmp, target);
  } catch {
    // Never makes a fault worse
  }
}

/** Without this a single forgotten error would close the whole program. */
export function catchServerErrors(): void {
  process.on('uncaughtException', (err) => {
    console.error(err);
    logServerError(err);
  });
  process.on('unhandledRejection', (reason) => {
    console.error(reason);
    logServerError(reason);
  });
}

/** What to do about it, in words someone can use. */
export function explainStartError(error: unknown): string {
  const err = error as NodeJS.ErrnoException;
  const text = err?.message || String(error);
  if (err?.code === 'EADDRINUSE') return 'Every address Viewer can use on this computer is taken by another program. Restarting the computer usually frees them.';
  if (['EACCES', 'EPERM', 'EEXIST', 'ENOTDIR'].includes(err?.code || '')) return `Viewer cannot write to its data folder:\n${dataDir()}\n\nSecurity software is a common cause, or a file that has the same name as the folder.`;
  if (err?.code === 'ENOSPC') return 'The disk is full, so Viewer cannot write its data. Free up some space and try again.';
  return `Something went wrong while starting:\n${redact(text).slice(0, 400)}`;
}

/** Shows why it did not start. Without it the window just closes. */
export function showStartError(error: unknown): void {
  logServerError(error, 'start');
  const message = explainStartError(error) + (errorLogOn() && fs.existsSync(file()) ? `\n\nDetails are in:\n${file()}` : '');
  console.error(`\nViewer could not start.\n\n${message}\n`);
  if (process.platform !== 'win32' || process.env['VIEWER_NO_OPEN'] === '1' || !errorLogOn()) return;
  // The text goes in as a variable, so nothing in it is run
  spawnSync(
    path.join(process.env['SystemRoot'] || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
    ['-NoProfile', '-Command', 'Add-Type -AssemblyName System.Windows.Forms; [void][System.Windows.Forms.MessageBox]::Show($env:VIEWER_MESSAGE, "Viewer could not start", "OK", "Error")'],
    { env: { ...process.env, VIEWER_MESSAGE: message }, windowsHide: true, stdio: 'ignore', cwd: os.tmpdir() },
  );
}
