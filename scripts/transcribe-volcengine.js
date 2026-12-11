#!/usr/bin/env node

const fs = require('fs');
const path = require('path');
const https = require('https');
const { spawnSync } = require('child_process');
const crypto = require('crypto');

const skillDir = path.resolve(__dirname, '..');

function usage() {
  console.error('用法: node scripts/transcribe-volcengine.js <video_or_audio> [output_dir]');
  process.exit(1);
}

function loadEnvKey() {
  if (process.env.VOLCENGINE_API_KEY) return process.env.VOLCENGINE_API_KEY.trim();
  const envPath = process.env.VOLCENGINE_ENV_FILE || path.join(skillDir, '.env');
  if (!fs.existsSync(envPath)) return '';
  const text = fs.readFileSync(envPath, 'utf8').replace(/^\uFEFF/, '');
  const line = text.split(/\r?\n/).find((item) => item.startsWith('VOLCENGINE_API_KEY='));
  return line ? line.split('=').slice(1).join('=').trim() : '';
}

function run(command, args) {
  const result = spawnSync(command, args, { encoding: 'utf8' });
  if (result.status !== 0) {
    const detail = result.stderr || result.stdout || `${command} failed`;
    throw new Error(detail.trim());
  }
  return result.stdout;
}

function assertTools() {
  for (const command of ['ffprobe', 'ffmpeg']) {
    const result = spawnSync(command, ['-version'], { encoding: 'utf8' });
    if (result.status !== 0) throw new Error(`缺少依赖: ${command}`);
  }
}

function probeMedia(input) {
  const stdout = run('ffprobe', [
    '-v', 'error',
    '-show_entries', 'stream=codec_type',
    '-show_entries', 'format=duration',
    '-of', 'json',
    input,
  ]);
  const data = JSON.parse(stdout);
  const streams = data.streams || [];
  if (!streams.some((stream) => stream.codec_type === 'audio')) {
    throw new Error('素材没有音频流，无法转录');
  }
  return Number(data.format && data.format.duration) || 0;
}

function extractAudio(input, audioPath) {
  run('ffmpeg', [
    '-hide_banner',
    '-y',
    '-i', input,
    '-vn',
    '-ac', '1',
    '-ar', '16000',
    '-codec:a', 'libmp3lame',
    audioPath,
  ]);
}

function buildRequest(audioPath) {
  const audioData = fs.readFileSync(audioPath).toString('base64');
  return JSON.stringify({
    user: { uid: 'script_assisted_transcribe' },
    audio: { data: audioData, format: 'mp3' },
    request: {
      model_name: 'bigmodel',
      enable_itn: true,
      enable_punc: true,
      enable_ddc: false,
      show_utterances: true,
      enable_speaker_info: false,
    },
  });
}

function postJson(apiKey, body) {
  const options = {
    hostname: 'openspeech.bytedance.com',
    path: '/api/v3/auc/bigmodel/recognize/flash',
    method: 'POST',
    headers: {
      'X-Api-Key': apiKey,
      'X-Api-Resource-Id': 'volc.bigasr.auc_turbo',
      'X-Api-Request-Id': crypto.randomUUID(),
      'X-Api-Sequence': '-1',
      'Content-Type': 'application/json',
      'Content-Length': Buffer.byteLength(body),
    },
  };

  return new Promise((resolve, reject) => {
    const req = https.request(options, (res) => {
      let response = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => { response += chunk; });
      res.on('end', () => resolve({ statusCode: res.statusCode, headers: res.headers, body: response }));
    });
    req.on('error', reject);
    req.write(body);
    req.end();
  });
}

function extractLines(result) {
  const payload = typeof result === 'string' ? JSON.parse(result) : result;
  const root = payload.result || payload;
  const utterances = root.utterances || [];
  const lines = utterances
    .map((item) => (item.text || '').trim())
    .filter(Boolean);

  if (lines.length) return lines;
  if (root.text && root.text.trim()) return [root.text.trim()];
  throw new Error('API 返回中没有找到可用转录文本');
}

async function main() {
  const input = process.argv[2];
  if (!input) usage();
  const inputPath = path.resolve(input);
  if (!fs.existsSync(inputPath)) throw new Error(`找不到文件: ${inputPath}`);

  const outputDir = path.resolve(process.argv[3] || path.dirname(inputPath));
  fs.mkdirSync(outputDir, { recursive: true });

  const apiKey = loadEnvKey();
  if (!apiKey) throw new Error(`没找到 VOLCENGINE_API_KEY，请写入 ${path.join(skillDir, '.env')}`);

  assertTools();
  const duration = probeMedia(inputPath);
  const base = path.basename(inputPath, path.extname(inputPath));
  const audioPath = path.join(outputDir, `${base}_transcribe_tmp.mp3`);
  const rawPath = path.join(outputDir, `${base}_raw_transcript.md`);

  console.log(`素材: ${inputPath}`);
  console.log(`时长: ${duration ? duration.toFixed(2) : '?'} 秒`);
  console.log('提取音频...');
  extractAudio(inputPath, audioPath);

  try {
    console.log('调用火山引擎极速版 ASR...');
    const body = buildRequest(audioPath);
    const response = await postJson(apiKey, body);
    const status = response.headers['x-api-status-code'];
    if (status !== '20000000') {
      const message = response.headers['x-api-message'] || response.body;
      throw new Error(`转录失败 HTTP=${response.statusCode} STATUS=${status || 'unknown'} MESSAGE=${message}`);
    }
    const lines = extractLines(response.body);
    fs.writeFileSync(rawPath, `${lines.join('\n')}\n`, 'utf8');
    console.log(`已输出原始转录稿: ${rawPath}`);
  } finally {
    fs.rmSync(audioPath, { force: true });
  }
}

main().catch((error) => {
  console.error(`错误: ${error.message}`);
  process.exit(1);
});
