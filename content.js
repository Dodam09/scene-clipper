(function () {
  const PANEL_ID = 'scene-clipper-panel';

  function getSiteName() {
    if (location.hostname.includes('netflix.com')) return 'netflix';
    if (location.hostname.includes('tving.com')) return 'tving';
    return 'clip';
  }

  function formatDuration(ms) {
    const totalSeconds = Math.floor(ms / 1000);
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
  }

  function showToast(text, type = 'info') {
    const toast = document.createElement('div');
    toast.className = `sc-toast sc-toast-${type}`;
    toast.textContent = text;
    document.body.appendChild(toast);
    requestAnimationFrame(() => toast.classList.add('sc-toast-visible'));
    setTimeout(() => {
      toast.classList.remove('sc-toast-visible');
      setTimeout(() => toast.remove(), 300);
    }, 3200);
  }

  function findPlayerVideo() {
    const videos = [...document.querySelectorAll('video')].filter((video) => {
      const rect = video.getBoundingClientRect();
      return rect.width > 120 && rect.height > 120;
    });

    if (videos.length === 0) {
      return document.querySelector('video');
    }

    return videos.sort((a, b) => {
      const ra = a.getBoundingClientRect();
      const rb = b.getBoundingClientRect();
      return (rb.width * rb.height) - (ra.width * ra.height);
    })[0];
  }

  function getVideoCropBounds() {
    const video = findPlayerVideo();
    if (!video) return null;

    const rect = video.getBoundingClientRect();
    if (rect.width < 120 || rect.height < 120) return null;

    const dpr = window.devicePixelRatio || 1;
    const x = Math.max(0, Math.round(rect.left * dpr));
    const y = Math.max(0, Math.round(rect.top * dpr));
    let w = Math.round(rect.width * dpr);
    let h = Math.round(rect.height * dpr);

    w -= w % 2;
    h -= h % 2;

    return { x, y, w, h };
  }

  function setPanelHidden(hidden) {
    const panel = document.getElementById(PANEL_ID);
    if (!panel) return;
    panel.style.visibility = hidden ? 'hidden' : 'visible';
    panel.style.pointerEvents = hidden ? 'none' : 'auto';
  }

  function createPanel() {
    if (document.getElementById(PANEL_ID)) return;

    const panel = document.createElement('div');
    panel.id = PANEL_ID;
    panel.innerHTML = `
      <button type="button" class="sc-toggle" title="패널 접기/펼치기">🎬</button>
      <div class="sc-body">
        <div class="sc-title">Scene Clipper</div>
        <div class="sc-status">대기 중</div>
        <div class="sc-timer">00:00</div>
        <button type="button" class="sc-record-btn">● 녹화 시작</button>
        <div class="sc-hint">시작: 🎬 아이콘 클릭 · 중지: Alt+Shift+R</div>
      </div>
    `;

    document.body.appendChild(panel);

    const toggleBtn = panel.querySelector('.sc-toggle');
    const recordBtn = panel.querySelector('.sc-record-btn');
    const body = panel.querySelector('.sc-body');

    toggleBtn.addEventListener('click', () => {
      body.classList.toggle('sc-collapsed');
    });

    recordBtn.addEventListener('click', async () => {
      const status = await chrome.runtime.sendMessage({ type: 'GET_STATUS' });
      if (status?.isRecording) {
        await chrome.runtime.sendMessage({ type: 'STOP_RECORDING' });
        return;
      }

      await chrome.storage.local.set({
        pendingRecord: {
          siteName: getSiteName(),
          requestedAt: Date.now()
        }
      });
      showToast('브라우저 상단 🎬 아이콘을 클릭한 뒤 "녹화 시작"을 눌러주세요.', 'info');
    });

    makeDraggable(panel, toggleBtn);
  }

  function makeDraggable(panel, handle) {
    let dragging = false;
    let offsetX = 0;
    let offsetY = 0;

    handle.addEventListener('mousedown', (event) => {
      dragging = true;
      const rect = panel.getBoundingClientRect();
      offsetX = event.clientX - rect.left;
      offsetY = event.clientY - rect.top;
      panel.classList.add('sc-dragging');
      event.preventDefault();
    });

    document.addEventListener('mousemove', (event) => {
      if (!dragging) return;
      panel.style.left = `${event.clientX - offsetX}px`;
      panel.style.top = `${event.clientY - offsetY}px`;
      panel.style.right = 'auto';
      panel.style.bottom = 'auto';
    });

    document.addEventListener('mouseup', () => {
      dragging = false;
      panel.classList.remove('sc-dragging');
    });
  }

  let timerInterval = null;
  let recordingStartTime = null;

  function updateRecordingUI(isRecording, startTime) {
    const panel = document.getElementById(PANEL_ID);
    if (!panel) return;

    const statusEl = panel.querySelector('.sc-status');
    const timerEl = panel.querySelector('.sc-timer');
    const recordBtn = panel.querySelector('.sc-record-btn');

    if (timerInterval) {
      clearInterval(timerInterval);
      timerInterval = null;
    }

    if (isRecording) {
      recordingStartTime = startTime || Date.now();
      panel.classList.add('sc-recording');
      setPanelHidden(true);
      statusEl.textContent = '녹화 중';
      recordBtn.textContent = '■ 녹화 중지';
      recordBtn.classList.add('sc-stop');

      timerInterval = setInterval(() => {
        timerEl.textContent = formatDuration(Date.now() - recordingStartTime);
      }, 250);
    } else {
      recordingStartTime = null;
      panel.classList.remove('sc-recording');
      setPanelHidden(false);
      statusEl.textContent = '대기 중';
      timerEl.textContent = '00:00';
      recordBtn.textContent = '● 녹화 시작';
      recordBtn.classList.remove('sc-stop');
    }
  }

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message.type === 'PREPARE_RECORDING') {
      setPanelHidden(true);
      sendResponse({ ok: true });
      return true;
    }

    if (message.type === 'GET_VIDEO_BOUNDS') {
      sendResponse({ crop: getVideoCropBounds() });
      return true;
    }

    if (message.type === 'RECORDING_STARTED') {
      updateRecordingUI(true, message.startTime);
      return;
    }

    if (message.type === 'RECORDING_CONVERTING') {
      updateRecordingUI(false);
      const panel = document.getElementById(PANEL_ID);
      if (panel) {
        panel.querySelector('.sc-status').textContent = 'MP4 변환 중...';
      }
      showToast('MP4로 변환 중입니다. 잠시만 기다려 주세요.', 'info');
    }

    if (message.type === 'RECORDING_SAVED') {
      updateRecordingUI(false);
      const sizeMb = message.fileSize ? ` (${(message.fileSize / 1024 / 1024).toFixed(1)}MB)` : '';
      showToast(`저장 완료: ${message.filename}${sizeMb}`, 'success');
    }

    if (message.type === 'RECORDING_ERROR') {
      updateRecordingUI(false);
      showToast(message.error || '오류가 발생했습니다.', 'error');
    }
  });

  createPanel();

  chrome.runtime.sendMessage({ type: 'GET_STATUS' }).then((status) => {
    if (status?.isRecording) {
      updateRecordingUI(true, status.startTime);
    }
  }).catch(() => {});
})();
