import {
  getLatestReport,
  getReportBySlug,
  incrementReportViews,
  listPublishedReports
} from './services/reportAdapter.js';
import { buildSanitizedReportHtml } from './reportRenderSecurity.mjs';
import { isAutomatedBrowser } from './utils/automatedBrowser.mjs';
import { safeExternalHttpUrl } from './publicRenderSecurity.mjs';
import { findMatchingLandingConfigs, reportBreadcrumbSection } from './config/reportLandingConfig.js';
import { buildAbsoluteUrl, renderJsonLd, updateSeoMeta } from './utils/seo.js';
import { legacyReportRedirectHref, legacyReportRobots, reportStaticHref, reportStaticUrl } from './utils/reportUrls.mjs';
import {
  compareReportsByPublication,
  isPinnedReport,
  formatReportDateMeta,
  getPublicationDate,
  getRevisionDate
} from './utils/reportDates.mjs';

const urlParams = new URLSearchParams(window.location.search);
const reportSlug = urlParams.get('slug');
const robotsDirective = legacyReportRobots(window.location.search);
if (robotsDirective) {
  const robots = document.createElement('meta');
  robots.name = 'robots';
  robots.content = robotsDirective;
  document.head.appendChild(robots);
}

let currentReport = null;
let publishedReports = [];
let evidenceReturnFocus = null;

function initReportPage() {
  loadReport();

  document.querySelector('[data-report-open-evidence]')?.addEventListener('click', () => {
    window.openEvidence();
  });
  document.querySelector('[data-report-copy-summary]')?.addEventListener('click', () => {
    window.copySummary();
  });
  document.querySelector('[data-report-close-evidence]')?.addEventListener('click', () => {
    window.closeEvidence();
  });

  const modal = document.getElementById('evidence-modal');
  if (modal) {
    modal.addEventListener('click', (event) => {
      if (event.target === modal) {
        window.closeEvidence();
      }
    });
    modal.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') window.closeEvidence();
      else trapModalFocus(event, modal);
    });
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initReportPage, { once: true });
} else {
  initReportPage();
}

async function loadReport() {
  if (reportSlug) {
    const staticHref = legacyReportRedirectHref(window.location.search);
    if (staticHref) {
      window.location.replace(staticHref);
      return;
    }
  }

  try {
    currentReport = reportSlug
      ? await getReportBySlug(reportSlug)
      : await getLatestReport();

    if (!currentReport) {
      showError('리포트를 찾을 수 없습니다.');
      return;
    }

    renderMetadata();
    renderReport();
    renderRevisions();
    renderRelatedHubs();

    try {
      publishedReports = await listPublishedReports({ limit: 50 });
      renderArchive();
      renderRelatedReports();
      renderNeighbors();
    } catch (auxiliaryError) {
      console.error('Error loading report archive:', auxiliaryError);
      renderAuxiliaryFallback();
    }

    if (!isAutomatedBrowser()) incrementReportViews(currentReport.slug).catch((error) => {
      console.warn('[Analytics] Failed to increment view count:', error);
    });
  } catch (error) {
    console.error('Error loading report:', error);
    showError('리포트를 불러오는 중 오류가 발생했습니다.');
  }
}

function renderMetadata() {
  const titleNode = document.getElementById('report-title');
  const summaryNode = document.getElementById('report-summary');
  const updatedNode = document.getElementById('report-updated');
  const sourceNode = document.getElementById('report-source-summary');

  if (titleNode) titleNode.textContent = currentReport.title || '';
  if (summaryNode) summaryNode.textContent = currentReport.summary || '';
  if (updatedNode) updatedNode.textContent = formatReportDateMeta(currentReport);
  if (sourceNode) sourceNode.textContent = summarizeSources(currentReport);

  renderContextualDisclaimers();
  applySeo();
}

function renderReport() {
  const contentDiv = document.getElementById('report-content');
  if (!contentDiv) return;

  try {
    contentDiv.innerHTML = buildSanitizedReportHtml({
      markdown: currentReport.report_md,
      marked: window.marked,
      purifier: window.DOMPurify
    });
  } catch (error) {
    console.error('Error rendering markdown:', error);
    contentDiv.textContent = '리포트를 안전하게 렌더링하지 못했습니다.';
  }
}

