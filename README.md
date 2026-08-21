# Web Reference Collector

URL 하나로 웹페이지의 전체 화면, 반응형 화면, 주요 영역, 페이지 이미지, SVG, HTML, 링크, 텍스트, 색상/타이포그래피 정보를 수집하고 ZIP으로 정리하는 웹서비스입니다.

> 공개적으로 접근 가능한 페이지와 사용 권한이 있는 자료를 대상으로 사용하세요. 수집 가능 여부와 재게시 권리는 별개입니다.

## Preview

첫 화면에서 URL과 수집 기준을 선택해 분석을 실행합니다. 분석이 끝나면 스크린샷/영역/자산 탭에서 결과를 확인하고 개별 파일 또는 전체 ZIP을 내려받을 수 있습니다.

## Features

- URL 입력 및 분석 항목 선택
- 데스크톱 1440px 전체 페이지 캡처
- 태블릿 768px / 모바일 375px 반응형 캡처
- Header / Nav / Section / Footer 자동 감지 및 요소 단위 캡처
- 요소별 HTML 및 계산 스타일 JSON 저장
- IMG + CSS background-image 후보 수집
- 인라인 SVG 개별 저장
- 링크 / 텍스트 / 색상 / 타이포그래피 JSON 정리
- 결과 폴더 자동 구조화
- 전체 결과 ZIP 다운로드
- 최근 분석 기록 보관 및 웹 화면에서 다시 열기
- SSRF 방지를 위한 사설 네트워크 URL 차단
- 간단한 요청 빈도 제한

## Architecture

```text
React + Vite frontend
        ↓
Node.js + Express API
        ↓
Playwright Chromium
        ↓
Screenshot / DOM / Asset extraction
        ↓
Structured folder + ZIP
```

GitHub Pages에는 프론트엔드만 배포할 수 있습니다. 실제 URL 분석은 Playwright가 실행되는 Node 서버가 필요합니다.

## Project Structure

```text
/
├─ client/                 # React/Vite UI
│  ├─ public/
│  └─ src/
├─ server/                 # Express + Playwright analyzer
│  └─ src/
├─ .github/workflows/
│  └─ pages.yml            # GitHub Pages frontend deploy
├─ .env.example
├─ package.json
└─ README.md
```

## Windows 빠른 실행

1. Node.js 22 이상을 설치합니다.
2. `SETUP_WINDOWS.bat`을 한 번 실행합니다.
3. 이후에는 `RUN_WINDOWS.bat`만 실행하면 브라우저에서 서비스가 열립니다.

## Local Development

### 1. Install

```bash
npm install
npm run install:browsers
```

### 2. Run

```bash
npm run dev
```

- Frontend: http://localhost:5173
- API: http://localhost:8787

Vite가 `/api`를 로컬 API 서버로 프록시합니다.

## Build

```bash
npm run build
npm start
```

`npm start`는 빌드된 React 앱도 함께 제공합니다. 기본 주소는 `http://localhost:8787`입니다.

## Output Structure

분석이 완료되면 서버의 `server/storage/<job-id>/` 아래에 다음과 같은 구조가 생성됩니다.

```text
00_summary/
  metadata.json
  report.json
01_screenshots/
  full-page/
02_elements/
  01-header/
    screenshot.png
    element.html
    styles.json
03_html/
  original.html
  cleaned.html
04_assets/
  images/
  svg/
05_data/
  links.json
  text.json
  colors.json
  typography.json
  images.json
  elements.json
```

## GitHub Pages Deployment

GitHub Pages는 분석 서버를 실행할 수 없으므로 **프론트엔드와 API를 분리 배포**합니다.

1. 저장소를 GitHub에 Push합니다.
2. 분석 서버를 Node + Playwright를 지원하는 호스팅에 배포합니다.
3. GitHub Repository → Settings → Secrets and variables → Actions → Variables에서 `VITE_API_BASE_URL`을 API 주소로 설정합니다.
4. Settings → Pages → Source를 `GitHub Actions`로 선택합니다.
5. main 브랜치에 Push하면 `.github/workflows/pages.yml`이 프론트엔드를 자동 배포합니다.

예:

```text
Frontend
https://USERNAME.github.io/web-reference-collector/

API
https://collector-api.example.com
```

## Single-server Deployment

가장 간단한 운영 방식은 프론트와 API를 한 Node 서버에서 함께 제공하는 것입니다.

```bash
npm install
npm run install:browsers
npm run build
npm start
```

배포 서버에는 Chromium 실행에 필요한 시스템 라이브러리가 있어야 합니다.

## Configuration

주요 환경 변수:

```text
PORT=8787
STORAGE_DIR=./server/storage
PUBLIC_BASE_URL=https://api.example.com
CORS_ORIGIN=https://USERNAME.github.io
```

프론트가 API와 다른 주소에 배포될 때:

```text
VITE_API_BASE_URL=https://api.example.com
```

## Security Notes

- `localhost`, 사설 IPv4/IPv6, `.local` 주소를 차단합니다.
- 사용자명/비밀번호가 포함된 URL을 차단합니다.
- 모든 Playwright 네트워크 요청에 대해 공개 HTTP(S) 주소 여부를 확인합니다.
- 한 IP에서 과도한 요청을 제한합니다.
- 실제 공개 서비스에서는 인증, 저장 만료 정책, 더 강한 rate limit, 파일 크기 제한, 악성 콘텐츠 검사 등을 추가하는 것을 권장합니다.
- 로그인 우회, 유료 콘텐츠 우회, 보호된 자산 접근 기능은 포함하지 않았습니다.

## Limitations

- 봇 차단/캡차가 있는 사이트는 분석에 실패할 수 있습니다.
- 일부 동적/무한 스크롤 페이지는 첫 렌더링 범위 중심으로 수집됩니다.
- 외부 이미지 서버가 다운로드를 차단하면 해당 자산은 목록에는 남지만 파일 저장은 생략될 수 있습니다.
- CSS 전체 복제보다 참고 자료 보관 목적에 맞춰 계산 스타일 요약을 저장합니다.

## License

개인 및 내부 업무용으로 자유롭게 수정해 사용할 수 있도록 구성했습니다. 제3자 웹사이트에서 수집한 콘텐츠의 저작권과 이용 조건은 해당 원본의 정책을 따릅니다.
