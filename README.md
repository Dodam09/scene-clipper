# Scene Clipper

넷플릭스·티빙 재생 중인 **명장면을 클립으로 녹화**해 `.mp4` 영상 파일로 저장하는 Chrome 확장 프로그램입니다.

## 설치 방법

1. Chrome 주소창에 `chrome://extensions` 입력
2. 우측 상단 **개발자 모드** 켜기
3. **압축해제된 확장 프로그램을 로드합니다** 클릭
4. 이 폴더(`scene-clipper`) 선택

> Chrome **116 이상** 필요 (탭 캡처 + offscreen document API)

## 사용 방법

1. **넷플릭스** 또는 **티빙**에서 영상을 재생합니다.
2. 화면 우측 하단 **Scene Clipper** 패널에서 **녹화 시작**을 누릅니다.
   - 또는 확장 아이콘 → 팝업에서 녹화
   - 또는 단축키 **Alt+Shift+R**
3. 원하는 장면이 끝나면 **녹화 중지**를 누릅니다.
4. 저장 위치를 선택하면 `scene-clip_netflix_YYYYMMDD_HHMMSS.mp4` 형식으로 저장됩니다.
5. 녹화 중지 후 **MP4 변환**이 자동으로 진행됩니다 (클립 길이에 따라 수 초~수십 초 소요).

## 동작 원리

넷플릭스·티빙 영상은 DRM(Widevine)으로 보호되어 **스트림을 직접 추출할 수 없습니다**.
이 확장은 `chrome.tabCapture` API로 **재생 중인 탭 화면+소리**를 녹화합니다.

## MP4 변환 방식

Chrome은 내부적으로 WebM으로 녹화한 뒤, 확장 프로그램 내장 **FFmpeg.wasm**으로 H.264/AAC MP4로 자동 변환합니다.
휴대폰, TV, 편집 프로그램 등에서 바로 재생 가능한 일반 MP4 파일입니다.

## 주의사항

- **개인 감상·비공개 소장** 목적으로만 사용하세요.
- 스트리밍 서비스 이용약관·저작권법을 준수해야 합니다.
- 녹화 품질은 재생 화질·PC 성능에 따라 달라집니다.
- MP4 변환 시 PC 사양에 따라 잠시 기다려야 할 수 있습니다.
- 전체화면 재생 시에도 탭 캡처로 녹화됩니다.

## 파일 구조

```
scene-clipper/
├── manifest.json      # 확장 설정
├── background.js      # 녹화 오케스트레이션
├── offscreen.html/js  # 실제 MediaRecorder 녹화
├── content.js/css     # 페이지 내 플로팅 UI
├── popup.html/js/css  # 확장 팝업
└── icons/             # 아이콘
```
