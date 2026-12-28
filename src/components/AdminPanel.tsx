import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeftRight,
  Check,
  CheckCircle2,
  Clock,
  Cloud,
  CloudDownload,
  CloudUpload,
  Copy,
  Download,
  ExternalLink,
  FileSpreadsheet,
  Globe,
  History,
  KeyRound,
  Lock,
  LogOut,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Settings,
  Trash2,
  Upload,
  Users,
  X,
} from 'lucide-react';
import { AdminPagesModal } from './AdminPagesModal';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  auth,
  clearWorkspaceAccessToken,
  connectAdminGoogleWorkspace,
  getWorkspaceAccessToken,
  logoutUser,
  signInWithGoogleBasic,
} from '../lib/firebase';
import {
  getCloudBackupSummary,
  isAuthorizedCloudAdminEmail,
  restoreWorkflowBackupFromCloud,
  saveWorkflowBackupToCloud,
  type CloudBackupSummary,
} from '../lib/workflowCloudBackup';
import {
  computeBackupFingerprint,
  isFreshEmptyStore,
} from '../lib/workflowCloudCodec';
import {
  DEFAULT_PUBLIC_BASE_URL,
  buildWorkerShareUrl,
  isAiStudioPreviewHost,
  isBlockedNonAppUrl,
  isPrivateDevPreviewHost,
  slugifyWorkerName,
} from '../lib/workerLink';
import {
  addSharedStorySheet,
  createAdminWorker,
  deleteAdminWorker,
  deleteSharedStorySheet,
  exportAdminBackup,
  fetchAdminArticleConfig,
  fetchAdminWorkers,
  importAdminArticleConfigCsv,
  importAdminBackup,
  logoutAdmin,
  pushAdminArticleConfigToSheet,
  rebalanceSharedSheets,
  removeAdminServiceAccountJson,
  replaceSharedStorySheet,
  resetWorkerTodayProgress,
  rotateWorkerLink,
  saveAdminArticleConfig,
  saveAdminServiceAccountJson,
  syncAdminArticleConfigFromSheet,
  syncAdminWorker,
  syncAllAdminWorkers,
  testAdminServiceAccountJson,
  testAdminSheetWriteAccess,
  updateAdminSettings,
  updateAdminTimezone,
  updateAdminWorker,
  type AdminArticleConfig,
  type AdminWorkerSummary,
  type ServiceAccountStatus,
  type SharedStorySheetSummary,
} from '../lib/workflowApi';

interface AdminPanelProps {
  onOpenWorkerPreview: (workerToken: string) => void;
  onLocked: () => void;
}

const COMMON_TIMEZONES = [
  'Africa/Casablanca',
  'UTC',
  'Europe/London',
  'Europe/Paris',
  'Europe/Madrid',
  'Asia/Riyadh',
  'Asia/Dubai',
  'America/New_York',
  'America/Los_Angeles',
];

