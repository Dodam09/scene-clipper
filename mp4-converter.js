let ffmpegInstance = null;
let ffmpegLoadPromise = null;
let lastFfmpegLogs = [];

function isMp4RecordingSupported() {
  const mp4Types = [
    'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
    'video/mp4;codecs=h264,aac',
    'video/mp4;codecs=avc1,mp4a',
    'video/mp4'
  ];
  return mp4Types.find((type) => MediaRecorder.isTypeSupported(type)) || null;
}

function buildCropFilter(cropBounds) {
  if (!cropBounds?.w || !cropBounds?.h) {
    return null;
  }

  const w = cropBounds.w - (cropBounds.w % 2);
  const h = cropBounds.h - (cropBounds.h % 2);
  const x = cropBounds.x || 0;
  const y = cropBounds.y || 0;

  return `crop=${w}:${h}:${x}:${y}`;
}

function insertVideoFilter(args, vfFilter) {
  if (!vfFilter) {
    return args;
  }

  const inputIndex = args.indexOf('-i');
  const insertAt = inputIndex >= 0 ? inputIndex + 2 : args.length;

  return [
    ...args.slice(0, insertAt),
    '-vf', vfFilter,
    ...args.slice(insertAt)
  ];
}

function buildEncodeArgs(inputName, outputName, withAudio) {
  const args = [
    '-y',
    '-fflags', '+genpts',
    '-i', inputName,
    '-c:v', 'libx264',
    '-profile:v', 'main',
    '-level', '4.0',
    '-pix_fmt', 'yuv420p',
    '-preset', 'fast',
    '-crf', '23',
    '-vsync', 'cfr',
    '-r', '30',
    '-g', '30',
    '-keyint_min', '30',
    '-sc_threshold', '0',
    '-avoid_negative_ts', 'make_zero'
  ];

  if (withAudio) {
    args.push('-c:a', 'aac', '-b:a', '128k', '-ar', '44100', '-ac', '2');
  } else {
    args.push('-an');
  }

  args.push(outputName);
  return args;
}

async function getFFmpeg() {
  if (ffmpegInstance?.loaded) {
    return ffmpegInstance;
  }

  if (!ffmpegLoadPromise) {
    ffmpegLoadPromise = (async () => {
      const { FFmpeg } = FFmpegWASM;
      const { toBlobURL } = FFmpegUtil;
      const ffmpeg = new FFmpeg();
      const baseURL = chrome.runtime.getURL('lib/ffmpeg');

      ffmpeg.on('log', ({ message }) => {
        lastFfmpegLogs.push(message);
        if (lastFfmpegLogs.length > 40) {
          lastFfmpegLogs.shift();
        }
      });

      await ffmpeg.load({
        coreURL: await toBlobURL(`${baseURL}/ffmpeg-core.js`, 'text/javascript'),
        wasmURL: await toBlobURL(`${baseURL}/ffmpeg-core.wasm`, 'application/wasm')
      });

      ffmpegInstance = ffmpeg;
      return ffmpeg;
    })();
  }

  return ffmpegLoadPromise;
}

function preloadFFmpeg() {
  getFFmpeg().catch(() => {});
}

async function detectLetterboxCrop(ffmpeg, inputName) {
  lastFfmpegLogs = [];

  try {
    await ffmpeg.exec([
      '-i', inputName,
      '-vf', 'cropdetect=limit=24:round=2:reset=0',
      '-frames:v', '40',
      '-f', 'null',
      '-'
    ]);
  } catch {
    return null;
  }

  const matches = lastFfmpegLogs.join('\n').match(/crop=\s*(\d+):(\d+):(\d+):(\d+)/g);
  if (!matches?.length) {
    return null;
  }

  const last = matches[matches.length - 1].match(/crop=\s*(\d+):(\d+):(\d+):(\d+)/);
  if (!last) {
    return null;
  }

  return {
    w: Number(last[1]),
    h: Number(last[2]),
    x: Number(last[3]),
    y: Number(last[4])
  };
}

