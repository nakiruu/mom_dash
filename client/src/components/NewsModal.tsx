import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ExternalLink, Loader2, Newspaper, RefreshCw, X } from 'lucide-react';
import type { NewsArticle, NewsFeedResponse } from '../../../shared/types';

interface NewsModalProps {
  open: boolean;
  initialArticleId?: string | null;
  news: NewsFeedResponse | null;
  loading: boolean;
  refreshing: boolean;
  onRefresh: () => void;
  onClose: () => void;
}

export function formatRelativeTime(value: string): string {
  const then = new Date(value).getTime();
  if (Number.isNaN(then)) return '';
  const diffMs = Date.now() - then;
  const minutes = Math.max(0, Math.floor(diffMs / 60_000));
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(then).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

function ArticleThumbnail({ src }: { src: string }) {
  const [failed, setFailed] = useState(false);
  if (failed) return null;
  return (
    <img
      src={src}
      alt=""
      loading="lazy"
      onError={() => setFailed(true)}
      className="h-[72px] w-[108px] shrink-0 rounded-[12px] border border-white/[0.10] object-cover"
    />
  );
}

function ArticleRow({
  article,
  highlighted,
}: {
  article: NewsArticle;
  highlighted: boolean;
}) {
  const relative = formatRelativeTime(article.publishedAt);
  return (
    <article
      id={`news-article-${article.id}`}
      data-article-id={article.id}
      className={`flex gap-3 rounded-[16px] border p-3 transition-colors duration-fast ${
        highlighted
          ? 'border-[#04b488]/80 bg-[#04b488]/12'
          : 'border-white/[0.10] bg-white/[0.05]'
      }`}
    >
      {article.imageUrl ? <ArticleThumbnail src={article.imageUrl} /> : null}
      <div className="min-w-0 flex-1">
        <div className="mb-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
          <span className="inline-flex shrink-0 items-center rounded-full border border-white/15 bg-white/[0.08] px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-white/85">
            {article.sourceName}
          </span>
          {relative ? (
            <span className="shrink-0 text-white/55">{relative}</span>
          ) : null}
        </div>
        <h3 className="text-[15px] font-semibold leading-snug text-white">
          {article.title}
        </h3>
        {article.summary ? (
          <p className="mt-1 line-clamp-2 text-sm leading-snug text-white/70">
            {article.summary}
          </p>
        ) : null}
        <a
          href={article.link}
          target="_blank"
          rel="noopener noreferrer"
          className="mt-2 inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-[12px] border border-white/20 bg-white/[0.10] px-3 text-sm font-semibold text-white transition-colors duration-fast hover:bg-white/[0.20] active:bg-white/[0.26]"
        >
          Read
          <ExternalLink aria-hidden="true" size={14} strokeWidth={2} />
        </a>
      </div>
    </article>
  );
}

export default function NewsModal({
  open,
  initialArticleId,
  news,
  loading,
  refreshing,
  onRefresh,
  onClose,
}: NewsModalProps) {
  const [sourceFilter, setSourceFilter] = useState<string>('all');
  const listRef = useRef<HTMLDivElement | null>(null);
  const scrolledRef = useRef<string | null>(null);

  useEffect(() => {
    if (open) setSourceFilter('all');
    else scrolledRef.current = null;
  }, [open, initialArticleId]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const articles = news?.articles ?? [];

  const activeSources = useMemo(
    () => (news?.sources ?? []).filter((source) => source.enabled),
    [news?.sources],
  );

  const visibleArticles = useMemo(() => {
    if (sourceFilter === 'all') return articles;
    return articles.filter((article) => article.sourceId === sourceFilter);
  }, [articles, sourceFilter]);

  useEffect(() => {
    if (!open || !initialArticleId) return;
    if (scrolledRef.current === initialArticleId) return;
    const node = document.getElementById(`news-article-${initialArticleId}`);
    if (!node) return;
    scrolledRef.current = initialArticleId;
    node.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [open, initialArticleId, visibleArticles, loading]);

  if (!open) return null;

  const hasEnabledSources = activeSources.length > 0;
  const errorMessage = news?.error?.trim();

  return createPortal(
    <div
      role="presentation"
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#060809]/65 p-3 backdrop-blur-sm"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="news-modal-title"
        className="flex max-h-[calc(100dvh-1.5rem)] w-full max-w-[920px] flex-col overflow-hidden rounded-[22px] border border-white/15 bg-[#060809]/92 text-white shadow-2xl backdrop-blur-xl"
      >
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-white/10 px-4 py-3 sm:px-5">
          <div className="flex min-w-0 items-center gap-2.5">
            <span
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[12px] border border-white/10 bg-white/[0.08] text-[#7ff0d3]"
              aria-hidden="true"
            >
              <Newspaper size={18} strokeWidth={1.9} />
            </span>
            <h2
              id="news-modal-title"
              className="truncate text-[19px] font-semibold text-white"
            >
              News RSS Reader
            </h2>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={onRefresh}
              disabled={refreshing}
              aria-label="Refresh news"
              className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-2 rounded-[12px] border border-white/20 bg-white/[0.10] px-3 text-sm font-semibold text-white transition-colors duration-fast hover:bg-white/[0.20] active:bg-white/[0.26] disabled:opacity-60"
            >
              <RefreshCw
                aria-hidden="true"
                size={16}
                strokeWidth={2}
                className={refreshing ? 'animate-spin' : undefined}
              />
              Refresh
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close news reader"
              className="flex h-11 w-11 min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-[12px] border border-white/20 bg-white/[0.10] text-white transition-colors duration-fast hover:bg-white/[0.20] active:bg-white/[0.26]"
            >
              <X aria-hidden="true" size={20} strokeWidth={2} />
            </button>
          </div>
        </div>

        <div className="kiosk-scroll-x flex shrink-0 items-center gap-2 border-b border-white/10 px-4 py-2.5 sm:px-5">
          <button
            type="button"
            onClick={() => setSourceFilter('all')}
            aria-pressed={sourceFilter === 'all'}
            className={`inline-flex min-h-[44px] shrink-0 items-center rounded-full border px-4 text-sm font-semibold transition-colors duration-fast ${
              sourceFilter === 'all'
                ? 'border-[#04b488] bg-[#04b488] text-white'
                : 'border-white/15 bg-white/[0.06] text-white/75 hover:bg-white/[0.12] active:bg-white/[0.18]'
            }`}
          >
            All
          </button>
          {activeSources.map((source) => {
            const isActive = sourceFilter === source.id;
            return (
              <button
                key={source.id}
                type="button"
                onClick={() => setSourceFilter(source.id)}
                aria-pressed={isActive}
                className={`inline-flex min-h-[44px] shrink-0 items-center rounded-full border px-4 text-sm font-semibold transition-colors duration-fast ${
                  isActive
                    ? 'border-[#04b488] bg-[#04b488] text-white'
                    : 'border-white/15 bg-white/[0.06] text-white/75 hover:bg-white/[0.12] active:bg-white/[0.18]'
                }`}
              >
                {source.name}
              </button>
            );
          })}
        </div>

        <div ref={listRef} className="kiosk-scroll min-h-0 flex-1 px-4 pb-4 pt-3 sm:px-5">
          {errorMessage ? (
            <div
              role="alert"
              className="mb-3 rounded-[12px] border border-red-400/40 bg-red-500/10 px-3 py-2 text-xs text-red-200"
            >
              {errorMessage}
            </div>
          ) : null}

          {loading && !news ? (
            <div
              role="status"
              className="flex flex-col items-center justify-center gap-2 py-12 text-sm text-white/70"
            >
              <Loader2 aria-hidden="true" size={22} className="animate-spin" />
              Loading headlines…
            </div>
          ) : visibleArticles.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 py-12 text-center">
              <Newspaper aria-hidden="true" size={28} className="text-white/40" />
              <p className="text-sm text-white/70">
                {articles.length === 0 && !hasEnabledSources
                  ? 'No news sources enabled — enable in Admin'
                  : sourceFilter === 'all'
                    ? 'No articles available right now.'
                    : 'No articles from this source right now.'}
              </p>
            </div>
          ) : (
            <div className="flex flex-col gap-2">
              {visibleArticles.map((article) => (
                <ArticleRow
                  key={article.id}
                  article={article}
                  highlighted={Boolean(initialArticleId) && article.id === initialArticleId}
                />
              ))}
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
