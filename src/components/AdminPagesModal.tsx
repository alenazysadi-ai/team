import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Copy,
  ExternalLink,
  FileText,
  RefreshCw,
  Search,
  Users,
  X,
} from 'lucide-react';
import type { AdminWorkerSummary } from '../lib/workflowApi';

interface AdminPagesModalProps {
  isOpen: boolean;
  onClose: () => void;
  workers: AdminWorkerSummary[];
  onRefresh: () => void;
  refreshing?: boolean;
}

async function copyLinkToClipboard(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    return;
  } catch {
    // Fallback for restricted clipboard contexts
  }
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', '');
  textarea.style.position = 'fixed';
  textarea.style.opacity = '0';
  textarea.style.pointerEvents = 'none';
  document.body.appendChild(textarea);
  textarea.select();
  try {
    document.execCommand('copy');
  } finally {
    document.body.removeChild(textarea);
  }
}

export const AdminPagesModal: React.FC<AdminPagesModalProps> = ({
  isOpen,
  onClose,
  workers,
  onRefresh,
  refreshing = false,
}) => {
  const [selectedWorkerId, setSelectedWorkerId] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  useEffect(() => {
    if (!isOpen) {
      setSearchQuery('');
      setSelectedWorkerId('all');
    }
  }, [isOpen]);

  const totals = useMemo(() => {
    let groupsCount = 0;
    let pagesCount = 0;
    let workersWithData = 0;
    for (const w of workers) {
      const gList = Array.isArray(w.assetGroups) ? w.assetGroups : [];
      if (gList.length > 0) workersWithData += 1;
      groupsCount += gList.length;
      for (const g of gList) {
        pagesCount += Array.isArray(g.pages) ? g.pages.length : 0;
      }
    }
    return { groupsCount, pagesCount, workersWithData };
  }, [workers]);

  const filteredWorkers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return workers
      .filter((w) => selectedWorkerId === 'all' || w.id === selectedWorkerId)
      .map((w) => {
        const groups = Array.isArray(w.assetGroups) ? w.assetGroups : [];
        if (!q) {
          return { worker: w, groups };
        }
        const workerMatches = w.name.toLowerCase().includes(q);
        const filteredGroups = groups
          .map((g) => {
            const groupMatches =
              workerMatches ||
              g.name.toLowerCase().includes(q) ||
              g.url.toLowerCase().includes(q);
            const matchingPages = (g.pages || []).filter(
              (p) =>
                groupMatches ||
                p.name.toLowerCase().includes(q) ||
                p.url.toLowerCase().includes(q)
            );
            if (groupMatches) {
              return g;
            }
            if (matchingPages.length > 0) {
              return { ...g, pages: matchingPages };
            }
            return null;
          })
          .filter((g): g is NonNullable<typeof g> => g !== null);

        return { worker: w, groups: filteredGroups };
      })
      .filter(({ groups }) => !q || groups.length > 0);
  }, [workers, selectedWorkerId, searchQuery]);

  if (!isOpen) return null;

  const handleCopy = async (id: string, url: string) => {
    await copyLinkToClipboard(url);
    setCopiedId(id);
    window.setTimeout(() => {
      setCopiedId((current) => (current === id ? null : current));
    }, 1500);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-3 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="admin-pages-modal-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-4xl max-h-[88vh] flex flex-col bg-white border border-slate-200 rounded-2xl shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-slate-200 bg-slate-50/70">
          <div className="min-w-0">
            <h2
              id="admin-pages-modal-title"
              className="text-base font-bold text-slate-900 tracking-tight"
            >
              Workers Groups &amp; Pages
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {workers.length} {workers.length === 1 ? 'worker' : 'workers'} · {totals.groupsCount}{' '}
              {totals.groupsCount === 1 ? 'group' : 'groups'} · {totals.pagesCount}{' '}
              {totals.pagesCount === 1 ? 'page' : 'pages'}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onRefresh}
              disabled={refreshing}
              className="h-8 px-3 inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 disabled:opacity-50 transition-colors whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              Refresh
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close pages modal"
              className="h-8 w-8 inline-flex items-center justify-center rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-200/70 transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Filters */}
        <div className="px-5 py-3.5 border-b border-slate-200 bg-white space-y-3">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search by worker, group name, page name, or link..."
              className="w-full h-9 pl-9 pr-9 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-400 focus:bg-white transition-colors"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Clear search"
                className="p-1 text-slate-400 hover:text-slate-700 absolute right-2 top-1/2 -translate-y-1/2"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {workers.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setSelectedWorkerId('all')}
                className={`h-7 px-3 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                  selectedWorkerId === 'all'
                    ? 'bg-slate-900 text-white'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                All ({totals.groupsCount}G · {totals.pagesCount}P)
              </button>
              {workers.map((w) => {
                const gCount = Array.isArray(w.assetGroups) ? w.assetGroups.length : 0;
                const pCount = Array.isArray(w.assetGroups)
                  ? w.assetGroups.reduce((sum, g) => sum + (g.pages?.length || 0), 0)
                  : 0;
                const active = selectedWorkerId === w.id;
                return (
                  <button
                    key={w.id}
                    type="button"
                    onClick={() => setSelectedWorkerId(w.id)}
                    className={`h-7 px-3 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-slate-900 text-white'
                        : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                    }`}
                  >
                    {w.name} ({gCount}G · {pCount}P)
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5 bg-slate-50/40">
          {filteredWorkers.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 bg-white py-12 px-6 text-center space-y-2">
              <Users className="w-8 h-8 text-slate-300 mx-auto" />
              <p className="text-sm font-semibold text-slate-800">No matching groups or pages</p>
              <p className="text-xs text-slate-500">
                {searchQuery
                  ? 'Try another search term or clear the filter.'
                  : 'Workers have not added any groups or pages yet.'}
              </p>
            </div>
          ) : (
            filteredWorkers.map(({ worker, groups }) => {
              const workerPagesCount = groups.reduce((sum, g) => sum + (g.pages?.length || 0), 0);
              return (
                <section
                  key={worker.id}
                  className="rounded-2xl border border-slate-200 bg-white overflow-hidden shadow-xs"
                >
                  <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-3">
                    <div className="min-w-0 flex items-center gap-2">
                      <span className="text-sm font-bold text-slate-900 truncate">
                        {worker.name}
                      </span>
                      {!worker.active && (
                        <span className="text-[11px] font-medium text-slate-500 bg-slate-200/70 px-2 py-0.5 rounded-md">
                          Paused
                        </span>
                      )}
                    </div>
                    <span className="text-xs font-medium text-slate-500 whitespace-nowrap shrink-0">
                      {groups.length} {groups.length === 1 ? 'group' : 'groups'} ·{' '}
                      {workerPagesCount} {workerPagesCount === 1 ? 'page' : 'pages'}
                    </span>
                  </div>

                  {groups.length === 0 ? (
                    <div className="px-4 py-6 text-xs text-slate-400 text-center">
                      No groups or pages added by {worker.name} yet.
                    </div>
                  ) : (
                    <div className="p-4 space-y-3">
                      {groups.map((group) => (
                        <div
                          key={group.id}
                          className="rounded-xl border border-slate-200 overflow-hidden"
                        >
                          {/* Group row */}
                          <div className="px-3.5 py-3 bg-slate-50/80 border-b border-slate-200 flex items-center justify-between gap-3">
                            <div className="flex items-start gap-2.5 min-w-0 flex-1">
                              <div className="w-7 h-7 rounded-lg bg-slate-900 text-white flex items-center justify-center shrink-0 mt-0.5">
                                <Users className="w-3.5 h-3.5" />
                              </div>
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-2 min-w-0">
                                  <h3 className="text-sm font-bold text-slate-900 truncate">
                                    {group.name}
                                  </h3>
                                  <span className="text-[11px] text-slate-500 whitespace-nowrap shrink-0">
                                    {group.pages.length}{' '}
                                    {group.pages.length === 1 ? 'page' : 'pages'}
                                  </span>
                                </div>
                                <a
                                  href={group.url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 text-xs text-blue-600 hover:text-blue-800 hover:underline max-w-full"
                                >
                                  <span className="truncate">{group.url}</span>
                                  <ExternalLink className="w-3 h-3 shrink-0" />
                                </a>
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() => void handleCopy(`${worker.id}:${group.id}`, group.url)}
                              title="Copy group link"
                              aria-label="Copy group link"
                              className="h-8 w-8 inline-flex items-center justify-center text-slate-500 bg-white border border-slate-200 rounded-lg hover:bg-slate-100 hover:text-slate-900 transition-colors shrink-0"
                            >
                              {copiedId === `${worker.id}:${group.id}` ? (
                                <Check className="w-3.5 h-3.5 text-emerald-600" />
                              ) : (
                                <Copy className="w-3.5 h-3.5" />
                              )}
                            </button>
                          </div>

                          {/* Nested pages */}
                          <div className="p-3 bg-white">
                            {group.pages.length === 0 ? (
                              <p className="text-xs text-slate-400 pl-3 border-l-2 border-slate-200 py-1">
                                No pages inside this group yet.
                              </p>
                            ) : (
                              <ul className="space-y-2 pl-3 border-l-2 border-slate-200">
                                {group.pages.map((page) => (
                                  <li
                                    key={page.id}
                                    className="rounded-lg border border-slate-200 bg-slate-50/40 px-3 py-2 flex items-center justify-between gap-2.5"
                                  >
                                    <div className="flex items-start gap-2 min-w-0 flex-1">
                                      <FileText className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                                      <div className="min-w-0 flex-1">
                                        <div className="text-xs font-semibold text-slate-900 truncate">
                                          {page.name}
                                        </div>
                                        <a
                                          href={page.url}
                                          target="_blank"
                                          rel="noopener noreferrer"
                                          className="inline-flex items-center gap-1 text-[11px] text-blue-600 hover:text-blue-800 hover:underline max-w-full"
                                        >
                                          <span className="truncate">{page.url}</span>
                                          <ExternalLink className="w-2.5 h-2.5 shrink-0" />
                                        </a>
                                      </div>
                                    </div>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        void handleCopy(`${worker.id}:${group.id}:${page.id}`, page.url)
                                      }
                                      title="Copy page link"
                                      aria-label="Copy page link"
                                      className="h-7 w-7 inline-flex items-center justify-center text-slate-500 bg-white border border-slate-200 rounded-md hover:bg-slate-100 hover:text-slate-900 transition-colors shrink-0"
                                    >
                                      {copiedId === `${worker.id}:${group.id}:${page.id}` ? (
                                        <Check className="w-3 h-3 text-emerald-600" />
                                      ) : (
                                        <Copy className="w-3 h-3" />
                                      )}
                                    </button>
                                  </li>
                                ))}
                              </ul>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