function renderRevisions() {
  const listDiv = document.getElementById('revision-list');
  if (!listDiv) return;

  const published = getPublicationDate(currentReport);
  const revised = getRevisionDate(currentReport);
  const revisionItem = revised ? `
    <div class="lr-revision-item">
      <div class="lr-revision-header">
        <span class="lr-revision-version">수정됨</span>
        <span class="lr-revision-date">${formatDate(revised)}</span>
      </div>
      <p class="lr-revision-changes">원래 발행일을 유지한 내용 보완</p>
    </div>
  ` : '';
  listDiv.innerHTML = `${revisionItem}
    <div class="lr-revision-item">
      <div class="lr-revision-header">
        <span class="lr-revision-version">발행</span>
        <span class="lr-revision-date">${formatDate(published)}</span>
      </div>
      <p class="lr-revision-changes">최초 발행</p>
    </div>`;
}

function renderArchive() {
  const archiveList = document.getElementById('report-archive-list');
  if (!archiveList) return;

  const reports = publishedReports
    .filter((report) => report.slug !== currentReport.slug)
    .slice(0, 6);

  renderReportCards(archiveList, reports, '다른 발행 리포트가 없습니다.');
}

function renderAuxiliaryFallback() {
  const fallbacks = [
    ['report-archive-list', '최근 리포트를 불러오지 못했습니다.'],
    ['report-related-list', '관련 리포트를 불러오지 못했습니다.'],
    ['report-neighbors', '이전·다음 리포트를 불러오지 못했습니다.']
  ];
  fallbacks.forEach(([id, message]) => {
    const container = document.getElementById(id);
    if (container) container.innerHTML = `<div class="lr-report-archive__empty">${escapeHtml(message)}</div>`;
  });
}

function renderRelatedHubs() {
  const container = document.getElementById('report-related-hubs');
  if (!container) return;

  const hubs = findMatchingLandingConfigs(currentReport);

  if (!hubs.length) {
    container.innerHTML = '<div class="lr-report-hub__empty">연결할 지역 리포트 허브가 아직 없습니다.</div>';
    return;
  }

  container.innerHTML = hubs.map((hub) => `
    <a class="lr-report-hub-link" href="${escapeHtml(hub.path)}">
      <p class="lr-kicker">${escapeHtml(hub.heroKicker || '지역 리포트')}</p>
      <h3>${escapeHtml(hub.heroTitle || '')}</h3>
      <p>${escapeHtml(hub.description || '')}</p>
      <span class="lr-link">허브 보기</span>
    </a>
  `).join('');
}

function renderRelatedReports() {
  const container = document.getElementById('report-related-list');
  if (!container) return;

  const reports = publishedReports
    .filter((report) => report.slug !== currentReport.slug)
    .map((report) => ({
      report,
      score: scoreRelatedReport(report, currentReport)
    }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return compareReportsByPublication(a.report, b.report);
    })
    .map((entry) => entry.report)
    .slice(0, 4);

  renderReportCards(container, reports, '같이 볼 관련 리포트가 아직 없습니다.');
}

function renderNeighbors() {
  const container = document.getElementById('report-neighbors');
  if (!container) return;

  const byDate = [...publishedReports].sort(compareReportsByPublication);
  const index = byDate.findIndex((report) => report.slug === currentReport.slug);
  const newerReport = index > 0 ? byDate[index - 1] : null;
  const olderReport = index >= 0 && index < byDate.length - 1 ? byDate[index + 1] : null;

  if (!newerReport && !olderReport) {
    container.innerHTML = '<div class="lr-report-hub__empty">이동할 이전 또는 다음 리포트가 없습니다.</div>';
    return;
  }

  container.innerHTML = `
    ${renderNeighborCard('Newer Report', newerReport)}
    ${renderNeighborCard('Older Report', olderReport)}
  `;
}

function renderNeighborCard(label, report) {
  if (!report) {
    return `
      <div class="lr-report-neighbor lr-report-neighbor--empty">
        <p class="lr-kicker">${escapeHtml(label)}</p>
        <h3>없음</h3>
        <p>현재 이 방향으로 연결할 리포트가 없습니다.</p>
      </div>
    `;
  }

  return `
    <a class="lr-report-neighbor" href="${reportStaticHref(report.slug)}">
      <p class="lr-kicker">${escapeHtml(label)}</p>
      <h3>${escapeHtml(report.title || '')}</h3>
      <p>${escapeHtml(report.summary || '')}</p>
      <span class="lr-link">${formatReportDateMeta(report)}</span>
    </a>
  `;
}

