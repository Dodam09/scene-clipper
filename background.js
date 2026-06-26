const recordingState = {
  isRecording: false,
  tabId: null,
  siteName: 'clip',
  startTime: null
};

async function notifyTab(tabId, message) {
  if (tabId == null) return;
  try {
    await chrome.tabs.sendMessage(tabId, message);
  } catch {
    // Content script may be unavailable.
  }
}

async function ensureOffscreenDocument() {
  const existingContexts = await chrome.runtime.getContexts({
    contextTypes: ['OFFSCREEN_DOCUMENT']
  });

  if (existingContexts.length > 0) {
    return;
  }

  await chrome.offscreen.createDocument({
    url: 'offscreen.html',
    reasons: ['USER_MEDIA'],
    justification: 'Record Netflix/Tving tab video for personal scene clips'
  });
}

async function sendToOffscreen(message) {
  return chrome.runtime.sendMessage({ ...message, target: 'offscreen' });
}

async function setRecordingState(active, tabId = null, siteName = 'clip', startTime = null) {
  recordingState.isRecording = active;
  recordingState.tabId = tabId;
  recordingState.siteName = siteName;
  recordingState.startTime = startTime;

  await chrome.storage.local.set({
    recordingActive: active,
    recordingTabId: tabId,
    recordingStartTime: startTime
  });
}

async function getVideoCropBounds(tabId) {
  try {
    const response = await chrome.tabs.sendMessage(tabId, { type: 'GET_VIDEO_BOUNDS' });
    return response?.crop ?? null;
  } catch {
    return null;
  }
}

async function startRecording(tabId, siteName = 'clip', streamId = null) {
  if (recordingState.isRecording) {
    throw new Error('이미 녹화 중입니다.');
  }

  if (tabId == null) {
    throw new Error('녹화할 탭을 찾을 수 없습니다.');
  }

  await ensureOffscreenDocument();

  await notifyTab(tabId, { type: 'PREPARE_RECORDING' });
  await new Promise((resolve) => setTimeout(resolve, 150));

  const cropBounds = await getVideoCropBounds(tabId);

  const resolvedStreamId = streamId ?? await chrome.tabCapture.getMediaStreamId({
    targetTabId: tabId
  });

  const response = await sendToOffscreen({
    type: 'START_RECORDING',
    streamId: resolvedStreamId,
    siteName,
    cropBounds
  });

  if (response?.error) {
    throw new Error(response.error);
  }

  const startTime = Date.now();
  await setRecordingState(true, tabId, siteName, startTime);
  await notifyTab(tabId, { type: 'RECORDING_STARTED', startTime });
}

async function stopRecording() {
  if (!recordingState.isRecording) {
    return { stopped: false };
  }

  await sendToOffscreen({ type: 'STOP_RECORDING' });
  return { stopped: true };
}

async function startDownload(clipId, filename, fileSize) {
  const url = chrome.runtime.getURL(
    `download.html?id=${encodeURIComponent(clipId)}&filename=${encodeURIComponent(filename)}&size=${fileSize}`
  );

  await chrome.tabs.create({ url, active: true });
}

async function handleDownloadCompleted(filename, fileSize) {
  const tabId = recordingState.tabId;
  const durationMs = recordingState.startTime ? Date.now() - recordingState.startTime : 0;

  await setRecordingState(false, null, 'clip', null);
  await notifyTab(tabId, {
    type: 'RECORDING_SAVED',
    filename,
    fileSize,
    durationMs
  });
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  (async () => {
    try {
      if (message.target === 'background' && message.type === 'RECORDING_FINISHED') {
        await startDownload(message.clipId, message.filename, message.fileSize);
        sendResponse({ ok: true });
        return;
      }

      if (message.target === 'background' && message.type === 'DOWNLOAD_COMPLETED') {
        await handleDownloadCompleted(message.filename, message.fileSize);
        sendResponse({ ok: true });
        return;
      }

      if (message.target === 'background' && message.type === 'RECORDING_CONVERTING') {
        const tabId = recordingState.tabId;
        await notifyTab(tabId, { type: 'RECORDING_CONVERTING' });
        sendResponse({ ok: true });
        return;
      }

      if (message.target === 'background' && message.type === 'RECORDING_ERROR') {
        const tabId = recordingState.tabId;
        await setRecordingState(false, null, 'clip', null);
        await notifyTab(tabId, {
          type: 'RECORDING_ERROR',
          error: message.error || '녹화 오류'
        });
        sendResponse({ ok: true });
        return;
      }

      if (message.type === 'GET_STATUS') {
        sendResponse({
          isRecording: recordingState.isRecording,
          startTime: recordingState.startTime,
          tabId: recordingState.tabId
        });
        return;
      }

      if (message.type === 'START_RECORDING') {
        const tabId = message.tabId ?? sender.tab?.id;
        await startRecording(tabId, message.siteName || 'clip', message.streamId ?? null);
        sendResponse({ ok: true });
        return;
      }

      if (message.type === 'STOP_RECORDING') {
        await stopRecording();
        sendResponse({ ok: true });
        return;
      }

      sendResponse({ ok: false, error: 'Unknown message type' });
    } catch (error) {
      const tabId = recordingState.tabId ?? sender.tab?.id;
      await setRecordingState(false, null, 'clip', null);
      await notifyTab(tabId, { type: 'RECORDING_ERROR', error: error.message });
      sendResponse({ ok: false, error: error.message });
    }
  })();

  return true;
});

chrome.commands.onCommand.addListener(async (command) => {
  if (command !== 'toggle-recording') return;

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) return;

  const url = tab.url || '';
  if (!/netflix\.com|tving\.com/.test(url)) return;

  if (recordingState.isRecording) {
    await stopRecording();
    return;
  }

  const siteName = url.includes('netflix.com') ? 'netflix' : 'tving';
  try {
    await startRecording(tab.id, siteName);
  } catch (error) {
    await notifyTab(tab.id, { type: 'RECORDING_ERROR', error: error.message });
  }
});

chrome.storage.local.get(['recordingActive', 'recordingStartTime', 'recordingTabId']).then((stored) => {
  if (stored.recordingActive) {
    recordingState.isRecording = true;
    recordingState.tabId = stored.recordingTabId ?? null;
    recordingState.startTime = stored.recordingStartTime ?? null;
  }
});
