import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as tar from 'tar';

const COMPUTER_DRIVER_RUNTIME_VERSION = '0.36.0';
const MAX_ARCHIVE_BYTES = 50 * 1024 * 1024;
const MAX_BINARY_BYTES = 80 * 1024 * 1024;
const MAX_EXTRACTED_BYTES = 160 * 1024 * 1024;
const DOWNLOAD_TIMEOUT_MS = 120_000;

interface ComputerDriverArtifact {
  archiveName: string;
  archiveSha256: string;
  sha256: string;
  size: number;
}

const COMPUTER_DRIVER_ARTIFACTS: Record<string, ComputerDriverArtifact> = {
  'linux-x64': {
    archiveName: 'cua-driver-rs-0.36.0-linux-x86_64-binary.tar.gz',
    archiveSha256: '05dae2160c86bdf4855c279d30898213d7a150edb1992b7470afdd69f0df4064',
    sha256: 'd09deb163d5c505493c865c0882ccf261d460c515afe9df1ad1e5d4173f2a4f9',
    size: 59615888,
  },
  'linux-arm64': {
    archiveName: 'cua-driver-rs-0.36.0-linux-arm64-binary.tar.gz',
    archiveSha256: 'f64a33889605944a4e5af0e6036496137a25d6375f041d7c56e65c3be456aab2',
    sha256: 'ae3fe9bac780abf09a7728c7d9e53ad84c10353309cc160f178538a6fe9e2b6f',
    size: 55699464,
  },
};

interface ComputerDriverRuntime {
  directory: string;
  executable: string;
  architecture: 'amd64' | 'arm64';
  platformKey: string;
  version: string;
  sha256: string;
  archiveSha256: string;
}

interface ComputerDriverRuntimeDependencies {
  artifacts?: Record<string, ComputerDriverArtifact>;
  fetch?: typeof globalThis.fetch;
  downloadTimeoutMs?: number;
}

const preparations = new Map<string, Promise<ComputerDriverRuntime>>();

function computerDriverPlatform(architecture: string): { platformKey: string; architecture: 'amd64' | 'arm64' } {
  if (['amd64', 'x86_64', 'x64'].includes(architecture)) return { platformKey: 'linux-x64', architecture: 'amd64' };
  if (['arm64', 'aarch64'].includes(architecture)) return { platformKey: 'linux-arm64', architecture: 'arm64' };
  throw new Error(`Farming Computer does not provide a Driver for Docker architecture ${architecture}`);
}

function runtimeLocation(root: string, architecture: string, dependencies: ComputerDriverRuntimeDependencies) {
  if (!root || !path.isAbsolute(root)) throw new Error('Computer Driver runtime root must be an absolute authorized directory');
  const platform = computerDriverPlatform(architecture);
  const artifact = (dependencies.artifacts || COMPUTER_DRIVER_ARTIFACTS)[platform.platformKey];
  if (!artifact || !/^[a-f0-9]{64}$/.test(artifact.sha256) || !/^[a-f0-9]{64}$/.test(artifact.archiveSha256)
    || !Number.isSafeInteger(artifact.size) || artifact.size <= 0 || artifact.size > MAX_BINARY_BYTES
    || !/^[a-zA-Z0-9._-]+\.tar\.gz$/.test(artifact.archiveName)) throw new Error('Computer Driver artifact pin is invalid');
  const directory = path.join(root, COMPUTER_DRIVER_RUNTIME_VERSION, platform.platformKey);
  return { artifact, runtime: { directory, executable: path.join(directory, 'cua-driver'), ...platform,
    version: COMPUTER_DRIVER_RUNTIME_VERSION, sha256: artifact.sha256, archiveSha256: artifact.archiveSha256 } };
}

async function fileSha256(filename: string): Promise<string> {
  const hash = crypto.createHash('sha256');
  for await (const chunk of fs.createReadStream(filename)) hash.update(chunk);
  return hash.digest('hex');
}

async function regularFile(filename: string, maxBytes: number) {
  const stat = await fs.promises.lstat(filename);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size <= 0 || stat.size > maxBytes) {
    throw new Error('Computer Driver runtime contains an invalid regular file');
  }
  return stat;
}

