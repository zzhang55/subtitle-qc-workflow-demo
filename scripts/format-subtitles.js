#!/usr/bin/env node

const fs = require('fs');
const path = require('path');

function usage() {
  console.error([
    'Usage:',
    '  node scripts/format-subtitles.js <corrected_transcript.md> [output_file] [--mode vertical|landscape] [--max-chars N]',
    '',
    'Defaults:',
    '  vertical: 9 Chinese characters per line',
    '  landscape: 19 Chinese characters per line',
    '  output: <video_name>_subtitles_final.md',
  ].join('\n'));
  process.exit(1);
}

function parseArgs(argv) {
  const positional = [];
  let mode = 'vertical';
  let maxChars = null;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--mode') {
      mode = argv[++i];
    } else if (arg === '--vertical') {
      mode = 'vertical';
    } else if (arg === '--landscape' || arg === '--horizontal') {
      mode = 'landscape';
    } else if (arg === '--max-chars') {
      maxChars = Number(argv[++i]);
    } else if (arg.startsWith('--')) {
      throw new Error(`Unknown option: ${arg}`);
    } else {
      positional.push(arg);
    }
  }

  if (!['vertical', 'landscape'].includes(mode)) {
    throw new Error('--mode must be vertical or landscape');
  }

  const limit = maxChars || (mode === 'landscape' ? 19 : 9);
  if (!Number.isInteger(limit) || limit < 2) {
    throw new Error('--max-chars must be an integer greater than 1');
  }

  return {
    input: positional[0],
    output: positional[1],
    mode,
    maxChars: limit,
  };
}

const digits = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九'];
const smallUnits = ['', '十', '百', '千'];
const bigUnits = ['', '万', '亿', '兆'];

function convertFourDigits(num) {
  const chars = String(num).padStart(4, '0').split('').map(Number);
  let out = '';
  let pendingZero = false;

  for (let i = 0; i < chars.length; i++) {
    const digit = chars[i];
    const unit = smallUnits[chars.length - 1 - i];
    if (digit === 0) {
      pendingZero = out.length > 0;
      continue;
    }
    if (pendingZero) {
      out += '零';
      pendingZero = false;
    }
    out += digits[digit] + unit;
  }

  return out.replace(/^一十/, '十');
}

function toChineseNumber(raw) {
  if (!/^\d+$/.test(raw)) return raw;
  const normalized = raw.replace(/^0+(?=\d)/, '');
  if (normalized === '0') return '零';

  const groups = [];
  for (let end = normalized.length; end > 0; end -= 4) {
    const start = Math.max(0, end - 4);
    groups.unshift(Number(normalized.slice(start, end)));
  }

  let out = '';
  for (let i = 0; i < groups.length; i++) {
    const group = groups[i];
    const unit = bigUnits[groups.length - 1 - i] || '';
    if (group === 0) {
      if (out && !out.endsWith('零')) out += '零';
      continue;
    }
    if (out && group < 1000 && !out.endsWith('零')) out += '零';
    out += convertFourDigits(group) + unit;
  }

  return out.replace(/零+$/g, '').replace(/零+/g, '零');
}

function normalizeNumbers(text) {
  return text.replace(/\d+/g, toChineseNumber);
}

