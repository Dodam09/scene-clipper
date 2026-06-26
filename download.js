function waitForDownloadFinished(downloadId) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      chrome.downloads.onChanged.removeListener(onChanged);
      reject(new Error('다운로드 시간이 초과되었습니다.'));
    }, 5 * 60 * 1000);

    function onChanged(delta) {
      if (delta.id !== downloadId) {
        return;
      }

      if (delta.state?.current === 'complete') {
        clearTimeout(timeout);
        chrome.downloads.onChanged.removeListener(onChanged);
        resolve();
        return;
      }

      if (delta.state?.current === 'interrupted') {
        clearTimeout(timeout);
        chrome.downloads.onChanged.removeListener(onChanged);
        reject(new Error('다운로드가 중단되었습니다.'));
      }
    }

    chrome.downloads.onChanged.addListener(onChanged);
  });
}

(async () => {
  const params = new URLSearchParams(location.search);
  const clipId = params.get('id');
  const filename = params.get('filename') || 'scene-clip.mp4';
  const fileSize = Number(params.get('size') || 0);

  if (!clipId) {
    window.close();
    return;
  }

  let objectUrl = null;

  try {
    const blob = await loadClipBlob(clipId);

    if (!blob || blob.size < 1024) {
      throw new Error(`저장할 영상 데이터가 없습니다 (${blob?.size ?? 0}B).`);
    }

    if (fileSize > 0 && blob.size !== fileSize) {
      throw new Error(`파일 크기가 일치하지 않습니다 (기대: ${fileSize}B, 실제: ${blob.size}B).`);
    }

    objectUrl = URL.createObjectURL(blob);

    const downloadId = await chrome.downloads.download({
      url: objectUrl,
      filename,
      saveAs: true
    });

    await waitForDownloadFinished(downloadId);

    chrome.runtime.sendMessage({
      target: 'background',
      type: 'DOWNLOAD_COMPLETED',
      filename,
      fileSize: blob.size
    });
  } catch (error) {
    chrome.runtime.sendMessage({
      target: 'background',
      type: 'RECORDING_ERROR',
      error: error.message || '다운로드에 실패했습니다.'
    });
  } finally {
    if (objectUrl) {
      setTimeout(() => URL.revokeObjectURL(objectUrl), 30_000);
    }

    if (clipId) {
      await deleteClipBlob(clipId).catch(() => {});
    }

    setTimeout(() => window.close(), 1000);
  }
})();
