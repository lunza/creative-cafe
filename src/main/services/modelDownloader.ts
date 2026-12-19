import * as fs from 'fs';
import * as path from 'path';
import * as https from 'https';
import * as http from 'http';
import { spawn } from 'child_process';
import { getProjectRoot } from '../utils/appPath';

const HF_MIRROR = 'https://hf-mirror.com';
const HF_OFFICIAL = 'https://huggingface.co';

const MODEL_FILES = [
  'tokenizer.json',
  'tokenizer_config.json',
  'config.json',
  'special_tokens_map.json',
  'vocab.txt',
  'onnx/model_quantized.onnx',
  'onnx/model.onnx'
];

export async function downloadModelFromHF(
  modelName: string,
  localPath: string,
  onProgress?: (progress: number, status: string) => void
): Promise<{ success: boolean; error?: string }> {
  try {
    if (!fs.existsSync(localPath)) {
      fs.mkdirSync(localPath, { recursive: true });
    }

    onProgress?.(0, 'Trying ModelScope CLI...');

    const msResult = await downloadFromModelScopeCLI(modelName, localPath, onProgress);
    if (msResult.success) {
      onProgress?.(100, 'ModelScope download complete');
      return { success: true };
    }
    console.log(`[ModelDownloader] ModelScope CLI failed: ${msResult.error}, falling back to HuggingFace sources`);
    onProgress?.(0, 'Falling back to HuggingFace sources...');

    let downloadedFiles = 0;
    const totalFiles = MODEL_FILES.length;
    const sources = [
      { name: 'HF Mirror', buildUrl: (m: string, f: string) => `${HF_MIRROR}/${m}/resolve/main/${f}`, timeout: 15000 },
      { name: 'HuggingFace', buildUrl: (m: string, f: string) => `${HF_OFFICIAL}/${m}/resolve/main/${f}`, timeout: 15000 },
    ];

    for (const file of MODEL_FILES) {
      const localFilePath = path.join(localPath, file);
      const localFileDir = path.dirname(localFilePath);

      if (!fs.existsSync(localFileDir)) {
        fs.mkdirSync(localFileDir, { recursive: true });
      }

      if (fs.existsSync(localFilePath) && fs.statSync(localFilePath).size > 0) {
        downloadedFiles++;
        const progress = Math.round((downloadedFiles / totalFiles) * 100);
        onProgress?.(progress, `existing: ${file}`);
        continue;
      }

      let fileDownloaded = false;
      for (const source of sources) {
        const fileUrl = source.buildUrl(modelName, file);
        onProgress?.(Math.round((downloadedFiles / totalFiles) * 100), `downloading ${file} from ${source.name}...`);
        try {
          await downloadFile(fileUrl, localFilePath, source.timeout);
          downloadedFiles++;
          onProgress?.(Math.round((downloadedFiles / totalFiles) * 100), `done: ${file}`);
          fileDownloaded = true;
          break;
        } catch (error) {
          console.warn(`[ModelDownloader] ${source.name} failed for ${file}:`, error);
        }
      }

      if (!fileDownloaded) {
        onProgress?.(Math.round((downloadedFiles / totalFiles) * 100), `failed: ${file} (all sources)`);
      }
    }

    if (downloadedFiles >= 4) {
      onProgress?.(100, 'completed');
      return { success: true };
    } else {
      return { success: false, error: `Only ${downloadedFiles}/${totalFiles} files downloaded. Try setting HTTPS_PROXY.` };
    }
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Unknown error'
    };
  }
}

/**
 * 查找项目内置 .venv 的 Python 解释器（绿色版不依赖本机 Python 环境）。
 * 候选根目录顺序：项目根（开发）/ 打包 resources（portable 与安装版）/ exe 所在目录。
 */
function findVenvPython(): string | null {
  const roots: string[] = [];
  const addRoot = (dir: string | undefined | null) => {
    if (dir && !roots.includes(dir)) roots.push(dir);
  };
  try { addRoot(getProjectRoot()); } catch { /* ignore */ }
  try { addRoot(process.resourcesPath); } catch { /* ignore */ }
  addRoot(process.env.PORTABLE_EXECUTABLE_DIR);
  try { addRoot(path.dirname(process.execPath)); } catch { /* ignore */ }

  const relCandidates = process.platform === 'win32'
    ? [
        ['.venv', 'python.exe'],
        ['.venv', 'Scripts', 'python.exe'],
      ]
    : [
        ['.venv', 'bin', 'python3'],
        ['.venv', 'bin', 'python'],
        ['.venv', 'python3'],
      ];

  for (const root of roots) {
    for (const rel of relCandidates) {
      const exe = path.join(root, ...rel);
      if (fs.existsSync(exe)) {
        console.log(`[ModelDownloader] Found project-venv Python: ${exe}`);
        return exe;
      }
    }
  }

  console.log('[ModelDownloader] project .venv Python not found');
  return null;
}