function renderReportCards(container, reports, emptyMessage) {
  if (!reports.length) {
    container.innerHTML = `<div class="lr-report-archive__empty">${escapeHtml(emptyMessage)}</div>`;
    return;
  }

  container.innerHTML = reports.map((report) => `
    <article class="lr-report-archive__item">
      <p class="lr-badge">${getReportLabel(report)}</p>
      <h3>${escapeHtml(report.title || '')}</h3>
      <p>${escapeHtml(report.summary || '')}</p>
      <div class="lr-card__meta">
        <span>${formatReportDateMeta(report)}</span>
        <span>조회수 ${Number(report.view_count || 0).toLocaleString()}회</span>
      </div>
      <div class="lr-actions">
        <a class="lr-btn lr-btn--primary" href="${reportStaticHref(report.slug)}">상세보기</a>
      </div>
    </article>
  `).join('');
}

function getReportLabel(report) {
  if (isPinnedReport(report)) return '고정 안내';
  const type = String(report?.metadata?.content_type || '').toLowerCase();
  if (type === 'dispute_case') return '계약·분쟁 사례';
  if (type.includes('legal')) return '계약 체크리스트';
  if (type.includes('policy')) return '정책 업데이트';
  return '시장 리포트';
}

function summarizeSources(report) {
  const type = String(report?.metadata?.content_type || '').toLowerCase();
  if (type === 'dispute_case') return '법령·판례·공식 조정자료';

  const names = (report?.evidence_json || [])
    .map((source) => String(source?.name || '').trim())
    .filter(Boolean)
    .slice(0, 3);
  return names.length ? names.join(', ') : '공개 자료';
}

function renderContextualDisclaimers() {
  const type = String(currentReport?.metadata?.content_type || '').toLowerCase();
  if (type !== 'dispute_case') return;

  const primary = document.getElementById('report-disclaimer-primary');
  const footer = document.getElementById('report-disclaimer-footer');

  if (primary) {
    primary.innerHTML = '<strong>중요 안내</strong><br>이 글은 공개 법령·판례·조정사례를 쉽게 정리한 일반 정보입니다. 같은 문제라도 계약 내용, 발생 원인, 통지 시점과 증거에 따라 결론이 달라질 수 있으며 개별 사건에 대한 법률 자문이 아닙니다.';
  }
  if (footer) {
    footer.innerHTML = '<strong>법률정보 이용 안내</strong><br>월세 지급 중단, 계약 해지, 손해배상 청구를 자동으로 권하지 않습니다. 중요한 금전·계약 판단 전에는 관련 서류를 갖춰 법률 전문가 또는 주택임대차분쟁조정위원회에 확인하세요.';
  }
}

