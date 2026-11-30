import { execFile } from 'node:child_process';
import { accessSync, constants, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, extname, isAbsolute, join } from 'node:path';
import { promisify } from 'node:util';
import { exeName, IS_WINDOWS } from '@plugin-sdk/core';

const FFMPEG_EXE = exeName('ffmpeg');
const execFileAsync = promisify(execFile);
const VERSION_TIMEOUT_MS = 5_000;

export function isFfmpegExecutable(path: string): boolean {
  if (!isAbsolute(path) || (IS_WINDOWS && extname(path).toLowerCase() !== '.exe')) return false;
  try {
    if (!statSync(path, { throwIfNoEntry: false })?.isFile()) return false;
    if (!IS_WINDOWS) accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function scoopRoots(): { root_path?: string; global_path?: string } {
  const configHome = process.env['XDG_CONFIG_HOME'] || join(homedir(), '.config');
  if (!isAbsolute(configHome)) return {};
  try {
    const config = JSON.parse(readFileSync(join(configHome, 'scoop', 'config.json'), 'utf8')) as { root_path?: unknown; global_path?: unknown } | null;
    return {
      root_path: typeof config?.root_path === 'string' ? config.root_path : undefined,
      global_path: typeof config?.global_path === 'string' ? config.global_path : undefined,
    };
  } catch {
    return {};
  }
}

/** Checks the package managers' stable executable directories, even before PATH changes reach the app. */
function* candidateDirs(): Iterable<string> {
  const env = process.env;
  for (const dir of (env['PATH'] ?? '').split(delimiter)) yield dir.trim().replace(/^"(.*)"$/, '$1');
  if (IS_WINDOWS) {
    const under = (root: string | undefined, ...sub: string[]): string[] => root ? [join(root, ...sub)] : [];
    const scoop = scoopRoots();
    const scoopGlobal = env['SCOOP_GLOBAL'] || scoop.global_path;
    yield* [
      ...under(env['LOCALAPPDATA'], 'Microsoft', 'WinGet', 'Links'),
      ...under(env['ProgramFiles'], 'WinGet', 'Links'),
      ...under(env['ProgramFiles(x86)'], 'WinGet', 'Links'),
      join(env['SCOOP'] || scoop.root_path || join(homedir(), 'scoop'), 'shims'),
      ...(scoopGlobal ? under(scoopGlobal, 'shims') : under(env['ProgramData'], 'scoop', 'shims')),
      ...(env['ChocolateyInstall'] ? under(env['ChocolateyInstall'], 'bin') : under(env['ProgramData'], 'chocolatey', 'bin')),
    ];
    return;
  }
  yield* [
    ...(env['HOMEBREW_PREFIX'] ? [join(env['HOMEBREW_PREFIX'], 'bin')] : []),
    ...(process.platform === 'darwin' ? ['/opt/homebrew/bin', '/opt/local/bin'] : ['/home/linuxbrew/.linuxbrew/bin']),
    '/usr/local/bin', '/usr/bin', join(homedir(), '.local', 'bin'),
  ];
}

export function findSystemFfmpeg(): string | null {
  const checked = new Set<string>();
  for (const dir of candidateDirs()) {
    if (!isAbsolute(dir) || checked.has(dir)) continue;
    checked.add(dir);
    const candidate = join(dir, FFMPEG_EXE);
    if (isFfmpegExecutable(candidate)) return candidate;
  }
  return null;
}

export async function validateFfmpeg(path: string, signal: AbortSignal): Promise<void> {
  if (!isFfmpegExecutable(path)) throw new Error(`Choose the ${FFMPEG_EXE} executable.`);
  let version: string;
  try {
    ({ stdout: version } = await execFileAsync(path, ['-version'], { windowsHide: true, timeout: VERSION_TIMEOUT_MS, signal }));
  } catch {
    signal.throwIfAborted();
    throw new Error('The selected FFmpeg executable could not run.');
  }
  if (!/^ffmpeg version /m.test(version)) throw new Error('The selected file is not FFmpeg.');
}
