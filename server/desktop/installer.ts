/**
 * The DESKTOP build's update installer: stage the verified `.tar.gz` in the data
 * folder, then hand over to a detached per-OS swap script that waits for this
 * process to exit, mirrors the staged build over the install folder and
 * relaunches — the only way a running process can replace its own locked files
 * cross-platform (esp. node.exe on Windows). See DESKTOP.md §6.
 *
 * Plugged into the shared update runtime (`../update/runtime.ts`) as one
 * `UpdateInstaller`; the web-host package's is `../webhostUpdate.ts`.
 */

import fs from 'fs'
import path from 'path'
import { spawn } from 'child_process'
import { createHash } from 'crypto'
import { resolvePaths } from '../platform/config.js'
import { psLiteral } from '../platform/psQuote.js'
import { downloadVerified, ChecksumError, UpdateFailure } from '../update/verify.js'
import { assetNameFor, type UpdateInfo } from '../update/releases.js'
import { compareVersions } from '../update/versionName.js'
import type { UpdateInstaller } from '../update/runtime.js'

type FetchLike = typeof fetch

/** Set on the swap script's environment; read once by the relaunched launcher. */
export const RELAUNCH_ENV = 'RESUME_UPDATE_RELAUNCH'

/**
 * Where the swap script writes what it did. It lives in the data folder, not
 * in staging (which the script deletes), and the relaunched launcher copies it
 * into the app log. Without it a failed swap left no trace at all: the app had
 * already exited, and the script runs hidden with its errors silenced.
 */
export const SWAP_LOG_NAME = 'update-apply.log'

/**
 * True when this account cannot create files in the install folder, so the
 * Windows swap will ask for administrator rights. Mirrors the script's own
 * probe (`Test-CanWrite`) on the folders every release writes into, so the UI
 * can say so BEFORE the app exits and the prompt comes as no surprise.
 */
export function installNeedsElevation(installDir: string, platform: NodeJS.Platform = process.platform): boolean {
  if (platform !== 'win32') return false
  for (const dir of [installDir, path.join(installDir, 'app'), path.join(installDir, 'app', 'dist')]) {
    if (!fs.existsSync(dir)) continue
    const probe = path.join(dir, `.rs-write-probe-${process.pid}-${Date.now()}`)
    try {
      fs.writeFileSync(probe, '')
      fs.rmSync(probe, { force: true })
    } catch {
      return true
    }
  }
  return false
}

export interface DesktopInstallerOptions {
  /** The portable build root (folder holding node[.exe] + app/ + shims). */
  installDir: string
  /** Begin the launcher's graceful shutdown, so the swap script can take over. */
  requestShutdown: () => void
  log: (msg: string) => void
}

/** The desktop build's installer: stage, write the swap script, shut down. */
export function createDesktopInstaller(o: DesktopInstallerOptions): UpdateInstaller {
  return {
    assetName: assetNameFor(),
    needsElevation: () => installNeedsElevation(o.installDir),
    async install(target, onProgress) {
      const stagingRoot = path.join(resolvePaths().dataDir, 'updates')
      const staged = await stageUpdate(target, stagingRoot, onProgress)
      o.log(`  update     : staged v${staged.version} — applying & restarting`)
      await applyStaged(staged, o)
    },
  }
}

/** The file the swap script writes first thing, proving it is running. */
export const STARTED_MARKER = 'coordinator-started'

/** How long the app waits for that proof before giving up and staying up. */
const START_TIMEOUT_MS = 15_000

/**
 * Resolve once `marker` exists, or reject after `timeoutMs`. The app must not
 * shut down for an update until the swap script is demonstrably running:
 * shutting down first is what turned a script that never started (1.2.14 to
 * 1.3.0 on Windows, see buildSwapScript) into an app that vanished for good.
 */
export async function waitForMarker(marker: string, timeoutMs = START_TIMEOUT_MS, pollMs = 100): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (!fs.existsSync(marker)) {
    if (Date.now() > deadline) {
      throw new UpdateFailure('The updater could not start, so Resume Studio kept running.')
    }
    await new Promise((r) => setTimeout(r, pollMs))
  }
}

/**
 * Write the swap script (and its launcher), start it detached, wait for it to
 * prove it is running, then ask the launcher to shut down.
 */
async function applyStaged(s: StagedUpdate, o: DesktopInstallerOptions): Promise<void> {
  const script = buildSwapScript({
    installDir: o.installDir,
    stagedDir: s.dir,
    stagingVersionDir: path.dirname(s.dir),
    pid: process.pid,
    logPath: path.join(resolvePaths().dataDir, SWAP_LOG_NAME),
    manifest: s.manifest,
  })
  fs.writeFileSync(script.path, script.contents)
  for (const f of script.extra ?? []) fs.writeFileSync(f.path, f.contents, f.encoding ?? 'utf8')
  if (process.platform !== 'win32') {
    try { fs.chmodSync(script.path, 0o755) } catch { /* best-effort */ }
  }
  const marker = path.join(path.dirname(s.dir), STARTED_MARKER)
  try { fs.rmSync(marker, { force: true }) } catch { /* not there */ }
  const child = spawn(script.spawn.cmd, script.spawn.args, {
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
    // Inherited down the chain (coordinator → shim → node), so the relaunched
    // launcher knows a browser tab may already be waiting for it.
    env: { ...process.env, [RELAUNCH_ENV]: '1' },
  })
  child.on('error', () => { /* a launcher that cannot run never writes the marker: reported below */ })
  child.unref()
  await waitForMarker(marker)
  o.log('  update     : updater is running — shutting down so it can replace the files')
  o.requestShutdown()
}

