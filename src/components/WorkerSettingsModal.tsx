import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  Check,
  Copy,
  ExternalLink,
  FileText,
  FolderPlus,
  Loader2,
  Pencil,
  Plus,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { saveWorkerAssetGroups } from '../lib/workflowApi';
import {
  addGroupToList,
  addPageToGroup,
  deleteGroupFromList,
  deletePageFromGroup,
  updateGroupInList,
  updatePageInGroup,
  validateAssetEntry,
  type WorkerSavedGroup,
} from '../lib/workerAssets';

interface WorkerSettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  workerToken: string;
  workerName: string;
  groups: WorkerSavedGroup[];
  onGroupsChange: (next: WorkerSavedGroup[]) => void;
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

export const WorkerSettingsModal: React.FC<WorkerSettingsModalProps> = ({
  isOpen,
  onClose,
  workerToken,
  workerName,
  groups,
  onGroupsChange,
}) => {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Add Group form state
  const [showAddGroupForm, setShowAddGroupForm] = useState(false);
  const [newGroupName, setNewGroupName] = useState('');
  const [newGroupUrl, setNewGroupUrl] = useState('');

  // Edit Group form state
  const [editingGroupId, setEditingGroupId] = useState<string | null>(null);
  const [editGroupName, setEditGroupName] = useState('');
  const [editGroupUrl, setEditGroupUrl] = useState('');

  // Confirm delete group
  const [confirmDeleteGroupId, setConfirmDeleteGroupId] = useState<string | null>(null);

  // Add Page form state (scoped to a specific group)
  const [addingPageGroupId, setAddingPageGroupId] = useState<string | null>(null);
  const [newPageName, setNewPageName] = useState('');
  const [newPageUrl, setNewPageUrl] = useState('');

  // Edit Page form state
  const [editingPage, setEditingPage] = useState<{ groupId: string; pageId: string } | null>(null);
  const [editPageName, setEditPageName] = useState('');
  const [editPageUrl, setEditPageUrl] = useState('');

  // Confirm delete page
  const [confirmDeletePage, setConfirmDeletePage] = useState<{
    groupId: string;
    pageId: string;
  } | null>(null);

  // Close on Escape
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !saving) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose, saving]);

  // Reset transient forms when modal closes
  useEffect(() => {
    if (!isOpen) {
      setError(null);
      setShowAddGroupForm(false);
      setNewGroupName('');
      setNewGroupUrl('');
      setEditingGroupId(null);
      setConfirmDeleteGroupId(null);
      setAddingPageGroupId(null);
      setNewPageName('');
      setNewPageUrl('');
      setEditingPage(null);
      setConfirmDeletePage(null);
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const totalPages = groups.reduce((sum, g) => sum + g.pages.length, 0);

  const persistGroups = async (next: WorkerSavedGroup[], onSuccess?: () => void) => {
    setError(null);
    setSaving(true);
    try {
      const saved = await saveWorkerAssetGroups(workerToken, next);
      onGroupsChange(saved.assetGroups);
      onSuccess?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save changes. Please try again.');
    } finally {
      setSaving(false);
    }
  };

  const handleCopy = async (id: string, url: string) => {
    await copyLinkToClipboard(url);
    setCopiedId(id);
    window.setTimeout(() => {
      setCopiedId((current) => (current === id ? null : current));
    }, 1500);
  };

  // --- Group handlers ---
  const handleAddGroupSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const check = validateAssetEntry(newGroupName, newGroupUrl);
    if (!check.ok) {
      setError(check.error);
      return;
    }
    const next = addGroupToList(groups, check.name, check.url);
    await persistGroups(next, () => {
      setNewGroupName('');
      setNewGroupUrl('');
      setShowAddGroupForm(false);
    });
  };

  const startEditGroup = (group: WorkerSavedGroup) => {
    setError(null);
    setConfirmDeleteGroupId(null);
    setAddingPageGroupId(null);
    setEditingPage(null);
    setEditingGroupId(group.id);
    setEditGroupName(group.name);
    setEditGroupUrl(group.url);
  };

  const handleEditGroupSubmit = async (e: React.FormEvent, groupId: string) => {
    e.preventDefault();
    const check = validateAssetEntry(editGroupName, editGroupUrl);
    if (!check.ok) {
      setError(check.error);
      return;
    }
    const next = updateGroupInList(groups, groupId, check.name, check.url);
    await persistGroups(next, () => {
      setEditingGroupId(null);
    });
  };

  const handleDeleteGroup = async (groupId: string) => {
    const next = deleteGroupFromList(groups, groupId);
    await persistGroups(next, () => {
      setConfirmDeleteGroupId(null);
      if (editingGroupId === groupId) setEditingGroupId(null);
      if (addingPageGroupId === groupId) setAddingPageGroupId(null);
    });
  };

  // --- Page handlers ---
  const openAddPageForm = (groupId: string) => {
    setError(null);
    setEditingGroupId(null);
    setConfirmDeleteGroupId(null);
    setEditingPage(null);
    setConfirmDeletePage(null);
    if (addingPageGroupId === groupId) {
      setAddingPageGroupId(null);
      return;
    }
    setAddingPageGroupId(groupId);
    setNewPageName('');
    setNewPageUrl('');
  };

  const handleAddPageSubmit = async (e: React.FormEvent, groupId: string) => {
    e.preventDefault();
    const check = validateAssetEntry(newPageName, newPageUrl);
    if (!check.ok) {
      setError(check.error);
      return;
    }
    const next = addPageToGroup(groups, groupId, check.name, check.url);
    await persistGroups(next, () => {
      setNewPageName('');
      setNewPageUrl('');
      setAddingPageGroupId(null);
    });
  };

  const startEditPage = (groupId: string, pageId: string, name: string, url: string) => {
    setError(null);
    setConfirmDeletePage(null);
    setAddingPageGroupId(null);
    setEditingGroupId(null);
    setEditingPage({ groupId, pageId });
    setEditPageName(name);
    setEditPageUrl(url);
  };

  const handleEditPageSubmit = async (e: React.FormEvent, groupId: string, pageId: string) => {
    e.preventDefault();
    const check = validateAssetEntry(editPageName, editPageUrl);
    if (!check.ok) {
      setError(check.error);
      return;
    }
    const next = updatePageInGroup(groups, groupId, pageId, check.name, check.url);
    await persistGroups(next, () => {
      setEditingPage(null);
    });
  };

  const handleDeletePage = async (groupId: string, pageId: string) => {
    const next = deletePageFromGroup(groups, groupId, pageId);
    await persistGroups(next, () => {
      setConfirmDeletePage(null);
      if (editingPage?.groupId === groupId && editingPage?.pageId === pageId) {
        setEditingPage(null);
      }
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-3 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="worker-settings-modal-title"
      onClick={() => {
        if (!saving) onClose();
      }}
    >
      <div
        className="w-full max-w-2xl max-h-[88vh] flex flex-col bg-white border border-slate-200 rounded-2xl shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-slate-200 bg-slate-50/70">
          <div className="min-w-0">
            <h2
              id="worker-settings-modal-title"
              className="text-base font-bold text-slate-900 tracking-tight"
            >
              My Groups &amp; Pages
            </h2>
            <p className="text-xs text-slate-500 mt-0.5 truncate">
              {workerName ? `${workerName} · ` : ''}
              {groups.length} {groups.length === 1 ? 'group' : 'groups'} · {totalPages}{' '}
              {totalPages === 1 ? 'page' : 'pages'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            aria-label="Close settings"
            className="h-8 w-8 inline-flex items-center justify-center rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-200/70 disabled:opacity-50 transition-colors shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Top Action Bar */}
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-3 bg-white">
          <p className="text-xs text-slate-600">
            Add your groups first, then add pages inside each group to stay organized.
          </p>
          <button
            type="button"
            onClick={() => {
              setError(null);
              setShowAddGroupForm((prev) => !prev);
            }}
            disabled={saving}
            className="h-9 px-3.5 inline-flex items-center gap-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
          >
            <FolderPlus className="w-4 h-4" />
            Add Group
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          {error && (
            <div className="flex items-start gap-2 p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-500" />
              <span className="flex-1">{error}</span>
              <button
                type="button"
                onClick={() => setError(null)}
                aria-label="Dismiss error"
                className="text-red-400 hover:text-red-700"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Add Group Inline Form */}
          {showAddGroupForm && (
            <form
              onSubmit={(e) => void handleAddGroupSubmit(e)}
              className="rounded-xl border border-slate-300 bg-slate-50 p-4 space-y-3"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-800 uppercase tracking-wide">
                  New Group
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setShowAddGroupForm(false);
                    setError(null);
                  }}
                  className="text-xs text-slate-500 hover:text-slate-800"
                >
                  Cancel
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Group Name
                  </label>
                  <input
                    type="text"
                    value={newGroupName}
                    onChange={(e) => setNewGroupName(e.target.value)}
                    placeholder="e.g. Stories Group 1"
                    maxLength={120}
                    autoFocus
                    disabled={saving}
                    className="w-full h-9 px-3 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-500"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Group Link
                  </label>
                  <input
                    type="text"
                    value={newGroupUrl}
                    onChange={(e) => setNewGroupUrl(e.target.value)}
                    placeholder="https://facebook.com/groups/..."
                    maxLength={1000}
                    disabled={saving}
                    className="w-full h-9 px-3 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-500"
                  />
                </div>
              </div>
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setShowAddGroupForm(false);
                    setError(null);
                  }}
                  disabled={saving}
                  className="h-8 px-3 text-xs font-medium text-slate-600 bg-white border border-slate-200 rounded-lg hover:bg-slate-100 disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="h-8 px-3.5 inline-flex items-center gap-1.5 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50"
                >
                  {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  Save Group
                </button>
              </div>
            </form>
          )}

          {/* Empty State */}
          {groups.length === 0 && !showAddGroupForm && (
            <div className="rounded-2xl border border-dashed border-slate-300 bg-slate-50/70 py-10 px-6 text-center space-y-3">
              <div className="w-11 h-11 mx-auto rounded-full bg-white border border-slate-200 flex items-center justify-center text-slate-400">
                <Users className="w-5 h-5" />
              </div>
              <div>
                <p className="text-sm font-semibold text-slate-800">No groups yet</p>
                <p className="text-xs text-slate-500 mt-1">
                  Click <span className="font-semibold text-slate-700">Add Group</span> above to
                  save your first group and add pages inside it.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowAddGroupForm(true)}
                className="h-9 px-4 inline-flex items-center gap-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold transition-colors"
              >
                <FolderPlus className="w-4 h-4" />
                Add Group
              </button>
            </div>
          )}

          {/* Group Cards */}
          {groups.map((group) => {
            const isEditingGroup = editingGroupId === group.id;
            const isConfirmingGroupDelete = confirmDeleteGroupId === group.id;
            const isAddingPageHere = addingPageGroupId === group.id;

            return (
              <div
                key={group.id}
                className="rounded-xl border border-slate-200 bg-white overflow-hidden shadow-xs"
              >
                {/* Group Header Row */}
                <div className="p-3.5 sm:p-4 bg-slate-50/80 border-b border-slate-200">
                  {isEditingGroup ? (
                    <form
                      onSubmit={(e) => void handleEditGroupSubmit(e, group.id)}
                      className="space-y-3"
                    >
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                            Group Name
                          </label>
                          <input
                            type="text"
                            value={editGroupName}
                            onChange={(e) => setEditGroupName(e.target.value)}
                            maxLength={120}
                            autoFocus
                            disabled={saving}
                            className="w-full h-8 px-2.5 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-500"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                            Group Link
                          </label>
                          <input
                            type="text"
                            value={editGroupUrl}
                            onChange={(e) => setEditGroupUrl(e.target.value)}
                            maxLength={1000}
                            disabled={saving}
                            className="w-full h-8 px-2.5 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-500"
                          />
                        </div>
                      </div>
                      <div className="flex items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setEditingGroupId(null)}
                          disabled={saving}
                          className="h-7 px-3 text-xs font-medium text-slate-600 bg-white border border-slate-200 rounded-lg hover:bg-slate-100"
                        >
                          Cancel
                        </button>
                        <button
                          type="submit"
                          disabled={saving}
                          className="h-7 px-3 inline-flex items-center gap-1 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50"
                        >
                          {saving && <Loader2 className="w-3 h-3 animate-spin" />}
                          Save
                        </button>
                      </div>
                    </form>
                  ) : (
                    <div className="flex flex-col sm:flex-row sm:items-center gap-3">
                      <div className="flex items-start gap-2.5 flex-1 min-w-0">
                        <div className="w-8 h-8 rounded-lg bg-slate-900 text-white flex items-center justify-center shrink-0 mt-0.5">
                          <Users className="w-4 h-4" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2 min-w-0">
                            <h3 className="text-sm font-bold text-slate-900 truncate">
                              {group.name}
                            </h3>
                            <span className="text-[11px] font-medium text-slate-500 whitespace-nowrap shrink-0">
                              {group.pages.length} {group.pages.length === 1 ? 'page' : 'pages'}
                            </span>
                          </div>
                          <a
                            href={group.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="mt-0.5 inline-flex items-center gap-1 text-xs text-blue-600 hover:text-blue-800 hover:underline max-w-full"
                          >
                            <span className="truncate">{group.url}</span>
                            <ExternalLink className="w-3 h-3 shrink-0" />
                          </a>
                        </div>
                      </div>

                      {/* Group Actions */}
                      <div className="flex items-center gap-1.5 shrink-0">
                        {isConfirmingGroupDelete ? (
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => void handleDeleteGroup(group.id)}
                              disabled={saving}
                              className="h-7 px-2.5 text-[11px] font-semibold text-white bg-red-600 hover:bg-red-700 rounded-lg disabled:opacity-50"
                            >
                              Delete
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteGroupId(null)}
                              disabled={saving}
                              className="h-7 px-2 text-[11px] font-medium text-slate-600 bg-white border border-slate-200 hover:bg-slate-100 rounded-lg"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <>
                            <button
                              type="button"
                              onClick={() => openAddPageForm(group.id)}
                              disabled={saving}
                              className="h-8 px-2.5 inline-flex items-center gap-1 text-xs font-semibold text-blue-700 bg-blue-50 border border-blue-200 rounded-lg hover:bg-blue-100 disabled:opacity-50 transition-colors whitespace-nowrap"
                            >
                              <Plus className="w-3.5 h-3.5" />
                              Add Page
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleCopy(group.id, group.url)}
                              title="Copy group link"
                              aria-label="Copy group link"
                              className="h-8 w-8 inline-flex items-center justify-center text-slate-500 bg-white border border-slate-200 rounded-lg hover:bg-slate-100 hover:text-slate-900 transition-colors"
                            >
                              {copiedId === group.id ? (
                                <Check className="w-3.5 h-3.5 text-emerald-600" />
                              ) : (
                                <Copy className="w-3.5 h-3.5" />
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={() => startEditGroup(group)}
                              disabled={saving}
                              title="Edit group"
                              aria-label="Edit group"
                              className="h-8 w-8 inline-flex items-center justify-center text-slate-500 bg-white border border-slate-200 rounded-lg hover:bg-slate-100 hover:text-slate-900 disabled:opacity-50 transition-colors"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteGroupId(group.id)}
                              disabled={saving}
                              title="Delete group"
                              aria-label="Delete group"
                              className="h-8 w-8 inline-flex items-center justify-center text-slate-500 bg-white border border-slate-200 rounded-lg hover:bg-red-50 hover:text-red-600 hover:border-red-200 disabled:opacity-50 transition-colors"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  )}
                </div>

                {/* Nested Pages Section */}
                <div className="p-3.5 sm:p-4 space-y-2.5 bg-white">
                  {isAddingPageHere && (
                    <form
                      onSubmit={(e) => void handleAddPageSubmit(e, group.id)}
                      className="rounded-lg border border-blue-200 bg-blue-50/50 p-3 space-y-2.5"
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-bold text-blue-900 uppercase tracking-wide">
                          New Page in {group.name}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setAddingPageGroupId(null);
                            setError(null);
                          }}
                          className="text-xs text-slate-500 hover:text-slate-800"
                        >
                          Cancel
                        </button>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                            Page Name
                          </label>
                          <input
                            type="text"
                            value={newPageName}
                            onChange={(e) => setNewPageName(e.target.value)}
                            placeholder="e.g. My Page 1"
                            maxLength={120}
                            autoFocus
                            disabled={saving}
                            className="w-full h-8 px-2.5 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                            Page Link
                          </label>
                          <input
                            type="text"
                            value={newPageUrl}
                            onChange={(e) => setNewPageUrl(e.target.value)}
                            placeholder="https://facebook.com/..."
                            maxLength={1000}
                            disabled={saving}
                            className="w-full h-8 px-2.5 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                          />
                        </div>
                      </div>
                      <div className="flex items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setAddingPageGroupId(null);
                            setError(null);
                          }}
                          disabled={saving}
                          className="h-7 px-3 text-xs font-medium text-slate-600 bg-white border border-slate-200 rounded-lg hover:bg-slate-100"
                        >
                          Cancel
                        </button>
                        <button
                          type="submit"
                          disabled={saving}
                          className="h-7 px-3 inline-flex items-center gap-1 text-xs font-semibold text-white bg-blue-600 rounded-lg hover:bg-blue-700 disabled:opacity-50"
                        >
                          {saving && <Loader2 className="w-3 h-3 animate-spin" />}
                          Save Page
                        </button>
                      </div>
                    </form>
                  )}

                  {group.pages.length === 0 ? (
                    <p className="text-xs text-slate-400 pl-3 border-l-2 border-slate-200 py-1">
                      No pages in this group yet. Click <strong className="text-slate-600">Add Page</strong> to add one.
                    </p>
                  ) : (
                    <ul className="space-y-2 pl-3 border-l-2 border-slate-200">
                      {group.pages.map((page) => {
                        const isEditingThisPage =
                          editingPage?.groupId === group.id && editingPage?.pageId === page.id;
                        const isConfirmingPageDelete =
                          confirmDeletePage?.groupId === group.id &&
                          confirmDeletePage?.pageId === page.id;

                        return (
                          <li
                            key={page.id}
                            className="rounded-lg border border-slate-200 bg-slate-50/40 px-3 py-2.5"
                          >
                            {isEditingThisPage ? (
                              <form
                                onSubmit={(e) => void handleEditPageSubmit(e, group.id, page.id)}
                                className="space-y-2.5"
                              >
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                                  <div>
                                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                                      Page Name
                                    </label>
                                    <input
                                      type="text"
                                      value={editPageName}
                                      onChange={(e) => setEditPageName(e.target.value)}
                                      maxLength={120}
                                      autoFocus
                                      disabled={saving}
                                      className="w-full h-8 px-2.5 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                                    />
                                  </div>
                                  <div>
                                    <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                                      Page Link
                                    </label>
                                    <input
                                      type="text"
                                      value={editPageUrl}
                                      onChange={(e) => setEditPageUrl(e.target.value)}
                                      maxLength={1000}
                                      disabled={saving}
                                      className="w-full h-8 px-2.5 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                                    />
                                  </div>
                                </div>
                                <div className="flex items-center justify-end gap-2">
                                  <button
                                    type="button"
                                    onClick={() => setEditingPage(null)}
                                    disabled={saving}
                                    className="h-7 px-2.5 text-xs font-medium text-slate-600 bg-white border border-slate-200 rounded-lg hover:bg-slate-100"
                                  >
                                    Cancel
                                  </button>
                                  <button
                                    type="submit"
                                    disabled={saving}
                                    className="h-7 px-3 inline-flex items-center gap-1 text-xs font-semibold text-white bg-blue-600 rounded-lg hover:bg-blue-700 disabled:opacity-50"
                                  >
                                    {saving && <Loader2 className="w-3 h-3 animate-spin" />}
                                    Save
                                  </button>
                                </div>
                              </form>
                            ) : (
                              <div className="flex items-center justify-between gap-2.5">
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
                                <div className="flex items-center gap-1 shrink-0">
                                  {isConfirmingPageDelete ? (
                                    <>
                                      <button
                                        type="button"
                                        onClick={() => void handleDeletePage(group.id, page.id)}
                                        disabled={saving}
                                        className="h-6 px-2 text-[11px] font-semibold text-white bg-red-600 hover:bg-red-700 rounded-md disabled:opacity-50"
                                      >
                                        Delete
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => setConfirmDeletePage(null)}
                                        disabled={saving}
                                        className="h-6 px-2 text-[11px] font-medium text-slate-600 bg-white border border-slate-200 hover:bg-slate-100 rounded-md"
                                      >
                                        Cancel
                                      </button>
                                    </>
                                  ) : (
                                    <>
                                      <button
                                        type="button"
                                        onClick={() => void handleCopy(page.id, page.url)}
                                        title="Copy page link"
                                        aria-label="Copy page link"
                                        className="h-7 w-7 inline-flex items-center justify-center text-slate-500 bg-white border border-slate-200 rounded-md hover:bg-slate-100 hover:text-slate-900 transition-colors"
                                      >
                                        {copiedId === page.id ? (
                                          <Check className="w-3 h-3 text-emerald-600" />
                                        ) : (
                                          <Copy className="w-3 h-3" />
                                        )}
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          startEditPage(group.id, page.id, page.name, page.url)
                                        }
                                        disabled={saving}
                                        title="Edit page"
                                        aria-label="Edit page"
                                        className="h-7 w-7 inline-flex items-center justify-center text-slate-500 bg-white border border-slate-200 rounded-md hover:bg-slate-100 hover:text-slate-900 disabled:opacity-50 transition-colors"
                                      >
                                        <Pencil className="w-3 h-3" />
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setConfirmDeletePage({
                                            groupId: group.id,
                                            pageId: page.id,
                                          })
                                        }
                                        disabled={saving}
                                        title="Delete page"
                                        aria-label="Delete page"
                                        className="h-7 w-7 inline-flex items-center justify-center text-slate-500 bg-white border border-slate-200 rounded-md hover:bg-red-50 hover:text-red-600 hover:border-red-200 disabled:opacity-50 transition-colors"
                                      >
                                        <Trash2 className="w-3 h-3" />
                                      </button>
                                    </>
                                  )}
                                </div>
                              </div>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