function scoreRelatedReport(candidate, reference) {
  const candidateText = [
    candidate.title,
    candidate.summary,
    candidate.metadata?.region,
    candidate.metadata?.content_type
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();

  const keywords = extractKeywords(reference);
  return keywords.reduce((score, keyword) => {
    return candidateText.includes(keyword) ? score + 1 : score;
  }, 0);
}

function extractKeywords(report) {
  const baseTerms = [
    report.metadata?.region,
    report.metadata?.content_type,
    ...(String(report.title || '').match(/[가-힣A-Za-z0-9]+/g) || []),
    ...(String(report.summary || '').match(/[가-힣A-Za-z0-9]+/g) || [])
  ]
    .filter(Boolean)
    .map((term) => String(term).toLowerCase())
    .filter((term) => term.length >= 2);

  return [...new Set(baseTerms)].slice(0, 12);
}

window.openEvidence = function openEvidence() {
  const evidence = currentReport?.evidence_json || [];
  const sourcesHtml = evidence.map((source) => {
    const safeUrl = safeExternalHttpUrl(source.url);
    const sourceLink = safeUrl
      ? `<a href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer" style="color: #3b82f6; font-size: 0.875rem;">${escapeHtml(safeUrl)}</a><br>`
      : '';
    return `
    <div style="padding: 1rem; background: #f9fafb; border-radius: 0.5rem; margin-bottom: 1rem;">
      <strong style="color: #111827;">${escapeHtml(source.name)}</strong><br>
      ${sourceLink}
      <span style="color: #6b7280; font-size: 0.875rem;">수집일: ${escapeHtml(source.fetchedAt || '')}</span><br>
      <span style="color: #6b7280; font-size: 0.875rem;">범위: ${escapeHtml(source.coverage || '')}</span>
    </div>
  `;
  }).join('');

  const content = document.getElementById('evidence-content');
  const modal = document.getElementById('evidence-modal');
  if (!content || !modal) return;

  content.innerHTML = `
    <h4 style="margin-bottom: 1.5rem; color: #111827;">자료 출처</h4>
    <div>${sourcesHtml || '<p style="color: #6b7280;">자료 출처가 없습니다.</p>'}</div>
  `;

  evidenceReturnFocus = document.activeElement;
  modal.style.display = 'flex';
  document.body.style.overflow = 'hidden';
  modal.querySelector('[data-report-close-evidence]')?.focus();
};

window.closeEvidence = function closeEvidence() {
  const modal = document.getElementById('evidence-modal');
  if (!modal) return;
  modal.style.display = 'none';
  document.body.style.overflow = '';
  evidenceReturnFocus?.focus?.();
  evidenceReturnFocus = null;
};

function trapModalFocus(event, modal) {
  if (event.key !== 'Tab') return;
  const focusable = Array.from(modal.querySelectorAll(
    'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
  )).filter((element) => element.offsetParent !== null);
  if (!focusable.length) return;
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}

window.copySummary = function copySummary() {
  const summary = `${currentReport.title}\n\n${currentReport.summary}\n\n자세한 내용: ${reportStaticUrl(currentReport.slug)}`;

  navigator.clipboard.writeText(summary).then(() => {
    showNotification('요약을 클립보드에 복사했습니다.');
  }).catch((error) => {
    console.error('Failed to copy summary:', error);
    showNotification('요약 복사에 실패했습니다.');
  });
};

function showNotification(message) {
  const notification = document.getElementById('copy-notification');
  if (!notification) return;

  notification.textContent = message;
  notification.style.display = 'block';

  setTimeout(() => {
    notification.style.display = 'none';
  }, 3000);
}

function showError(message) {
  const contentDiv = document.getElementById('report-content');
  if (!contentDiv) return;

  contentDiv.innerHTML = `<p style="color: #dc2626; text-align: center; padding: 2rem;">${escapeHtml(message)}</p>`;
}

function formatDate(value) {
  if (!value) return '';
  return new Date(value).toLocaleDateString('ko-KR', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    timeZone: 'Asia/Seoul'
  });
}

function escapeHtml(value = '') {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function applySeo() {
  const canonical = reportStaticUrl(currentReport.slug || '');
  const title = currentReport.title
    ? `${currentReport.title} | 롯데부동산`
    : '시장 리포트 | 롯데부동산';
  const description = currentReport.summary || 'Data-based real estate market report from Lotte Real Estate.';
  const image = buildAbsoluteUrl('img/bg-img/lotte_street_view.png');
  const publishedTime = currentReport.created_at || currentReport.updated_at;
  const modifiedTime = currentReport.updated_at || currentReport.created_at;
  const breadcrumbSection = reportBreadcrumbSection(currentReport.metadata);

  updateSeoMeta({
    title,
    description,
    canonical,
    ogImage: image,
    type: 'article',
    locale: 'ko_KR',
    siteName: '롯데부동산'
  });

  renderJsonLd({
    id: 'report-breadcrumb',
    data: {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        {
          '@type': 'ListItem',
          position: 1,
          name: 'Home',
          item: buildAbsoluteUrl('/')
        },
        {
          '@type': 'ListItem',
          position: 2,
          name: breadcrumbSection.name,
          item: buildAbsoluteUrl(`/${breadcrumbSection.path}`)
        },
        {
          '@type': 'ListItem',
          position: 3,
          name: currentReport.title || 'Market Report',
          item: canonical
        }
      ]
    }
  });

  renderJsonLd({
    id: 'report-article',
    data: {
      '@context': 'https://schema.org',
      '@type': 'Article',
      headline: currentReport.title || 'Market Report',
      description,
      inLanguage: 'ko-KR',
      datePublished: publishedTime,
      dateModified: modifiedTime,
      mainEntityOfPage: canonical,
      image: [image],
      author: {
        '@type': 'Organization',
        name: 'Lotte Real Estate'
      },
      publisher: {
        '@type': 'Organization',
        name: 'Lotte Real Estate',
        logo: {
          '@type': 'ImageObject',
          url: image
        }
      }
    }
  });
}
