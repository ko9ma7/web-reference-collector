import { FormEvent, useEffect, useMemo, useState } from 'react';
import Icon from './components/Icon';
import { analyzeUrl, getHistory, getResult, type AnalyzeOptions, type AnalyzeResult, type HistoryItem } from './lib/api';

const defaultOptions: AnalyzeOptions = {
  fullPage: true,
  sections: true,
  responsive: true,
  images: true,
  svg: true,
  html: true,
  styles: true,
  links: true,
  text: true,
};

const optionMeta: { key: keyof AnalyzeOptions; title: string; desc: string }[] = [
  { key: 'fullPage', title: '전체 페이지 캡처', desc: '현재 페이지 전체 길이를 PNG로 저장' },
  { key: 'sections', title: '주요 영역 캡처', desc: 'Header, Hero, Section, Footer 등을 자동 분리' },
  { key: 'responsive', title: '반응형 캡처', desc: '1440 / 768 / 375px 화면 비교' },
  { key: 'images', title: '페이지 이미지 수집', desc: 'IMG 및 CSS 배경 이미지 후보 저장' },
  { key: 'svg', title: 'SVG 수집', desc: '페이지 안의 SVG 요소를 개별 파일로 정리' },
  { key: 'html', title: 'HTML 저장', desc: '원본 HTML과 영역별 HTML 스니펫 저장' },
  { key: 'styles', title: '스타일 정보', desc: '색상, 폰트, 크기 등 주요 계산 스타일 기록' },
  { key: 'links', title: '링크 목록', desc: '내부/외부 링크를 JSON으로 정리' },
  { key: 'text', title: '텍스트 구조', desc: '제목과 주요 본문 텍스트를 JSON으로 보관' },
];