export const AdminPanel: React.FC<AdminPanelProps> = ({
  onOpenWorkerPreview,
  onLocked,
}) => {
  const [selectedDate, setSelectedDate] = useState<string>('');
  const [serverToday, setServerToday] = useState<string>('');
  const [timezone, setTimezone] = useState<string>('Africa/Casablanca');
  const [publicBaseUrl, setPublicBaseUrl] = useState<string>('');
  const [publicUrlInput, setPublicUrlInput] = useState<string>('');
  const [savingPublicUrl, setSavingPublicUrl] = useState<boolean>(false);
  const [backupSheetUrl, setBackupSheetUrl] = useState<string>('');
  const [backupSheetUrlInput, setBackupSheetUrlInput] = useState<string>('');
  const [savingBackupUrl, setSavingBackupUrl] = useState<boolean>(false);
  const [testingBackupSheet, setTestingBackupSheet] = useState<boolean>(false);
  const [backupSheetStatus, setBackupSheetStatus] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);
  const [importingBackup, setImportingBackup] = useState<boolean>(false);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [cloudSummary, setCloudSummary] = useState<CloudBackupSummary | null>(null);
  const [cloudSaving, setCloudSaving] = useState<boolean>(false);
  const [cloudRestoring, setCloudRestoring] = useState<boolean>(false);
  const [cloudStatusMsg, setCloudStatusMsg] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);
  const [autoCloudBackup, setAutoCloudBackup] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('fahd_auto_cloud_backup_v1') !== '0';
    } catch {
      return true;
    }
  });
  const [restoreBannerDismissed, setRestoreBannerDismissed] = useState<boolean>(false);
  const lastSavedCloudFingerprintRef = useRef<string>('');
  const lastAutoCloudAttemptAtRef = useRef<number>(0);
  const [availableDates, setAvailableDates] = useState<string[]>([]);
  const [workers, setWorkers] = useState<AdminWorkerSummary[]>([]);
  const [sharedSheets, setSharedSheets] = useState<SharedStorySheetSummary[]>([]);
  const [serviceAccount, setServiceAccount] = useState<ServiceAccountStatus>({
    configured: false,
    source: 'none',
    clientEmail: null,
    projectId: null,
    keyIdLast4: null,
    uploadedAt: null,
  });
  const [pendingSaJson, setPendingSaJson] = useState<string>('');
  const [pendingSaFileName, setPendingSaFileName] = useState<string>('');
  const [savingSaJson, setSavingSaJson] = useState<boolean>(false);
  const [testingSaJson, setTestingSaJson] = useState<boolean>(false);
  const [removingSaJson, setRemovingSaJson] = useState<boolean>(false);
  const [saJsonStatus, setSaJsonStatus] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);
  const [copiedSaEmail, setCopiedSaEmail] = useState(false);
  const [loading, setLoading] = useState<boolean>(true);
  const [syncingAll, setSyncingAll] = useState<boolean>(false);
  const [rebalancing, setRebalancing] = useState<boolean>(false);
  const [syncingId, setSyncingId] = useState<string | null>(null);
  const [rotatingId, setRotatingId] = useState<string | null>(null);

  // Add / Edit Worker form (Name only — stories are auto-split from Story Database Sheets)
  const [showAddForm, setShowAddForm] = useState<boolean>(false);
  const [editingWorker, setEditingWorker] = useState<AdminWorkerSummary | null>(null);
  const [formName, setFormName] = useState('');
  const [formDailyUrls, setFormDailyUrls] = useState<string>('20');
  const [submitting, setSubmitting] = useState(false);

  // Shared Story Database Sheet modals (Add auto-split / Instant Replace / Remove)
  const [showAddStorySheet, setShowAddStorySheet] = useState(false);
  const [storySheetUrl, setStorySheetUrl] = useState('');
  const [submittingStorySheet, setSubmittingStorySheet] = useState(false);
  const [storySheetModalError, setStorySheetModalError] = useState<{
    message: string;
    needsPrivateAuth?: boolean;
  } | null>(null);
  const [addedSheetResult, setAddedSheetResult] = useState<{
    sheetName: string;
    totalPosts: number;
    workerBreakdown: Array<{
      workerId: string;
      workerName: string;
      assignedCount: number;
      totalStockAfter: number;
    }>;
  } | null>(null);

  const [replaceTargetSheet, setReplaceTargetSheet] = useState<SharedStorySheetSummary | null>(null);
  const [replaceSheetUrl, setReplaceSheetUrl] = useState('');
  const [replacingSheet, setReplacingSheet] = useState(false);
  const [replaceModalError, setReplaceModalError] = useState<{
    message: string;
    needsPrivateAuth?: boolean;
  } | null>(null);

  const [deleteSheetTarget, setDeleteSheetTarget] = useState<SharedStorySheetSummary | null>(null);
  const [deletingSheet, setDeletingSheet] = useState(false);

  const [notice, setNotice] = useState<{
    type: 'success' | 'error';
    message: string;
    needsPrivateAuth?: boolean;
    breakdown?: Array<{
      workerId: string;
      workerName: string;
      assignedCount: number;
    }>;
  } | null>(null);
  const [copiedWorkerId, setCopiedWorkerId] = useState<string | null>(null);
  const [historyWorker, setHistoryWorker] = useState<AdminWorkerSummary | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<AdminWorkerSummary | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [resetTarget, setResetTarget] = useState<AdminWorkerSummary | null>(null);
  const [resetting, setResetting] = useState(false);
  const [authorizingGoogle, setAuthorizingGoogle] = useState(false);
  const [connectedGoogleEmail, setConnectedGoogleEmail] = useState<string | null>(null);
  const prevServerTodayRef = useRef<string>('');

  // Dashboard Settings modal state (Daily controls, KPIs, Google Sheets Auto-Write, Service Account JSON, Backup URL, Team Link & Backup)
  const [showDashboardSettings, setShowDashboardSettings] = useState(false);

  // Story Database Settings modal state (Shared Story Database Sheets list, Rebalance, Replace, Delete)
  const [showStoryDbSettings, setShowStoryDbSettings] = useState(false);

  // Workers saved Groups & Pages overview modal state
  const [showPagesModal, setShowPagesModal] = useState(false);

  // Article & Ads Config modal state (OpenAI model, Config Sheet sync, AdSense Codes 1-4)
  const [showArticleConfig, setShowArticleConfig] = useState(false);
  const [articleConfig, setArticleConfig] = useState<AdminArticleConfig | null>(null);
  const [configSheetUrlInput, setConfigSheetUrlInput] = useState('');
  const [configModelInput, setConfigModelInput] = useState<'gpt-4o-mini' | 'gpt-4o' | 'gpt-4.1-mini'>('gpt-4o-mini');
  const [adsenseInputs, setAdsenseInputs] = useState<[string, string, string, string]>(['', '', '', '']);
  const [loadingArticleConfig, setLoadingArticleConfig] = useState(false);
  const [savingArticleConfig, setSavingArticleConfig] = useState(false);
  const [syncingArticleConfig, setSyncingArticleConfig] = useState(false);
  const [pushingConfigSheet, setPushingConfigSheet] = useState(false);
  const [articleConfigNotice, setArticleConfigNotice] = useState<{
    type: 'success' | 'error';
    message: string;
    needsPrivateAuth?: boolean;
  } | null>(null);

  const timezoneOptions = useMemo(() => {
    const localTz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const set = new Set<string>(COMMON_TIMEZONES);
    if (localTz) set.add(localTz);
    if (timezone) set.add(timezone);
    return Array.from(set);
  }, [timezone]);

  const handleAuthError = useCallback(
    (err: unknown): boolean => {
      const status = (err as Error & { status?: number })?.status;
      if (status === 401) {
        onLocked();
        return true;
      }
      return false;
    },
    [onLocked]
  );

  const loadWorkers = useCallback(
    async (targetDate?: string, silent = false) => {
      if (!silent) setLoading(true);
      try {
        const data = await fetchAdminWorkers(targetDate || undefined);
        const rolledOver =
          Boolean(prevServerTodayRef.current) &&
          prevServerTodayRef.current !== data.serverToday;
        const wasViewingPreviousToday =
          !targetDate || targetDate === prevServerTodayRef.current;

        prevServerTodayRef.current = data.serverToday;
        setServerToday(data.serverToday);
        setTimezone(data.timezone);
        if (typeof data.publicBaseUrl === 'string') {
          setPublicBaseUrl(data.publicBaseUrl);
          setPublicUrlInput((prev) => prev || data.publicBaseUrl || '');
        }
        if (typeof data.backupSheetUrl === 'string') {
          setBackupSheetUrl(data.backupSheetUrl);
          setBackupSheetUrlInput((prev) => prev || data.backupSheetUrl || '');
        }
        setAvailableDates(data.availableDates);

        if (rolledOver && wasViewingPreviousToday && data.date !== data.serverToday) {
          setSelectedDate(data.serverToday);
          const fresh = await fetchAdminWorkers(data.serverToday);
          setWorkers(fresh.workers);
          setSharedSheets(fresh.sharedSheets || []);
          if (typeof fresh.publicBaseUrl === 'string') {
            setPublicBaseUrl(fresh.publicBaseUrl);
          }
          if (typeof fresh.backupSheetUrl === 'string') {
            setBackupSheetUrl(fresh.backupSheetUrl);
          }
          if (fresh.serviceAccount) setServiceAccount(fresh.serviceAccount);
          setAvailableDates(fresh.availableDates);
          return;
        }

        setSelectedDate(data.date);
        setWorkers(data.workers);
        setSharedSheets(data.sharedSheets || []);
        if (data.serviceAccount) setServiceAccount(data.serviceAccount);
      } catch (err) {
        if (handleAuthError(err)) return;
        if (!silent) {
          setNotice({
            type: 'error',
            message: err instanceof Error ? err.message : 'Unable to load workers.',
          });
        }
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [handleAuthError]
  );

  useEffect(() => {
    void loadWorkers(selectedDate || undefined);
  }, [selectedDate, loadWorkers]);

  // Live daily tracking refresh every 15s (also auto-switches at 00:00 rollover)
  useEffect(() => {
    const timer = window.setInterval(() => {
      void loadWorkers(selectedDate || undefined, true);
    }, 15000);
    return () => window.clearInterval(timer);
  }, [selectedDate, loadWorkers]);

  const kpis = useMemo(() => {
    const totalWorkers = workers.length;
    const activeWorkers = workers.filter((w) => w.active).length;
    const totalAssigned = workers.reduce((s, w) => s + w.today.total, 0);
    const totalValidated = workers.reduce((s, w) => s + w.today.validated, 0);
    const totalRemaining = Math.max(0, totalAssigned - totalValidated);
    const completedWorkers = workers.filter(
      (w) => w.today.total > 0 && w.today.validated === w.today.total
    ).length;
    const pct = totalAssigned > 0 ? Math.round((totalValidated / totalAssigned) * 100) : 0;

    return {
      totalWorkers,
      activeWorkers,
      totalAssigned,
      totalValidated,
      totalRemaining,
      completedWorkers,
      pct,
    };
  }, [workers]);

  const openAddModal = () => {
    setEditingWorker(null);
    setFormName('');
    setFormDailyUrls('20');
    setShowAddForm(true);
    setNotice(null);
  };

  const openEditModal = (worker: AdminWorkerSummary) => {
    setEditingWorker(worker);
    setFormName(worker.name);
    setFormDailyUrls(String(worker.dailyUrlTarget ?? 20));
    setShowAddForm(true);
    setNotice(null);
  };

  const applyArticleConfigState = (cfg: AdminArticleConfig) => {
    setArticleConfig(cfg);
    setConfigSheetUrlInput(cfg.configSheetUrl || '');
    setConfigModelInput(cfg.openaiModel || 'gpt-4o-mini');
    setAdsenseInputs([
      cfg.adsenseCodes[0] || '',
      cfg.adsenseCodes[1] || '',
      cfg.adsenseCodes[2] || '',
      cfg.adsenseCodes[3] || '',
    ]);
  };

  const openArticleConfigModal = async () => {
    setShowArticleConfig(true);
    setArticleConfigNotice(null);
    setLoadingArticleConfig(true);
    try {
      const res = await fetchAdminArticleConfig();
      applyArticleConfigState(res.config);
    } catch (err) {
      if (handleAuthError(err)) return;
      setArticleConfigNotice({
        type: 'error',
        message: err instanceof Error ? err.message : 'Unable to load Article & Ads config.',
      });
    } finally {
      setLoadingArticleConfig(false);
    }
  };

  const handleSaveArticleConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingArticleConfig(true);
    setArticleConfigNotice(null);
    try {
      const res = await saveAdminArticleConfig({
        configSheetUrl: configSheetUrlInput.trim(),
        openaiModel: configModelInput,
        adsenseCodes: adsenseInputs,
      });
      applyArticleConfigState(res.config);
      setArticleConfigNotice({
        type: 'success',
        message: 'Article & Ads configuration saved.',
      });
    } catch (err) {
      if (handleAuthError(err)) return;
      setArticleConfigNotice({
        type: 'error',
        message: err instanceof Error ? err.message : 'Failed to save configuration.',
      });
    } finally {
      setSavingArticleConfig(false);
    }
  };

  const handleSyncConfigSheet = async () => {
    setSyncingArticleConfig(true);
    setArticleConfigNotice(null);
    try {
      const res = await syncAdminArticleConfigFromSheet(configSheetUrlInput.trim() || undefined);
      applyArticleConfigState(res.config);
      setArticleConfigNotice({
        type: 'success',
        message: `Synced ${res.populatedFieldsCount} field${res.populatedFieldsCount === 1 ? '' : 's'} (OpenAI & AdSense Codes 1–4) from "${res.targetSheet}".`,
      });
    } catch (err) {
      if (handleAuthError(err)) return;
      const code = (err as Error & { code?: string })?.code;
      setArticleConfigNotice({
        type: 'error',
        message: err instanceof Error ? err.message : 'Failed to sync Config Sheet.',
        needsPrivateAuth: code === 'SHEET_PRIVATE',
      });
    } finally {
      setSyncingArticleConfig(false);
    }
  };

  const handlePushConfigSheet = async () => {
    setPushingConfigSheet(true);
    setArticleConfigNotice(null);
    try {
      const res = await pushAdminArticleConfigToSheet({
        configSheetUrl: configSheetUrlInput.trim() || undefined,
        adsenseCodes: adsenseInputs,
      });
      applyArticleConfigState(res.config);
      setArticleConfigNotice({
        type: 'success',
        message: `Wrote ${res.updatedCount} AdSense field${res.updatedCount === 1 ? '' : 's'} directly to "${res.targetSheet}".`,
      });
    } catch (err) {
      if (handleAuthError(err)) return;
      setArticleConfigNotice({
        type: 'error',
        message: err instanceof Error ? err.message : 'Failed to write to Config Sheet.',
      });
    } finally {
      setPushingConfigSheet(false);
    }
  };

  const copyTextToClipboard = async (text: string): Promise<boolean> => {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.left = '-9999px';
        document.body.appendChild(ta);
        ta.select();
        const ok = document.execCommand('copy');
        document.body.removeChild(ta);
        return ok;
      } catch {
        return false;
      }
    }
  };

  const handleCopyServiceAccountEmail = async () => {
    if (!serviceAccount.clientEmail) return;
    if (await copyTextToClipboard(serviceAccount.clientEmail)) {
      setCopiedSaEmail(true);
      window.setTimeout(() => setCopiedSaEmail(false), 1800);
    }
  };

  const handleImportConfigCsvFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setSyncingArticleConfig(true);
    setArticleConfigNotice(null);
    try {
      const csvText = await file.text();
      const res = await importAdminArticleConfigCsv(csvText);
      applyArticleConfigState(res.config);
      const ignoredNote =
        res.ignoredKeys.length > 0 ? ` (Ignored: ${res.ignoredKeys.join(', ')})` : '';
      setArticleConfigNotice({
        type: 'success',
        message: `Imported ${res.populatedFieldsCount} field${res.populatedFieldsCount === 1 ? '' : 's'} from CSV.${ignoredNote}`,
      });
    } catch (err) {
      if (handleAuthError(err)) return;
      setArticleConfigNotice({
        type: 'error',
        message: err instanceof Error ? err.message : 'Failed to import Config CSV.',
      });
    } finally {
      setSyncingArticleConfig(false);
    }
  };

  const openAddStorySheetModal = () => {
    setStorySheetUrl('');
    setStorySheetModalError(null);
    setAddedSheetResult(null);
    setShowAddStorySheet(true);
    setNotice(null);
  };

  const openReplaceStorySheetModal = (sheet: SharedStorySheetSummary) => {
    setReplaceTargetSheet(sheet);
    setReplaceSheetUrl('');
    setReplaceModalError(null);
    setNotice(null);
  };

  const handleSubmitStorySheet = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmittingStorySheet(true);
    setStorySheetModalError(null);
    try {
      const res = await addSharedStorySheet({
        sheetUrl: storySheetUrl.trim(),
      });
      setWorkers(res.workers);
      setSharedSheets(res.sharedSheets);
      setStorySheetUrl('');

      const stockByWorkerId = new Map(
        res.workers.map((w) => [w.id, w.lastSyncStats.remainingFreshPosts])
      );
      const breakdownWithStock = res.sheet.workerBreakdown.map((wb) => ({
        workerId: wb.workerId,
        workerName: wb.workerName,
        assignedCount: wb.assignedCount,
        totalStockAfter: stockByWorkerId.get(wb.workerId) ?? wb.remainingCount,
      }));

      setAddedSheetResult({
        sheetName: res.sheet.name,
        totalPosts: res.sheet.totalPosts,
        workerBreakdown: breakdownWithStock,
      });

      const teamCount = res.sheet.workerBreakdown.length;
      const daysNote =
        typeof res.addedDaysEstimate === 'number' && res.addedDaysEstimate > 0
          ? ` (+~${res.addedDaysEstimate}d at 20 stories / 40 steps per day)`
          : '';
      const skippedNote =
        res.skippedAlreadyValidated && res.skippedAlreadyValidated > 0
          ? ` · skipped ${res.skippedAlreadyValidated} already-validated`
          : '';
      setNotice({
        type: 'success',
        message: `Added "${res.sheet.name}" (${res.sheet.totalPosts} fresh links${skippedNote}) across ${teamCount} active worker${teamCount === 1 ? '' : 's'}${daysNote}:`,
        breakdown: res.sheet.workerBreakdown.map((wb) => ({
          workerId: wb.workerId,
          workerName: wb.workerName,
          assignedCount: wb.assignedCount,
        })),
      });
    } catch (err) {
      if (handleAuthError(err)) return;
      const code = (err as Error & { code?: string })?.code;
      setStorySheetModalError({
        message: err instanceof Error ? err.message : 'Unable to add Story Sheet.',
        needsPrivateAuth: code === 'SHEET_PRIVATE',
      });
    } finally {
      setSubmittingStorySheet(false);
    }
  };

  const handleConfirmReplaceSheet = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!replaceTargetSheet) return;
    setReplacingSheet(true);
    setReplaceModalError(null);
    try {
      const res = await replaceSharedStorySheet(replaceTargetSheet.id, {
        sheetUrl: replaceSheetUrl.trim(),
      });
      setWorkers(res.workers);
      setSharedSheets(res.sharedSheets);
      setReplaceTargetSheet(null);
      setReplaceSheetUrl('');
      setNotice({
        type: 'success',
        message: `Replaced "${res.sheet.name}" (${res.sheet.totalPosts} links) instantly across all active workers${
          res.replacedInTodayCount > 0
            ? ` (${res.replacedInTodayCount} unvalidated post${res.replacedInTodayCount === 1 ? '' : 's'} swapped directly in today’s batches)`
            : ''
        }:`,
        breakdown: res.sheet.workerBreakdown.map((wb) => ({
          workerId: wb.workerId,
          workerName: wb.workerName,
          assignedCount: wb.assignedCount,
        })),
      });
    } catch (err) {
      if (handleAuthError(err)) return;
      const code = (err as Error & { code?: string })?.code;
      setReplaceModalError({
        message: err instanceof Error ? err.message : 'Unable to replace Story Sheet.',
        needsPrivateAuth: code === 'SHEET_PRIVATE',
      });
    } finally {
      setReplacingSheet(false);
    }
  };

  const handleConfirmDeleteStorySheet = async () => {
    if (!deleteSheetTarget) return;
    setDeletingSheet(true);
    try {
      const res = await deleteSharedStorySheet(deleteSheetTarget.id);
      setWorkers(res.workers);
      setSharedSheets(res.sharedSheets);
      const removedName = deleteSheetTarget.name;
      setDeleteSheetTarget(null);
      setNotice({
        type: 'success',
        message: `Removed "${removedName}". Unvalidated queued posts from this sheet were cleared across the team while validated posts remain locked.`,
      });
    } catch (err) {
      if (handleAuthError(err)) return;
      setNotice({
        type: 'error',
        message: err instanceof Error ? err.message : 'Unable to remove Story Sheet.',
      });
    } finally {
      setDeletingSheet(false);
    }
  };

  const handleSubmitWorker = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setNotice(null);

    try {
      const parsedTarget = Number(formDailyUrls.trim());
      if (!Number.isInteger(parsedTarget) || parsedTarget < 1 || parsedTarget > 100) {
        setNotice({
          type: 'error',
          message: 'Daily URL count must be a whole number between 1 and 100.',
        });
        return;
      }

      if (editingWorker) {
        const res = await updateAdminWorker(editingWorker.id, {
          name: formName,
          dailyUrlTarget: parsedTarget,
        });
        setShowAddForm(false);
        setEditingWorker(null);
        await loadWorkers(selectedDate || undefined, true);
        const rs = res.resizeSummary;
        let msg = `Updated ${res.worker.name} (${parsedTarget} URLs = ${parsedTarget * 2} posts/day).`;
        if (rs) {
          const notes: string[] = [];
          if (rs.addedCount > 0) notes.push(`+${rs.addedCount} added today`);
          if (rs.trimmedToQueueCount > 0) {
            notes.push(`${rs.trimmedToQueueCount} unvalidated returned to queue`);
          }
          if (rs.todayUniqueCount > rs.newTarget && rs.protectedCount > rs.newTarget) {
            notes.push(
              `${rs.protectedCount} already validated/linked posts kept locked today; ${rs.newTarget} applies tomorrow`
            );
          }
          if (notes.length > 0) msg += ` ${notes.join(' · ')}.`;
        }
        setNotice({
          type: 'success',
          message: msg,
        });
      } else {
        const res = await createAdminWorker({
          name: formName,
          dailyUrlTarget: parsedTarget,
        });
        setShowAddForm(false);
        setSelectedDate(res.worker.today.date);
        if (res.workers) setWorkers(res.workers);
        if (res.sharedSheets) setSharedSheets(res.sharedSheets);
        if (!res.workers) await loadWorkers(res.worker.today.date, true);
        const reb = res.rebalance;
        setNotice({
          type: 'success',
          message:
            reb && reb.pooledCount > 0
              ? `Added ${res.worker.name} (${parsedTarget} URLs = ${parsedTarget * 2} posts/day) and rebalanced ${reb.pooledCount} unvalidated stories across ${reb.activeWorkersCount} active workers. ${reb.teamValidatedCount} validated posts remain locked forever.`
              : `Added ${res.worker.name} (${parsedTarget} URLs = ${parsedTarget * 2} posts/day). They will automatically receive their share whenever you add a Story Database Sheet.`,
          breakdown:
            reb && reb.pooledCount > 0
              ? reb.perWorker.map((pw) => ({
                  workerId: pw.workerId,
                  workerName: pw.workerName,
                  assignedCount: pw.remainingStories,
                }))
              : undefined,
        });
      }
    } catch (err) {
      if (handleAuthError(err)) return;
      const code = (err as Error & { code?: string })?.code;
      setNotice({
        type: 'error',
        message: err instanceof Error ? err.message : 'Unable to save worker.',
        needsPrivateAuth: code === 'SHEET_PRIVATE',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleSyncOne = async (worker: AdminWorkerSummary) => {
    setSyncingId(worker.id);
    setNotice(null);
    try {
      const res = await syncAdminWorker(worker.id, selectedDate || undefined);
      await loadWorkers(selectedDate || undefined, true);
      setNotice({
        type: 'success',
        message:
          res.addedCount > 0
            ? `Synced ${worker.name}: added ${res.addedCount} new unique post${res.addedCount === 1 ? '' : 's'} (${res.totalToday} steps ready for ${selectedDate || serverToday}).`
            : `${worker.name} already has ${res.totalToday} steps ready for ${selectedDate || serverToday} (zero repeats).`,
      });
    } catch (err) {
      if (handleAuthError(err)) return;
      const code = (err as Error & { code?: string })?.code;
      setNotice({
        type: 'error',
        message: err instanceof Error ? err.message : 'Sync failed.',
        needsPrivateAuth: code === 'SHEET_PRIVATE',
      });
    } finally {
      setSyncingId(null);
    }
  };

  const handleSyncAll = async () => {
    setSyncingAll(true);
    setNotice(null);
    try {
      const res = await syncAllAdminWorkers();
      setSelectedDate(res.date);
      setServerToday(res.serverToday);
      if (typeof res.publicBaseUrl === 'string') {
        setPublicBaseUrl(res.publicBaseUrl);
      }
      setWorkers(res.workers);
      setSharedSheets(res.sharedSheets || []);
      const okCount = res.results.filter((r) => r.ok).length;
      const failCount = res.results.filter((r) => !r.ok).length;
      setNotice({
        type: failCount > 0 ? 'error' : 'success',
        message: `Synced ${okCount} active worker${okCount === 1 ? '' : 's'} for today${
          failCount > 0 ? ` (${failCount} had errors — check rows below)` : ''
        }.`,
      });
    } catch (err) {
      if (handleAuthError(err)) return;
      setNotice({
        type: 'error',
        message: err instanceof Error ? err.message : 'Sync all failed.',
      });
    } finally {
      setSyncingAll(false);
    }
  };

  const handleRebalanceUnvalidated = async () => {
    setRebalancing(true);
    setNotice(null);
    try {
      const res = await rebalanceSharedSheets();
      setWorkers(res.workers);
      setSharedSheets(res.sharedSheets || []);
      const reb = res.rebalance;
      setNotice({
        type: 'success',
        message:
          reb.pooledCount > 0
            ? `Rebalanced ${reb.pooledCount} unvalidated stories evenly across ${reb.activeWorkersCount} active worker${reb.activeWorkersCount === 1 ? '' : 's'} (~${reb.teamDaysRemaining}d at 20/day). ${reb.teamValidatedCount} validated posts stayed locked.`
            : `No unvalidated stories needed rebalancing (${reb.teamValidatedCount} validated posts locked).`,
        breakdown:
          reb.pooledCount > 0
            ? reb.perWorker.map((pw) => ({
                workerId: pw.workerId,
                workerName: pw.workerName,
                assignedCount: pw.remainingStories,
              }))
            : undefined,
      });
    } catch (err) {
      if (handleAuthError(err)) return;
      setNotice({
        type: 'error',
        message: err instanceof Error ? err.message : 'Unable to rebalance unvalidated stories.',
      });
    } finally {
      setRebalancing(false);
    }
  };

  const handleToggleActive = async (worker: AdminWorkerSummary) => {
    try {
      const res = await updateAdminWorker(worker.id, { active: !worker.active });
      if (res.workers) setWorkers(res.workers);
      if (res.sharedSheets) setSharedSheets(res.sharedSheets);
      if (!res.workers) await loadWorkers(selectedDate || undefined, true);
      if (res.rebalance && res.rebalance.pooledCount > 0) {
        setNotice({
          type: 'success',
          message: `Reactivated ${res.worker.name} and rebalanced ${res.rebalance.pooledCount} unvalidated stories across ${res.rebalance.activeWorkersCount} active workers (~${res.rebalance.teamDaysRemaining}d at 20/day). ${res.rebalance.teamValidatedCount} validated posts stayed locked.`,
        });
      }
    } catch (err) {
      if (handleAuthError(err)) return;
      setNotice({
        type: 'error',
        message: err instanceof Error ? err.message : 'Failed to update worker status.',
      });
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await deleteAdminWorker(deleteTarget.id);
      setDeleteTarget(null);
      await loadWorkers(selectedDate || undefined, true);
      setNotice({ type: 'success', message: `Removed ${deleteTarget.name}.` });
    } catch (err) {
      if (handleAuthError(err)) return;
      setNotice({
        type: 'error',
        message: err instanceof Error ? err.message : 'Unable to delete worker.',
      });
    } finally {
      setDeleting(false);
    }
  };

  const handleConfirmResetToday = async () => {
    if (!resetTarget) return;
    setResetting(true);
    setNotice(null);
    try {
      const targetName = resetTarget.name;
      const res = await resetWorkerTodayProgress(resetTarget.id);
      setResetTarget(null);
      await loadWorkers(selectedDate || undefined, true);
      setNotice({
        type: 'success',
        message: `Reset ${targetName}'s progress for today (${res.date}) back to 0 / ${res.reset.totalSteps} (${res.reset.clearedValidatedSteps} validated & ${res.reset.clearedLinksCount} links cleared). Past days were not touched.`,
      });
    } catch (err) {
      if (handleAuthError(err)) return;
      setNotice({
        type: 'error',
        message: err instanceof Error ? err.message : 'Unable to reset today’s progress.',
      });
    } finally {
      setResetting(false);
    }
  };

  const isRunningOnPrivateDevPreview =
    typeof window !== 'undefined' &&
    (isPrivateDevPreviewHost(window.location.hostname) ||
      isAiStudioPreviewHost(window.location.hostname));

  const getWorkerShareInfo = (
    worker: Pick<AdminWorkerSummary, 'accessToken' | 'name' | 'slug'>,
    options?: { preferToken?: boolean }
  ) =>
    buildWorkerShareUrl({
      accessToken: worker.accessToken,
      workerName: worker.name,
      workerSlug: worker.slug,
      currentOrigin:
        typeof window !== 'undefined' ? window.location.origin : 'http://localhost:3000',
      publicBaseUrl: publicBaseUrl || DEFAULT_PUBLIC_BASE_URL,
      preferToken: options?.preferToken,
    });

  const handleSavePublicBaseUrl = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = publicUrlInput.trim();
    if (trimmed && isBlockedNonAppUrl(trimmed)) {
      setNotice({
        type: 'error',
        message: 'Do NOT paste a Google Sheets/Docs/Drive link here. Paste your app’s Published Public URL (from Publish / Share) or leave this empty.',
      });
      return;
    }
    setSavingPublicUrl(true);
    setNotice(null);
    try {
      const res = await updateAdminSettings({ publicBaseUrl: trimmed });
      setPublicBaseUrl(res.publicBaseUrl);
      setPublicUrlInput(res.publicBaseUrl);
      setNotice({
        type: 'success',
        message: res.publicBaseUrl
          ? `Public worker links will now use ${res.publicBaseUrl}/<worker-name>`
          : `Reset Public App URL override to default (${DEFAULT_PUBLIC_BASE_URL}/<worker-name>).`,
      });
    } catch (err) {
      if (handleAuthError(err)) return;
      setNotice({
        type: 'error',
        message: err instanceof Error ? err.message : 'Unable to save Public App URL.',
      });
    } finally {
      setSavingPublicUrl(false);
    }
  };

  const handleSaveBackupSheetUrl = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = backupSheetUrlInput.trim();
    if (trimmed && !/\/spreadsheets\/d\/[a-zA-Z0-9_-]{10,128}/.test(trimmed)) {
      setBackupSheetStatus({
        type: 'error',
        message: 'Enter a valid Google Sheets URL (https://docs.google.com/spreadsheets/d/...).',
      });
      return;
    }
    setSavingBackupUrl(true);
    setBackupSheetStatus(null);
    try {
      const res = await updateAdminSettings({ backupSheetUrl: trimmed });
      setBackupSheetUrl(res.backupSheetUrl);
      setBackupSheetUrlInput(res.backupSheetUrl);
      setBackupSheetStatus({
        type: 'success',
        message: res.backupSheetUrl
          ? 'Backup Spreadsheet saved. URL saves, step validations, and status changes will upsert one row per post ID.'
          : 'Backup Spreadsheet cleared.',
      });
    } catch (err) {
      if (handleAuthError(err)) return;
      setBackupSheetStatus({
        type: 'error',
        message: err instanceof Error ? err.message : 'Unable to save Backup Spreadsheet URL.',
      });
    } finally {
      setSavingBackupUrl(false);
    }
  };

  const handleClearBackupSheetUrl = async () => {
    setSavingBackupUrl(true);
    setBackupSheetStatus(null);
    try {
      const res = await updateAdminSettings({ backupSheetUrl: '' });
      setBackupSheetUrl(res.backupSheetUrl);
      setBackupSheetUrlInput(res.backupSheetUrl);
      setBackupSheetStatus({
        type: 'success',
        message: res.backupSheetUrl
          ? 'Backup Spreadsheet URL reset to default.'
          : 'Backup Spreadsheet URL cleared.',
      });
    } catch (err) {
      if (handleAuthError(err)) return;
      setBackupSheetStatus({
        type: 'error',
        message: err instanceof Error ? err.message : 'Unable to reset Backup Spreadsheet URL.',
      });
    } finally {
      setSavingBackupUrl(false);
    }
  };

  const handleTestBackupSheetAccess = async () => {
    const targetUrl = backupSheetUrlInput.trim() || backupSheetUrl.trim();
    if (!targetUrl) {
      setBackupSheetStatus({
        type: 'error',
        message: 'Paste your Backup Spreadsheet URL first.',
      });
      return;
    }
    setTestingBackupSheet(true);
    setBackupSheetStatus(null);
    try {
      const res = await testAdminSheetWriteAccess(targetUrl);
      if (res.ok && res.canEdit) {
        setBackupSheetStatus({
          type: 'success',
          message: `Editor access verified${res.sheetTitle ? ` on "${res.sheetTitle}"` : ''}.`,
        });
      } else {
        setBackupSheetStatus({
          type: 'error',
          message: res.error || 'Service account does not have Editor access to this Backup Sheet.',
        });
      }
    } catch (err) {
      if (handleAuthError(err)) return;
      setBackupSheetStatus({
        type: 'error',
        message: err instanceof Error ? err.message : 'Failed to test Backup Sheet access.',
      });
    } finally {
      setTestingBackupSheet(false);
    }
  };

  const handleSelectSaJsonFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 100_000) {
      setSaJsonStatus({
        type: 'error',
        message: 'JSON file is too large. Please select your Google Service Account .json file.',
      });
      return;
    }
    try {
      const content = await file.text();
      setPendingSaJson(content);
      setPendingSaFileName(file.name);
      setSaJsonStatus({
        type: 'success',
        message: `Loaded "${file.name}". Click Test JSON to verify it or Save JSON to store it permanently.`,
      });
    } catch {
      setSaJsonStatus({
        type: 'error',
        message: 'Could not read the selected JSON file.',
      });
    }
  };

  const handleSaveSaJson = async () => {
    if (!pendingSaJson.trim()) {
      setSaJsonStatus({
        type: 'error',
        message: 'Upload a Google Service Account .json file first.',
      });
      return;
    }
    setSavingSaJson(true);
    setSaJsonStatus(null);
    try {
      const res = await saveAdminServiceAccountJson(pendingSaJson);
      setServiceAccount(res.serviceAccount);
      setPendingSaJson('');
      setPendingSaFileName('');
      setSaJsonStatus({
        type: 'success',
        message: `Saved permanently for ${res.serviceAccount.clientEmail}. It will stay active across refreshes until you click Remove.`,
      });
    } catch (err) {
      if (handleAuthError(err)) return;
      setSaJsonStatus({
        type: 'error',
        message: err instanceof Error ? err.message : 'Unable to save Service Account JSON.',
      });
    } finally {
      setSavingSaJson(false);
    }
  };

  const handleTestSaJson = async () => {
    setTestingSaJson(true);
    setSaJsonStatus(null);
    try {
      const res = await testAdminServiceAccountJson({
        jsonContent: pendingSaJson.trim() || undefined,
        sheetUrl: backupSheetUrlInput.trim() || backupSheetUrl.trim() || undefined,
      });
      if (res.ok) {
        const sheetNote = res.canEdit
          ? ` + Editor access confirmed on "${res.sheetTitle || 'Backup Sheet'}"`
          : '';
        setSaJsonStatus({
          type: 'success',
          message: `JSON verified OK (${res.clientEmail})${sheetNote}.`,
        });
      } else {
        setSaJsonStatus({
          type: 'error',
          message: res.error || 'Service Account JSON test failed.',
        });
      }
    } catch (err) {
      if (handleAuthError(err)) return;
      setSaJsonStatus({
        type: 'error',
        message: err instanceof Error ? err.message : 'Service Account JSON test failed.',
      });
    } finally {
      setTestingSaJson(false);
    }
  };

  const handleRemoveSaJson = async () => {
    setRemovingSaJson(true);
    setSaJsonStatus(null);
    try {
      const res = await removeAdminServiceAccountJson();
      setServiceAccount(res.serviceAccount);
      setPendingSaJson('');
      setPendingSaFileName('');
      setSaJsonStatus({
        type: 'success',
        message:
          res.serviceAccount.source === 'env'
            ? 'Removed uploaded JSON. Falling back to server environment secret.'
            : 'Removed saved Service Account JSON. Google Sheets write-back is now paused until you upload a new JSON.',
      });
    } catch (err) {
      if (handleAuthError(err)) return;
      setSaJsonStatus({
        type: 'error',
        message: err instanceof Error ? err.message : 'Unable to remove saved Service Account JSON.',
      });
    } finally {
      setRemovingSaJson(false);
    }
  };

  const handleExportTeamBackup = async () => {
    setNotice(null);
    try {
      const data = await exportAdminBackup();
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `fahd-workflow-team-backup-${serverToday || 'latest'}.json`;
      a.click();
      URL.revokeObjectURL(url);
      setNotice({
        type: 'success',
        message: 'Team backup downloaded. You can import this file inside your Published URL Admin Panel if needed.',
      });
    } catch (err) {
      if (handleAuthError(err)) return;
      setNotice({
        type: 'error',
        message: err instanceof Error ? err.message : 'Unable to export team backup.',
      });
    }
  };

  const handleImportTeamBackup = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setImportingBackup(true);
    setNotice(null);
    try {
      const raw = await file.text();
      const parsed = JSON.parse(raw) as unknown;
      const res = await importAdminBackup(parsed);
      setWorkers(res.workers);
      setSharedSheets(res.sharedSheets || []);
      setTimezone(res.timezone);
      if (res.publicBaseUrl) {
        setPublicBaseUrl(res.publicBaseUrl);
        setPublicUrlInput(res.publicBaseUrl);
      }
      if (typeof res.backupSheetUrl === 'string') {
        setBackupSheetUrl(res.backupSheetUrl);
        setBackupSheetUrlInput(res.backupSheetUrl);
      }
      setNotice({
        type: 'success',
        message: `Restored ${res.importedWorkersCount} worker${res.importedWorkersCount === 1 ? '' : 's'} and ${res.importedSheetsCount} story sheet${res.importedSheetsCount === 1 ? '' : 's'} from backup.`,
      });
    } catch (err) {
      if (handleAuthError(err)) return;
      setNotice({
        type: 'error',
        message: err instanceof Error ? err.message : 'Invalid team backup JSON file.',
      });
    } finally {
      setImportingBackup(false);
    }
  };

  const handleCopyWorkerLink = async (worker: AdminWorkerSummary) => {
    const share = getWorkerShareInfo(worker);
    const copied = await copyTextToClipboard(share.url);
    if (copied) {
      setCopiedWorkerId(worker.id);
      window.setTimeout(() => setCopiedWorkerId(null), 1800);
    }
    const isPreviewLink = (() => {
      try {
        return isAiStudioPreviewHost(new URL(share.url).hostname);
      } catch {
        return share.isPrivateDevLink;
      }
    })();
    if (isPreviewLink) {
      setNotice({
        type: 'error',
        message: `Copied ${share.url} — Warning: AI Studio preview links (ais-dev / ais-pre) show "aistudio.google.com/404" for team members. Click Publish first to deploy a live public URL, then copy links from that published URL.`,
      });
    } else if (copied) {
      setNotice({
        type: 'success',
        message: `Copied direct worker link for ${worker.name}: ${share.url}`,
      });
    } else {
      setNotice({
        type: 'success',
        message: `Public worker link for ${worker.name}: ${share.url}`,
      });
    }
  };

  const handleRotateWorkerLink = async (worker: AdminWorkerSummary) => {
    setRotatingId(worker.id);
    setNotice(null);
    try {
      const res = await rotateWorkerLink(worker.id);
      await loadWorkers(selectedDate || undefined, true);
      const share = getWorkerShareInfo(res.worker, { preferToken: true });
      await copyTextToClipboard(share.url);
      setNotice({
        type: share.isPrivateDevLink ? 'error' : 'success',
        message: share.isPrivateDevLink
          ? `Generated a new link for ${worker.name} (${share.url}), but remember ais-dev-* only works for you. Set your Published Public URL above so the link works for your team.`
          : `Generated a new public link for ${worker.name} and copied it (${share.url}). Their old link is now revoked.`,
      });
    } catch (err) {
      if (handleAuthError(err)) return;
      setNotice({
        type: 'error',
        message: err instanceof Error ? err.message : 'Unable to regenerate link.',
      });
    } finally {
      setRotatingId(null);
    }
  };

  const handleChangeTimezone = async (nextTz: string) => {
    try {
      const res = await updateAdminTimezone(nextTz);
      setTimezone(res.timezone);
      setServerToday(res.serverToday);
      setSelectedDate(res.serverToday);
      await loadWorkers(res.serverToday, false);
      setNotice({
        type: 'success',
        message: `Daily 05:00 auto-refresh timezone set to ${res.timezone} (Today: ${res.serverToday}).`,
      });
    } catch (err) {
      if (handleAuthError(err)) return;
      setNotice({
        type: 'error',
        message: err instanceof Error ? err.message : 'Failed to update timezone.',
      });
    }
  };

  const handleLockAdminPanel = async () => {
    await logoutAdmin();
    onLocked();
  };

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      setFirebaseUser(user);
      if (user && getWorkspaceAccessToken()) {
        setConnectedGoogleEmail(user.email || 'Google Connected');
      } else if (!user) {
        setConnectedGoogleEmail(null);
      }
    });
    return unsubscribe;
  }, []);

  const isCloudAdminSignedIn = Boolean(
    firebaseUser &&
      firebaseUser.emailVerified &&
      isAuthorizedCloudAdminEmail(firebaseUser.email)
  );

  // Check free Firestore cloud backup summary (1 single read) when signed in as admin
  useEffect(() => {
    if (!isCloudAdminSignedIn) return;
    let cancelled = false;
    void getCloudBackupSummary()
      .then((summary) => {
        if (!cancelled) {
          setCloudSummary(summary);
          if (summary.fingerprint) {
            lastSavedCloudFingerprintRef.current = summary.fingerprint;
          }
        }
      })
      .catch(() => {
        // Non-fatal: user can manually trigger Cloud Backup in Settings
      });
    return () => {
      cancelled = true;
    };
  }, [isCloudAdminSignedIn]);

  const handleToggleAutoCloudBackup = (next: boolean) => {
    setAutoCloudBackup(next);
    try {
      window.localStorage.setItem('fahd_auto_cloud_backup_v1', next ? '1' : '0');
    } catch {
      // ignore storage errors
    }
  };

  const ensureCloudAdminSignedIn = async (): Promise<boolean> => {
    if (auth.currentUser && auth.currentUser.emailVerified && isAuthorizedCloudAdminEmail(auth.currentUser.email)) {
      return true;
    }
    const user = await signInWithGoogleBasic();
    setFirebaseUser(user);
    if (!user.emailVerified || !isAuthorizedCloudAdminEmail(user.email)) {
      throw new Error(
        `Signed in as ${user.email || 'unknown account'}. Cloud Backup requires alenazysadi@gmail.com or fammouei@gmail.com.`
      );
    }
    return true;
  };

  const handleSaveCloudBackup = async (options?: { silent?: boolean }) => {
    if (cloudSaving || cloudRestoring) return;
    if (!options?.silent) setCloudStatusMsg(null);
    setCloudSaving(true);
    try {
      await ensureCloudAdminSignedIn();
      const exportPayload = await exportAdminBackup();
      const fp = computeBackupFingerprint(exportPayload);
      if (options?.silent && fp === lastSavedCloudFingerprintRef.current) {
        return;
      }
      const summary = await saveWorkflowBackupToCloud(exportPayload);
      lastSavedCloudFingerprintRef.current = summary.fingerprint;
      setCloudSummary(summary);
      if (!options?.silent) {
        const msg = `Cloud Backup saved (${summary.workerCount} workers, ${summary.sheetCount} sheets, ${summary.totalQueuedPosts} queued, ${summary.totalValidatedPosts} validated).`;
        setCloudStatusMsg({ type: 'success', message: msg });
        setNotice({ type: 'success', message: msg });
      }
    } catch (err) {
      if (!options?.silent) {
        const msg = err instanceof Error ? err.message : 'Unable to save Cloud Backup.';
        setCloudStatusMsg({ type: 'error', message: msg });
        setNotice({ type: 'error', message: msg });
      }
    } finally {
      setCloudSaving(false);
    }
  };

  const handleRestoreCloudBackup = async () => {
    if (cloudRestoring || cloudSaving) return;
    setCloudStatusMsg(null);
    setCloudRestoring(true);
    try {
      await ensureCloudAdminSignedIn();
      const { payload, summary } = await restoreWorkflowBackupFromCloud();
      const res = await importAdminBackup(payload);
      setWorkers(res.workers);
      setSharedSheets(res.sharedSheets || []);
      setTimezone(res.timezone);
      if (res.publicBaseUrl) {
        setPublicBaseUrl(res.publicBaseUrl);
        setPublicUrlInput(res.publicBaseUrl);
      }
      if (res.backupSheetUrl) {
        setBackupSheetUrl(res.backupSheetUrl);
        setBackupSheetUrlInput(res.backupSheetUrl);
      }
      setCloudSummary(summary);
      lastSavedCloudFingerprintRef.current = summary.fingerprint;
      setRestoreBannerDismissed(true);
      await loadWorkers(selectedDate || undefined, true);
      const msg = `Restored Cloud Backup: ${res.importedWorkersCount} workers and ${res.importedSheetsCount} story sheets are back.`;
      setCloudStatusMsg({ type: 'success', message: msg });
      setNotice({ type: 'success', message: msg });
    } catch (err) {
      if (handleAuthError(err)) return;
      const msg = err instanceof Error ? err.message : 'Unable to restore Cloud Backup.';
      setCloudStatusMsg({ type: 'error', message: msg });
      setNotice({ type: 'error', message: msg });
    } finally {
      setCloudRestoring(false);
    }
  };

  const serverLooksFreshEmpty = useMemo(
    () => isFreshEmptyStore({ sharedSheets, workers }),
    [sharedSheets, workers]
  );

  const cloudHasRealData = Boolean(
    cloudSummary?.exists &&
      (cloudSummary.sheetCount > 0 ||
        cloudSummary.totalQueuedPosts > 0 ||
        cloudSummary.totalValidatedPosts > 0)
  );

  // Automatic debounced free Cloud Backup whenever real data changes (never overwrites with an empty store!)
  useEffect(() => {
    if (
      !autoCloudBackup ||
      !isCloudAdminSignedIn ||
      loading ||
      workers.length === 0 ||
      serverLooksFreshEmpty ||
      cloudSaving ||
      cloudRestoring
    ) {
      return;
    }
    const now = Date.now();
    if (now - lastAutoCloudAttemptAtRef.current < 45000) return;

    const timer = window.setTimeout(() => {
      lastAutoCloudAttemptAtRef.current = Date.now();
      void handleSaveCloudBackup({ silent: true });
    }, 15000);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoCloudBackup, isCloudAdminSignedIn, loading, workers, sharedSheets, timezone, publicBaseUrl, backupSheetUrl, serverLooksFreshEmpty]);

  const handleAuthorizePrivate = async () => {
    setAuthorizingGoogle(true);
    setNotice(null);
    try {
      const { user } = await connectAdminGoogleWorkspace();
      setConnectedGoogleEmail(user.email || 'Google Connected');
      setNotice({
        type: 'success',
        message: `Connected Google account${user.email ? ` (${user.email})` : ''}.`,
      });
    } catch (err) {
      setNotice({
        type: 'error',
        message: err instanceof Error ? err.message : 'Google authorization cancelled.',
      });
    } finally {
      setAuthorizingGoogle(false);
    }
  };

  const handleDisconnectGoogle = async () => {
    try {
      clearWorkspaceAccessToken();
      await logoutUser();
    } catch {
      // ignore sign-out error
    } finally {
      setConnectedGoogleEmail(null);
      setNotice({
        type: 'success',
        message: 'Disconnected Google account.',
      });
    }
  };

  const handleExportCsv = () => {
    const header = [
      'Date',
      'Worker',
      'Status',
      'Unique Daily Posts',
      'List A Done (1->20)',
      'List B Done (20->1)',
      'Total Validated',
      'Total Steps',
      'Completion %',
      'Used Posts (Locked Forever)',
      'Fresh Posts Left in Sheet',
    ];
    const rows = workers.map((w) => {
      const pct = w.today.total > 0 ? Math.round((w.today.validated / w.today.total) * 100) : 0;
      return [
        selectedDate || serverToday,
        w.name,
        w.active ? 'Active' : 'Paused',
        String(w.today.uniquePostCount),
        `${w.today.listADone}/${w.today.listATotal}`,
        `${w.today.listBDone}/${w.today.listBTotal}`,
        String(w.today.validated),
        String(w.today.total),
        `${pct}%`,
        String(w.usedPostCount),
        String(w.lastSyncStats.remainingFreshPosts),
      ];
    });
    const csv = [header, ...rows]
      .map((r) => r.map((c) => `"${c.replace(/"/g, '""')}"`).join(','))
      .join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `fahd-workflow-report-${selectedDate || serverToday}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="min-h-screen bg-[#F3F6FA] flex flex-col">
      {/* Top Bar */}
      <header className="bg-white border-b border-slate-200 px-4 sm:px-8 h-16 flex items-center justify-between gap-6">
        <span className="text-base font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0">
          FAHD WORKFLOW
        </span>

        <div className="hidden md:flex items-center gap-3 text-xs text-slate-500">
          <span>Admin Tracking Panel</span>
          <span aria-hidden="true">·</span>
          <span>20 New Posts/Day → 40 Steps (1→20 &amp; 20→1) · Reset 05:00</span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void openArticleConfigModal()}
            className="h-9 px-3 inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap"
            title="Configure AdSense Codes 1–4, Config Google Sheet, and OpenAI model"
          >
            <Settings className="w-3.5 h-3.5" />
            Ads &amp; OpenAI Config
          </button>
          <button
            type="button"
            onClick={openAddStorySheetModal}
            className="h-9 px-3.5 inline-flex items-center gap-1.5 text-xs font-semibold text-white bg-emerald-600 rounded-lg hover:bg-emerald-700 transition-colors whitespace-nowrap"
            title="Add one Story Database Google Sheet and auto-split it evenly across all active workers"
          >
            <FileSpreadsheet className="w-4 h-4" />
            Add Story Sheet
          </button>
          <button
            type="button"
            onClick={openAddModal}
            className="h-9 px-3.5 inline-flex items-center gap-1.5 text-xs font-semibold text-white bg-blue-600 rounded-lg hover:bg-blue-700 transition-colors whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            Add Worker
          </button>
          <button
            type="button"
            onClick={() => void handleLockAdminPanel()}
            className="h-9 px-3 inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap"
            title="Lock Admin Panel"
          >
            <LogOut className="w-3.5 h-3.5" />
            Lock
          </button>
        </div>
      </header>

      <main className="flex-1 max-w-[1360px] w-full mx-auto px-4 sm:px-8 py-6 space-y-6">
        {/* Status Notice */}
        {notice && (
          <div
            className={`p-4 rounded-xl border text-sm space-y-2.5 ${
              notice.type === 'success'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : 'bg-red-50 border-red-200 text-red-900'
            }`}
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-2.5">
                {notice.type === 'success' ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                ) : (
                  <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                )}
                <span>{notice.message}</span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {notice.needsPrivateAuth && (
                  <button
                    type="button"
                    onClick={() => void handleAuthorizePrivate()}
                    disabled={authorizingGoogle}
                    className="h-8 px-3 inline-flex items-center gap-1.5 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 whitespace-nowrap"
                  >
                    <Lock className="w-3.5 h-3.5" />
                    {authorizingGoogle ? 'Connecting...' : 'Authorize Private Sheet'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setNotice(null)}
                  className="p-1 text-slate-400 hover:text-slate-700 rounded"
                  aria-label="Dismiss notice"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {notice.breakdown && notice.breakdown.length > 0 && (
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-2 pt-1">
                {notice.breakdown.map((item) => (
                  <div
                    key={item.workerId}
                    className="px-3 py-2 rounded-lg bg-white border border-emerald-200 flex items-center justify-between gap-2 text-xs"
                  >
                    <span className="font-semibold text-slate-800 truncate">{item.workerName}</span>
                    <span className="font-mono font-bold tabular-nums text-emerald-700 whitespace-nowrap">
                      +{item.assignedCount} links
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Post-Republish Cloud Restore Banner */}
        {serverLooksFreshEmpty && cloudHasRealData && !restoreBannerDismissed && (
          <div className="p-4 rounded-xl border border-amber-300 bg-amber-50 text-amber-950 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <CloudDownload className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
              <div className="text-xs leading-relaxed">
                <div className="font-semibold text-sm">
                  Cloud Backup found — restore your saved team data
                </div>
                <p className="text-amber-900 mt-0.5">
                  The server looks freshly reset after an update/republish. Your latest free Cloud Backup has{' '}
                  <strong>{cloudSummary?.workerCount} workers</strong>,{' '}
                  <strong>{cloudSummary?.sheetCount} sheets</strong>,{' '}
                  <strong>{cloudSummary?.totalQueuedPosts} queued posts</strong>, and{' '}
                  <strong>{cloudSummary?.totalValidatedPosts} validated posts</strong>
                  {cloudSummary?.savedAtIso
                    ? ` (saved ${new Date(cloudSummary.savedAtIso).toLocaleString()})`
                    : ''}.
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => void handleRestoreCloudBackup()}
                disabled={cloudRestoring}
                className="h-9 px-3.5 inline-flex items-center gap-1.5 text-xs font-semibold text-white bg-amber-700 hover:bg-amber-800 rounded-lg disabled:opacity-60 whitespace-nowrap"
              >
                <CloudDownload className="w-4 h-4" />
                {cloudRestoring ? 'Restoring...' : 'Restore Now'}
              </button>
              <button
                type="button"
                onClick={() => setRestoreBannerDismissed(true)}
                className="p-1.5 text-amber-700 hover:bg-amber-100 rounded-lg"
                aria-label="Dismiss restore banner"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        {/* Add / Edit Worker Form */}
        {showAddForm && (
          <section className="bg-white border border-slate-200 rounded-2xl p-6 space-y-5">
            <div className="flex items-center justify-between gap-4 pb-3 border-b border-slate-100">
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  {editingWorker ? `Edit Worker — ${editingWorker.name}` : 'Add Worker'}
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Just enter the worker name — stories are automatically split evenly across all active workers from your Story Database Sheets below.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowAddForm(false)}
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg"
                aria-label="Close form"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSubmitWorker} className="space-y-4">
              {(() => {
                const previewUrls = Number(formDailyUrls);
                const validPreview =
                  Number.isInteger(previewUrls) && previewUrls >= 1 && previewUrls <= 100
                    ? previewUrls
                    : null;
                return (
                  <>
                    <div className="grid grid-cols-1 sm:grid-cols-[1fr_240px] gap-4 max-w-2xl">
                      <div>
                        <label htmlFor="w-name" className="block text-xs font-medium text-slate-700 mb-1.5">
                          Worker Name
                        </label>
                        <input
                          id="w-name"
                          type="text"
                          value={formName}
                          onChange={(e) => setFormName(e.target.value)}
                          placeholder="e.g. Ahmed / Worker 01"
                          required
                          maxLength={100}
                          autoFocus
                          className="w-full h-10 px-3 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:bg-white focus:outline-none focus:border-blue-600"
                        />
                      </div>

                      <div>
                        <label htmlFor="w-daily-urls" className="block text-xs font-medium text-slate-700 mb-1.5">
                          Daily URLs (Posts = ×2)
                        </label>
                        <input
                          id="w-daily-urls"
                          type="number"
                          inputMode="numeric"
                          min={1}
                          max={100}
                          step={1}
                          value={formDailyUrls}
                          onChange={(e) => setFormDailyUrls(e.target.value)}
                          required
                          className="w-full h-10 px-3 text-sm font-mono tabular-nums bg-slate-50 border border-slate-200 rounded-lg focus:bg-white focus:outline-none focus:border-blue-600"
                        />
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                      <p className="text-xs text-slate-500">
                        {validPreview ? (
                          <>
                            This worker gets <strong className="text-slate-800">{validPreview} URLs</strong> (
                            <strong className="text-slate-800">{validPreview * 2} posts</strong>: List A 1→{validPreview} &amp; List B {validPreview}→1). Default is 20 URLs = 40 posts.
                          </>
                        ) : (
                          'Enter a whole number between 1 and 100 (default: 20 URLs = 40 posts).'
                        )}
                      </p>
                      <div className="flex items-center gap-2.5">
                        <button
                          type="button"
                          onClick={() => setShowAddForm(false)}
                          disabled={submitting}
                          className="h-10 px-4 text-sm font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50"
                        >
                          Cancel
                        </button>
                  <button
                    type="submit"
                    disabled={submitting}
                    className="h-10 px-5 text-sm font-semibold text-white bg-blue-600 rounded-lg hover:bg-blue-700 disabled:opacity-50 transition-colors whitespace-nowrap"
                  >
                    {submitting
                      ? 'Saving...'
                      : editingWorker
                      ? 'Save Changes'
                      : 'Add Worker'}
                    </button>
                  </div>
                </div>
                  </>
                );
              })()}
            </form>
          </section>
        )}

        {/* Workers Live Tracking Table (Single clean daily group) */}
        <section className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Workers &amp; Daily Progress ({selectedDate || serverToday})
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Live progress out of 40 daily steps (20 fresh posts: List A 1→20 + List B 20→1). Copy any worker&apos;s public link so anyone you send it to sees only their daily tasks without login.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0 self-start sm:self-auto">
              {connectedGoogleEmail ? (
                <div className="inline-flex items-center gap-1.5 h-9 pl-2.5 pr-1.5 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg whitespace-nowrap">
                  <svg className="w-3.5 h-3.5 shrink-0" viewBox="0 0 48 48" aria-hidden="true">
                    <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
                    <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
                    <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
                    <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
                  </svg>
                  <span className="max-w-[160px] truncate" title={connectedGoogleEmail}>
                    {connectedGoogleEmail}
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleDisconnectGoogle()}
                    className="p-1 text-emerald-700 hover:text-red-600 hover:bg-white rounded transition-colors"
                    title="Disconnect Google account"
                    aria-label="Disconnect Google account"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => void handleAuthorizePrivate()}
                  disabled={authorizingGoogle}
                  className="h-9 px-3 inline-flex items-center gap-2 text-xs font-medium text-[#1f1f1f] bg-white border border-[#747775]/50 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap disabled:opacity-60"
                  title="Connect your Google account (Gmail)"
                >
                  <svg className="w-4 h-4 shrink-0" viewBox="0 0 48 48" aria-hidden="true">
                    <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
                    <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
                    <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
                    <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
                  </svg>
                  {authorizingGoogle ? 'Connecting...' : 'Connect Google'}
                </button>
              )}
              {(backupSheetUrl || backupSheetUrlInput).trim().startsWith('https://') ? (
                <a
                  href={(backupSheetUrl || backupSheetUrlInput).trim()}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="h-9 px-3 inline-flex items-center gap-1.5 text-xs font-medium text-blue-700 bg-blue-50 border border-blue-200 hover:bg-blue-100 rounded-lg transition-colors whitespace-nowrap"
                  title="Open Backup Google Sheet directly"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" />
                  Backup Sheet
                  <ExternalLink className="w-3 h-3" />
                </a>
              ) : (
                <button
                  type="button"
                  onClick={() => setShowDashboardSettings(true)}
                  className="h-9 px-3 inline-flex items-center gap-1.5 text-xs font-medium text-blue-700 bg-blue-50 border border-blue-200 hover:bg-blue-100 rounded-lg transition-colors whitespace-nowrap"
                  title="Set Backup Google Sheet URL in Settings"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" />
                  Backup Sheet
                </button>
              )}
              <button
                type="button"
                onClick={() => setShowStoryDbSettings(true)}
                className="h-9 px-3 inline-flex items-center gap-1.5 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 rounded-lg transition-colors whitespace-nowrap"
                title="Manage Story Database Sheets, Rebalance & Replace Sheet"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                Setting Story Database{sharedSheets.length > 0 ? ` (${sharedSheets.length})` : ''}
              </button>
              <button
                type="button"
                onClick={() => setShowPagesModal(true)}
                className="h-9 px-3 inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap"
                title="View all workers' saved Groups & Pages"
              >
                <Users className="w-3.5 h-3.5" />
                Pages
              </button>
              <button
                type="button"
                onClick={() => setShowDashboardSettings(true)}
                className="h-9 px-3 inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap"
                title="Tracking Controls, Google Sheets Auto-Write, Service Account JSON, Backup URL & Team Link Settings"
              >
                <Settings className="w-3.5 h-3.5" />
                Settings
              </button>
            </div>
          </div>

          {loading ? (
            <div className="p-12 flex flex-col items-center justify-center gap-3">
              <div className="w-7 h-7 border-2 border-slate-200 border-t-blue-600 rounded-full animate-spin" />
              <p className="text-sm text-slate-500">Loading worker tracking panel...</p>
            </div>
          ) : workers.length === 0 ? (
            <div className="p-12 text-center space-y-3">
              <h3 className="text-base font-semibold text-slate-900">No workers added yet</h3>
              <p className="text-sm text-slate-600 max-w-md mx-auto">
                Add your workers by name first, then click <strong>Add Story Sheet</strong> above. Stories auto-split evenly across all active workers every day (20 posts → 40 steps: 1→20 and 20→1) with zero repeats.
              </p>
              <button
                type="button"
                onClick={openAddModal}
                className="mt-2 h-10 px-5 inline-flex items-center gap-2 text-sm font-semibold text-white bg-blue-600 rounded-xl hover:bg-blue-700 transition-colors"
              >
                <Plus className="w-4 h-4" />
                Add First Worker
              </button>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                    <th className="py-3 px-5">Worker</th>
                    <th className="py-3 px-4 w-72">Daily Progress (40 Steps)</th>
                    <th className="py-3 px-4">Sheet Stock (20 New/Day)</th>
                    <th className="py-3 px-5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {workers.map((w) => {
                    const pct =
                      w.today.total > 0 ? Math.round((w.today.validated / w.today.total) * 100) : 0;
                    const workerTarget = w.dailyUrlTarget ?? 20;
                    const freshLeft = w.lastSyncStats.remainingFreshPosts;
                    const daysLeft = Math.floor(freshLeft / Math.max(1, workerTarget));
                    const isLowStock = freshLeft < workerTarget;
                    const isDoneToday = w.today.total > 0 && w.today.validated === w.today.total;

                    return (
                      <tr key={w.id} className="hover:bg-slate-50/70 transition-colors align-middle">
                        <td className="py-3.5 px-5">
                          <div className="font-semibold text-slate-900">{w.name}</div>
                          {(() => {
                            const workerSlug = w.slug || slugifyWorkerName(w.name);
                            const share = getWorkerShareInfo(w);
                            const displayUrl = share.url.replace(/^https?:\/\//i, '');
                            return workerSlug ? (
                              <div
                                className="text-[11px] font-mono text-violet-700/90 mt-0.5 truncate max-w-[260px]"
                                title={share.url}
                              >
                                {displayUrl}
                              </div>
                            ) : null;
                          })()}
                          <div className="text-xs text-slate-500 mt-0.5 flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={() => void handleToggleActive(w)}
                              className={
                                w.active
                                  ? 'text-emerald-700 font-medium hover:underline'
                                  : 'text-slate-400 hover:underline'
                              }
                            >
                              {w.active ? 'Active' : 'Paused'}
                            </button>
                            <span aria-hidden="true">·</span>
                            <span>
                              {workerTarget} URLs × 2 ({workerTarget * 2} posts)
                            </span>
                            {w.today.carriedOverCount > 0 && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="text-amber-700 font-medium">
                                  {w.today.carriedOverCount} carried over
                                </span>
                              </>
                            )}
                          </div>
                          {w.lastSyncError && (
                            <div className="text-xs text-red-600 mt-1 max-w-xs truncate" title={w.lastSyncError}>
                              {w.lastSyncError}
                            </div>
                          )}
                        </td>

                        <td className="py-3.5 px-4">
                          <div className="flex items-center justify-between text-xs font-mono tabular-nums mb-1.5">
                            <span
                              className={
                                isDoneToday
                                  ? 'font-bold text-emerald-700'
                                  : 'font-semibold text-slate-900'
                              }
                            >
                              {w.today.validated} / {w.today.total}
                            </span>
                            <span className="text-slate-500">
                              A: {w.today.listADone}/{w.today.listATotal} · B: {w.today.listBDone}/{w.today.listBTotal} ({pct}%)
                            </span>
                          </div>
                          <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                            <div
                              className={`h-full transition-all duration-300 ${
                                isDoneToday ? 'bg-emerald-600' : 'bg-violet-600'
                              }`}
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                          {w.today.errors > 0 && (
                            <div className="text-[11px] text-red-600 mt-1">
                              {w.today.errors} image error{w.today.errors === 1 ? '' : 's'}
                            </div>
                          )}
                        </td>

                        <td className="py-3.5 px-4 whitespace-nowrap text-xs">
                          <div className="font-mono tabular-nums text-slate-700">
                            Validated (locked): <strong>{w.usedPostCount}</strong> posts
                          </div>
                          <div
                            className={`font-mono tabular-nums mt-0.5 ${
                              isLowStock ? 'text-amber-700 font-semibold' : 'text-emerald-700'
                            }`}
                          >
                            Fresh left: {freshLeft} posts ({daysLeft}d)
                          </div>
                        </td>

                        <td className="py-3.5 px-5 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => void handleCopyWorkerLink(w)}
                              className="h-8 px-2.5 inline-flex items-center gap-1 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors"
                              title={`Copy direct link (${getWorkerShareInfo(w).url})`}
                            >
                              {copiedWorkerId === w.id ? (
                                <>
                                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                                  Copied
                                </>
                              ) : (
                                <>
                                  <Copy className="w-3.5 h-3.5" />
                                  Copy Link
                                </>
                              )}
                            </button>

                            <button
                              type="button"
                              onClick={() => void handleRotateWorkerLink(w)}
                              disabled={rotatingId === w.id}
                              className="h-8 w-8 inline-flex items-center justify-center text-slate-600 hover:text-amber-700 hover:bg-amber-50 rounded-lg transition-colors"
                              title="Regenerate & revoke old private link"
                            >
                              <KeyRound className="w-3.5 h-3.5" />
                            </button>

                            <button
                              type="button"
                              onClick={() => onOpenWorkerPreview(w.accessToken)}
                              className="h-8 px-2.5 inline-flex items-center gap-1 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-lg transition-colors"
                              title="Preview worker's 40-step dashboard"
                            >
                              <ExternalLink className="w-3.5 h-3.5" />
                              Open
                            </button>

                            <button
                              type="button"
                              onClick={() => void handleSyncOne(w)}
                              disabled={syncingId === w.id}
                              className="h-8 w-8 inline-flex items-center justify-center text-slate-600 hover:text-blue-700 hover:bg-blue-50 rounded-lg transition-colors"
                              title="Sync today's posts"
                            >
                              <RefreshCw
                                className={`w-3.5 h-3.5 ${syncingId === w.id ? 'animate-spin' : ''}`}
                              />
                            </button>

                            <button
                              type="button"
                              onClick={() => setResetTarget(w)}
                              disabled={Boolean(selectedDate && serverToday && selectedDate !== serverToday) || w.today.total === 0}
                              className="h-8 px-2.5 inline-flex items-center gap-1 text-xs font-medium text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded-lg transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                              title={
                                selectedDate && serverToday && selectedDate !== serverToday
                                  ? 'Switch to today’s date to reset today’s progress'
                                  : `Reset ${w.name}'s today progress back to 0/${w.today.total} (today only)`
                              }
                            >
                              <RotateCcw className="w-3.5 h-3.5" />
                              Reset
                            </button>

                            <button
                              type="button"
                              onClick={() => setHistoryWorker(w)}
                              className="h-8 w-8 inline-flex items-center justify-center text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors"
                              title="Daily history"
                            >
                              <History className="w-3.5 h-3.5" />
                            </button>

                            <button
                              type="button"
                              onClick={() => openEditModal(w)}
                              className="h-8 w-8 inline-flex items-center justify-center text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors"
                              title="Edit worker name & daily URL/post count"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>

                            <button
                              type="button"
                              onClick={() => setDeleteTarget(w)}
                              className="h-8 w-8 inline-flex items-center justify-center text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors"
                              title="Remove worker"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </main>

      {/* Worker Daily History Modal */}
      {historyWorker && (
        <div
          onClick={() => setHistoryWorker(null)}
          className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white border border-slate-200 rounded-2xl max-w-lg w-full overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  Daily History — {historyWorker.name}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {historyWorker.usedPostCount} unique sheet posts permanently locked against repeats.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setHistoryWorker(null)}
                className="p-1.5 text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="max-h-96 overflow-y-auto divide-y divide-slate-100">
              {historyWorker.history.length === 0 ? (
                <div className="p-8 text-center text-sm text-slate-500">No daily batches yet.</div>
              ) : (
                historyWorker.history.map((h) => {
                  const pct = h.total > 0 ? Math.round((h.validated / h.total) * 100) : 0;
                  return (
                    <div key={h.date} className="px-5 py-3.5 flex items-center justify-between text-sm">
                      <div>
                        <div className="font-mono font-semibold text-slate-900">
                          {h.date} · Day {h.dayNumber}
                        </div>
                        <div className="text-xs text-slate-500 mt-0.5">
                          {h.uniquePostCount} posts × 2 ·{' '}
                          {h.completedAt
                            ? `Completed ${new Date(h.completedAt).toLocaleTimeString()}`
                            : 'In progress'}
                        </div>
                      </div>
                      <div className="text-right font-mono tabular-nums">
                        <div
                          className={
                            h.validated === h.total && h.total > 0
                              ? 'font-bold text-emerald-700'
                              : 'font-semibold text-slate-900'
                          }
                        >
                          {h.validated} / {h.total} ({pct}%)
                        </div>
                        {h.errors > 0 && (
                          <div className="text-xs text-red-600">{h.errors} errors</div>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}

      {/* Article & Ads Config Modal (Admin-only) */}
      {showArticleConfig && (
        <div
          onClick={() => setShowArticleConfig(false)}
          className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4 overflow-y-auto"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white border border-slate-200 rounded-2xl max-w-3xl w-full overflow-hidden my-auto"
          >
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
              <div className="flex items-center gap-2.5 min-w-0">
                <Settings className="w-4 h-4 text-blue-600 shrink-0" />
                <div>
                  <h3 className="text-base font-semibold text-slate-900">
                    Article &amp; Ads Config (OpenAI + AdSense 1–4)
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Controls the AdSense article generator, Config Google Sheet sync, and AdSense Codes 1–4.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowArticleConfig(false)}
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg"
                aria-label="Close config"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {loadingArticleConfig ? (
              <div className="p-10 flex items-center justify-center gap-3 text-sm text-slate-500">
                <div className="w-5 h-5 border-2 border-slate-200 border-t-blue-600 rounded-full animate-spin" />
                Loading configuration...
              </div>
            ) : (
              <form onSubmit={handleSaveArticleConfig} className="p-6 space-y-5 max-h-[80vh] overflow-y-auto">
                {articleConfigNotice && (
                  <div
                    className={`p-3.5 rounded-xl border text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 ${
                      articleConfigNotice.type === 'success'
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                        : 'bg-red-50 border-red-200 text-red-900'
                    }`}
                  >
                    <div className="flex items-start gap-2">
                      {articleConfigNotice.type === 'success' ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                      ) : (
                        <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                      )}
                      <span>{articleConfigNotice.message}</span>
                    </div>
                    {articleConfigNotice.needsPrivateAuth && (
                      <button
                        type="button"
                        onClick={() => void handleAuthorizePrivate()}
                        disabled={authorizingGoogle}
                        className="h-8 px-3 inline-flex items-center gap-1.5 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 whitespace-nowrap shrink-0"
                      >
                        <Lock className="w-3.5 h-3.5" />
                        {authorizingGoogle ? 'Connecting...' : 'Authorize Private Sheet'}
                      </button>
                    )}
                  </div>
                )}

                {/* OpenAI Status + Model */}
                <div className="grid grid-cols-1 md:grid-cols-12 gap-4 p-4 rounded-xl bg-slate-50 border border-slate-200">
                  <div className="md:col-span-8 space-y-1">
                    <div className="text-xs font-semibold text-slate-700">OpenAI Engine</div>
                    <div className="text-xs flex items-center gap-2">
                      {articleConfig?.hasOpenAiKey ? (
                        <>
                          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                          <span className="font-medium text-emerald-800">
                            Connected server-side (
                            {articleConfig.openAiKeySource === 'env'
                              ? 'Settings > Secrets'
                              : `Synced from ${articleConfig.targetSheet || 'Config Sheet'}`}
                            )
                          </span>
                        </>
                      ) : (
                        <>
                          <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" />
                          <span className="text-amber-800">
                            Not configured yet — set <strong>OPENAI_API_KEY</strong> in Settings &gt; Secrets, or sync your Config Sheet / CSV below.
                          </span>
                        </>
                      )}
                    </div>
                  </div>
                  <div className="md:col-span-4">
                    <label
                      htmlFor="cfg-openai-model"
                      className="block text-xs font-medium text-slate-700 mb-1"
                    >
                      OpenAI Model
                    </label>
                    <select
                      id="cfg-openai-model"
                      value={configModelInput}
                      onChange={(e) =>
                        setConfigModelInput(
                          e.target.value as 'gpt-4o-mini' | 'gpt-4o' | 'gpt-4.1-mini'
                        )
                      }
                      className="w-full h-9 px-2.5 text-xs font-mono bg-white border border-slate-200 rounded-lg text-slate-800 focus:outline-none focus:border-blue-600"
                    >
                      <option value="gpt-4o-mini">gpt-4o-mini (Default)</option>
                      <option value="gpt-4.1-mini">gpt-4.1-mini</option>
                      <option value="gpt-4o">gpt-4o</option>
                    </select>
                  </div>
                </div>

                {/* Config Google Sheet Sync + Import Config CSV */}
                <div className="space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label
                      htmlFor="cfg-sheet-url"
                      className="text-xs font-semibold text-slate-700 flex items-center gap-1.5"
                    >
                      <FileSpreadsheet className="w-4 h-4 text-emerald-600" />
                      Config Google Sheet (OPENAI_API_KEY &amp; ADSENSE_CODE_1–4)
                    </label>
                    {configSheetUrlInput.trim() && (
                      <a
                        href={configSheetUrlInput.trim()}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 hover:underline"
                      >
                        Open Config Sheet
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    )}
                  </div>

                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      id="cfg-sheet-url"
                      type="text"
                      value={configSheetUrlInput}
                      onChange={(e) => setConfigSheetUrlInput(e.target.value)}
                      placeholder="https://docs.google.com/spreadsheets/d/.../edit?gid=1703827097#gid=1703827097"
                      className="flex-1 h-9 px-3 text-xs font-mono bg-slate-50 border border-slate-200 rounded-lg text-slate-800 focus:bg-white focus:outline-none focus:border-blue-600"
                    />
                    <button
                      type="button"
                      onClick={() => void handleSyncConfigSheet()}
                      disabled={syncingArticleConfig || pushingConfigSheet}
                      className="h-9 px-3 inline-flex items-center justify-center gap-1.5 text-xs font-semibold text-emerald-900 bg-emerald-50 hover:bg-emerald-100 border border-emerald-300 rounded-lg disabled:opacity-50 whitespace-nowrap shrink-0"
                    >
                      <RefreshCw
                        className={`w-3.5 h-3.5 ${syncingArticleConfig ? 'animate-spin' : ''}`}
                      />
                      {syncingArticleConfig ? 'Syncing...' : 'Sync from Sheet'}
                    </button>
                    {articleConfig?.serviceAccount?.configured && (
                      <button
                        type="button"
                        onClick={() => void handlePushConfigSheet()}
                        disabled={pushingConfigSheet || syncingArticleConfig}
                        className="h-9 px-3 inline-flex items-center justify-center gap-1.5 text-xs font-semibold text-blue-900 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg disabled:opacity-50 whitespace-nowrap shrink-0"
                        title="Write ADSENSE_CODE_1–4 directly back to your Config Google Sheet"
                      >
                        <Save className="w-3.5 h-3.5" />
                        {pushingConfigSheet ? 'Writing...' : 'Push Ads to Sheet'}
                      </button>
                    )}
                    <label className="h-9 px-3 inline-flex items-center justify-center gap-1.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded-lg cursor-pointer whitespace-nowrap shrink-0">
                      <Upload className="w-3.5 h-3.5" />
                      Import CSV
                      <input
                        type="file"
                        accept=".csv,text/csv"
                        className="hidden"
                        disabled={syncingArticleConfig}
                        onChange={(e) => void handleImportConfigCsvFile(e)}
                      />
                    </label>
                  </div>
                </div>

                {/* AdSense Codes 1..4 */}
                <div className="space-y-2.5">
                  <div className="text-xs font-semibold text-slate-700">
                    AdSense Codes (1 to 4 — injected into generated HTML)
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                    {adsenseInputs.map((code, idx) => (
                      <div key={idx}>
                        <label
                          htmlFor={`cfg-adsense-${idx + 1}`}
                          className="block text-[11px] font-semibold text-slate-500 mb-1"
                        >
                          ADSENSE_CODE_{idx + 1}
                        </label>
                        <textarea
                          id={`cfg-adsense-${idx + 1}`}
                          value={code}
                          onChange={(e) => {
                            const next: [string, string, string, string] = [...adsenseInputs] as [
                              string,
                              string,
                              string,
                              string,
                            ];
                            next[idx] = e.target.value;
                            setAdsenseInputs(next);
                          }}
                          placeholder={`<ins class="adsbygoogle" ...></ins>`}
                          className="w-full h-24 p-2.5 text-[11px] font-mono bg-slate-50 border border-slate-200 rounded-lg text-slate-800 focus:bg-white focus:outline-none focus:border-blue-600 resize-none"
                        />
                      </div>
                    ))}
                  </div>
                </div>

                <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={() => setShowArticleConfig(false)}
                    className="h-9 px-4 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50"
                  >
                    Close
                  </button>
                  <button
                    type="submit"
                    disabled={savingArticleConfig}
                    className="h-9 px-4 inline-flex items-center gap-1.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg disabled:opacity-50"
                  >
                    <Save className="w-3.5 h-3.5" />
                    {savingArticleConfig ? 'Saving...' : 'Save Config'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {/* Add Shared Story Database Sheet Modal */}
      {showAddStorySheet && (
        <div
          onClick={() => !submittingStorySheet && setShowAddStorySheet(false)}
          className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white border border-slate-200 rounded-2xl max-w-lg w-full overflow-hidden"
          >
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
              <div className="flex items-center gap-2">
                <FileSpreadsheet className="w-4 h-4 text-emerald-600 shrink-0" />
                <div>
                  <h3 className="text-base font-semibold text-slate-900">
                    Add Story Database Sheet
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Auto-splits evenly across all active workers &amp; appends behind older stories.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => !submittingStorySheet && setShowAddStorySheet(false)}
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg"
                aria-label="Close modal"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {addedSheetResult ? (
              <div className="p-6 space-y-4">
                <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 flex items-start gap-3">
                  <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
                  <div>
                    <div className="text-sm font-semibold text-emerald-950">
                      {addedSheetResult.sheetName} — {addedSheetResult.totalPosts} links distributed
                    </div>
                    <p className="text-xs text-emerald-800 mt-0.5">
                      Each active team member received their share below (queued behind older stories):
                    </p>
                  </div>
                </div>

                <div className="border border-slate-200 rounded-xl overflow-hidden max-h-72 overflow-y-auto">
                  <table className="w-full text-left border-collapse text-sm">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-500">
                        <th className="py-2.5 px-4">Team Member</th>
                        <th className="py-2.5 px-4 text-right">Links Added</th>
                        <th className="py-2.5 px-4 text-right">Total Fresh Stock</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {addedSheetResult.workerBreakdown.map((wb) => (
                        <tr key={wb.workerId}>
                          <td className="py-2.5 px-4 font-semibold text-slate-900">
                            {wb.workerName}
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono font-bold tabular-nums text-emerald-700">
                            +{wb.assignedCount} links
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono tabular-nums text-xs text-slate-600">
                            {wb.totalStockAfter} left ({Math.floor(wb.totalStockAfter / 20)}d)
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="flex items-center justify-end gap-2.5 pt-1">
                  <button
                    type="button"
                    onClick={() => setAddedSheetResult(null)}
                    className="h-9 px-4 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50"
                  >
                    Add Another Sheet
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowAddStorySheet(false);
                      setAddedSheetResult(null);
                    }}
                    className="h-9 px-4 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg"
                  >
                    Done
                  </button>
                </div>
              </div>
            ) : (
              <form onSubmit={handleSubmitStorySheet} className="p-6 space-y-4">
                {storySheetModalError && (
                  <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-xs text-red-900 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                    <div className="flex items-start gap-2">
                      <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                      <span>{storySheetModalError.message}</span>
                    </div>
                    {storySheetModalError.needsPrivateAuth && (
                      <button
                        type="button"
                        onClick={() => void handleAuthorizePrivate()}
                        disabled={authorizingGoogle}
                        className="h-8 px-3 inline-flex items-center gap-1.5 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 whitespace-nowrap shrink-0"
                      >
                        <Lock className="w-3.5 h-3.5" />
                        {authorizingGoogle ? 'Connecting...' : 'Authorize Private Sheet'}
                      </button>
                    )}
                  </div>
                )}

                <div
                  className={`p-3.5 rounded-xl border text-xs ${
                    kpis.activeWorkers > 0
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                      : 'bg-amber-50 border-amber-200 text-amber-900'
                  }`}
                >
                  {kpis.activeWorkers > 0 ? (
                    <>
                      Will auto-split evenly across <strong>{kpis.activeWorkers} active worker{kpis.activeWorkers === 1 ? '' : 's'}</strong>. Older unfinished stories stay first — these new stories stack right behind them and top up any worker with fewer than 20 posts today.
                    </>
                  ) : (
                    <>
                      You have <strong>0 active workers</strong> right now. Add at least one worker first before adding a Story Sheet.
                    </>
                  )}
                </div>

                <div>
                  <label
                    htmlFor="story-sheet-url"
                    className="block text-xs font-medium text-slate-700 mb-1.5"
                  >
                    Google Sheets Link (Stories Database)
                  </label>
                  <input
                    id="story-sheet-url"
                    type="url"
                    required
                    value={storySheetUrl}
                    onChange={(e) => setStorySheetUrl(e.target.value)}
                    placeholder="https://docs.google.com/spreadsheets/d/.../edit"
                    className="w-full h-10 px-3 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:bg-white focus:outline-none focus:border-emerald-600"
                  />
                  <p className="text-[11px] text-slate-500 mt-1.5">
                    Sheet name &amp; date are detected automatically from the link.
                  </p>
                </div>

                <div className="flex items-center justify-end gap-2.5 pt-2">
                  <button
                    type="button"
                    onClick={() => setShowAddStorySheet(false)}
                    disabled={submittingStorySheet}
                    className="h-9 px-4 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={submittingStorySheet || kpis.activeWorkers === 0}
                    className="h-9 px-4 inline-flex items-center gap-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg disabled:opacity-50"
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5" />
                    {submittingStorySheet ? 'Splitting Across Team...' : 'Add & Auto-Split'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {/* Replace Story Database Sheet Modal (Instant Team-Wide Swap) */}
      {replaceTargetSheet && (
        <div
          onClick={() => !replacingSheet && setReplaceTargetSheet(null)}
          className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white border border-slate-200 rounded-2xl max-w-lg w-full overflow-hidden"
          >
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
              <div className="flex items-center gap-2">
                <ArrowLeftRight className="w-4 h-4 text-amber-600 shrink-0" />
                <div>
                  <h3 className="text-base font-semibold text-slate-900">
                    Replace Sheet — {replaceTargetSheet.name}
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Swaps immediately across the entire team in place.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => !replacingSheet && setReplaceTargetSheet(null)}
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg"
                aria-label="Close modal"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleConfirmReplaceSheet} className="p-6 space-y-4">
              {replaceModalError && (
                <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-xs text-red-900 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                  <div className="flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                    <span>{replaceModalError.message}</span>
                  </div>
                  {replaceModalError.needsPrivateAuth && (
                    <button
                      type="button"
                      onClick={() => void handleAuthorizePrivate()}
                      disabled={authorizingGoogle}
                      className="h-8 px-3 inline-flex items-center gap-1.5 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 whitespace-nowrap shrink-0"
                    >
                      <Lock className="w-3.5 h-3.5" />
                      {authorizingGoogle ? 'Connecting...' : 'Authorize Private Sheet'}
                    </button>
                  )}
                </div>
              )}

              <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 leading-relaxed">
                <strong>Instant Team-Wide Swap:</strong> All unvalidated stories from{' '}
                <strong>{replaceTargetSheet.name}</strong> ({replaceTargetSheet.assignedToday} in today&apos;s batches, {replaceTargetSheet.queuedRemaining} in queue) will be replaced immediately across all active workers with the new sheet below. Already-validated posts ({replaceTargetSheet.validatedUnique}) remain safe and locked.
              </div>

              <div>
                <label
                  htmlFor="replace-sheet-url"
                  className="block text-xs font-medium text-slate-700 mb-1.5"
                >
                  New Replacement Google Sheets Link
                </label>
                <input
                  id="replace-sheet-url"
                  type="url"
                  required
                  value={replaceSheetUrl}
                  onChange={(e) => setReplaceSheetUrl(e.target.value)}
                  placeholder="https://docs.google.com/spreadsheets/d/.../edit"
                  className="w-full h-10 px-3 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:bg-white focus:outline-none focus:border-amber-600"
                />
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setReplaceTargetSheet(null)}
                  disabled={replacingSheet}
                  className="h-9 px-4 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={replacingSheet}
                  className="h-9 px-4 inline-flex items-center gap-1.5 text-xs font-semibold text-white bg-amber-600 hover:bg-amber-700 rounded-lg disabled:opacity-50"
                >
                  <ArrowLeftRight className="w-3.5 h-3.5" />
                  {replacingSheet ? 'Replacing Team-Wide...' : 'Replace Sheet Now'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Remove Story Sheet Confirmation Modal */}
      {deleteSheetTarget && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-2xl max-w-md w-full p-6 space-y-4">
            <h3 className="text-base font-semibold text-slate-900">Remove Story Sheet?</h3>
            <p className="text-sm text-slate-600 leading-relaxed">
              Remove <strong>{deleteSheetTarget.name}</strong>? All unvalidated posts from this sheet will be removed across your team&apos;s queue and today&apos;s open slots, while already-validated posts stay safe. Your Google Sheet itself is never modified.
            </p>
            <div className="flex items-center justify-end gap-3 pt-1">
              <button
                type="button"
                onClick={() => setDeleteSheetTarget(null)}
                disabled={deletingSheet}
                className="h-9 px-4 text-sm font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmDeleteStorySheet()}
                disabled={deletingSheet}
                className="h-9 px-4 text-sm font-medium text-white bg-red-600 rounded-lg hover:bg-red-700 disabled:opacity-50"
              >
                {deletingSheet ? 'Removing...' : 'Remove Sheet'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-2xl max-w-md w-full p-6 space-y-4">
            <h3 className="text-base font-semibold text-slate-900">Remove Worker?</h3>
            <p className="text-sm text-slate-600 leading-relaxed">
              Delete <strong>{deleteTarget.name}</strong> and their tracking history from the panel? Your Google Sheet will not be modified.
            </p>
            <div className="flex items-center justify-end gap-3 pt-1">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                disabled={deleting}
                className="h-9 px-4 text-sm font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmDelete()}
                disabled={deleting}
                className="h-9 px-4 text-sm font-medium text-white bg-red-600 rounded-lg hover:bg-red-700 disabled:opacity-50"
              >
                {deleting ? 'Removing...' : 'Remove'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Reset Today's Progress Confirmation Modal */}
      {resetTarget && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-2xl max-w-md w-full p-6 space-y-4">
            <h3 className="text-base font-semibold text-slate-900">Reset Today&apos;s Progress?</h3>
            <p className="text-sm text-slate-600 leading-relaxed">
              Reset <strong>{resetTarget.name}</strong>&apos;s posts for today (
              <span className="font-mono">{serverToday || resetTarget.today.date}</span>) back to{' '}
              <strong className="font-mono">0 / {resetTarget.today.total}</strong>? Only today&apos;s
              validations and links will be cleared — past days, other workers, and your Story
              Sheets will not be touched.
            </p>
            <div className="flex items-center justify-end gap-3 pt-1">
              <button
                type="button"
                onClick={() => setResetTarget(null)}
                disabled={resetting}
                className="h-9 px-4 text-sm font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmResetToday()}
                disabled={resetting}
                className="h-9 px-4 text-sm font-semibold text-white bg-amber-600 rounded-lg hover:bg-amber-700 disabled:opacity-50"
              >
                {resetting ? 'Resetting...' : 'Reset Today'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Dashboard Settings Modal (Daily controls, KPIs, Google Sheets Auto-Write, Service Account JSON, Backup URL, Team Link & Backup) */}
      {showDashboardSettings && (
        <div
          className="fixed inset-0 z-40 bg-slate-900/40 flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowDashboardSettings(false);
          }}
        >
          <div className="bg-white border border-slate-200 rounded-2xl max-w-4xl w-full max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-2">
                <Settings className="w-4 h-4 text-slate-700" />
                <div>
                  <h3 className="text-base font-semibold text-slate-900">Settings</h3>
                  <p className="text-xs text-slate-500">
                    Tracking controls, KPIs, Google Sheets Auto-Write, Service Account JSON, Backup Spreadsheet URL &amp; Team Link settings.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowDashboardSettings(false)}
                aria-label="Close Settings"
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4">
              {/* Daily Tracking Controls & KPI Summary */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                  <div>
                    <div className="text-sm font-semibold text-slate-900">Team Daily Tracking</div>
                    <p className="text-xs text-slate-500 mt-0.5">
                      20 posts/day → 40 steps (List A 1→20 &amp; List B 20→1). Unvalidated posts carry over at 05:00.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      aria-label="Tracking Date"
                      value={selectedDate || serverToday}
                      onChange={(e) => setSelectedDate(e.target.value)}
                      className="h-9 px-3 text-xs font-mono tabular-nums bg-white border border-slate-200 rounded-lg text-slate-800 focus:outline-none focus:border-blue-600"
                    >
                      {(availableDates.length > 0 ? availableDates : [serverToday]).filter(Boolean).map((d) => (
                        <option key={d} value={d}>
                          {d === serverToday ? `${d} (Today)` : d}
                        </option>
                      ))}
                    </select>

                    <div className="inline-flex items-center gap-1.5 h-9 px-2.5 bg-white border border-slate-200 rounded-lg">
                      <Clock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      <select
                        aria-label="05:00 Reset Timezone"
                        value={timezone}
                        onChange={(e) => void handleChangeTimezone(e.target.value)}
                        className="text-xs text-slate-700 bg-transparent focus:outline-none"
                        title="Timezone used for 05:00 daily refresh"
                      >
                        {timezoneOptions.map((tz) => (
                          <option key={tz} value={tz}>
                            05:00 ({tz})
                          </option>
                        ))}
                      </select>
                    </div>

                    <button
                      type="button"
                      onClick={() => void handleSyncAll()}
                      disabled={syncingAll || workers.length === 0}
                      className="h-9 px-3 inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 disabled:opacity-50 transition-colors whitespace-nowrap"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${syncingAll ? 'animate-spin' : ''}`} />
                      {syncingAll ? 'Syncing All...' : 'Sync All Today'}
                    </button>

                    {workers.length > 0 && (
                      <button
                        type="button"
                        onClick={handleExportCsv}
                        className="h-9 px-3 inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap"
                      >
                        <Download className="w-3.5 h-3.5" />
                        Export CSV
                      </button>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
                  <div className="bg-white border border-slate-200 rounded-lg p-3">
                    <div className="text-[11px] text-slate-500">Workers</div>
                    <div className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                      {kpis.activeWorkers}
                      <span className="text-xs font-normal text-slate-400"> / {kpis.totalWorkers}</span>
                    </div>
                  </div>
                  <div className="bg-white border border-slate-200 rounded-lg p-3">
                    <div className="text-[11px] text-slate-500">Finished 40/40</div>
                    <div className="text-lg font-bold font-mono tabular-nums text-emerald-700 mt-0.5">
                      {kpis.completedWorkers}
                    </div>
                  </div>
                  <div className="bg-white border border-slate-200 rounded-lg p-3">
                    <div className="text-[11px] text-slate-500">Assigned Steps</div>
                    <div className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                      {kpis.totalAssigned}
                    </div>
                  </div>
                  <div className="bg-white border border-slate-200 rounded-lg p-3">
                    <div className="text-[11px] text-slate-500">Validated Steps</div>
                    <div className="text-lg font-bold font-mono tabular-nums text-emerald-700 mt-0.5">
                      {kpis.totalValidated}
                    </div>
                  </div>
                  <div className="bg-white border border-slate-200 rounded-lg p-3">
                    <div className="text-[11px] text-slate-500">Remaining</div>
                    <div className="text-lg font-bold font-mono tabular-nums text-blue-700 mt-0.5">
                      {kpis.totalRemaining}
                    </div>
                  </div>
                  <div className="bg-white border border-slate-200 rounded-lg p-3">
                    <div className="text-[11px] text-slate-500">Daily Completion</div>
                    <div className="text-lg font-bold font-mono tabular-nums text-violet-700 mt-0.5">
                      {kpis.pct}%
                    </div>
                  </div>
                </div>
              </div>
              <div
                className={`rounded-xl border p-4 text-xs space-y-2.5 ${
                  serviceAccount.configured
                    ? 'bg-emerald-50/70 border-emerald-200 text-emerald-900'
                    : 'bg-slate-50 border-slate-200 text-slate-600'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  {serviceAccount.configured ? (
                    <>
                      <div className="flex items-center gap-2 flex-wrap">
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                        <span>
                          <strong>Google Sheets Auto-Write Connected</strong> — Original Sheet writes{' '}
                          <code className="font-mono text-[11px] bg-white/80 px-1 rounded">
                            URL, LINK, FINAL_COMMENT, WORKER, STATUS, VALIDATED_AT
                          </code>{' '}
                          (preserving source <strong>COMMENT</strong>). Share both Original &amp; Backup sheets as{' '}
                          <strong>Editor</strong> with:
                        </span>
                        <code className="font-mono text-[11px] bg-white px-2 py-0.5 rounded border border-emerald-200 text-emerald-950">
                          {serviceAccount.clientEmail}
                        </code>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleCopyServiceAccountEmail()}
                        className="h-7 px-2.5 inline-flex items-center gap-1 text-[11px] font-medium text-emerald-900 bg-white border border-emerald-200 hover:bg-emerald-100 rounded-md whitespace-nowrap"
                      >
                        {copiedSaEmail ? (
                          <>
                            <Check className="w-3 h-3 text-emerald-600" />
                            Copied
                          </>
                        ) : (
                          <>
                            <Copy className="w-3 h-3" />
                            Copy Editor Email
                          </>
                        )}
                      </button>
                    </>
                  ) : (
                    <div className="flex items-center gap-2">
                      <Lock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      <span>
                        Upload your Google Service Account <strong>.json</strong> below and click <strong>Save JSON</strong> to enable automatic write-back to Original Sheet (<strong>URL, LINK, FINAL_COMMENT, WORKER, STATUS, VALIDATED_AT</strong>) and Backup Sheet.
                      </span>
                    </div>
                  )}
                </div>

                <div className="pt-2 border-t border-slate-200/70 space-y-1.5">
                  <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2">
                    <div className="flex items-center gap-2 flex-wrap min-w-0">
                      <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-700 shrink-0">
                        <KeyRound className="w-3.5 h-3.5 text-emerald-600" />
                        Service Account JSON
                      </span>
                      {pendingSaFileName ? (
                        <span className="text-[11px] font-mono text-blue-700 bg-blue-50 border border-blue-200 px-2 py-0.5 rounded truncate max-w-[260px]">
                          Selected: {pendingSaFileName}
                        </span>
                      ) : serviceAccount.configured ? (
                        <span className="text-[11px] font-mono text-emerald-800 bg-white border border-emerald-200 px-2 py-0.5 rounded truncate max-w-[320px]">
                          {serviceAccount.source === 'uploaded' ? 'Saved permanently' : 'From Secret'}
                          {serviceAccount.keyIdLast4 ? ` · ••${serviceAccount.keyIdLast4}` : ''}
                          {serviceAccount.clientEmail ? ` · ${serviceAccount.clientEmail}` : ''}
                        </span>
                      ) : (
                        <span className="text-[11px] text-slate-500">No JSON uploaded yet</span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      <label className="h-8 px-2.5 inline-flex items-center gap-1 text-[11px] font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-md cursor-pointer whitespace-nowrap">
                        <Upload className="w-3 h-3" />
                        Upload JSON
                        <input
                          type="file"
                          accept=".json,application/json"
                          aria-label="Upload Service Account JSON"
                          className="hidden"
                          onChange={(e) => void handleSelectSaJsonFile(e)}
                        />
                      </label>
                      <button
                        type="button"
                        onClick={() => void handleSaveSaJson()}
                        disabled={savingSaJson || !pendingSaJson.trim()}
                        className="h-8 px-3 inline-flex items-center gap-1 text-[11px] font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-md whitespace-nowrap"
                      >
                        <Save className="w-3 h-3" />
                        {savingSaJson ? 'Saving...' : 'Save JSON'}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleTestSaJson()}
                        disabled={testingSaJson || (!pendingSaJson.trim() && !serviceAccount.configured)}
                        className="h-8 px-2.5 inline-flex items-center gap-1 text-[11px] font-medium text-emerald-800 bg-white border border-emerald-200 hover:bg-emerald-50 disabled:opacity-50 rounded-md whitespace-nowrap"
                      >
                        <RefreshCw className={`w-3 h-3 ${testingSaJson ? 'animate-spin' : ''}`} />
                        {testingSaJson ? 'Testing...' : 'Test JSON'}
                      </button>
                      {serviceAccount.source === 'uploaded' && (
                        <button
                          type="button"
                          onClick={() => void handleRemoveSaJson()}
                          disabled={removingSaJson}
                          className="h-8 px-2.5 inline-flex items-center gap-1 text-[11px] font-medium text-red-700 bg-white border border-red-200 hover:bg-red-50 disabled:opacity-50 rounded-md whitespace-nowrap"
                        >
                          <Trash2 className="w-3 h-3" />
                          {removingSaJson ? 'Removing...' : 'Remove'}
                        </button>
                      )}
                    </div>
                  </div>

                  {saJsonStatus && (
                    <div
                      className={`text-[11px] font-medium flex items-center gap-1.5 ${
                        saJsonStatus.type === 'success' ? 'text-emerald-800' : 'text-red-700'
                      }`}
                    >
                      {saJsonStatus.type === 'success' ? (
                        <CheckCircle2 className="w-3.5 h-3.5 shrink-0 text-emerald-600" />
                      ) : (
                        <AlertCircle className="w-3.5 h-3.5 shrink-0 text-red-600" />
                      )}
                      <span>{saJsonStatus.message}</span>
                    </div>
                  )}
                </div>

                <form
                  onSubmit={(e) => void handleSaveBackupSheetUrl(e)}
                  className="pt-2 border-t border-slate-200/70 flex flex-col lg:flex-row lg:items-center gap-2"
                >
                  <div className="flex items-center gap-1.5 shrink-0 text-[11px] font-semibold text-slate-700">
                    <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" />
                    <span>Backup Spreadsheet URL</span>
                  </div>
                  <input
                    type="url"
                    aria-label="Backup Spreadsheet URL"
                    value={backupSheetUrlInput}
                    onChange={(e) => setBackupSheetUrlInput(e.target.value)}
                    placeholder="https://docs.google.com/spreadsheets/d/.../edit#gid=0"
                    className="flex-1 min-w-0 h-8 px-2.5 text-xs bg-white border border-slate-200 rounded-md text-slate-800 focus:outline-none focus:border-emerald-600"
                  />
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="submit"
                      disabled={savingBackupUrl}
                      className="h-8 px-3 inline-flex items-center gap-1 text-[11px] font-semibold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 rounded-md whitespace-nowrap"
                    >
                      <Save className="w-3 h-3" />
                      {savingBackupUrl ? 'Saving...' : 'Save Backup URL'}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleTestBackupSheetAccess()}
                      disabled={testingBackupSheet || (!backupSheetUrlInput.trim() && !backupSheetUrl)}
                      className="h-8 px-2.5 inline-flex items-center gap-1 text-[11px] font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 disabled:opacity-50 rounded-md whitespace-nowrap"
                    >
                      <RefreshCw className={`w-3 h-3 ${testingBackupSheet ? 'animate-spin' : ''}`} />
                      {testingBackupSheet ? 'Testing...' : 'Test Access'}
                    </button>
                    {(backupSheetUrl || backupSheetUrlInput) && (
                      <button
                        type="button"
                        onClick={() => void handleClearBackupSheetUrl()}
                        disabled={savingBackupUrl}
                        className="h-8 px-2.5 inline-flex items-center gap-1 text-[11px] font-medium text-slate-600 bg-white border border-slate-200 hover:bg-slate-100 disabled:opacity-50 rounded-md whitespace-nowrap"
                      >
                        Reset Default
                      </button>
                    )}
                  </div>
                </form>

                <div className="text-[11px] text-slate-600 flex flex-wrap items-center justify-between gap-2">
                  <span>
                    Backup Sheet upserts <strong>1 row per ID</strong> with headers:{' '}
                    <code className="font-mono text-[10px] bg-white/80 px-1 rounded border border-slate-200/80">
                      ID, TITLE, STORY, IMAGE, image, COMMENT, URL, LINK, WORKER, STATUS, VALIDATED_AT
                    </code>
                  </span>
                  {backupSheetUrl && (
                    <a
                      href={backupSheetUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-emerald-700 hover:underline font-medium whitespace-nowrap"
                    >
                      Open Backup Sheet
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                </div>

                {backupSheetStatus && (
                  <div
                    className={`text-[11px] font-medium flex items-center gap-1.5 ${
                      backupSheetStatus.type === 'success' ? 'text-emerald-800' : 'text-red-700'
                    }`}
                  >
                    {backupSheetStatus.type === 'success' ? (
                      <CheckCircle2 className="w-3.5 h-3.5 shrink-0 text-emerald-600" />
                    ) : (
                      <AlertCircle className="w-3.5 h-3.5 shrink-0 text-red-600" />
                    )}
                    <span>{backupSheetStatus.message}</span>
                  </div>
                )}
              </div>

              <div
                className={`rounded-xl border p-4 space-y-3 ${
                  isRunningOnPrivateDevPreview && !publicBaseUrl
                    ? 'bg-amber-50 border-amber-300 text-amber-950'
                    : 'bg-white border-slate-200 text-slate-900'
                }`}
              >
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                  <div className="flex items-start gap-2.5">
                    <Globe
                      className={`w-4 h-4 shrink-0 mt-0.5 ${
                        isRunningOnPrivateDevPreview && !publicBaseUrl
                          ? 'text-amber-700'
                          : 'text-emerald-600'
                      }`}
                    />
                    <div className="text-xs leading-relaxed">
                      {isRunningOnPrivateDevPreview && !publicBaseUrl ? (
                        <>
                          <div className="font-semibold text-sm text-amber-950">
                            Team Link Notice: You are viewing an AI Studio preview (ais-dev / ais-pre)
                          </div>
                          <p className="text-amber-900 mt-0.5">
                            Links copied from <strong>ais-dev-*</strong> or <strong>ais-pre-*</strong> open <strong>aistudio.google.com/404</strong> for team members who don&apos;t have editor access. Click <strong>Publish</strong> to deploy the live public app URL, then copy links from your published URL (or paste that published URL below).
                          </p>
                        </>
                      ) : (
                        <>
                          <div className="font-semibold text-sm text-slate-900">
                            Public Worker Links Active
                          </div>
                          <p className="text-slate-600 mt-0.5">
                            Anyone with a worker&apos;s link (<code className="font-mono text-[11px] bg-slate-100 px-1.5 py-0.5 rounded">{publicBaseUrl || DEFAULT_PUBLIC_BASE_URL}/&lt;worker-name&gt;</code>) opens their daily tasks directly without signing in.
                          </p>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => void handleExportTeamBackup()}
                      className="h-8 px-3 inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap"
                      title="Download workers & sheets JSON backup"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Export Backup
                    </button>
                    <label className="h-8 px-3 inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors cursor-pointer whitespace-nowrap">
                      <Upload className="w-3.5 h-3.5" />
                      {importingBackup ? 'Importing...' : 'Import Backup'}
                      <input
                        type="file"
                        accept="application/json,.json"
                        className="hidden"
                        disabled={importingBackup}
                        onChange={(e) => void handleImportTeamBackup(e)}
                      />
                    </label>
                  </div>
                </div>

                {/* Free Cloud Backup (Firestore) */}
                <div className="rounded-xl border border-blue-200 bg-blue-50/50 p-3.5 space-y-2.5">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                    <div className="flex items-start gap-2.5">
                      <Cloud className="w-4 h-4 text-blue-700 shrink-0 mt-0.5" />
                      <div className="text-xs leading-relaxed">
                        <div className="font-semibold text-slate-900">
                          Free Cloud Backup (Survives Republish &amp; Updates)
                        </div>
                        <p className="text-slate-600 mt-0.5">
                          {cloudSummary?.exists ? (
                            <>
                              Last saved:{' '}
                              <strong>
                                {cloudSummary.savedAtIso
                                  ? new Date(cloudSummary.savedAtIso).toLocaleString()
                                  : 'Just now'}
                              </strong>{' '}
                              · {cloudSummary.workerCount} workers · {cloudSummary.sheetCount} sheets ·{' '}
                              {cloudSummary.totalValidatedPosts} validated
                            </>
                          ) : isCloudAdminSignedIn ? (
                            'Signed in — click Save to Cloud to protect your workers, sheets, and progress for free.'
                          ) : (
                            'Sign in with Google (alenazysadi@gmail.com or fammouei@gmail.com) to enable free automatic Cloud Backups.'
                          )}
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => void handleSaveCloudBackup()}
                        disabled={cloudSaving || cloudRestoring}
                        className="h-8 px-3 inline-flex items-center gap-1.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg disabled:opacity-50 whitespace-nowrap"
                      >
                        <CloudUpload className="w-3.5 h-3.5" />
                        {cloudSaving ? 'Saving...' : 'Save to Cloud'}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleRestoreCloudBackup()}
                        disabled={cloudRestoring || cloudSaving}
                        className="h-8 px-3 inline-flex items-center gap-1.5 text-xs font-medium text-blue-800 bg-white border border-blue-200 hover:bg-blue-50 rounded-lg disabled:opacity-50 whitespace-nowrap"
                      >
                        <CloudDownload className="w-3.5 h-3.5" />
                        {cloudRestoring ? 'Restoring...' : 'Restore from Cloud'}
                      </button>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-blue-100 text-[11px] text-slate-600">
                    <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={autoCloudBackup}
                        onChange={(e) => handleToggleAutoCloudBackup(e.target.checked)}
                        className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                      />
                      Auto-save changes to Cloud (never overwrites with an empty server)
                    </label>
                    {isCloudAdminSignedIn && firebaseUser?.email && (
                      <span className="font-mono text-emerald-700">{firebaseUser.email}</span>
                    )}
                  </div>

                  {cloudStatusMsg && (
                    <div
                      className={`text-xs rounded-lg px-2.5 py-1.5 border ${
                        cloudStatusMsg.type === 'success'
                          ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                          : 'bg-red-50 border-red-200 text-red-800'
                      }`}
                    >
                      {cloudStatusMsg.message}
                    </div>
                  )}
                </div>

                <form onSubmit={handleSavePublicBaseUrl} className="space-y-1.5">
                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      type="url"
                      aria-label="Published Public App URL"
                      value={publicUrlInput}
                      onChange={(e) => setPublicUrlInput(e.target.value)}
                      placeholder={`Published Public App URL (default: ${DEFAULT_PUBLIC_BASE_URL})`}
                      className="flex-1 h-9 px-3 text-xs font-mono bg-white border border-slate-300 rounded-lg text-slate-800 focus:outline-none focus:border-blue-600"
                    />
                    <button
                      type="submit"
                      disabled={savingPublicUrl}
                      className="h-9 px-3.5 inline-flex items-center justify-center gap-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg disabled:opacity-50 whitespace-nowrap shrink-0"
                    >
                      <Save className="w-3.5 h-3.5" />
                      {savingPublicUrl ? 'Saving...' : 'Save Public URL'}
                    </button>
                    {publicBaseUrl && publicBaseUrl !== DEFAULT_PUBLIC_BASE_URL && (
                      <button
                        type="button"
                        disabled={savingPublicUrl}
                        onClick={() => {
                          setPublicUrlInput(DEFAULT_PUBLIC_BASE_URL);
                          setSavingPublicUrl(true);
                          setNotice(null);
                          void updateAdminSettings({ publicBaseUrl: '' })
                            .then((res) => {
                              setPublicBaseUrl(res.publicBaseUrl);
                              setPublicUrlInput(res.publicBaseUrl);
                              setNotice({
                                type: 'success',
                                message: `Reset worker links to ${res.publicBaseUrl}/<worker-name>.`,
                              });
                            })
                            .catch((err) => {
                              if (handleAuthError(err)) return;
                              setNotice({
                                type: 'error',
                                message: err instanceof Error ? err.message : 'Unable to clear Public App URL.',
                              });
                            })
                            .finally(() => setSavingPublicUrl(false));
                        }}
                        className="h-9 px-3 inline-flex items-center justify-center text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg disabled:opacity-50 whitespace-nowrap shrink-0"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                  <p className="text-[11px] text-slate-500">
                    Leave blank to use the current app URL, or paste your Published App URL from Share / Publish. Do <strong>not</strong> paste a Google Sheets or Drive link here.
                  </p>
                </form>
              </div>
            </div>
          </div>
        </div>
      )}
      {/* Story Database Settings Modal (Shared Story Database Sheets, Rebalance, Replace & Delete) */}
      {showStoryDbSettings && (
        <div
          className="fixed inset-0 z-40 bg-slate-900/40 flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowStoryDbSettings(false);
          }}
        >
          <div className="bg-white border border-slate-200 rounded-2xl max-w-5xl w-full max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shrink-0">
              <div>
                <h3 className="text-base font-semibold text-slate-900 flex items-center gap-2">
                  <FileSpreadsheet className="w-4 h-4 text-emerald-600" />
                  Setting Story Database ({sharedSheets.length})
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Add one Google Sheet of stories anytime — rows auto-split evenly across all active workers and stack behind their older stories. Use <strong>Replace Sheet</strong> to swap mistakes instantly across the whole team.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0 self-start sm:self-auto">
                <button
                  type="button"
                  onClick={() => void handleRebalanceUnvalidated()}
                  disabled={rebalancing || workers.filter((w) => w.active).length === 0 || sharedSheets.length === 0}
                  className="h-9 px-3 inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
                  title="Redistribute all untouched unvalidated stories evenly across active workers (validated posts stay locked)"
                >
                  <ArrowLeftRight className={`w-3.5 h-3.5 ${rebalancing ? 'animate-pulse' : ''}`} />
                  {rebalancing ? 'Rebalancing...' : 'Rebalance Unvalidated'}
                </button>
                <button
                  type="button"
                  onClick={openAddStorySheetModal}
                  className="h-9 px-3.5 inline-flex items-center gap-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg transition-colors whitespace-nowrap"
                >
                  <Plus className="w-4 h-4" />
                  Add Story Sheet
                </button>
                <button
                  type="button"
                  onClick={() => setShowStoryDbSettings(false)}
                  aria-label="Close Setting Story Database"
                  className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="overflow-y-auto flex-1">
              {sharedSheets.length === 0 ? (
                <div className="px-6 py-12 text-center space-y-2">
                  <p className="text-sm font-medium text-slate-800">No shared story sheets added yet</p>
                  <p className="text-xs text-slate-500 max-w-lg mx-auto">
                    Whenever you prepare a new Google Sheet of stories, click <strong>Add Story Sheet</strong>. The system splits it automatically across all active workers and queues it behind their remaining backlog so you always stay ahead.
                  </p>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                        <th className="py-2.5 px-5">Story Sheet</th>
                        <th className="py-2.5 px-4">Progress &amp; Stock</th>
                        <th className="py-2.5 px-4">Auto-Split Across Team</th>
                        <th className="py-2.5 px-5 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-sm">
                      {sharedSheets.map((sheet) => (
                        <tr key={sheet.id} className="hover:bg-slate-50/70 transition-colors align-middle">
                          <td className="py-3.5 px-5">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="font-semibold text-slate-900">{sheet.name}</span>
                              {sheet.replacedCount > 0 && (
                                <span className="text-[11px] font-medium text-amber-800 bg-amber-50 border border-amber-200 px-1.5 py-0.5 rounded">
                                  Replaced {sheet.replacedCount}×
                                </span>
                              )}
                            </div>
                            <div className="text-xs text-slate-500 mt-0.5">
                              <span>Updated {new Date(sheet.updatedAt).toLocaleDateString()}</span>
                            </div>
                          </td>

                          <td className="py-3.5 px-4 whitespace-nowrap text-xs font-mono tabular-nums">
                            <div className="text-slate-900 font-semibold">
                              {sheet.totalPosts} stories total
                              {typeof sheet.daysRemaining === 'number' && sheet.daysRemaining > 0 && (
                                <span className="ml-1.5 font-normal text-slate-500">
                                  (~{sheet.daysRemaining}d left)
                                </span>
                              )}
                            </div>
                            <div className="text-slate-500 mt-0.5">
                              <span className="text-emerald-700 font-medium">{sheet.validatedUnique} done</span>
                              {' · '}
                              <span className="text-blue-700 font-medium">{sheet.assignedToday} today</span>
                              {' · '}
                              <span className="text-slate-700">{sheet.queuedRemaining} queued</span>
                            </div>
                          </td>

                          <td className="py-3.5 px-4 text-xs text-slate-600">
                            <div className="flex flex-wrap gap-x-3 gap-y-1 max-w-md">
                              {sheet.workerBreakdown.map((wb) => (
                                <span key={wb.workerId} className="whitespace-nowrap">
                                  <strong className="text-slate-800">{wb.workerName}</strong>:{' '}
                                  <span className="font-mono tabular-nums">
                                    {wb.assignedCount} ({wb.remainingCount} queued)
                                  </span>
                                </span>
                              ))}
                            </div>
                          </td>

                          <td className="py-3.5 px-5 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-2">
                              <a
                                href={sheet.sheetUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="h-9 px-3.5 inline-flex items-center gap-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg transition-colors whitespace-nowrap"
                                title="Open this Google Sheet in a new tab"
                              >
                                <ExternalLink className="w-3.5 h-3.5" />
                                Open Google Sheet
                              </a>
                              <button
                                type="button"
                                onClick={() => openReplaceStorySheetModal(sheet)}
                                className="h-9 px-3 inline-flex items-center gap-1.5 text-xs font-semibold text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded-lg transition-colors whitespace-nowrap"
                                title="Replace this sheet immediately across the entire team (swaps all unvalidated posts)"
                              >
                                <ArrowLeftRight className="w-3.5 h-3.5" />
                                Replace Sheet
                              </button>
                              <button
                                type="button"
                                onClick={() => setDeleteSheetTarget(sheet)}
                                className="h-9 w-9 inline-flex items-center justify-center text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors"
                                title="Remove unvalidated posts from this sheet"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      <AdminPagesModal
        isOpen={showPagesModal}
        onClose={() => setShowPagesModal(false)}
        workers={workers}
        onRefresh={() => void loadWorkers(selectedDate || undefined, true)}
        refreshing={loading}
      />
    </div>
  );
};