async function verifyComputerDriverRuntime(
  root: string,
  architecture: string,
  dependencies: ComputerDriverRuntimeDependencies = {},
): Promise<ComputerDriverRuntime | null> {
  const { artifact, runtime } = runtimeLocation(root, architecture, dependencies);
  let directoryStat: fs.Stats;
  try { directoryStat = await fs.promises.lstat(runtime.directory); }
  catch (error: unknown) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') return null;
    throw error;
  }
  const rootReal = await fs.promises.realpath(root);
  const directoryReal = await fs.promises.realpath(runtime.directory);
  if (!directoryStat.isDirectory() || directoryStat.isSymbolicLink() || !directoryReal.startsWith(rootReal + path.sep)) {
    throw new Error('Computer Driver runtime escaped its authorized root');
  }
  const metadataFile = path.join(runtime.directory, 'identity.json');
  await regularFile(metadataFile, 4096);
  const metadata: unknown = JSON.parse(await fs.promises.readFile(metadataFile, 'utf8'));
  if (!metadata || typeof metadata !== 'object'
    || !('version' in metadata) || metadata.version !== runtime.version
    || !('platformKey' in metadata) || metadata.platformKey !== runtime.platformKey
    || !('archiveSha256' in metadata) || metadata.archiveSha256 !== artifact.archiveSha256
    || !('sha256' in metadata) || metadata.sha256 !== artifact.sha256
    || !('size' in metadata) || metadata.size !== artifact.size) {
    throw new Error('Computer Driver runtime identity does not match its pinned artifact');
  }
  const binaryStat = await regularFile(runtime.executable, MAX_BINARY_BYTES);
  if (binaryStat.size !== artifact.size || (binaryStat.mode & 0o111) === 0
    || await fileSha256(runtime.executable) !== artifact.sha256) {
    throw new Error('Computer Driver runtime bytes do not match the pinned artifact; prepare a clean runtime directory');
  }
  return runtime;
}

async function extractComputerDriverArchive(archive: string, directory: string, artifact: ComputerDriverArtifact): Promise<void> {
  await regularFile(archive, MAX_ARCHIVE_BYTES);
  if (await fileSha256(archive) !== artifact.archiveSha256) throw new Error('Computer Driver archive checksum mismatch');
  let targetCount = 0;
  let expandedBytes = 0;
  let invalid = false;
  await tar.t({ file: archive, strict: true, maxMetaEntrySize: 1024 * 1024, maxDecompressionRatio: 10,
    onEntry: entry => {
      const parts = entry.path.replace(/\/$/, '').split('/');
      expandedBytes += entry.size;
      if (entry.path.startsWith('/') || entry.path.includes('\\') || parts.some(part => !part || part === '.' || part === '..')
        || !['File', 'Directory'].includes(entry.type) || !Number.isSafeInteger(entry.size) || entry.size < 0
        || expandedBytes > MAX_EXTRACTED_BYTES) invalid = true;
      if (entry.path === 'cua-driver') {
        targetCount++;
        if (entry.type !== 'File' || entry.size !== artifact.size) invalid = true;
      }
    },
  });
  if (invalid || targetCount !== 1) throw new Error('Computer Driver archive must contain one safe regular root executable');
  await tar.x({ cwd: directory, file: archive, strict: true, preserveOwner: false,
    filter: name => name === 'cua-driver', maxDecompressionRatio: 10 });
  const executable = path.join(directory, 'cua-driver');
  const stat = await regularFile(executable, MAX_BINARY_BYTES);
  if (stat.size !== artifact.size || await fileSha256(executable) !== artifact.sha256) throw new Error('Computer Driver executable checksum mismatch');
  if (process.platform !== 'win32') await fs.promises.chmod(executable, 0o555);
}