// ── Extract (system tar; .tar.gz works cross-platform with bsdtar/GNU tar) ────

/**
 * Extract a `.tar.gz` into `destDir` using the system `tar`. argv-only spawn
 * (never a shell string), mirroring `translateDocker.ts`. Rejects on a non-zero
 * exit. Present on Win10 1803+ (bsdtar), macOS, and Linux.
 */
export function extractArchive(archivePath: string, destDir: string): Promise<void> {
  fs.mkdirSync(destDir, { recursive: true })
  // Run with cwd = the archive's dir and a BARE archive filename: a Windows
  // drive letter in the -f path (C:\…) is misread as a remote host (`host:path`)
  // by GNU tar. The -C dest dir is never host-parsed, so it can stay absolute.
  const cwd = path.dirname(archivePath)
  const file = path.basename(archivePath)
  return new Promise<void>((resolve, reject) => {
    const child = spawn('tar', ['-xzf', file, '-C', destDir], { cwd, stdio: 'ignore' })
    child.on('error', (err) => reject(new Error(`Could not run tar: ${err.message}`)))
    child.on('close', (code) => {
      if (code === 0) resolve()
      else reject(new Error(`tar exited with code ${code}`))
    })
  })
}

/**
 * The launcher binary name inside an extracted/installed build, for the
 * structural sanity check and the swap script.
 */
export function nodeBinaryName(platform: NodeJS.Platform = process.platform): string {
  return platform === 'win32' ? 'node.exe' : 'node'
}

/**
 * After extraction, confirm the tree looks like a real Resume Studio build
 * (the bundled launcher + a node binary). Guards against relaunching a broken
 * or foreign archive. Returns true when the staged dir is safe to install.
 */
export function looksLikeValidBuild(
  dir: string,
  platform: NodeJS.Platform = process.platform,
): boolean {
  return (
    fs.existsSync(path.join(dir, 'app', 'launcher.cjs')) &&
    fs.existsSync(path.join(dir, nodeBinaryName(platform)))
  )
}

export interface StagedUpdate {
  /** Directory holding the extracted, validated new build. */
  dir: string
  version: string
  /** Windows: the verified file list the swap checks every file against. */
  manifest?: { path: string; sha256: string }
}

/** The launcher shim each OS's build bakes its version into (build-desktop.mjs). */
function versionShim(platform: NodeJS.Platform): string {
  return platform === 'win32' ? 'Resume Studio.cmd' : 'resume-studio.sh'
}

/** The version a staged build says it is, read from its launcher shim; null when it says none. */
export function stagedBuildVersion(dir: string, platform: NodeJS.Platform = process.platform): string | null {
  let text: string
  try { text = fs.readFileSync(path.join(dir, versionShim(platform)), 'utf8') } catch { return null }
  const m = /RESUME_APP_VERSION="?v?(\d+\.\d+\.\d+[0-9A-Za-z.+-]*)/.exec(text)
  return m ? m[1] : null
}

/**
 * Why a staged build must not be installed, or null when it may.
 *
 * The signature covers the checksum sidecar and the asset NAME, not which
 * version is inside. Someone able to publish a release but not to sign could
 * attach an old signed build to a new tag and roll every desktop back to a
 * version with a known hole. So the build must say it is exactly the version
 * advertised, and that version must be newer than the one running.
 */
export function stagedVersionProblem(staged: string | null, advertised: string, running: string): string | null {
  const want = advertised.replace(/^v/, '')
  if (!staged) return 'The downloaded update does not say which version it is, so it was not installed.'
  if (staged !== want) return `The downloaded update is version ${staged}, not the ${want} the release advertised, so it was not installed.`
  if (compareVersions(staged, running) <= 0) return `The downloaded update (${staged}) is not newer than this version (${running}), so it was not installed.`
  return null
}

/** The staged build's file list, written beside it (outside the tree it lists). */
export const MANIFEST_NAME = 'update-manifest.txt'

/**
 * Write `<sha256>\t<path>` for every file under `root` (paths relative,
 * backslash-separated, as the Windows swap names them) to `outFile`, and
 * return the list's own SHA-256. Taken straight after the verified archive is
 * extracted, so the swap can refuse any file that changed afterwards.
 */