function stripPunctuation(text) {
  return text
    .replace(/[，。！？、；："'“”‘’（）《》【】—…,.?!;:()[\]{}<>]/g, '')
    .replace(/\s+/g, '');
}

function visibleLength(text) {
  return Array.from(text).length;
}

function splitByPunctuation(text) {
  return normalizeNumbers(text)
    .split(/[，。！？、；："'“”‘’（）《》【】—…,.?!;:()[\]{}<>\r\n]+/)
    .map(stripPunctuation)
    .filter(Boolean);
}

const noBreakWords = [
  '林顾问', '小月', '顾清', '阿宁', '殿下', '助理',
  '实习生', '合同案', '会议室', '简历', '项目组', '一路顺利',
];

const preferBreakAfter = [
  '林顾问', '您好', '没事', '请坐', '恭喜', '不用',
  '真的吗', '小月', '顾清', '阿宁', '大家在外面',
  '您处理的那个', '十亿元合同案',
];

const preferBreakBefore = [
  '这是', '最后', '请问', '来面试', '但我们', '您处理',
  '老师', '我们导师', '在课上', '好像', '明天', '这次',
  '你也', '你们',
];

function hasBadBreak(left, right) {
  return noBreakWords.some((word) => {
    for (let i = 1; i < word.length; i++) {
      if (left.endsWith(word.slice(0, i)) && right.startsWith(word.slice(i))) {
        return true;
      }
    }
    return false;
  });
}

function boundaryScore(left, right, index, maxLen) {
  if (index <= 0 || index > maxLen || !right) return -Infinity;
  if (hasBadBreak(left, right)) return -Infinity;

  let score = index * 2;
  if (index >= Math.floor(maxLen * 0.45)) score += 8;
  if (index >= Math.floor(maxLen * 0.7)) score += 5;

  if (preferBreakAfter.some((word) => left.endsWith(word))) score += 30;
  if (preferBreakBefore.some((word) => right.startsWith(word))) score += 24;
  if (/[吗呢吧啊了的]$/.test(left)) score += 12;
  if (/^(我|你|您|他|她|我们|你们|她们|他们)/.test(right)) score += 10;

  return score;
}

function splitSegment(segment, maxLen) {
  if (visibleLength(segment) <= maxLen) return [segment];

  const chars = Array.from(segment);
  const limit = Math.min(maxLen, chars.length - 1);
  let best = -1;
  let bestScore = -Infinity;

  for (let i = 1; i <= limit; i++) {
    const left = chars.slice(0, i).join('');
    const right = chars.slice(i).join('');
    const score = boundaryScore(left, right, i, maxLen);
    if (score > bestScore) {
      best = i;
      bestScore = score;
    }
  }

  if (best < 1) {
    for (let i = limit; i >= 1; i--) {
      const left = chars.slice(0, i).join('');
      const right = chars.slice(i).join('');
      if (!hasBadBreak(left, right)) {
        best = i;
        break;
      }
    }
  }

  if (best < 1) best = limit;
  const left = chars.slice(0, best).join('');
  const right = chars.slice(best).join('');
  return [left, ...splitSegment(right, maxLen)];
}

function splitLine(text, maxLen) {
  const lines = [];
  for (const segment of splitByPunctuation(text)) {
    lines.push(...splitSegment(segment, maxLen));
  }
  return lines;
}

function normalizeBlock(line) {
  return line
    .replace(/^\s*【?\s*字幕\s*[:：]\s*/, '')
    .replace(/】\s*$/, '')
    .trim();
}

function defaultOutputPath(inputPath) {
  const parsed = path.parse(inputPath);
  const stem = parsed.name.replace(/_corrected_transcript$/, '');
  return path.join(parsed.dir, `${stem}_subtitles_final.md`);
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.input) usage();

  const inputPath = path.resolve(args.input);
  if (!fs.existsSync(inputPath)) {
    throw new Error(`File not found: ${inputPath}`);
  }

  const outputPath = path.resolve(args.output || defaultOutputPath(inputPath));
  const text = fs.readFileSync(inputPath, 'utf8');
  const blocks = text
    .split(/\r?\n+/)
    .map((line) => normalizeBlock(line))
    .filter((line) => !/^#{1,6}\s*/.test(line))
    .filter(Boolean);

  const out = [];
  for (const block of blocks) {
    const lines = splitLine(block, args.maxChars);
    if (lines.length) out.push(lines.join('\n'));
  }

  fs.writeFileSync(outputPath, `${out.join('\n\n')}\n`, 'utf8');
  console.log(`Wrote final ${args.mode} subtitles (${args.maxChars} chars max): ${outputPath}`);
}

try {
  main();
} catch (error) {
  console.error(`Error: ${error.message}`);
  process.exit(1);
}