async function downloadFromModelScopeCLI(
  modelName: string,
  localPath: string,
  onProgress?: (progress: number, status: string) => void
): Promise<{ success: boolean; error?: string }> {
  const pythonExe = findVenvPython();
  if (!pythonExe) {
    return { success: false, error: 'project .venv Python not found' };
  }

  console.log(`[ModelDownloader] Trying ModelScope via: ${pythonExe}`);
  onProgress?.(5, 'ModelScope: starting .venv Python...');

  return new Promise((resolve) => {
    const args = ['-m', 'modelscope.cli.cli', 'download', '--model', modelName, '--local_dir', localPath];
    const child = spawn(pythonExe, args, {
      shell: false,
      windowsHide: true,
      env: {
        ...process.env,
        PYTHONUTF8: '1',
        PYTHONIOENCODING: 'utf-8',
        PYTHONNOUSERSITE: '1',
      },
    });

    let stderr = '';
    let resolved = false;
    let lastProgressUpdate = 0;

    const timeout = setTimeout(() => {
      if (!resolved) {
        try { child.kill(); } catch {}
        resolved = true;
        resolve({ success: false, error: 'ModelScope CLI timeout (5 min)' });
      }
    }, 300000);

    child.stdout?.on('data', (data: Buffer) => {
      const text = data.toString().trim();
      if (text) {
        console.log(`[ModelDownloader] ModelScope stdout: ${text.slice(0, 200)}`);
        const now = Date.now();
        if (now - lastProgressUpdate > 500) {
          lastProgressUpdate = now;
          onProgress?.(50, `ModelScope: ${text.slice(0, 80)}`);
        }
      }
    });

    child.stderr?.on('data', (data: Buffer) => {
      const text = data.toString();
      stderr += text;
      const trimmed = text.trim();
      if (trimmed) {
        console.log(`[ModelDownloader] ModelScope stderr: ${trimmed.slice(0, 200)}`);
        const now = Date.now();
        if (now - lastProgressUpdate > 500) {
          lastProgressUpdate = now;
          const pctMatch = trimmed.match(/(\d+)%/);
          const pct = pctMatch ? Math.min(parseInt(pctMatch[1]), 95) : 50;
          onProgress?.(pct, `ModelScope: ${trimmed.slice(0, 80)}`);
        }
      }
    });

    child.on('close', (code: number | null) => {
      if (resolved) return;
      clearTimeout(timeout);
      resolved = true;
      if (code === 0) {
        resolve({ success: true });
      } else {
        resolve({ success: false, error: `exit code ${code}: ${stderr.slice(0, 300)}` });
      }
    });

    child.on('error', (err: Error) => {
      if (resolved) return;
      clearTimeout(timeout);
      resolved = true;
      resolve({ success: false, error: err.message });
    });
  });
}

function downloadFile(url: string, outputPath: string, timeout: number = 30000, maxRedirects: number = 5): Promise<void> {
  return new Promise((resolve, reject) => {
    const isHttps = url.startsWith('https');
    const client = isHttps ? https : http;

    const req = client.request(url, {
      method: 'GET',
      timeout: timeout,
      headers: {
        'Accept': 'application/json, application/octet-stream, */*',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
      }
    }, (response) => {
      const redirectCodes = [301, 302, 303, 307, 308];
      if (redirectCodes.includes(response.statusCode || 0)) {
        const redirectUrl = response.headers.location;
        if (redirectUrl && maxRedirects > 0) {
          response.resume();
          const finalUrl = redirectUrl.startsWith('http') ? redirectUrl : new URL(redirectUrl, url).href;
          downloadFile(finalUrl, outputPath, timeout, maxRedirects - 1)
            .then(resolve)
            .catch(reject);
          return;
        }
      }

      if (response.statusCode !== 200) {
        reject(new Error(`HTTP ${response.statusCode}`));
        return;
      }

      const contentType = response.headers['content-type'] || '';
      if (contentType.includes('text/html')) {
        reject(new Error(`Server returned HTML instead of file (got: ${contentType})`));
        response.resume();
        return;
      }

      const file = fs.createWriteStream(outputPath);
      let validated = false;

      response.on('data', (chunk: Buffer) => {
        if (!validated) {
          const head = chunk.toString('utf-8', 0, Math.min(chunk.length, 200));
          if (head.includes('<!DOCTYPE') || head.includes('<html')) {
            response.destroy();
            file.close();
            fs.unlink(outputPath, () => {});
            reject(new Error('Server returned HTML error page'));
            return;
          }
          validated = true;
        }
        file.write(chunk);
      });

      response.on('end', () => {
        file.end();
      });

      file.on('finish', () => {
        file.close();
        resolve();
      });
    });

    req.on('error', (err) => {
      fs.unlink(outputPath, () => {});
      reject(err);
    });

    req.setTimeout(timeout, () => {
      req.destroy();
      fs.unlink(outputPath, () => {});
      reject(new Error('timeout'));
    });

    req.end();
  });
}
