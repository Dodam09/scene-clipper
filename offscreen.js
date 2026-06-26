let recorder = null;
let recordedChunks = [];
let captureStream = null;
let audioContext = null;
let currentSiteName = 'clip';
let currentCropBounds = null;

function formatFilename(siteName, ext = 'mp4') {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const timestamp = [
    now.getFullYear(),
    pad(now.getMonth() + 1),
    pad(now.getDate()),
    '_',
    pad(now.getHours()),
    pad(now.getMinutes()),
    pad(now.getSeconds())
  ].join('');
  return `scene-clip_${siteName}_${timestamp}.${ext}`;
}

function notifyBackground(message) {
  chrome.runtime.sendMessage({ target: 'background', ...message });
}

async function queueDownload(mp4Blob, siteName) {
  const filename = formatFilename(siteName, 'mp4');

  if (mp4Blob.size < 1024) {
    throw new Error(`MP4 파일이 비어 있습니다 (${mp4Blob.size}B). 3초 이상 녹화해 주세요.`);
  }

  const clipId = `clip-${Date.now()}`;
  await saveClipBlob(clipId, mp4Blob);

  notifyBackground({
    type: 'RECORDING_FINISHED',
    clipId,
    filename,
    fileSize: mp4Blob.size
  });
}

function getRecordMimeType() {
  const mp4Type = isMp4RecordingSupported();
  if (mp4Type) {
    return mp4Type;
  }

  const webmTypes = [
    'video/webm;codecs=vp8,opus',
    'video/webm;codecs=vp8',
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp9',
    'video/webm'
  ];
  return webmTypes.find((type) => MediaRecorder.isTypeSupported(type)) || 'video/webm';
}

async function startRecording(streamId) {
  if (recorder?.state === 'recording') {
    throw new Error('이미 녹화 중입니다.');
  }

  const media = await navigator.mediaDevices.getUserMedia({
    audio: {
      mandatory: {
        chromeMediaSource: 'tab',
        chromeMediaSourceId: streamId
      }
    },
    video: {
      mandatory: {
        chromeMediaSource: 'tab',
        chromeMediaSourceId: streamId
      }
    }
  });

  if (media.getVideoTracks().length === 0) {
    throw new Error('비디오 트랙을 캡처하지 못했습니다.');
  }

  captureStream = media;
  audioContext = new AudioContext();
  const source = audioContext.createMediaStreamSource(media);
  source.connect(audioContext.destination);

  const mimeType = getRecordMimeType();
  recordedChunks = [];
  recorder = new MediaRecorder(media, {
    mimeType,
    videoBitsPerSecond: 8_000_000,
    audioBitsPerSecond: 192_000
  });

  recorder.ondataavailable = (event) => {
    if (event.data?.size > 0) {
      recordedChunks.push(event.data);
    }
  };

  recorder.onerror = () => {
    notifyBackground({
      type: 'RECORDING_ERROR',
      error: '녹화 중 오류가 발생했습니다.'
    });
  };

  recorder.onstop = async () => {
    const mimeTypeUsed = recorder.mimeType || mimeType;
    const recordedBlob = new Blob(recordedChunks, { type: mimeTypeUsed });

    if (recordedBlob.size === 0) {
      notifyBackground({
        type: 'RECORDING_ERROR',
        error: '저장할 영상 데이터가 없습니다. 3초 이상 녹화해 주세요.'
      });
      cleanupCapture();
      return;
    }

    window.location.hash = '';

    try {
      notifyBackground({ type: 'RECORDING_CONVERTING' });

      const mp4Blob = await ensureMp4Blob(recordedBlob, mimeTypeUsed, currentCropBounds);
      await queueDownload(mp4Blob, currentSiteName);
    } catch (error) {
      notifyBackground({
        type: 'RECORDING_ERROR',
        error: error.message || '저장에 실패했습니다.'
      });
    } finally {
      cleanupCapture();
    }
  };

  recorder.start(500);
  window.location.hash = 'recording';
}

function cleanupCapture() {
  if (captureStream) {
    captureStream.getTracks().forEach((track) => track.stop());
    captureStream = null;
  }

  if (audioContext) {
    audioContext.close().catch(() => {});
    audioContext = null;
  }

  recorder = null;
  recordedChunks = [];
}

function stopRecording() {
  if (!recorder || recorder.state === 'inactive') {
    return;
  }

  if (recorder.state === 'recording') {
    recorder.requestData();
  }

  setTimeout(() => {
    if (recorder && recorder.state !== 'inactive') {
      recorder.stop();
    }
  }, 300);
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message.target !== 'offscreen') {
    return;
  }

  (async () => {
    try {
      if (message.type === 'START_RECORDING') {
        currentSiteName = message.siteName || 'clip';
        currentCropBounds = message.cropBounds ?? null;
        await startRecording(message.streamId);
        sendResponse({ ok: true });
        return;
      }

      if (message.type === 'STOP_RECORDING') {
        stopRecording();
        sendResponse({ ok: true });
        return;
      }

      if (message.type === 'GET_OFFSCREEN_STATUS') {
        sendResponse({
          isRecording: recorder?.state === 'recording' || window.location.hash === '#recording'
        });
        return;
      }

      sendResponse({ ok: false, error: 'Unknown message' });
    } catch (error) {
      cleanupCapture();
      sendResponse({ ok: false, error: error.message });
    }
  })();

  return true;
});