async function remuxForSeekable(ffmpeg, inputName, outputName) {
  await ffmpeg.deleteFile(outputName).catch(() => {});

  const exitCode = await ffmpeg.exec([
    '-y', '-i', inputName,
    '-c', 'copy',
    '-movflags', '+faststart',
    outputName
  ]);

  if (typeof exitCode === 'number' && exitCode !== 0) {
    throw new Error('MP4 탐색 인덱스 생성에 실패했습니다.');
  }

  const output = await ffmpeg.readFile(outputName);
  if (!output || output.byteLength < 1024) {
    throw new Error('MP4 remux 결과가 비어 있습니다.');
  }

  return output;
}

async function runFfmpegConvert(ffmpeg, inputName, tempOutputName, cropBounds) {
  lastFfmpegLogs = [];

  const elementCrop = buildCropFilter(cropBounds);
  let vfFilter = elementCrop;

  if (!elementCrop) {
    const letterboxCrop = await detectLetterboxCrop(ffmpeg, inputName);
    if (letterboxCrop) {
      vfFilter = `crop=${letterboxCrop.w}:${letterboxCrop.h}:${letterboxCrop.x}:${letterboxCrop.y}`;
    }
  }

  const baseSets = [
    buildEncodeArgs(inputName, tempOutputName, true),
    buildEncodeArgs(inputName, tempOutputName, false)
  ];

  const commandSets = baseSets.map((args) => insertVideoFilter(args, vfFilter));

  let lastError = null;

  for (const args of commandSets) {
    try {
      await ffmpeg.deleteFile(tempOutputName).catch(() => {});
      const exitCode = await ffmpeg.exec(args);

      if (typeof exitCode === 'number' && exitCode !== 0) {
        lastError = new Error(`FFmpeg 종료 코드: ${exitCode}`);
        continue;
      }

      const output = await ffmpeg.readFile(tempOutputName);
      if (output && output.byteLength >= 1024) {
        return output;
      }

      lastError = new Error('변환 결과 파일이 비어 있습니다.');
    } catch (error) {
      lastError = error;
    }
  }

  const logHint = lastFfmpegLogs.slice(-3).join(' | ');
  throw new Error(
    `MP4 변환에 실패했습니다.${logHint ? ` (${logHint})` : ''}${lastError ? ` ${lastError.message}` : ''}`
  );
}

async function finalizeMp4(ffmpeg, blob, cropBounds = null) {
  const inputName = 'clip-input.bin';
  const tempName = 'clip-temp.mp4';
  const outputName = 'clip-output.mp4';

  await ffmpeg.writeFile(inputName, new Uint8Array(await blob.arrayBuffer()));

  try {
    await runFfmpegConvert(ffmpeg, inputName, tempName, cropBounds);
    const output = await remuxForSeekable(ffmpeg, tempName, outputName);
    return new Blob([output], { type: 'video/mp4' });
  } finally {
    await ffmpeg.deleteFile(inputName).catch(() => {});
    await ffmpeg.deleteFile(tempName).catch(() => {});
    await ffmpeg.deleteFile(outputName).catch(() => {});
  }
}

async function convertWebmToMp4(webmBlob, cropBounds = null) {
  if (webmBlob.size < 1024) {
    throw new Error('입력 WebM 데이터가 너무 작습니다.');
  }

  const ffmpeg = await getFFmpeg();
  return finalizeMp4(ffmpeg, webmBlob, cropBounds);
}

async function remuxExistingMp4(mp4Blob) {
  const ffmpeg = await getFFmpeg();
  const inputName = 'clip-input.mp4';
  const outputName = 'clip-output.mp4';

  await ffmpeg.writeFile(inputName, new Uint8Array(await mp4Blob.arrayBuffer()));

  try {
    const output = await remuxForSeekable(ffmpeg, inputName, outputName);
    return new Blob([output], { type: 'video/mp4' });
  } finally {
    await ffmpeg.deleteFile(inputName).catch(() => {});
    await ffmpeg.deleteFile(outputName).catch(() => {});
  }
}

async function ensureMp4Blob(blob, mimeType, cropBounds = null) {
  const isAlreadyMp4 = mimeType.includes('mp4') || blob.type.includes('mp4');
  if (isAlreadyMp4) {
    return remuxExistingMp4(blob);
  }

  return convertWebmToMp4(blob, cropBounds);
}

preloadFFmpeg();
