const pageStatus = document.getElementById('page-status');
const timerEl = document.getElementById('timer');
const recordBtn = document.getElementById('record-btn');

let timerInterval = null;
let recordingStartTime = null;

function formatDuration(ms) {
  const totalSeconds = Math.floor(ms / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

function setRecordingUI(isRecording, startTime) {
  if (timerInterval) {
    clearInterval(timerInterval);
    timerInterval = null;
  }

  if (isRecording) {
    recordingStartTime = startTime || Date.now();
    recordBtn.textContent = '■ 녹화 중지';
    recordBtn.classList.add('recording');
    timerInterval = setInterval(() => {
      timerEl.textContent = formatDuration(Date.now() - recordingStartTime);
    }, 250);
  } else {
    recordingStartTime = null;
    recordBtn.textContent = '● 녹화 시작';
    recordBtn.classList.remove('recording');
    timerEl.textContent = '00:00';
  }
}

function isSupportedUrl(url) {
  return /netflix\.com|tving\.com/.test(url || '');
}

function isBlockedUrl(url) {
  return /^(chrome|edge|about|chrome-extension):/.test(url || '');
}

async function getActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

async function startRecordingFromPopup() {
  const tab = await getActiveTab();

  if (!tab?.id || !tab.url) {
    pageStatus.textContent = '탭 정보를 가져올 수 없습니다.';
    pageStatus.className = 'status-card warn';
    return;
  }

  if (isBlockedUrl(tab.url)) {
    pageStatus.textContent = 'Chrome 내부 페이지는 녹화할 수 없습니다. 넷플릭스/티빙 탭을 열어주세요.';
    pageStatus.className = 'status-card warn';
    return;
  }

  if (!isSupportedUrl(tab.url)) {
    pageStatus.textContent = '넷플릭스 또는 티빙 페이지에서만 사용할 수 있습니다.';
    pageStatus.className = 'status-card warn';
    return;
  }

  const siteName = tab.url.includes('netflix.com') ? 'netflix' : 'tving';

  try {
    const streamId = await chrome.tabCapture.getMediaStreamId({
      targetTabId: tab.id
    });

    const response = await chrome.runtime.sendMessage({
      type: 'START_RECORDING',
      tabId: tab.id,
      siteName,
      streamId
    });

    if (response?.error) {
      pageStatus.textContent = response.error;
      pageStatus.className = 'status-card warn';
      return;
    }

    const newStatus = await chrome.runtime.sendMessage({ type: 'GET_STATUS' });
    setRecordingUI(true, newStatus?.startTime);
  } catch (error) {
    pageStatus.textContent = error.message || '탭 캡처에 실패했습니다.';
    pageStatus.className = 'status-card warn';
  }
}

async function init() {
  const tab = await getActiveTab();
  const url = tab?.url || '';

  if (isBlockedUrl(url)) {
    pageStatus.textContent = 'Chrome 내부 페이지에서는 사용할 수 없습니다.';
    pageStatus.className = 'status-card warn';
    recordBtn.disabled = true;
  } else if (isSupportedUrl(url)) {
    const site = url.includes('netflix.com') ? '넷플릭스' : '티빙';
    pageStatus.textContent = `${site} 페이지에서 사용 가능합니다.`;
    pageStatus.className = 'status-card ok';
    recordBtn.disabled = false;
  } else {
    pageStatus.textContent = '넷플릭스 또는 티빙 페이지에서 열어주세요.';
    pageStatus.className = 'status-card warn';
    recordBtn.disabled = true;
  }

  const status = await chrome.runtime.sendMessage({ type: 'GET_STATUS' });
  if (status?.isRecording) {
    setRecordingUI(true, status.startTime);
    return;
  }

  const { pendingRecord } = await chrome.storage.local.get('pendingRecord');
  if (pendingRecord && isSupportedUrl(url) && !recordBtn.disabled) {
    await chrome.storage.local.remove('pendingRecord');
    await startRecordingFromPopup();
  }
}

recordBtn.addEventListener('click', async () => {
  const status = await chrome.runtime.sendMessage({ type: 'GET_STATUS' });

  if (status?.isRecording) {
    await chrome.runtime.sendMessage({ type: 'STOP_RECORDING' });
    setRecordingUI(false);
    return;
  }

  await startRecordingFromPopup();
});

init();
