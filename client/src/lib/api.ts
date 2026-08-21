export type AnalyzeOptions = {
  fullPage: boolean;
  sections: boolean;
  responsive: boolean;
  images: boolean;
  svg: boolean;
  html: boolean;
  styles: boolean;
  links: boolean;
  text: boolean;
};

export type SectionResult = {
  id: string;
  label: string;
  selector: string;
  screenshotUrl?: string;
  htmlUrl?: string;
  stylesUrl?: string;
};

export type AnalyzeResult = {
  jobId: string;
  sourceUrl: string;
  title: string;
  host: string;
  createdAt: string;
  screenshots: { label: string; url: string }[];
  sections: SectionResult[];
  assets: { label: string; url: string; kind: string }[];
  counts: {
    sections: number;
    images: number;
    links: number;
    svg: number;
  };
  zipUrl: string;
  reportUrl: string;
};


export type HistoryItem = {
  jobId: string;
  sourceUrl: string;
  title: string;
  host: string;
  createdAt: string;
};

const API_BASE = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/$/, '');

function normalizeResult(data: AnalyzeResult): AnalyzeResult {
  const absolutize = (value: string | undefined) => {
    if (!value) return value;
    if (/^https?:\/\//i.test(value)) return value;
    return `${API_BASE}${value.startsWith('/') ? value : `/${value}`}`;
  };
  return {
    ...data,
    screenshots: data.screenshots.map((item) => ({ ...item, url: absolutize(item.url)! })),
    sections: data.sections.map((item) => ({
      ...item, screenshotUrl: absolutize(item.screenshotUrl), htmlUrl: absolutize(item.htmlUrl), stylesUrl: absolutize(item.stylesUrl),
    })),
    assets: data.assets.map((item) => ({ ...item, url: absolutize(item.url)! })),
    zipUrl: absolutize(data.zipUrl)!,
    reportUrl: absolutize(data.reportUrl)!,
  };
}

export async function getHistory(): Promise<HistoryItem[]> {
  const response = await fetch(`${API_BASE}/api/history`);
  if (!response.ok) return [];
  return response.json();
}

export async function getResult(jobId: string): Promise<AnalyzeResult> {
  const response = await fetch(`${API_BASE}/api/results/${encodeURIComponent(jobId)}`);
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.error || '저장된 결과를 불러오지 못했습니다.');
  return normalizeResult(data);
}

export async function analyzeUrl(url: string, options: AnalyzeOptions): Promise<AnalyzeResult> {
  const response = await fetch(`${API_BASE}/api/analyze`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url, options }),
  });

  const data = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(data?.error || '분석 요청에 실패했습니다.');
  }
  return normalizeResult(data);
}