export function writeStagedManifest(root: string, outFile: string): string {
  const lines: string[] = []
  const walk = (dir: string): void => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, e.name)
      if (e.isDirectory()) { walk(full); continue }
      if (!e.isFile()) continue
      const digest = createHash('sha256').update(fs.readFileSync(full)).digest('hex')
      lines.push(`${digest}\t${path.relative(root, full).split(path.sep).join('\\')}`)
    }
  }
  walk(root)
  const text = lines.join('\n') + '\n'
  fs.writeFileSync(outFile, text, 'utf8')
  return createHash('sha256').update(text, 'utf8').digest('hex')
}

/**
 * Download + verify + extract + validate a release into
 * `<stagingRoot>/<version>/`. Cleans any prior staging for the same version
 * first. Throws if the asset is missing, the download is incomplete, the
 * SHA-256 doesn't match its published sidecar, or the extracted tree fails
 * validation — nothing is installed unless every check passes.
 */
export async function stageUpdate(
  info: UpdateInfo,
  stagingRoot: string,
  onProgress?: (fraction: number) => void,
  platform: NodeJS.Platform = process.platform,
  fetchImpl: FetchLike = fetch,
): Promise<StagedUpdate> {
  if (!info.assetUrl) throw new Error(`No download for this platform (${info.assetName}).`)
  // Fail closed before touching staging: an unverifiable download is not
  // installed. See the header note on why no legitimate update reaches this.
  if (!info.checksumUrl || !info.signatureUrl) {
    throw new ChecksumError(
      `This release publishes no ${info.checksumUrl ? 'signature' : 'checksum'} for ${info.assetName}, so the download cannot be verified.`,
    )
  }
  const verDir = path.join(stagingRoot, info.latestVersion)
  // Clear the WHOLE staging root, not just this version's dir: a cancelled or
  // failed update leaves its staging behind, and nothing else ever deletes it
  // (a real machine was found still carrying a version dir from months back).
  // Nothing but our own version dirs lives under stagingRoot.
  fs.rmSync(stagingRoot, { recursive: true, force: true })
  fs.mkdirSync(verDir, { recursive: true })

  try {
    const archive = path.join(verDir, info.assetName)
    // Verified BEFORE tar sees the bytes: the signed digest is what stands
    // between a tampered blob and our filesystem.
    await downloadVerified(info, archive, onProgress, fetchImpl)

    const extractDir = path.join(verDir, 'extracted')
    await extractArchive(archive, extractDir)
    // The build script tars the contents of release/ (so entries are at the root
    // of the archive). If a single wrapping dir slipped in, unwrap it.
    const root = resolveBuildRoot(extractDir, platform)
    if (!looksLikeValidBuild(root, platform)) {
      throw new Error('Downloaded update failed its integrity check.')
    }
    const problem = stagedVersionProblem(stagedBuildVersion(root, platform), info.latestVersion, info.currentVersion)
    if (problem) throw new UpdateFailure(problem)
    // Free the archive once extracted.
    try { fs.rmSync(archive, { force: true }) } catch { /* best-effort */ }
    if (platform !== 'win32') return { dir: root, version: info.latestVersion }
    const manifestPath = path.join(verDir, MANIFEST_NAME)
    return { dir: root, version: info.latestVersion, manifest: { path: manifestPath, sha256: writeStagedManifest(root, manifestPath) } }
  } catch (err) {
    // Whatever failed — download, verification, extraction — nothing staged
    // may remain: a rejected blob must not be left on disk, and a half-staged
    // dir would otherwise linger until the next attempt at the SAME version.
    try { fs.rmSync(verDir, { recursive: true, force: true }) } catch { /* best-effort */ }
    throw err
  }
}

/**
 * Return the directory that actually contains the build — `extractDir` itself,
 * or its sole subdirectory if the archive wrapped everything one level deep.
 */
function resolveBuildRoot(extractDir: string, platform: NodeJS.Platform): string {
  if (looksLikeValidBuild(extractDir, platform)) return extractDir
  try {
    const entries = fs.readdirSync(extractDir, { withFileTypes: true }).filter((e) => e.isDirectory())
    if (entries.length === 1) {
      const nested = path.join(extractDir, entries[0].name)
      if (looksLikeValidBuild(nested, platform)) return nested
    }
  } catch { /* fall through */ }
  return extractDir
}


// ── Swap script (pure builder, unit-tested) ──────────────────────────────────

export interface SwapScriptInput {
  installDir: string
  stagedDir: string
  /** The per-version staging dir to delete after a successful swap. */
  stagingVersionDir: string
  pid: number
  /** Where the Windows script records each step; the next launch reads it. */
  logPath?: string
  /**
   * The staged build's file list (`<sha256>\t<relative path>` per line) and
   * the list's own SHA-256, taken when the build was staged. Required on
   * Windows, where the copy may run elevated; see `writeStagedManifest`.
   */
  manifest?: { path: string; sha256: string }
  platform?: NodeJS.Platform
}

export interface SwapScript {
  path: string
  contents: string
  /** Files the spawn needs beside the script (the Windows launcher and worker). */
  extra?: Array<{ path: string; contents: string; encoding?: 'utf16le' }>
  spawn: { cmd: string; args: string[] }
}