async function downloadComputerDriverArchive(
  filename: string,
  artifact: ComputerDriverArtifact,
  fetcher: typeof globalThis.fetch,
  timeoutMs: number,
): Promise<void> {
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0 || timeoutMs > DOWNLOAD_TIMEOUT_MS) throw new Error('Computer Driver download deadline is invalid');
  const controller = new AbortController();
  const signal = controller.signal;
  const deadline = setTimeout(() => controller.abort(new DOMException('Computer Driver download timed out', 'TimeoutError')), timeoutMs);
  async function bounded<Value>(operation: Promise<Value>): Promise<Value> {
    signal.throwIfAborted();
    let abort: () => void = () => undefined;
    const expired = new Promise<never>((_resolve, reject) => {
      abort = () => reject(signal.reason);
      signal.addEventListener('abort', abort, { once: true });
    });
    try { return await Promise.race([operation, expired]); }
    finally { signal.removeEventListener('abort', abort); }
  }
  try {
    const url = `https://github.com/trycua/cua/releases/download/cua-driver-rs-v${COMPUTER_DRIVER_RUNTIME_VERSION}/${artifact.archiveName}`;
    const response = await bounded(fetcher(url, { signal }));
    if (!response.ok || !response.body) {
      void response.body?.cancel().catch(() => undefined);
      throw new Error(`Computer Driver download failed with HTTP ${response.status}`);
    }
    const length = response.headers.get('content-length');
    if (length !== null && (!/^\d+$/.test(length) || Number(length) > MAX_ARCHIVE_BYTES)) {
      void response.body.cancel().catch(() => undefined);
      throw new Error('Computer Driver archive download exceeds its size limit');
    }
    const file = await fs.promises.open(filename, 'wx', 0o600);
    const reader = response.body.getReader();
    let size = 0;
    try {
      for (;;) {
        const chunk = await bounded(reader.read());
        if (chunk.done) break;
        signal.throwIfAborted();
        size += chunk.value.byteLength;
        if (size > MAX_ARCHIVE_BYTES) throw new Error('Computer Driver archive download exceeds its size limit');
        let offset = 0;
        while (offset < chunk.value.byteLength) {
          const written = await file.write(chunk.value, offset, chunk.value.byteLength - offset);
          if (!written.bytesWritten) throw new Error('Computer Driver archive file write did not progress');
          offset += written.bytesWritten;
        }
      }
      if (!size) throw new Error('Computer Driver archive download is empty');
      await file.sync();
    } finally {
      void reader.cancel().catch(() => undefined);
      await file.close();
    }
  } finally {
    clearTimeout(deadline);
  }
}

async function installComputerDriverRuntime(
  root: string,
  architecture: string,
  dependencies: ComputerDriverRuntimeDependencies,
): Promise<ComputerDriverRuntime> {
  const { artifact, runtime } = runtimeLocation(root, architecture, dependencies);
  const installed = await verifyComputerDriverRuntime(root, architecture, dependencies);
  if (installed) return installed;
  await fs.promises.mkdir(path.dirname(runtime.directory), { recursive: true, mode: 0o755 });
  const rootReal = await fs.promises.realpath(root);
  const parentReal = await fs.promises.realpath(path.dirname(runtime.directory));
  if (!parentReal.startsWith(rootReal + path.sep)) throw new Error('Computer Driver staging escaped its authorized root');
  const stage = await fs.promises.mkdtemp(path.join(path.dirname(runtime.directory), '.computer-driver-stage-'));
  try {
    const archive = path.join(stage, 'archive.tar.gz');
    await downloadComputerDriverArchive(archive, artifact, dependencies.fetch || globalThis.fetch,
      dependencies.downloadTimeoutMs ?? DOWNLOAD_TIMEOUT_MS);
    await extractComputerDriverArchive(archive, stage, artifact);
    await fs.promises.unlink(archive);
    await fs.promises.writeFile(path.join(stage, 'identity.json'), JSON.stringify({ version: runtime.version,
      platformKey: runtime.platformKey, archiveSha256: artifact.archiveSha256, sha256: artifact.sha256, size: artifact.size }) + '\n',
    { flag: 'wx', mode: 0o444 });
    if (process.platform !== 'win32') await fs.promises.chmod(stage, 0o755);
    try { await fs.promises.rename(stage, runtime.directory); }
    catch (error: unknown) {
      if (!error || typeof error !== 'object' || !('code' in error) || !['EEXIST', 'ENOTEMPTY'].includes(String(error.code))) throw error;
    }
    const verified = await verifyComputerDriverRuntime(root, architecture, dependencies);
    if (!verified) throw new Error('Computer Driver runtime disappeared during installation');
    return verified;
  } finally {
    await fs.promises.rm(stage, { recursive: true, force: true });
  }
}

function prepareComputerDriverRuntime(
  root: string,
  architecture: string,
  dependencies: ComputerDriverRuntimeDependencies = {},
): Promise<ComputerDriverRuntime> {
  const { runtime } = runtimeLocation(root, architecture, dependencies);
  const key = `${path.resolve(runtime.directory)}:${runtime.archiveSha256}:${runtime.sha256}`;
  const existing = preparations.get(key);
  if (existing) return existing;
  const preparation = installComputerDriverRuntime(root, architecture, dependencies);
  preparations.set(key, preparation);
  void preparation.finally(() => { if (preparations.get(key) === preparation) preparations.delete(key); }).catch(() => undefined);
  return preparation;
}

export {
  COMPUTER_DRIVER_ARTIFACTS,
  COMPUTER_DRIVER_RUNTIME_VERSION,
  computerDriverPlatform,
  extractComputerDriverArchive,
  prepareComputerDriverRuntime,
  verifyComputerDriverRuntime,
};
export type { ComputerDriverArtifact, ComputerDriverRuntime, ComputerDriverRuntimeDependencies };