function isValidUrl(value: string) {
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export default function App() {
  const [url, setUrl] = useState('');
  const [options, setOptions] = useState(defaultOptions);
  const [result, setResult] = useState<AnalyzeResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [tab, setTab] = useState<'screens' | 'sections' | 'assets'>('screens');
  const [history, setHistory] = useState<HistoryItem[]>([]);

  useEffect(() => {
    getHistory().then(setHistory).catch(() => undefined);
  }, []);

  const selectedCount = useMemo(() => Object.values(options).filter(Boolean).length, [options]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError('');
    setResult(null);

    if (!isValidUrl(url.trim())) {
      setError('http:// 또는 https://로 시작하는 올바른 주소를 입력해주세요.');
      return;
    }
    if (!selectedCount) {
      setError('분석 항목을 하나 이상 선택해주세요.');
      return;
    }

    try {
      setLoading(true);
      const data = await analyzeUrl(url.trim(), options);
      setResult(data);
      setTab('screens');
      setHistory((prev) => [{ jobId: data.jobId, sourceUrl: data.sourceUrl, title: data.title, host: data.host, createdAt: data.createdAt }, ...prev.filter((item) => item.jobId !== data.jobId)].slice(0, 20));
    } catch (err) {
      setError(err instanceof Error ? err.message : '알 수 없는 오류가 발생했습니다.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <div className="brand-mark"><Icon name="archive" /></div>
          <div>
            <strong>Web Reference Collector</strong>
            <span>웹 자료 수집 · 정리 · 다운로드</span>
          </div>
        </div>
        <div className="topbar-note">권한이 있는 공개 페이지를 기준으로 사용하세요.</div>
      </header>

      <main>
        <section className="hero">
          <div className="hero-copy">
            <h1>URL 하나로 블로그·SNS용<br/>웹 참고 자료를 정리합니다.</h1>
            <p>전체 화면, 주요 영역, 페이지 이미지와 HTML 정보를 자동으로 분류하고 한 번에 ZIP으로 내려받으세요.</p>
          </div>

          <form className="analyzer" onSubmit={submit}>
            <label className="url-label" htmlFor="site-url">분석할 사이트 주소</label>
            <div className="url-row">
              <div className="url-input-wrap">
                <Icon name="link" />
                <input id="site-url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://example.com" spellCheck="false" />
              </div>
              <button className="primary-btn" disabled={loading} type="submit">
                {loading ? <span className="spinner" /> : <Icon name="spark" />}
                {loading ? '분석 중...' : '분석하기'}
              </button>
            </div>
            {error && <div className="error-box" role="alert">{error}</div>}

            <div className="options-head">
              <div>
                <h2>수집 기준</h2>
                <p>필요한 결과만 선택해 저장 용량과 분석 시간을 조절할 수 있습니다.</p>
              </div>
              <button type="button" className="text-btn" onClick={() => setOptions(selectedCount === optionMeta.length ? Object.fromEntries(optionMeta.map(({key}) => [key, false])) as AnalyzeOptions : defaultOptions)}>
                {selectedCount === optionMeta.length ? '전체 해제' : '전체 선택'}
              </button>
            </div>

            <div className="option-grid">
              {optionMeta.map((item) => (
                <label key={item.key} className={`option-card ${options[item.key] ? 'selected' : ''}`}>
                  <input type="checkbox" checked={options[item.key]} onChange={() => setOptions((prev) => ({ ...prev, [item.key]: !prev[item.key] }))} />
                  <span className="fake-check"><Icon name="check" /></span>
                  <span>
                    <strong>{item.title}</strong>
                    <small>{item.desc}</small>
                  </span>
                </label>
              ))}
            </div>
          </form>
        </section>

        {history.length > 0 && !loading && (
          <section className="history-strip">
            <div className="history-title">
              <div><strong>최근 분석</strong><span>서버에 보관된 결과를 다시 열 수 있습니다.</span></div>
            </div>
            <div className="history-list">
              {history.slice(0, 8).map((item) => (
                <button key={item.jobId} type="button" className="history-item" onClick={async () => {
                  try {
                    setError(''); setLoading(true);
                    const saved = await getResult(item.jobId);
                    setResult(saved); setTab('screens');
                  } catch (err) {
                    setError(err instanceof Error ? err.message : '저장된 결과를 불러오지 못했습니다.');
                  } finally { setLoading(false); }
                }}>
                  <span className="history-favicon">{item.host.charAt(0).toUpperCase()}</span>
                  <span><strong>{item.title || item.host}</strong><small>{item.host} · {new Date(item.createdAt).toLocaleString('ko-KR')}</small></span>
                </button>
              ))}
            </div>
          </section>
        )}

        {loading && (
          <section className="progress-card" aria-live="polite">
            <div className="progress-icon"><span className="spinner large" /></div>
            <div>
              <h2>페이지를 열고 자료를 수집하고 있습니다.</h2>
              <p>레이아웃 렌더링, 스크린샷, 이미지 후보, HTML 구조를 순서대로 정리합니다.</p>
            </div>
            <div className="progress-line"><span /></div>
          </section>
        )}

        {result && !loading && (
          <section className="results">
            <div className="result-head">
              <div>
                <span className="eyeline">분석 완료</span>
                <h2>{result.title || result.host}</h2>
                <a href={result.sourceUrl} target="_blank" rel="noreferrer">{result.sourceUrl} <Icon name="external" /></a>
              </div>
              <div className="result-actions">
                <a className="secondary-btn" href={result.reportUrl} target="_blank" rel="noreferrer"><Icon name="file" /> JSON 보고서</a>
                <a className="primary-btn" href={result.zipUrl}><Icon name="download" /> 전체 ZIP 다운로드</a>
              </div>
            </div>

            <div className="stats">
              <div><strong>{result.screenshots.length}</strong><span>스크린샷</span></div>
              <div><strong>{result.counts.sections}</strong><span>주요 영역</span></div>
              <div><strong>{result.counts.images}</strong><span>이미지 후보</span></div>
              <div><strong>{result.counts.links}</strong><span>링크</span></div>
            </div>

            <div className="result-tabs" role="tablist">
              <button className={tab === 'screens' ? 'active' : ''} onClick={() => setTab('screens')}><Icon name="image"/> 화면</button>
              <button className={tab === 'sections' ? 'active' : ''} onClick={() => setTab('sections')}><Icon name="layout"/> 영역</button>
              <button className={tab === 'assets' ? 'active' : ''} onClick={() => setTab('assets')}><Icon name="archive"/> 자산</button>
            </div>

            {tab === 'screens' && (
              <div className="gallery">
                {result.screenshots.length ? result.screenshots.map((item) => (
                  <article className="preview-card" key={item.url}>
                    <div className="preview-image"><img src={item.url} alt={`${item.label} 캡처`} loading="lazy" /></div>
                    <div className="preview-meta"><strong>{item.label}</strong><a href={item.url} download><Icon name="download"/> 저장</a></div>
                  </article>
                )) : <Empty text="생성된 화면 캡처가 없습니다." />}
              </div>
            )}

            {tab === 'sections' && (
              <div className="gallery">
                {result.sections.length ? result.sections.map((item) => (
                  <article className="preview-card" key={item.id}>
                    <div className="preview-image section"><img src={item.screenshotUrl} alt={`${item.label} 영역`} loading="lazy" /></div>
                    <div className="preview-meta stacked">
                      <div><strong>{item.label}</strong><code>{item.selector}</code></div>
                      <div className="mini-actions">
                        {item.screenshotUrl && <a href={item.screenshotUrl} download>PNG</a>}
                        {item.htmlUrl && <a href={item.htmlUrl} target="_blank" rel="noreferrer">HTML</a>}
                        {item.stylesUrl && <a href={item.stylesUrl} target="_blank" rel="noreferrer">STYLE</a>}
                      </div>
                    </div>
                  </article>
                )) : <Empty text="감지된 주요 영역이 없습니다." />}
              </div>
            )}

            {tab === 'assets' && (
              <div className="asset-list">
                {result.assets.length ? result.assets.map((asset) => (
                  <a className="asset-row" key={asset.url} href={asset.url} target="_blank" rel="noreferrer">
                    <span className="asset-icon"><Icon name={asset.kind === 'image' ? 'image' : 'file'} /></span>
                    <span><strong>{asset.label}</strong><small>{asset.kind}</small></span>
                    <Icon name="download" />
                  </a>
                )) : <Empty text="저장된 이미지 또는 SVG 자산이 없습니다." />}
              </div>
            )}
          </section>
        )}
      </main>

      <footer>
        <span>Web Reference Collector</span>
        <span>공개 웹페이지의 참고 자료를 정리하기 위한 도구입니다.</span>
      </footer>
    </div>
  );
}

function Empty({ text }: { text: string }) {
  return <div className="empty"><Icon name="archive"/><strong>{text}</strong><span>수집 옵션이나 대상 페이지의 구조를 확인해주세요.</span></div>;
}