/**
 * Windows PowerShell 5.1 and wscript read a script file without a byte order
 * mark in the machine's ANSI code page, which garbles a path such as
 * `C:\Users\Bjørn` and keeps the update from starting. PowerShell honours a
 * UTF-8 mark; wscript only a UTF-16 one.
 */
const BOM = String.fromCharCode(0xfeff)

const psLit = psLiteral

/**
 * Build the per-OS script that (1) waits for `pid` to exit so files unlock,
 * (2) replaces `installDir` with `stagedDir`, (3) relaunches the app, and
 * (4) cleans up staging + itself. Pure: returns the path/contents/spawn argv;
 * the caller writes + spawns it.
 */
export function buildSwapScript(input: SwapScriptInput): SwapScript {
  const platform = input.platform ?? process.platform
  const { stagedDir, stagingVersionDir, pid, logPath } = input
  // The shims hand over the install dir with a trailing separator (the .vbs's
  // `root`) or as `<dir>\.` (the .cmd's `%~dp0.`). Passed to a native program,
  // PowerShell quotes a path holding a space, and a trailing `\"` reads as an
  // escaped quote: icacls got `…\ResumeStudio" /grant …`, failed, and the grant
  // that should spare every later update the admin prompt never happened.
  const installDir = platform === 'win32'
    ? input.installDir.replace(/(?:[\\/]\.)?[\\/]+$|[\\/]\.$/, '') || input.installDir
    : input.installDir
  const scriptDir = stagingVersionDir

  if (platform === 'win32') {
    // Three pieces, ONE visible window. A hidden COORDINATOR (apply-update.ps1)
    // waits for the app to close, decides whether the copy needs administrator
    // rights, and opens exactly one window for the WORKER — elevated or not —
    // so a protected install no longer shows a plain console AND an elevated
    // one. The worker shows an ascii progress bar and closes when done; the
    // RELAUNCH is windowless and unelevated — wscript.exe runs the no-window
    // .vbs shim from the coordinator, so the updated app neither sits behind a
    // console nor runs as administrator.
    //
    // NOTHING ELEVATED IS READ FROM DISK UNCHECKED. Staging lives in the
    // person's data folder, which anything running as them can rewrite between
    // this moment and the click on the elevation prompt. So the elevated
    // process gets its code on its command line: a short bootstrap that reads
    // the worker script, checks its SHA-256 against the digest written here,
    // and runs those same bytes from memory. The worker in turn checks the file
    // list against its digest, and every file's bytes against the list, before
    // writing them. The bootstrap stays short on purpose: elevation goes
    // through the consent service, whose command-line ceiling is not ours to
    // rely on.
    const scriptPath = path.join(scriptDir, 'apply-update.ps1')
    const workerPath = path.join(scriptDir, 'apply-update-worker.ps1')
    const manifest = input.manifest
    if (!manifest || !/^[0-9a-f]{64}$/.test(manifest.sha256)) {
      throw new Error('The Windows swap needs the verified file list and its SHA-256.')
    }
    const common = [
      `$ErrorActionPreference = 'SilentlyContinue'`,
      `$src = ${psLit(stagedDir)}`,
      `$dst = ${psLit(installDir)}`,
      `$stage = ${psLit(stagingVersionDir)}`,
      `$logFile = ${psLit(logPath ?? '')}`,
      // Best-effort: an elevated worker may run as another account that cannot
      // write the person's data folder, and a log line must never stop an update.
      `function Write-Log([string]$msg) {`,
      `  if (-not $logFile) { return }`,
      `  try { Add-Content -LiteralPath $logFile -Value ((Get-Date).ToUniversalTime().ToString('o') + ' ' + $msg) -Encoding UTF8 -ErrorAction Stop } catch { }`,
      `}`,
    ]
    // The WORKER: the one window the person sees — copy, report, close. Run
    // through the bootstrap, which sets $Worker (the list file's name in
    // staging), $Admin, $GrantSid and $Declined first.
    const worker = [
      ...common,
      `$manifestPath = ${psLit(manifest.path)}`,
      `$manifestHash = '${manifest.sha256}'`,
      `$script:failed = @()`,
      `$script:needAdmin = @()`,
      `$script:tampered = @()`,
      `function Get-Sha([byte[]]$bytes) {`,
      `  $sha = [Security.Cryptography.SHA256]::Create()`,
      `  try { return (-join ($sha.ComputeHash($bytes) | ForEach-Object { $_.ToString('x2') })) } finally { $sha.Dispose() }`,
      `}`,
      // A .NET method's exception arrives wrapped; the cmdlets' does not.
      `function Get-Inner($ex) {`,
      `  if ($ex -is [Management.Automation.MethodInvocationException] -and $ex.InnerException) { return $ex.InnerException }`,
      `  return $ex`,
      `}`,
      `$mbytes = $null`,
      `try { $mbytes = [IO.File]::ReadAllBytes($manifestPath) } catch { }`,
      `if (-not $mbytes -or (Get-Sha $mbytes) -ne $manifestHash) {`,
      `  Write-Log 'worker: the update file list failed its hash check - nothing copied'`,
      `  Write-Host ''`,
      `  Write-Host '  The downloaded update changed after it was verified, so nothing was copied.'`,
      `  Start-Sleep -Seconds 8`,
      `  exit 2`,
      `}`,
      `$manifest = @{}`,
      "foreach ($line in ([Text.Encoding]::UTF8.GetString($mbytes) -split \"`n\")) {",
      "  $parts = $line.TrimEnd([char]13) -split \"`t\", 2",
      `  if ($parts.Count -eq 2) { $manifest[$parts[1]] = $parts[0] }`,
      `}`,
      // Read once, hash what was read, write what was hashed: no window in
      // which the file can change between the check and the copy.
      `function Copy-Verified([string]$rel, [string]$from, [string]$target) {`,
      `  $want = $manifest[$rel]`,
      `  if (-not $want) { throw [Security.SecurityException]::new('not in the verified file list') }`,
      `  $bytes = [IO.File]::ReadAllBytes($from)`,
      `  if ((Get-Sha $bytes) -ne $want) { throw [Security.SecurityException]::new('hash mismatch') }`,
      `  [IO.File]::WriteAllBytes($target, $bytes)`,
      `  [IO.File]::SetLastWriteTimeUtc($target, [IO.File]::GetLastWriteTimeUtc($from))`,
      `}`,
      // The one copy loop.
      `function Copy-UpdateFiles([string[]]$rels) {`,
      `  $total = [Math]::Max($rels.Count, 1)`,
      `  $i = 0`,
      `  foreach ($rel in $rels) {`,
      `    $i++`,
      `    $from = Join-Path $src $rel`,
      `    $target = Join-Path $dst $rel`,
      `    $tdir = Split-Path -Parent $target`,
      `    if (-not (Test-Path -LiteralPath $tdir)) { New-Item -ItemType Directory -Path $tdir -Force | Out-Null }`,
      `    $ok = $false`,
      `    $bad = $false`,
      `    $denied = -not (Test-Path -LiteralPath $tdir)`,
      `    for ($t = 0; $t -lt 40 -and -not $denied; $t++) {`,
      `      try { Copy-Verified $rel $from $target; $ok = $true; break }`,
      `      catch {`,
      `        $ex = Get-Inner $_.Exception`,
      `        if ($ex -is [Security.SecurityException]) { $bad = $true; break }`,
      // Access DENIED is not a lock and no amount of waiting fixes it: an
      // install under Program Files lets the user overwrite the files they
      // own but not CREATE one in a folder owned by Administrators. The
      // up-front probe normally catches that; this is the backstop for a
      // folder that passed the probe and still refused.
      `        $denied = $ex -is [System.UnauthorizedAccessException]`,
      // A locked destination can still be RENAMED (Windows keeps the mapping on
      // the file, not the name) — move it aside and land the copy immediately.
      // This is what saves node.exe when a scanner or straggler holds it: the
      // plain retry loop once burned its whole budget on that file and then
      // skipped it, leaving the old binary under a new app.
      `        if ($t -eq 0 -and (Test-Path -LiteralPath $target)) {`,
      `          try { Move-Item -LiteralPath $target -Destination ($target + '.updater-old') -Force -ErrorAction Stop; $denied = $false; continue }`,
      `          catch { $denied = $denied -and ((Get-Inner $_.Exception) -is [System.UnauthorizedAccessException]) }`,
      `        }`,
      `        if (-not $denied) { Start-Sleep -Milliseconds 500 }`,
      `      }`,
      `    }`,
      `    if ($bad) { $script:tampered += $rel } elseif ($denied) { $script:needAdmin += $rel } elseif (-not $ok) { $script:failed += $rel }`,
      `    $fill = [int](40 * $i / $total)`,
      `    $bar = ('#' * $fill) + ('-' * (40 - $fill))`,
      `    Write-Host ([char]13 + ('  [' + $bar + '] ' + [int](100 * $i / $total) + '%  ' + $i + '/' + $total + ' files')) -NoNewline`,
      `  }`,
      `  Write-Host ''`,
      `}`,
      `$Host.UI.RawUI.WindowTitle = 'Cartavio Resume Studio Updater' + $(if ($Admin) { ' (administrator)' } else { '' })`,
      `Write-Host ''`,
      `Write-Host '  Cartavio Resume Studio - installing update'`,
      `Write-Host '  ==========================================='`,
      `Write-Host ''`,
      `if ($Admin) {`,
      `  Write-Host '  The install folder is protected, so this update runs with administrator rights.'`,
      `  Write-Host '  Your account is then allowed to update this folder, so later updates will not ask.'`,
      `  Write-Host ''`,
      `}`,
      `if ($Declined) { Write-Host '  Administrator rights were not granted; updating what this account can write.'; Write-Host '' }`,
      `$todo = @(Get-Content -LiteralPath (Join-Path $stage $Worker) -Encoding UTF8 | Where-Object { $_ })`,
      // Check every file BEFORE copying any, so a tampered build leaves the old
      // install whole instead of half-replaced. Copy-Verified checks again as
      // it writes; this pass is what keeps the install consistent.
      `$changed = @($todo | Where-Object { $w = $manifest[$_]; $h = $null; try { $h = Get-Sha ([IO.File]::ReadAllBytes((Join-Path $src $_))) } catch { }; -not $w -or $h -ne $w })`,
      `if ($changed.Count -gt 0) {`,
      `  Write-Log ('worker: ' + $changed.Count + ' file(s) changed after the update was verified - nothing copied: ' + ($changed -join ', '))`,
      `  Write-Host '  The downloaded update changed after it was verified, so nothing was copied.'`,
      `  Start-Sleep -Seconds 8`,
      `  exit 2`,
      `}`,
      `Write-Host '  Copying files...'`,
      `Copy-UpdateFiles $todo`,
      `if ($script:tampered.Count -gt 0) {`,
      `  Write-Log ('worker: ' + $script:tampered.Count + ' file(s) failed their hash check and were not copied - ' + ($script:tampered -join ', '))`,
      `  $script:failed += $script:tampered`,
      `}`,
      `if ($Admin) {`,
      `  if ($GrantSid) {`,
      `    & icacls.exe $dst /grant ('*' + $GrantSid + ':(OI)(CI)M') /Q | Out-Null`,
      `    Write-Log ('worker: folder grant ' + $(if ($LASTEXITCODE -eq 0) { 'applied; later updates will not ask' } else { 'FAILED (icacls exit ' + $LASTEXITCODE + ')' }))`,
      `  }`,
      `  $script:failed += $script:needAdmin`,
      `} elseif ($script:needAdmin.Count -gt 0) {`,
      // A folder that passed the probe and still refused: the one case that
      // needs a second, elevated window. The coordinator opens it — this
      // process got its code on its command line and has no file to re-run.
      `  if ($Declined) { $script:failed += $script:needAdmin } else {`,
      `    $script:needAdmin | Set-Content -LiteralPath (Join-Path $stage 'needs-admin.txt') -Encoding UTF8`,
      `    Write-Host ('  ' + $script:needAdmin.Count + ' file(s) need administrator rights; Windows will ask next.')`,
      `  }`,
      `}`,
      `Get-ChildItem -LiteralPath $dst -Recurse -Filter '*.updater-old' -File -ErrorAction SilentlyContinue | Remove-Item -Force -ErrorAction SilentlyContinue`,
      // A file that never copied is a PARTIAL install — say so instead of
      // closing over it. The window stays up long enough to be read.
      `if ($script:failed.Count -gt 0) {`,
      `  Write-Log ('worker: ' + $script:failed.Count + ' file(s) not updated - ' + ($script:failed -join ', '))`,
      `  Write-Host ''`,
      `  Write-Host ('  WARNING: ' + $script:failed.Count + ' file(s) could not be updated:')`,
      `  $script:failed | ForEach-Object { Write-Host ('    ' + $_) }`,
      `  Start-Sleep -Seconds 8`,
      `}`,
      `Write-Log ('worker: copy finished' + $(if ($Admin) { ' (administrator)' } else { '' }))`,
      `Write-Host ''`,
      `Write-Host '  Update installed. Restarting Resume Studio...'`,
      `Start-Sleep -Milliseconds 800`,
      `exit 0`,
      '',
    ].join('\r\n')
    const workerHash = createHash('sha256').update(worker, 'utf8').digest('hex')
    // What the elevated (or plain) process is handed inline. @@…@@ are filled
    // in by the coordinator, which alone knows the list and the account.
    const boot = `$b=[IO.File]::ReadAllBytes(${psLit(workerPath)});`
      + `if((-join([Security.Cryptography.SHA256]::Create().ComputeHash($b)|%{$_.ToString('x2')}))-ne'${workerHash}'){exit 3};`
      + `$Worker='@@LIST@@';$Admin=$@@ADMIN@@;$GrantSid='@@SID@@';$Declined=$@@DECLINED@@;`
      + `.([ScriptBlock]::Create([Text.Encoding]::UTF8.GetString($b)))`
    const contents = BOM + [
      ...common,
      `$boot = ${psLit(boot)}`,
      // Can the CURRENT account create files here? A folder that does not exist
      // yet is judged by its nearest existing ancestor, where it would be made.
      `function Test-CanWrite([string]$dir) {`,
      `  while ($dir -and -not (Test-Path -LiteralPath $dir)) { $dir = Split-Path -Parent $dir }`,
      `  if (-not $dir) { return $false }`,
      `  $probe = Join-Path $dir ('.rs-write-probe-' + [guid]::NewGuid().ToString('N'))`,
      `  try { [IO.File]::WriteAllText($probe, ''); Remove-Item -LiteralPath $probe -Force; return $true } catch { return $false }`,
      `}`,
      // Open THE visible window: the worker over the files named in $list,
      // elevated when $admin. Elevation can only ever happen in a new process —
      // Windows gives an elevated process its own console — which is why this
      // step runs hidden: the person sees one window either way. The SID is
      // passed because the elevated process may run as a DIFFERENT (admin)
      // account than the person who owns the install. False when the elevation
      // prompt was declined.
      `function Start-Worker([string]$list, [bool]$admin, [bool]$declined) {`,
      `  $sid = ''`,
      `  if ($admin) { $sid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value }`,
      `  $code = $boot.Replace('@@LIST@@', $list.Replace("'", "''")).Replace('@@ADMIN@@', [string]$admin).Replace('@@SID@@', $sid).Replace('@@DECLINED@@', [string]$declined)`,
      `  $argv = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($code)))`,
      `  if ($admin) {`,
      `    Write-Log 'coordinator: asking Windows for administrator rights'`,
      `    try { $p = Start-Process -FilePath 'powershell.exe' -Verb RunAs -Wait -PassThru -ErrorAction Stop -ArgumentList $argv; Write-Log ('coordinator: administrator window closed (exit ' + $p.ExitCode + ')'); return $true }`,
      `    catch { Write-Log ('coordinator: administrator rights not granted - ' + $_.Exception.Message); return $false }`,
      `  }`,
      // Exit 3 is the bootstrap refusing a worker script that changed on disk.
      `  $p = Start-Process -FilePath 'powershell.exe' -Wait -PassThru -ArgumentList $argv`,
      `  if ($p.ExitCode -ne 0) { Write-Log ('coordinator: worker exited with code ' + $p.ExitCode) }`,
      `  return $true`,
      `}`,
      // Verify by comparison, not by the child's exit code: the copy keeps the
      // source's timestamp, so length + mtime equal means it landed.
      `$script:failed = @()`,
      `function Confirm-Landed([string[]]$rels) {`,
      `  foreach ($rel in $rels) {`,
      `    $a = Get-Item -LiteralPath (Join-Path $src $rel)`,
      `    $b = Get-Item -LiteralPath (Join-Path $dst $rel)`,
      `    if (-not $b -or $a.Length -ne $b.Length -or $a.LastWriteTimeUtc -ne $b.LastWriteTimeUtc) { $script:failed += $rel }`,
      `  }`,
      `}`,
      // Wait on the actual lock, not a bare PID: the launcher's freed PID can be
      // handed to an unrelated process within the shutdown handoff, and the old
      // `Wait-Process -Id <pid> -Timeout 60` then sat a full minute on that
      // stranger. What the copy really needs is that nothing is still executing
      // the installed node.exe — so watch for exactly that, bounded at 30s.
      // FIRST, before anything can fail: the app waits for this file before it
      // shuts down, and stays up when it never appears.
      `Set-Content -LiteralPath (Join-Path $stage '${STARTED_MARKER}') -Value $PID`,
      `Write-Log ('coordinator: started, installing into ' + $dst)`,
      `$nodeDst = Join-Path $dst 'node.exe'`,
      `for ($w = 0; $w -lt 60; $w++) {`,
      `  $live = @(Get-Process -Name node -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $nodeDst })`,
      `  if ($live.Count -eq 0) { break }`,
      `  Start-Sleep -Milliseconds 500`,
      `}`,
      `Start-Sleep -Milliseconds 400`,
      // Renamed-aside leftovers from a previous update (see the worker) die here.
      `Get-ChildItem -LiteralPath $dst -Recurse -Filter '*.updater-old' -File -ErrorAction SilentlyContinue | Remove-Item -Force -ErrorAction SilentlyContinue`,
      `$rels = @(Get-ChildItem -LiteralPath $src -Recurse -File | ForEach-Object { $_.FullName.Substring($src.Length).TrimStart([char]92) })`,
      `$list = 'update-files.txt'`,
      `$rels | Set-Content -LiteralPath (Join-Path $stage $list) -Encoding UTF8`,
      // Probe BEFORE copying, so a protected install opens its one elevated
      // window at the start instead of failing partway — and an install the
      // account can already write to (outside Program Files, or after the
      // first grant) never asks.
      `$dirs = @($rels | ForEach-Object { Split-Path -Parent (Join-Path $dst $_) } | Sort-Object -Unique)`,
      `$blocked = @($dirs | Where-Object { -not (Test-CanWrite $_) })`,
      `Write-Log ('coordinator: ' + $rels.Count + ' file(s) to copy, ' + $blocked.Count + ' folder(s) need administrator rights')`,
      `if ($blocked.Count -gt 0) {`,
      `  if (-not (Start-Worker $list $true $false)) { [void](Start-Worker $list $false $true) }`,
      `} else {`,
      `  [void](Start-Worker $list $false $false)`,
      // The rare backstop the worker asked for: folders that passed the probe
      // and still refused.
      `  $need = 'needs-admin.txt'`,
      `  if (Test-Path -LiteralPath (Join-Path $stage $need)) {`,
      `    $needed = @(Get-Content -LiteralPath (Join-Path $stage $need) -Encoding UTF8 | Where-Object { $_ })`,
      `    if (Start-Worker $need $true $false) { Confirm-Landed $needed } else { $script:failed += $needed }`,
      `    if ($script:failed.Count -gt 0) { Write-Log ('coordinator: ' + $script:failed.Count + ' file(s) still not updated - ' + ($script:failed -join ', ')) }`,
      `  }`,
      `}`,
      // Relaunch from HERE, the unelevated coordinator — never from an
      // elevated worker, or the app would come back running as administrator.
      // WINDOWLESS: wscript.exe (invoked by name — never by file association)
      // runs the no-window .vbs shim, which starts node.exe hidden. The shim
      // ships in every release (build-desktop.mjs), so it exists right after
      // the copy. The chain tries the current name, then the legacy one
      // (builds ≤1.2.1 shipped only that), then the .cmd as belt-and-braces.
      `$vbs = Join-Path $dst 'ResumeStudio-Windows.vbs'`,
      `if (-not (Test-Path -LiteralPath $vbs)) { $vbs = Join-Path $dst 'Resume Studio (no window).vbs' }`,
      `Write-Log ('coordinator: relaunching through ' + $(if (Test-Path -LiteralPath $vbs) { $vbs } else { 'Resume Studio.cmd' }))`,
      `if (Test-Path -LiteralPath $vbs) {`,
      `  Start-Process -FilePath 'wscript.exe' -ArgumentList ('"' + $vbs + '"') -WorkingDirectory $dst`,
      `} else {`,
      `  Start-Process -FilePath $env:ComSpec -ArgumentList '/c', ('"' + (Join-Path $dst 'Resume Studio.cmd') + '"') -WorkingDirectory $dst`,
      `}`,
      `Remove-Item -LiteralPath $stage -Recurse -Force -ErrorAction SilentlyContinue`,
      '',
    ].join('\r\n')
    // The coordinator is started THROUGH wscript.exe, never as powershell.exe
    // spawned straight from node. The app spawns its updater detached, which on
    // Windows means a process with no console at all, and Windows PowerShell
    // started that way exits at once, code 0, without running a line: from
    // 1.2.14 to 1.3.0 the app shut down for an update that never began, and
    // nothing relaunched it. wscript is a GUI program, so being detached costs it
    // nothing, and `Run …, 0` gives PowerShell a console of its own, hidden.
    // (1.2.13 got its console from `cmd /c start`, with a window.) The app also
    // waits for the started marker before shutting down — see waitForMarker.
    const launcherPath = path.join(scriptDir, 'apply-update.vbs')
    const vbsQuoted = (p: string) => p.replace(/"/g, '""')
    const launcher = BOM + `CreateObject("WScript.Shell").Run "powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File ""${vbsQuoted(scriptPath)}""", 0, False\r\n`
    return {
      path: scriptPath,
      contents,
      extra: [{ path: launcherPath, contents: launcher, encoding: 'utf16le' }, { path: workerPath, contents: worker }],
      // wscript.exe and powershell.exe are invoked by name, so there is no
      // file-association detour.
      spawn: { cmd: 'wscript.exe', args: [launcherPath] },
    }
  }

  // macOS / Linux
  const scriptPath = path.join(scriptDir, 'apply-update.sh')
  const launcherName = platform === 'darwin' ? 'Resume Studio.command' : 'resume-studio.sh'
  const launcher = path.join(installDir, launcherName)
  const nodeBin = path.join(installDir, nodeBinaryName(platform))
  const sh = (p: string) => `'${p.replace(/'/g, `'\\''`)}'` // single-quote-safe
  const contents = [
    '#!/bin/sh',
    // First: the app waits for this before it shuts down (waitForMarker).
    `: > ${sh(`${stagingVersionDir}/${STARTED_MARKER}`)}`,
    // Bounded, identity-checked wait. A bare `kill -0` loop had two failure
    // modes: a freed PID reused by a long-lived process made it wait forever,
    // and there was no cap at all. Stop when the PID is gone, no longer names a
    // node process, or 60s pass.
    'n=0',
    `while [ "$n" -lt 60 ] && ps -p ${pid} -o comm= 2>/dev/null | grep -q node; do`,
    '  sleep 1',
    '  n=$((n+1))',
    'done',
    // Overlay the staged build onto the install dir (data lives elsewhere).
    `cp -R ${sh(stagedDir)}/. ${sh(installDir)}/`,
    `chmod +x ${sh(nodeBin)} 2>/dev/null || true`,
    `chmod +x ${sh(launcher)} 2>/dev/null || true`,
    `nohup ${sh(launcher)} >/dev/null 2>&1 &`,
    `rm -rf ${sh(stagingVersionDir)}`,
    '',
  ].join('\n')
  return {
    path: scriptPath,
    contents,
    spawn: { cmd: 'sh', args: [scriptPath] },
  }
}

