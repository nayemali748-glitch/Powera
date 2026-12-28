import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import {
  Zap,
  ArrowLeft,
  LayoutDashboard,
  UploadCloud,
  FileSpreadsheet,
  Users,
  Search,
  Filter,
  RefreshCw,
  Flame,
  CreditCard,
  Building2,
  HelpCircle,
  Clock,
  CheckCircle2,
  SlidersHorizontal,
  ChevronDown,
  ChevronRight,
  Layers,
  Sparkles,
  MoreVertical,
  MessageSquareWarning,
  RotateCcw,
  XCircle,
  FileText,
  Download,
  List,
  Calendar,
  BarChart2,
  Settings,
  Bell,
  MessageSquarePlus,
  Palette,
  KeyRound,
  LogOut,
  ExternalLink,
  ShieldCheck
} from 'lucide-react';
import confetti from 'canvas-confetti';
import {
  DisconnectionTask,
  DisconnectionTaskStatus,
  DisconnectionStats,
  UserSession
} from '../types';
import {
  fetchDisconnectionTasks,
  fetchUsers,
  deleteDisconnectionTask,
  submitDisconnectionTaskReport,
  getCachedDisconnectionTasksSync,
  setCachedDisconnectionTasksSync,
  loadDiscTasksFromIdb,
  isValidDisconnectionTaskOrRow
} from '../services/api';
import { Language } from '../utils/translations';
import {
  getTaskPhase,
  getTaskConnectionClass,
  matchesDisconnectionStatusFilter,
  PhaseFilterType,
  ConnectionClassFilterType,
  getReissueLockState,
  cleanDisconnectionNotes,
  cleanWorkerOrAgencyName,
  filterDisconnectionTasksForUser,
  isAgencyUserSession
} from '../utils/disconnectionClassifier';
import { getNowDateDDMMYYYY, getNowTime12Hour } from '../utils/dateTimeFormat';
import { DisconnectionDashboard } from './disconnection/DisconnectionDashboard';
import { AgencyDisconnectionDashboard } from './disconnection/AgencyDisconnectionDashboard';
import { DisconnectionPerformanceDashboard } from './DisconnectionPerformanceDashboard';
import { DisconnectionUpload } from './disconnection/DisconnectionUpload';
import { DisconnectionReport } from './disconnection/DisconnectionReport';
import { DisconnectionConsumerCard } from './disconnection/DisconnectionConsumerCard';
import { DisconnectionUpdateModal } from './disconnection/DisconnectionUpdateModal';
import { LiveOutstandingModal } from './disconnection/LiveOutstandingModal';
import {
  DisconnectionDailyReportModal,
  downloadDailyDisconnectionReportPdf,
  formatYMDToDotDate,
  getTaskReportYMD,
  getDeduplicatedUpdatedTasks,
  getTodayYMD
} from './disconnection/DisconnectionDailyReportModal';
import { AgencyLastUpdatesModal } from './disconnection/AgencyLastUpdatesModal';

export type DisconnectionTab = 'DASHBOARD' | 'UPLOAD' | 'REPORT' | 'VIEW_LIST';

interface DisconnectionTaskManagementProps {
  currentUser?: UserSession | null;
  lang?: Language;
  onBack?: () => void;
  onTasksChange?: (count: number) => void;
  initialTab?: DisconnectionTab;
  onTabChange?: (tab: DisconnectionTab) => void;
  externalTasks?: DisconnectionTask[];
  allExternalTasks?: DisconnectionTask[];
}

export const DisconnectionTaskManagement: React.FC<DisconnectionTaskManagementProps> = ({
  currentUser,
  lang = 'en',
  onBack,
  onTasksChange,
  initialTab = 'VIEW_LIST',
  onTabChange,
  externalTasks,
  allExternalTasks
}) => {
  const isAdmin = currentUser?.role === 'admin' || currentUser?.role === 'superadmin' || currentUser?.idNo === 'ADMIN' || currentUser?.idNo === '8695716192';
  const isAgency = !isAdmin && (
    currentUser?.role === 'agency' ||
    String(currentUser?.role || '').toLowerCase().includes('agency') ||
    /^(agn|agency)[-_0-9]/i.test(currentUser?.idNo || '') ||
    /agency|এজেন্সি/i.test(currentUser?.designation || '') ||
    Boolean((currentUser as any)?.agencyName) ||
    /enterprise|agency|associates|traders|construction/i.test(currentUser?.name || '') ||
    isAgencyUserSession(currentUser, externalTasks)
  );

  // Navigation tab state (Workers always view the Consumer List directly)
  const [activeTab, setActiveTabState] = useState<DisconnectionTab>((isAdmin || isAgency) ? initialTab : 'VIEW_LIST');
  const [isDashboardExpanded, setIsDashboardExpanded] = useState<boolean>((isAdmin || isAgency) && initialTab === 'DASHBOARD');

  const setActiveTab = useCallback((nextTab: DisconnectionTab) => {
    setActiveTabState(nextTab);
    if (onTabChange) {
      onTabChange(nextTab);
    }
  }, [onTabChange]);

  useEffect(() => {
    if (!isAdmin && !isAgency) {
      setActiveTabState('VIEW_LIST');
      setIsDashboardExpanded(false);
      return;
    }
    if (initialTab) {
      setActiveTabState(initialTab);
      if (initialTab === 'DASHBOARD') {
        setIsDashboardExpanded(true);
      }
    }
  }, [initialTab, isAdmin, isAgency]);

  // Core Data States (Initialized synchronously from externalTasks or local cache for 0ms instant rendering)
  const [tasks, setTasks] = useState<DisconnectionTask[]>(() => {
    if (Array.isArray(externalTasks) && externalTasks.length > 0) return externalTasks;
    return getCachedDisconnectionTasksSync();
  });
  // Full cross-agency task state used by shared Agency Last Updates view
  const [allUnscopedTasks, setAllUnscopedTasks] = useState<DisconnectionTask[]>(() => {
    if (Array.isArray(allExternalTasks) && allExternalTasks.length > 0) return allExternalTasks;
    if (Array.isArray(externalTasks) && externalTasks.length > 0) return externalTasks;
    return getCachedDisconnectionTasksSync();
  });
  const [stats, setStats] = useState<DisconnectionStats>({
    totalTasks: 0,
    completedTasks: 0,
    pendingTasks: 0,
    completionPercentage: 0,
    myAssignedTasks: 0,
    myCompletedTasks: 0,
    myPendingTasks: 0,
    myCompletionPercentage: 0
  });
  const [availableWorkers, setAvailableWorkers] = useState<Array<{ id: string; idNo: string; name: string; role?: string }>>([]);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  // View List Filters & Search
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [phaseFilter, setPhaseFilter] = useState<PhaseFilterType>('ALL');
  const [classFilter, setClassFilter] = useState<ConnectionClassFilterType>('ALL');
  const [agencyFilter, setAgencyFilter] = useState<string>('ALL');
  const [sortBy, setSortBy] = useState<'DUE_DESC' | 'SERIAL_ASC' | 'DUE_ASC' | 'NAME_ASC' | 'URGENT_FIRST' | 'NEWEST'>('DUE_DESC');
  const [currentPage, setCurrentPage] = useState<number>(1);
  const ITEMS_PER_PAGE = 20;
  const [workerOnlyFilter, setWorkerOnlyFilter] = useState<boolean>(false);
  const [showThreeDotMenu, setShowThreeDotMenu] = useState<boolean>(false);
  const [showHeaderThreeDotMenu, setShowHeaderThreeDotMenu] = useState<boolean>(false);
  const [isDailyReportModalOpen, setIsDailyReportModalOpen] = useState<boolean>(false);
  const [isAgencyLastUpdatesOpen, setIsAgencyLastUpdatesOpen] = useState<boolean>(false);
  const [dailyReportFromDate, setDailyReportFromDate] = useState<string>('');
  const [dailyReportToDate, setDailyReportToDate] = useState<string>('');
  const [isStandaloneLiveCheckOpen, setIsStandaloneLiveCheckOpen] = useState<boolean>(false);
  const [liveCheckModalId, setLiveCheckModalId] = useState<string>('');

  // Reset pagination to Page 1 when filters or search change
  useEffect(() => {
    setCurrentPage(1);
  }, [searchQuery, statusFilter, phaseFilter, classFilter, agencyFilter, sortBy, workerOnlyFilter]);

  const resolveFullAgencyTitle = useCallback((rawName: string): string => {
    const cleaned = cleanWorkerOrAgencyName(rawName).trim();
    if (!cleaned) return '';
    const normRaw = cleaned
      .toLowerCase()
      .replace(/[^a-z0-9\u0980-\u09ff]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!normRaw) return cleaned.toUpperCase();

    const nonAdminWorkers = availableWorkers.filter(w => {
      const r = String(w.role || '').trim().toLowerCase();
      return !['admin', 'superadmin', 'controller'].includes(r);
    });

    const exact = nonAdminWorkers.find(w => {
      const wNorm = cleanWorkerOrAgencyName(w.name)
        .toLowerCase()
        .replace(/[^a-z0-9\u0980-\u09ff]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      return wNorm === normRaw;
    });
    if (exact) return cleanWorkerOrAgencyName(exact.name).toUpperCase();

    const stripSuffix = (s: string) =>
      s
        .toLowerCase()
        .replace(
          /\b(enterprise|enterprises|agency|associates|traders|construction|electric|electrical|electricals|electro|electronic|india|pvt|ltd|private|limited|co|company|wbsedcl|partner)\b/gi,
          ' '
        )
        .replace(/[^a-z0-9\u0980-\u09ff]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();

    const rawCore = stripSuffix(normRaw);
    const brandMatches = nonAdminWorkers.filter(w => {
      const wNorm = cleanWorkerOrAgencyName(w.name)
        .toLowerCase()
        .replace(/[^a-z0-9\u0980-\u09ff]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (!wNorm) return false;
      if (wNorm.startsWith(`${normRaw} `) || normRaw.startsWith(`${wNorm} `)) return true;
      const wCore = stripSuffix(wNorm);
      return Boolean(rawCore && wCore && rawCore.length >= 3 && wCore === rawCore);
    });

    if (brandMatches.length === 1) {
      return cleanWorkerOrAgencyName(brandMatches[0].name).toUpperCase();
    }

    return cleaned.toUpperCase();
  }, [availableWorkers]);

  const dailyReportAgencyTitle = useMemo(() => {
    if (isAgency) {
      const myRaw = String(
        (currentUser as any)?.agencyName ||
        currentUser?.name ||
        currentUser?.username ||
        ''
      ).trim();
      const myId = String(currentUser?.idNo || '').trim();
      if (myId) {
        const matchedById = availableWorkers.find(
          w =>
            String(w.idNo || '').trim() === myId &&
            !['admin', 'superadmin', 'controller'].includes(String(w.role || '').trim().toLowerCase())
        );
        if (matchedById) {
          const matchedClean = cleanWorkerOrAgencyName(matchedById.name);
          if (matchedClean && matchedClean.length >= cleanWorkerOrAgencyName(myRaw).length) {
            return matchedClean.toUpperCase();
          }
        }
      }
      const resolved = resolveFullAgencyTitle(myRaw);
      if (resolved) return resolved;
    }
    if (agencyFilter !== 'ALL') {
      const resolved = resolveFullAgencyTitle(agencyFilter);
      if (resolved) return resolved;
    }
    return undefined;
  }, [isAgency, currentUser, availableWorkers, agencyFilter, resolveFullAgencyTitle]);

  const triggerDailyReportPdfDownload = () => {
    const updatedOnly = getDeduplicatedUpdatedTasks(filteredTasks);
    const todayYMD = getTodayYMD();
    const allYmds = updatedOnly.map(getTaskReportYMD).filter(Boolean).sort();
    const defaultYmd = allYmds.includes(todayYMD)
      ? todayYMD
      : allYmds.length > 0
      ? allYmds[allYmds.length - 1]
      : todayYMD;

    const effectiveFrom = dailyReportFromDate || defaultYmd;
    const effectiveTo = dailyReportToDate || effectiveFrom;

    const rangeFiltered = updatedOnly.filter(t => {
      const ymd = getTaskReportYMD(t);
      if (!ymd) return false;
      if (effectiveFrom && ymd < effectiveFrom) return false;
      if (effectiveTo && ymd > effectiveTo) return false;
      return true;
    });

    const fromDot = formatYMDToDotDate(effectiveFrom);
    const toDot = formatYMDToDotDate(effectiveTo);
    downloadDailyDisconnectionReportPdf(rangeFiltered, fromDot, toDot, dailyReportAgencyTitle);
  };

  const triggerDailyReportPrint = () => {
    setIsDailyReportModalOpen(true);
  };

  const handleExportDCListCsv = (filenamePrefix = 'DC_List') => {
    const headers = ['SL No', 'Consumer ID', 'Consumer Name', 'Address', 'Mobile', 'MRU', 'Phase', 'Class', 'Outstanding Due', 'Status', 'Agency', 'Remarks'];
    const rows = filteredTasks.map((t, idx) => [
      `"${t.serialNumber || `SL ${String(idx + 1).padStart(3, '0')}`}"`,
      `"${t.consumerId || (t as any)['Consumer Id'] || ''}"`,
      `"${String(t.consumerName || '').replace(/"/g, '""')}"`,
      `"${String(t.consumerAddress || '').replace(/"/g, '""')}"`,
      `"${t.phoneNumber || ''}"`,
      `"${t.mru || t.mruSection || ''}"`,
      `"${getTaskPhase(t)}"`,
      `"${t.classType || t.baseClass || getTaskConnectionClass(t) || ''}"`,
      `"${t.outstandingDue || 0}"`,
      `"${t.disconStatus || t.taskStatus || 'PENDING'}"`,
      `"${cleanWorkerOrAgencyName(t.assignedAgency || t.assignedWorkerName || '')}"`,
      `"${String(cleanDisconnectionNotes(t.workerRemarks || t.notes || '')).replace(/"/g, '""')}"`
    ]);
    const csvContent = 'data:text/csv;charset=utf-8,' + [headers.join(','), ...rows.map(r => r.join(','))].join('\n');
    const link = document.createElement('a');
    link.setAttribute('href', encodeURI(csvContent));
    link.setAttribute('download', `${filenamePrefix}_${new Date().toISOString().slice(0, 10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  // Update Status Modal
  const [selectedTaskForUpdate, setSelectedTaskForUpdate] = useState<DisconnectionTask | null>(null);
  const [isUpdateModalOpen, setIsUpdateModalOpen] = useState(false);

  const inFlightRef = useRef(false);
  const deletedConsumerIdsRef = useRef<Set<string>>(new Set());
  const localReissueDecisionsRef = useRef<Map<string, { action: 'APPROVED' | 'REJECTED' | 'REQUEST' | 'CLEAR'; notes: string; timestamp: number }>>(new Map());
  const localRecentUpdatesRef = useRef<Map<string, { task: DisconnectionTask; timestamp: number }>>(new Map());
  const onTasksChangeRef = useRef(onTasksChange);
  onTasksChangeRef.current = onTasksChange;
  const hasExternalTasksRef = useRef(Array.isArray(externalTasks) && externalTasks.length > 0);
  hasExternalTasksRef.current = Array.isArray(externalTasks) && externalTasks.length > 0;

  const normalizeDiscKey = useCallback((item: Partial<DisconnectionTask> | any): string => {
    return String(item?.consumerId || item?.['Consumer Id'] || item?.taskId || '')
      .replace(/^(PWR-DIS-|TASK-DISC-|SUB-DISC-|PWR-)/i, '')
      .replace(/\.0+$/, '')
      .replace(/[, \-_]/g, '')
      .trim()
      .toLowerCase();
  }, []);

  const hasRecentUpdatesRef = localRecentUpdatesRef;
  const lastDedupedExternalRef = useRef<{ source: DisconnectionTask[] | undefined; result: DisconnectionTask[] }>({ source: undefined, result: [] });
  const lastBackupPollTsRef = useRef<number>(0);

  const applyLocalRecentUpdate = useCallback((item: DisconnectionTask): DisconnectionTask => {
    if (hasRecentUpdatesRef.current.size === 0) return item;
    const k = normalizeDiscKey(item);
    if (!k) return item;
    const rec = hasRecentUpdatesRef.current.get(k);
    if (!rec) return item;
    if (Date.now() - rec.timestamp > 8000) {
      hasRecentUpdatesRef.current.delete(k);
      return item;
    }
    const inTs = Number((item as any)._localUpdatedAt || 0);
    const locTs = Number((rec.task as any)._localUpdatedAt || 0);
    if (inTs > locTs) {
      hasRecentUpdatesRef.current.delete(k);
      return item;
    }
    const incomingSt = String(item.taskStatus || item.disconStatus || (item as any)['Discon Status'] || 'PENDING').trim().toUpperCase();
    const localSt = String(rec.task.taskStatus || rec.task.disconStatus || (rec.task as any)['Discon Status'] || 'PENDING').trim().toUpperCase();
    const incomingNotes = String(item.workerRemarks || item.notes || '').trim();
    const localNotes = String(rec.task.workerRemarks || rec.task.notes || '').trim();
    const incomingDate = String(item.disconDate || item.paidDate || '').trim();
    const localDate = String(rec.task.disconDate || rec.task.paidDate || '').trim();
    const incomingAgency = String((item as any)['Agency'] || item.Agency || item.agency || item.assignedAgency || '').trim().toLowerCase();
    const localAgency = String((rec.task as any)['Agency'] || rec.task.Agency || rec.task.agency || rec.task.assignedAgency || '').trim().toLowerCase();
    if (incomingSt === localSt && incomingNotes === localNotes && incomingDate === localDate && (!localAgency || incomingAgency === localAgency)) {
      return item;
    }
    return {
      ...item,
      taskStatus: rec.task.taskStatus,
      disconStatus: rec.task.disconStatus,
      'Discon Status': rec.task['Discon Status'],
      workerRemarks: rec.task.workerRemarks,
      workerReport: rec.task.workerReport,
      notes: rec.task.notes,
      Notes: rec.task.Notes,
      disconDate: rec.task.disconDate || item.disconDate,
      'Discon Date': rec.task['Discon Date'] || (item as any)['Discon Date'],
      paidDate: rec.task.paidDate || item.paidDate,
      'Paid Date': rec.task['Paid Date'] || (item as any)['Paid Date'],
      agency: rec.task.agency || item.agency,
      Agency: rec.task.Agency || item.Agency,
      assignedAgency: rec.task.assignedAgency || item.assignedAgency,
      submittedBy: rec.task.submittedBy || item.submittedBy,
      lastUpdated: rec.task.lastUpdated || item.lastUpdated,
      updatedAt: rec.task.updatedAt || item.updatedAt,
      statusHistory: rec.task.statusHistory || item.statusHistory
    };
  }, [normalizeDiscKey]);

  const applyLocalReissueDecision = useCallback((item: DisconnectionTask): DisconnectionTask => {
    const cId = String(item.consumerId || (item as any)['Consumer Id'] || item.taskId || '').replace(/^TASK-DISC-/i, '').trim().toLowerCase();
    if (!cId) return item;
    const dec = localReissueDecisionsRef.current.get(cId);
    if (!dec) return item;
    if (Date.now() - dec.timestamp > 8000) {
      localReissueDecisionsRef.current.delete(cId);
      return item;
    }
    if (dec.action === 'APPROVED') {
      return {
        ...item,
        taskStatus: 'REISSUE' as DisconnectionTaskStatus,
        disconStatus: 'REISSUE',
        'Discon Status': 'REISSUE',
        workerRemarks: dec.notes,
        workerReport: dec.notes,
        notes: dec.notes,
        Notes: dec.notes,
        reissueRequested: false,
        reissueApproved: true,
        reissueRejected: false
      };
    }
    if (dec.action === 'REJECTED') {
      return {
        ...item,
        workerRemarks: dec.notes,
        workerReport: dec.notes,
        notes: dec.notes,
        Notes: dec.notes,
        reissueRequested: false,
        reissueApproved: false,
        reissueRejected: true
      };
    }
    if (dec.action === 'CLEAR') {
      return {
        ...item,
        reissueRequested: false,
        reissueApproved: false,
        reissueRejected: false
      };
    }
    return item;
  }, []);

  // Fast Non-Blocking Data Fetch & Background Sync (Preserves canonical Consumer ID order & serial numbers across Admin and Worker)
  const loadData = useCallback(async (showRefreshingSpinner = false, forceSheetRefresh = false) => {
    if (inFlightRef.current && !showRefreshingSpinner && !forceSheetRefresh) return;
    inFlightRef.current = true;
    lastBackupPollTsRef.current = Date.now();
    if (showRefreshingSpinner) {
      setIsRefreshing(true);
    }
    setError(null);

    try {
      const discResult = await fetchDisconnectionTasks({
        role: currentUser?.role,
        workerId: currentUser?.idNo,
        workerName: currentUser?.name,
        refresh: showRefreshingSpinner || forceSheetRefresh,
        blocking: forceSheetRefresh
      });

      if (discResult && Array.isArray(discResult.tasks)) {
        const cleanIncoming = discResult.tasks
          .filter(t => {
            if (!isValidDisconnectionTaskOrRow(t)) return false;
            const cId = String(t.consumerId || (t as any)['Consumer Id'] || '').trim();
            const tId = String(t.taskId || '').trim();
            if (cId && deletedConsumerIdsRef.current.has(cId)) return false;
            if (tId && deletedConsumerIdsRef.current.has(tId)) return false;
            return true;
          })
          .map((item, idx) =>
            applyLocalRecentUpdate(
              applyLocalReissueDecision({
                ...item,
                serialNumber: item.serialNumber || `SL ${String(idx + 1).padStart(3, '0')}`
              })
            )
          );

        // Strict in-memory deduplication by normalized consumer ID
        const seenIncoming = new Set<string>();
        const dedupedIncoming: DisconnectionTask[] = [];
        for (const item of cleanIncoming) {
          const k = normalizeDiscKey(item);
          if (k) {
            if (seenIncoming.has(k)) continue;
            seenIncoming.add(k);
          }
          dedupedIncoming.push(item);
        }

        if (dedupedIncoming.length > 0) {
          setAllUnscopedTasks(dedupedIncoming);
        }

        setTasks(prev => {
          if (dedupedIncoming.length === 0 && prev.length > 0 && !forceSheetRefresh) {
            return prev;
          }
          const hasChanged =
            dedupedIncoming.length !== prev.length ||
            dedupedIncoming.some((item, idx) => {
              const p = prev[idx];
              if (!p) return true;
              const itemAgency = String((item as any)['Agency'] || item.Agency || item.agency || item.assignedAgency || '').trim();
              const prevAgency = String((p as any)['Agency'] || p.Agency || p.agency || p.assignedAgency || '').trim();
              return (
                item.consumerId !== p.consumerId ||
                item.serialNumber !== p.serialNumber ||
                item.taskStatus !== p.taskStatus ||
                item.disconStatus !== p.disconStatus ||
                item.workerRemarks !== p.workerRemarks ||
                item.notes !== p.notes ||
                item.reissueRequested !== p.reissueRequested ||
                item.reissueApproved !== p.reissueApproved ||
                item.reissueRejected !== p.reissueRejected ||
                itemAgency !== prevAgency ||
                item.assignedAgency !== p.assignedAgency ||
                item.assignedWorkerName !== p.assignedWorkerName ||
                item.outstandingDue !== p.outstandingDue ||
                item.meterNumber !== p.meterNumber ||
                item.deviceType !== p.deviceType ||
                item.photoUrl !== p.photoUrl ||
                item.lastUpdated !== p.lastUpdated ||
                item.disconDate !== p.disconDate ||
                item.paidDate !== p.paidDate ||
                item.submittedBy !== p.submittedBy ||
                (item as any)['Discon Status'] !== (p as any)['Discon Status'] ||
                (item as any)['Discon Date'] !== (p as any)['Discon Date'] ||
                (item as any)['Paid Date'] !== (p as any)['Paid Date']
              );
            });

          if (!hasChanged) {
            return prev;
          }

          if (dedupedIncoming.length > 0) {
            setCachedDisconnectionTasksSync(dedupedIncoming);
          }
          return dedupedIncoming;
        });

        if (dedupedIncoming.length > 0 && hasExternalTasksRef.current) {
          try {
            window.dispatchEvent(new CustomEvent('power-disconnection-live-synced', { detail: dedupedIncoming }));
          } catch {}
        } else if (onTasksChangeRef.current) {
          onTasksChangeRef.current(dedupedIncoming.length);
        }
        if (discResult.stats) {
          setStats(discResult.stats);
        }
      }
    } catch (err: any) {
      console.warn('Disconnection tasks sync notice:', err);
    } finally {
      inFlightRef.current = false;
      setIsLoading(false);
      setIsRefreshing(false);
    }
  }, [currentUser?.role, currentUser?.idNo, currentUser?.name, applyLocalReissueDecision, applyLocalRecentUpdate, normalizeDiscKey]);

  // Sync with parent 10-second auto-refresh state when provided
  useEffect(() => {
    if (Array.isArray(externalTasks) && externalTasks.length > 0) {
      const cleanIncoming = externalTasks
        .filter(t => {
          if (!isValidDisconnectionTaskOrRow(t)) return false;
          const cId = String(t.consumerId || (t as any)['Consumer Id'] || '').trim();
          const tId = String(t.taskId || '').trim();
          if (cId && deletedConsumerIdsRef.current.has(cId)) return false;
          if (tId && deletedConsumerIdsRef.current.has(tId)) return false;
          return true;
        })
        .map((item, idx) =>
          applyLocalRecentUpdate(
            applyLocalReissueDecision({
              ...item,
              serialNumber: item.serialNumber || `SL ${String(idx + 1).padStart(3, '0')}`
            })
          )
        );

      // Strict in-memory deduplication
      const seenExt = new Set<string>();
      const dedupedIncoming: DisconnectionTask[] = [];
      for (const item of cleanIncoming) {
        const k = normalizeDiscKey(item);
        if (k) {
          if (seenExt.has(k)) continue;
          seenExt.add(k);
        }
        dedupedIncoming.push(item);
      }

      lastDedupedExternalRef.current = { source: externalTasks, result: dedupedIncoming };

      setTasks(prev => {
        const hasChanged =
          dedupedIncoming.length !== prev.length ||
          dedupedIncoming.some((item, idx) => {
            const p = prev[idx];
            if (!p) return true;
            const itemAgency = String((item as any)['Agency'] || item.Agency || item.agency || item.assignedAgency || '').trim();
            const prevAgency = String((p as any)['Agency'] || p.Agency || p.agency || p.assignedAgency || '').trim();
            return (
              item.consumerId !== p.consumerId ||
              item.serialNumber !== p.serialNumber ||
              item.taskStatus !== p.taskStatus ||
              item.disconStatus !== p.disconStatus ||
              item.workerRemarks !== p.workerRemarks ||
              item.notes !== p.notes ||
              item.reissueRequested !== p.reissueRequested ||
              item.reissueApproved !== p.reissueApproved ||
              item.reissueRejected !== p.reissueRejected ||
              itemAgency !== prevAgency ||
              item.assignedAgency !== p.assignedAgency ||
              item.assignedWorkerName !== p.assignedWorkerName ||
              item.outstandingDue !== p.outstandingDue ||
              item.meterNumber !== p.meterNumber ||
              item.deviceType !== p.deviceType ||
              item.photoUrl !== p.photoUrl ||
              item.lastUpdated !== p.lastUpdated ||
              item.disconDate !== p.disconDate ||
              item.paidDate !== p.paidDate ||
              item.submittedBy !== p.submittedBy ||
              (item as any)['Discon Status'] !== (p as any)['Discon Status'] ||
              (item as any)['Discon Date'] !== (p as any)['Discon Date'] ||
              (item as any)['Paid Date'] !== (p as any)['Paid Date']
            );
          });
        return hasChanged ? dedupedIncoming : prev;
      });
    }
  }, [externalTasks, applyLocalReissueDecision, applyLocalRecentUpdate, normalizeDiscKey]);

  // Keep full cross-agency task pool synced with App.tsx unfiltered disconnectionTasks (reuse deduped array when identical)
  useEffect(() => {
    if (Array.isArray(allExternalTasks) && allExternalTasks.length > 0) {
      if (allExternalTasks === externalTasks && lastDedupedExternalRef.current.source === allExternalTasks && lastDedupedExternalRef.current.result.length > 0) {
        setAllUnscopedTasks(lastDedupedExternalRef.current.result);
        return;
      }
      const cleanIncoming = allExternalTasks
        .filter(t => {
          if (!isValidDisconnectionTaskOrRow(t)) return false;
          const cId = String(t.consumerId || (t as any)['Consumer Id'] || '').trim();
          const tId = String(t.taskId || '').trim();
          if (cId && deletedConsumerIdsRef.current.has(cId)) return false;
          if (tId && deletedConsumerIdsRef.current.has(tId)) return false;
          return true;
        })
        .map((item, idx) =>
          applyLocalRecentUpdate(
            applyLocalReissueDecision({
              ...item,
              serialNumber: item.serialNumber || `SL ${String(idx + 1).padStart(3, '0')}`
            })
          )
        );
      if (cleanIncoming.length > 0) {
        setAllUnscopedTasks(cleanIncoming);
      }
    }
  }, [allExternalTasks, externalTasks, applyLocalReissueDecision, applyLocalRecentUpdate]);

  // Load users in parallel without blocking Disconnection list rendering
  useEffect(() => {
    fetchUsers()
      .then(usersResult => {
        if (Array.isArray(usersResult)) {
          const mapped = usersResult
            .filter((u: any) => u.status !== 'hold' && u.status !== 'inactive')
            .map((u: any) => {
              const idStr = String(u.idNo || u['User ID'] || u.username || '').trim();
              const cleanAgencyOrUser = cleanWorkerOrAgencyName(String(u.name || u['User Name'] || u.username || '').trim());
              return {
                id: idStr,
                idNo: idStr,
                name: cleanAgencyOrUser,
                role: String(u.role || '').trim().toLowerCase()
              };
            })
            .filter(u => u.name !== '');
          setAvailableWorkers(mapped);
        }
      })
      .catch(() => {});
  }, []);

  // Initial load & IndexedDB fallback ONLY when externalTasks is not managed by parent App.tsx
  useEffect(() => {
    let cancelled = false;
    if (externalTasks === undefined) {
      loadDiscTasksFromIdb().then(idbTasks => {
        if (cancelled || idbTasks.length === 0) return;
        setAllUnscopedTasks(prev => (prev.length < idbTasks.length ? idbTasks : prev));
        const scoped = isAgency || !isAdmin ? filterDisconnectionTasksForUser(idbTasks, currentUser) : idbTasks;
        setTasks(prev => (prev.length < scoped.length ? scoped : prev));
      }).catch(() => {});

      loadData(false, false);
    }

    const interval = setInterval(() => {
      if (!document.hidden && !inFlightRef.current && externalTasks === undefined) {
        loadData(true, false);
      }
    }, 60000);
    const onGlobalRefresh = () => {
      if (externalTasks !== undefined) return; // Parent App.tsx already handles global refresh cleanly
      inFlightRef.current = false;
      loadData(true, true);
    };
    const onFocusOrVisible = () => {
      if (!document.hidden && !inFlightRef.current && externalTasks === undefined && Date.now() - lastBackupPollTsRef.current >= 15000) {
        loadData(true, false);
      }
    };
    window.addEventListener('power-app-sheets-refresh', onGlobalRefresh);
    window.addEventListener('focus', onFocusOrVisible);
    document.addEventListener('visibilitychange', onFocusOrVisible);
    return () => {
      cancelled = true;
      clearInterval(interval);
      window.removeEventListener('power-app-sheets-refresh', onGlobalRefresh);
      window.removeEventListener('focus', onFocusOrVisible);
      document.removeEventListener('visibilitychange', onFocusOrVisible);
    };
  }, [loadData, isAgency, isAdmin, currentUser, externalTasks]);

  // Keep Agency Last Updates automatically synced using lightweight delta/version check while open
  useEffect(() => {
    if (!isAgencyLastUpdatesOpen) return;
    const liveModalInterval = setInterval(() => {
      if (document.hidden) return;
      if (hasExternalTasksRef.current) {
        try {
          window.dispatchEvent(new CustomEvent('power-disconnection-incremental-sync', { detail: { refreshSheet: true } }));
        } catch {}
      } else if (!inFlightRef.current) {
        loadData(false, false);
      }
    }, 20000);
    return () => clearInterval(liveModalInterval);
  }, [isAgencyLastUpdatesOpen, loadData]);

  // Handle task update from modal (keeps consumer details unchanged; updates status badge, remark & backend sheet)
  const handleTaskUpdated = (updatedTask: DisconnectionTask) => {
    try {
      confetti({
        particleCount: 40,
        spread: 55,
        origin: { y: 0.7 }
      });
    } catch {
      // ignore
    }

    const cIdKey = String(updatedTask.consumerId || (updatedTask as any)['Consumer Id'] || updatedTask.taskId || '').replace(/^TASK-DISC-/i, '').trim().toLowerCase();
    if (cIdKey) {
      const isReissueStatus = String(updatedTask.taskStatus || '').toUpperCase() === 'REISSUE';
      localReissueDecisionsRef.current.set(cIdKey, {
        action: isReissueStatus ? 'APPROVED' : 'CLEAR',
        notes: String(updatedTask.notes || updatedTask.workerRemarks || ''),
        timestamp: Date.now()
      });
    }

    const normKey = normalizeDiscKey(updatedTask);
    if (normKey) {
      localRecentUpdatesRef.current.set(normKey, {
        task: updatedTask,
        timestamp: Date.now()
      });
    }

    // Notify parent App.tsx immediately so 10-sec polling / externalTasks never reverts this update
    try {
      window.dispatchEvent(new CustomEvent('power-disconnection-task-updated', { detail: updatedTask }));
    } catch {
      // ignore
    }

    setTasks(prev => {
      const normUpdatedKey = normalizeDiscKey(updatedTask);

      const next = prev.map(t => {
        const normTKey = normalizeDiscKey(t);

        const isMatch = (normUpdatedKey && normTKey === normUpdatedKey) ||
          (t.taskId && updatedTask.taskId && t.taskId === updatedTask.taskId);

        if (isMatch) {
          return {
            ...t,
            ...updatedTask,
            taskStatus: updatedTask.taskStatus,
            disconStatus: updatedTask.disconStatus,
            'Discon Status': updatedTask['Discon Status'],
            workerRemarks: updatedTask.workerRemarks,
            workerReport: updatedTask.workerReport,
            Notes: updatedTask.Notes,
            notes: updatedTask.notes,
            reissueRequested: Boolean(updatedTask.reissueRequested),
            reissueApproved: Boolean(updatedTask.reissueApproved),
            reissueRejected: Boolean(updatedTask.reissueRejected),
            statusHistory: updatedTask.statusHistory
          };
        }
        return t;
      });

      // Strict in-memory deduplication by normalized key
      const seen = new Set<string>();
      const deduped: DisconnectionTask[] = [];
      for (const item of next) {
        const k = normalizeDiscKey(item);
        if (k) {
          if (seen.has(k)) continue;
          seen.add(k);
        }
        deduped.push(item);
      }
      if (!hasExternalTasksRef.current && !isAgency) {
        setCachedDisconnectionTasksSync(deduped);
      }
      return deduped;
    });

    setAllUnscopedTasks(prev => {
      const normUpdatedKey = normalizeDiscKey(updatedTask);
      let matched = false;
      const next = prev.map(t => {
        const normTKey = normalizeDiscKey(t);
        const isMatch =
          (normUpdatedKey && normTKey === normUpdatedKey) ||
          (t.taskId && updatedTask.taskId && t.taskId === updatedTask.taskId);
        if (isMatch) {
          matched = true;
          return {
            ...t,
            ...updatedTask
          };
        }
        return t;
      });
      return matched ? next : [updatedTask, ...next];
    });
  };

  // Handle upload success (immediately shows uploaded consumers and syncs to backend sheet)
  const handleUploadSuccess = (newTasks: DisconnectionTask[]) => {
    newTasks.forEach(nt => {
      const cId = String(nt.consumerId || (nt as any)['Consumer Id'] || '').trim();
      const tId = String(nt.taskId || '').trim();
      if (cId) deletedConsumerIdsRef.current.delete(cId);
      if (tId) deletedConsumerIdsRef.current.delete(tId);
    });
    setTasks(prev => {
      const existingMap = new Map<string, DisconnectionTask>();
      prev.forEach(t => {
        const key = String(t.consumerId || (t as any)['Consumer Id'] || t.taskId || '').trim();
        if (key) existingMap.set(key, t);
      });
      newTasks.forEach((nt, idx) => {
        const key = String(nt.consumerId || (nt as any)['Consumer Id'] || nt.taskId || `NEW-${idx}`).trim();
        const prevItem = existingMap.get(key);
        existingMap.set(key, {
          ...(prevItem || {}),
          ...nt,
          taskId: nt.taskId || prevItem?.taskId || `TASK-DISC-${key}`,
          serialNumber: nt.serialNumber || prevItem?.serialNumber || `SL ${String(existingMap.size + 1).padStart(3, '0')}`
        } as DisconnectionTask);
      });
      const merged = Array.from(existingMap.values()).map((item, idx) => ({
        ...item,
        serialNumber: `SL ${String(idx + 1).padStart(3, '0')}`
      }));
      setCachedDisconnectionTasksSync(merged);
      if (onTasksChange) onTasksChange(merged.length);
      return merged;
    });
    loadData(true);
  };

  // Quick navigation from Dashboard Stat Card directly to View List
  const handleSelectStatusFilterFromDashboard = (status: string) => {
    setStatusFilter(status);
    setActiveTab('VIEW_LIST');
  };

  const handleSelectWorkerFilterFromDashboard = (workerName: string) => {
    setAgencyFilter(workerName);
    setActiveTab('VIEW_LIST');
  };

  // Delete Consumer Handler (Admin Only - Immediate UI removal + Backend Sheet deletion)
  const handleDeleteTask = async (task: DisconnectionTask) => {
    if (!isAdmin) return;
    const cId = String(task.consumerId || (task as any)['Consumer Id'] || '').trim();
    const tId = String(task.taskId || '').trim();

    if (cId) deletedConsumerIdsRef.current.add(cId);
    if (tId) deletedConsumerIdsRef.current.add(tId);

    // 1. Immediately remove from UI state for instant responsiveness
    setTasks(prev => {
      const next = prev.filter(t => {
        const curCId = String(t.consumerId || (t as any)['Consumer Id'] || '').trim();
        const curTId = String(t.taskId || '').trim();
        if (cId && curCId === cId) return false;
        if (tId && curTId === tId) return false;
        return true;
      });
      setCachedDisconnectionTasksSync(next);
      if (onTasksChange) onTasksChange(next.length);
      return next;
    });

    // 2. Permanently delete from server & backend Google Sheet
    try {
      await deleteDisconnectionTask(task);
    } catch (err) {
      console.warn('Disconnection delete sync notice:', err);
    }
  };

  // Open Update Modal (Enforce 1-time update lock for Workers unless Admin Re-issued)
  const handleOpenUpdateModal = (task: DisconnectionTask) => {
    if (!isAdmin) {
      const lockState = getReissueLockState(task);
      if (lockState.isLockedForWorker) {
        return;
      }
    }
    setSelectedTaskForUpdate(task);
    setIsUpdateModalOpen(true);
  };

  // Worker requests Re-issue so Admin can unlock the consumer for another status update
  const handleRequestReissue = async (task: DisconnectionTask) => {
    const workerName = cleanWorkerOrAgencyName(currentUser?.name || currentUser?.username || 'Worker');
    const timeStr = `${getNowDateDDMMYYYY()} ${getNowTime12Hour()}`;
    const existingNotes = cleanDisconnectionNotes(task.workerRemarks || task.workerReport || task.notes || (task as any)['Notes'] || '');
    const taggedNotes = `${existingNotes} [REISSUE_REQ:${workerName}|${timeStr}]`.trim();

    setTasks(prev => {
      const next = prev.map(t =>
        (t.taskId === task.taskId || (t.consumerId && t.consumerId === task.consumerId))
          ? {
              ...t,
              workerRemarks: taggedNotes,
              workerReport: taggedNotes,
              notes: taggedNotes,
              Notes: taggedNotes,
              reissueRequested: true,
              reissueRequestedBy: workerName,
              reissueRequestedAt: timeStr,
              reissueApproved: false,
              reissueRejected: false
            }
          : t
      );
      if (!isAgency) {
        setCachedDisconnectionTasksSync(next);
      }
      return next;
    });

    try {
      await submitDisconnectionTaskReport({
        ...task,
        taskId: task.taskId,
        consumerId: task.consumerId || (task as any)['Consumer Id'],
        workerId: currentUser?.idNo || 'WORKER',
        workerName,
        taskStatus: task.taskStatus,
        disconStatus: task.disconStatus || task.taskStatus,
        workerRemarks: taggedNotes,
        workerReport: taggedNotes,
        notes: taggedNotes,
        reissueRequested: true,
        reissueApproved: false,
        reissueRejected: false,
        reissueRequestedBy: workerName,
        reissueRequestedAt: timeStr,
        reissueAction: 'REQUEST'
      });
      try {
        window.dispatchEvent(new CustomEvent('power-app-sheets-refresh'));
      } catch {}
    } catch (err) {
      console.warn('Re-issue request sync notice:', err);
    }
  };

  // Admin approves Re-issue request -> unlocks consumer for Worker to update status once more
  const handleApproveReissue = async (task: DisconnectionTask) => {
    if (!isAdmin) return;
    const adminName = cleanWorkerOrAgencyName(currentUser?.name || 'Admin');
    const existingNotes = cleanDisconnectionNotes(task.workerRemarks || task.workerReport || task.notes || (task as any)['Notes'] || '');
    const approvedNotes = `${existingNotes} [REISSUE_APPROVED]`.trim();
    const cIdKey = String(task.consumerId || (task as any)['Consumer Id'] || task.taskId || '').replace(/^TASK-DISC-/i, '').trim().toLowerCase();
    if (cIdKey) {
      localReissueDecisionsRef.current.set(cIdKey, {
        action: 'APPROVED',
        notes: approvedNotes,
        timestamp: Date.now()
      });
    }

    setTasks(prev => {
      const next = prev.map(t =>
        (t.taskId === task.taskId || (t.consumerId && t.consumerId === task.consumerId))
          ? {
              ...t,
              taskStatus: 'REISSUE' as DisconnectionTaskStatus,
              disconStatus: 'REISSUE',
              'Discon Status': 'REISSUE',
              workerRemarks: approvedNotes,
              workerReport: approvedNotes,
              notes: approvedNotes,
              Notes: approvedNotes,
              reissueRequested: false,
              reissueApproved: true,
              reissueRejected: false
            }
          : t
      );
      setCachedDisconnectionTasksSync(next);
      return next;
    });

    try {
      await submitDisconnectionTaskReport({
        ...task,
        taskId: task.taskId,
        consumerId: task.consumerId || (task as any)['Consumer Id'],
        workerId: currentUser?.idNo || 'ADMIN',
        workerName: adminName,
        taskStatus: 'REISSUE',
        disconStatus: 'REISSUE',
        'Discon Status': 'REISSUE',
        workerRemarks: approvedNotes,
        workerReport: approvedNotes,
        notes: approvedNotes,
        'Notes': approvedNotes,
        reissueRequested: false,
        reissueApproved: true,
        reissueRejected: false,
        reissueAction: 'APPROVE'
      });
      try {
        window.dispatchEvent(new CustomEvent('power-app-sheets-refresh'));
      } catch {}
    } catch (err) {
      console.warn('Re-issue approval sync notice:', err);
    }
  };

  // Admin rejects Re-issue request -> keeps consumer locked and notifies Worker ('Your Reissue Request Rejected')
  const handleRejectReissue = async (task: DisconnectionTask) => {
    if (!isAdmin) return;
    const adminName = cleanWorkerOrAgencyName(currentUser?.name || 'Admin');
    const existingNotes = cleanDisconnectionNotes(task.workerRemarks || task.workerReport || task.notes || (task as any)['Notes'] || '');
    const rejectedNotes = `${existingNotes} [REISSUE_REJECTED]`.trim();
    const cIdKey = String(task.consumerId || (task as any)['Consumer Id'] || task.taskId || '').replace(/^TASK-DISC-/i, '').trim().toLowerCase();
    if (cIdKey) {
      localReissueDecisionsRef.current.set(cIdKey, {
        action: 'REJECTED',
        notes: rejectedNotes,
        timestamp: Date.now()
      });
    }

    setTasks(prev => {
      const next = prev.map(t =>
        (t.taskId === task.taskId || (t.consumerId && t.consumerId === task.consumerId))
          ? {
              ...t,
              workerRemarks: rejectedNotes,
              workerReport: rejectedNotes,
              notes: rejectedNotes,
              Notes: rejectedNotes,
              reissueRequested: false,
              reissueApproved: false,
              reissueRejected: true
            }
          : t
      );
      setCachedDisconnectionTasksSync(next);
      return next;
    });

    try {
      await submitDisconnectionTaskReport({
        ...task,
        taskId: task.taskId,
        consumerId: task.consumerId || (task as any)['Consumer Id'],
        workerId: currentUser?.idNo || 'ADMIN',
        workerName: adminName,
        taskStatus: task.taskStatus,
        disconStatus: task.disconStatus || task.taskStatus,
        workerRemarks: rejectedNotes,
        workerReport: rejectedNotes,
        notes: rejectedNotes,
        'Notes': rejectedNotes,
        reissueRequested: false,
        reissueApproved: false,
        reissueRejected: true,
        reissueAction: 'REJECT'
      });
      try {
        window.dispatchEvent(new CustomEvent('power-app-sheets-refresh'));
      } catch {}
    } catch (err) {
      console.warn('Re-issue reject sync notice:', err);
    }
  };

  // Pending Re-issue SMS Requests for Admin
  const pendingReissueTasks = useMemo(() => {
    return tasks.filter(t => getReissueLockState(t).isReissueRequested);
  }, [tasks]);

  // Scope Disconnection rows for logged-in user:
  // - Admin sees all rows
  // - Agency account (e.g. BISHAL ENTERPRISE, PUSPO ENTERPRISE) ONLY sees rows where the Sheet's "Agency" column matches their Agency Name / ID
  const userScopedTasks = useMemo(() => {
    if (isAdmin) return tasks;
    return filterDisconnectionTasksForUser(tasks, currentUser);
  }, [tasks, isAdmin, currentUser]);

  // Unique Agencies / Workers (Name Only, No ID) from tasks for filter dropdown
  const uniqueAgencies = useMemo(() => {
    const set = new Set<string>();
    userScopedTasks.forEach(t => {
      const ag = cleanWorkerOrAgencyName(t.assignedAgency || t.Agency || t.assignedWorkerName || '');
      if (ag) set.add(ag);
    });
    return Array.from(set).sort();
  }, [userScopedTasks]);

  // Filtered & Sorted View List Consumers
  const filteredTasks = useMemo(() => {
    return userScopedTasks.filter(t => {
      if (!isValidDisconnectionTaskOrRow(t)) return false;
      // Worker only restriction if toggled or worker mode
      if (workerOnlyFilter && !isAdmin) {
        const myName = cleanWorkerOrAgencyName(currentUser?.name || currentUser?.username || '').toLowerCase();
        const myId = String(currentUser?.idNo || '').toLowerCase().trim();
        const assignedWorker = cleanWorkerOrAgencyName(t.assignedWorkerName || t.assignedAgency || t.Agency || '').toLowerCase();
        const assignedId = String(t.assignedWorkerId || '').toLowerCase().trim();

        // If explicitly assigned to a specific worker, check if it belongs to this worker
        if (assignedId || assignedWorker) {
          const isMine = (myName && assignedWorker.includes(myName)) || (myId && assignedId === myId);
          if (!isMine) return false;
        }
      }

      // Status Filter (Unified matcher supports PAID, DISCONNECT, COMPLETED, PENDING, DISPUTE, OFFICE TEAM, NOT FOUND, REISSUE, URGENT)
      if (!matchesDisconnectionStatusFilter(t, statusFilter)) {
        return false;
      }

      // Phase Filter (1PH / 3PH)
      if (phaseFilter !== 'ALL' && getTaskPhase(t) !== phaseFilter) {
        return false;
      }

      // Connection Class Filter (DOMESTIC / COMMERCIAL / INDUSTRIAL / STW)
      if (classFilter !== 'ALL' && getTaskConnectionClass(t) !== classFilter) {
        return false;
      }

      // Agency / Worker Filter
      if (agencyFilter !== 'ALL') {
        const ag = cleanWorkerOrAgencyName(t.assignedAgency || t.Agency || t.assignedWorkerName || '');
        if (ag !== agencyFilter) return false;
      }

      // Search Query: Consumer Id / Name / MRU / off_code / Phone / Meter
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase().trim();
        const match =
          (t.serialNumber && t.serialNumber.toLowerCase().includes(q)) ||
          (t.consumerName && t.consumerName.toLowerCase().includes(q)) ||
          (t.Name && t.Name.toLowerCase().includes(q)) ||
          (t.consumerId && t.consumerId.toLowerCase().includes(q)) ||
          (t['Consumer Id'] && t['Consumer Id'].toLowerCase().includes(q)) ||
          (t.accountNumber && t.accountNumber.toLowerCase().includes(q)) ||
          (t.mru && t.mru.toLowerCase().includes(q)) ||
          (t.MRU && t.MRU.toLowerCase().includes(q)) ||
          (t.mruSection && t.mruSection.toLowerCase().includes(q)) ||
          (t.offCode && t.offCode.toLowerCase().includes(q)) ||
          (t.off_code && t.off_code.toLowerCase().includes(q)) ||
          (t.area && t.area.toLowerCase().includes(q)) ||
          (t.consumerAddress && t.consumerAddress.toLowerCase().includes(q)) ||
          (t.Address && t.Address.toLowerCase().includes(q)) ||
          (t.meterNumber && t.meterNumber.toLowerCase().includes(q)) ||
          (t.Number && t.Number.toLowerCase().includes(q)) ||
          (t.phoneNumber && t.phoneNumber.includes(q)) ||
          (t.Mobile && t.Mobile.includes(q)) ||
          (t.taskId && t.taskId.toLowerCase().includes(q));
        if (!match) return false;
      }

      return true;
    }).sort((a, b) => {
      // 0. Prioritize Reissue-Approved consumers at the very top of the Worker list so the Worker can immediately Update Status
      const aReissueApp = getReissueLockState(a).isReissueApproved ? 1 : 0;
      const bReissueApp = getReissueLockState(b).isReissueApproved ? 1 : 0;
      if (aReissueApp !== bReissueApp) {
        return bReissueApp - aReissueApp;
      }

      // 1. Move any consumer that already has a locked updated status or remark to the end (last page)
      const isUpdatedOrRemarked = (t: DisconnectionTask): boolean => {
        if (getReissueLockState(t).isReissueApproved) return false;
        const rawSt = String(t.taskStatus || t.disconStatus || (t as any)['Discon Status'] || 'PENDING').trim().toUpperCase();
        const hasStatusUpdate = rawSt !== '' && rawSt !== 'PENDING' && rawSt !== 'CONNECTED' && rawSt !== 'REISSUE';
        const cleanRem = cleanDisconnectionNotes(t.workerRemarks || t.workerReport || t.notes || (t as any)['Notes'] || '');
        const hasRemark = cleanRem.length > 0;
        return hasStatusUpdate || hasRemark;
      };

      const aUpdated = isUpdatedOrRemarked(a) ? 1 : 0;
      const bUpdated = isUpdatedOrRemarked(b) ? 1 : 0;
      if (aUpdated !== bUpdated) {
        return aUpdated - bUpdated;
      }

      const amtA = parseFloat(String(a.outstandingDue || '0').replace(/[^0-9.-]/g, '')) || 0;
      const amtB = parseFloat(String(b.outstandingDue || '0').replace(/[^0-9.-]/g, '')) || 0;

      if (sortBy === 'DUE_DESC') {
        if (amtB !== amtA) return amtB - amtA;
      }

      if (sortBy === 'SERIAL_ASC') {
        const getSl = (s?: string) => {
          const m = String(s || '').match(/(\d+)/);
          return m ? parseInt(m[1], 10) : 999999;
        };
        const diffSl = getSl(a.serialNumber) - getSl(b.serialNumber);
        if (diffSl !== 0) return diffSl;
      }

      if (sortBy === 'URGENT_FIRST') {
        const aUrgent = String(a.priority || '').toUpperCase() === 'URGENT' ? 1 : 0;
        const bUrgent = String(b.priority || '').toUpperCase() === 'URGENT' ? 1 : 0;
        if (aUrgent !== bUrgent) return bUrgent - aUrgent;
        if (amtB !== amtA) return amtB - amtA;
      }

      if (sortBy === 'DUE_ASC') {
        if (amtA !== amtB) return amtA - amtB;
      }

      if (sortBy === 'NAME_ASC') {
        const cmp = String(a.consumerName || '').localeCompare(String(b.consumerName || ''));
        if (cmp !== 0) return cmp;
      }

      if (sortBy === 'NEWEST') {
        const dateA = new Date(a.updatedAt || a.createdAt || 0).getTime();
        const dateB = new Date(b.updatedAt || b.createdAt || 0).getTime();
        if (dateB !== dateA) return dateB - dateA;
      }

      // Default / tie-breaker: High to Low (Outstanding Dues), then deterministic Consumer ID
      if (amtB !== amtA) return amtB - amtA;
      return String(a.consumerId || a.taskId || '').localeCompare(String(b.consumerId || b.taskId || ''), undefined, { numeric: true });
    });
  }, [userScopedTasks, statusFilter, phaseFilter, classFilter, agencyFilter, searchQuery, sortBy, workerOnlyFilter, isAdmin, currentUser]);

  const totalPages = Math.max(1, Math.ceil(filteredTasks.length / ITEMS_PER_PAGE));
  const safeCurrentPage = Math.min(Math.max(1, currentPage), totalPages);
  const paginatedTasks = useMemo(() => {
    const startIdx = (safeCurrentPage - 1) * ITEMS_PER_PAGE;
    return filteredTasks.slice(startIdx, startIdx + ITEMS_PER_PAGE);
  }, [filteredTasks, safeCurrentPage, ITEMS_PER_PAGE]);

  const visiblePageNumbers = useMemo(() => {
    const pages: number[] = [];
    const maxButtons = 7;
    let start = Math.max(1, safeCurrentPage - 3);
    let end = Math.min(totalPages, start + maxButtons - 1);
    if (end - start + 1 < maxButtons) {
      start = Math.max(1, end - maxButtons + 1);
    }
    for (let p = start; p <= end; p++) {
      pages.push(p);
    }
    return pages;
  }, [safeCurrentPage, totalPages]);

  // Counts for pills (Status + 1PH/3PH + Domestic/Commercial/Industrial/STW)
  const counts = useMemo(() => {
    let urgent = 0;
    let disconnect = 0;
    let paid = 0;
    let pending = 0;
    let dispute = 0;
    let officeTeam = 0;
    let notFound = 0;
    let reissue = 0;
    let completed = 0;

    let phase1 = 0;
    let phase3 = 0;
    let domestic = 0;
    let commercial = 0;
    let industrial = 0;
    let stw = 0;

    userScopedTasks.forEach(t => {
      if (matchesDisconnectionStatusFilter(t, 'URGENT')) urgent++;
      if (matchesDisconnectionStatusFilter(t, 'DISCONNECT')) {
        disconnect++;
        completed++;
      } else if (matchesDisconnectionStatusFilter(t, 'PAID')) {
        paid++;
        completed++;
      } else if (matchesDisconnectionStatusFilter(t, 'DISPUTE')) {
        dispute++;
      } else if (matchesDisconnectionStatusFilter(t, 'OFFICE TEAM')) {
        officeTeam++;
      } else if (matchesDisconnectionStatusFilter(t, 'NOT FOUND')) {
        notFound++;
      } else if (matchesDisconnectionStatusFilter(t, 'REISSUE')) {
        reissue++;
      } else {
        pending++;
      }

      const ph = getTaskPhase(t);
      if (ph === '3PH') phase3++;
      else phase1++;

      const cls = getTaskConnectionClass(t);
      if (cls === 'DOMESTIC') domestic++;
      else if (cls === 'COMMERCIAL') commercial++;
      else if (cls === 'INDUSTRIAL') industrial++;
      else if (cls === 'STW') stw++;
    });

    return {
      total: userScopedTasks.length,
      urgent,
      disconnect,
      paid,
      pending,
      dispute,
      officeTeam,
      notFound,
      reissue,
      completed,
      phase1,
      phase3,
      domestic,
      commercial,
      industrial,
      stw
    };
  }, [userScopedTasks]);

  return (
    <div className="space-y-3.5 w-full max-w-full overflow-x-hidden mx-auto pb-12 animate-in fade-in duration-150 box-border" id="disconnection-module-root">
      {/* Compact Top Banner Bar: Disconnection Management */}
      <div className="bg-slate-900 text-white rounded-2xl px-3 py-2.5 shadow-md border border-slate-800 flex items-center justify-between gap-2 w-full max-w-full box-border">
        <div className="flex items-center gap-2 min-w-0 flex-1">
          {onBack && (
            <button
              type="button"
              id="disconnection-back-btn"
              onClick={onBack}
              className="p-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white transition-all cursor-pointer shadow-xs active:scale-95 shrink-0"
              title="Back to Main Menu"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
          )}
          <div className="w-6 h-6 sm:w-7 sm:h-7 rounded-lg bg-amber-500/20 border border-amber-500/30 flex items-center justify-center text-amber-400 shrink-0">
            <Zap className="w-3.5 h-3.5 fill-amber-400" />
          </div>
          <div className="min-w-0 flex-1">
            <h1 className="text-xs sm:text-base font-black tracking-tight text-white leading-snug">
              {lang === 'bn' ? 'ডিসকানেকশন ম্যানেজমেন্ট' : 'Disconnection Management'}
            </h1>
          </div>
        </div>

        {/* Live Auto-Sync Badge & Refresh */}
        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          <div className="hidden sm:flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-[10px] font-black tracking-wide">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
            <span>LIVE AUTO-SYNC</span>
          </div>
          <span className="px-2 py-0.5 rounded-lg bg-amber-500/20 border border-amber-500/30 text-amber-300 text-[10px] font-black whitespace-nowrap">
            {userScopedTasks.length} Records
          </span>

          {/* Highlighted Three-Dot Menu next to Records */}
          <div className="relative shrink-0">
            <button
              type="button"
              id="disconnection-header-three-dot-btn"
              onClick={() => setShowHeaderThreeDotMenu(prev => !prev)}
              className="p-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 border-2 border-amber-300 ring-2 ring-amber-400/50 shadow-md transition-all cursor-pointer active:scale-95 flex items-center justify-center relative"
              title="More Options"
            >
              <MoreVertical className="w-4 h-4 stroke-[2.5]" />
            </button>

            {showHeaderThreeDotMenu && (
              <>
                <div
                  className="fixed inset-0 z-40 bg-slate-900/20"
                  onClick={() => setShowHeaderThreeDotMenu(false)}
                />
                <div className="fixed right-3 sm:right-6 top-16 sm:top-20 w-[min(88vw,290px)] max-h-[82vh] overflow-y-auto bg-white text-slate-900 border border-slate-200 rounded-2xl shadow-2xl z-50 py-1 animate-in fade-in zoom-in-95 duration-150">

                  {/* Downloads Section */}
                  <div className="px-4 py-2 border-b border-slate-100">
                    <span className="text-xs font-bold uppercase tracking-wider text-slate-400">Downloads</span>
                  </div>
                  <div className="py-1">
                    <button
                      type="button"
                      onClick={() => {
                        setShowHeaderThreeDotMenu(false);
                        triggerDailyReportPdfDownload();
                      }}
                      className="w-full px-4 py-2 text-left text-xs sm:text-sm font-medium text-slate-900 hover:bg-slate-50 flex items-center gap-3 cursor-pointer transition-colors"
                    >
                      <FileText className="w-4 h-4 text-red-500 shrink-0" />
                      <span>Download DC List (PDF)</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setShowHeaderThreeDotMenu(false);
                        handleExportDCListCsv('DC_List_Excel');
                      }}
                      className="w-full px-4 py-2 text-left text-xs sm:text-sm font-medium text-slate-900 hover:bg-slate-50 flex items-center gap-3 cursor-pointer transition-colors"
                    >
                      <FileSpreadsheet className="w-4 h-4 text-emerald-600 shrink-0" />
                      <span>Download DC List (Excel)</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setShowHeaderThreeDotMenu(false);
                        triggerDailyReportPrint();
                      }}
                      className="w-full px-4 py-2 text-left text-xs sm:text-sm font-medium text-slate-900 hover:bg-slate-50 flex items-center gap-3 cursor-pointer transition-colors"
                    >
                      <Download className="w-4 h-4 text-slate-800 shrink-0" />
                      <span>Daily Report (Print)</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setShowHeaderThreeDotMenu(false);
                        handleExportDCListCsv('Disconnection_Report');
                      }}
                      className="w-full px-4 py-2 text-left text-xs sm:text-sm font-medium text-blue-600 hover:bg-slate-50 flex items-center gap-3 cursor-pointer transition-colors"
                    >
                      <Download className="w-4 h-4 text-blue-600 shrink-0" />
                      <span>Download Report</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setShowHeaderThreeDotMenu(false);
                        if (isAdmin || isAgency) setActiveTab('REPORT');
                      }}
                      className="w-full px-4 py-2 text-left text-xs sm:text-sm font-medium text-blue-600 hover:bg-slate-50 flex items-center gap-3 cursor-pointer transition-colors"
                    >
                      <Clock className="w-4 h-4 text-blue-600 shrink-0" />
                      <span>History Report</span>
                    </button>
                  </div>

                  {/* Updates Section */}
                  <div className="px-4 py-2 border-y border-slate-100">
                    <span className="text-xs font-bold uppercase tracking-wider text-slate-400">Updates</span>
                  </div>
                  <div className="py-1">
                    <button
                      type="button"
                      onClick={() => {
                        setShowHeaderThreeDotMenu(false);
                        setIsAgencyLastUpdatesOpen(true);
                      }}
                      className="w-full px-4 py-2 text-left text-xs sm:text-sm font-medium text-slate-900 hover:bg-slate-50 flex items-center gap-3 cursor-pointer transition-colors"
                    >
                      <List className="w-4 h-4 text-slate-800 shrink-0" />
                      <span>Agency Last Updates</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setShowHeaderThreeDotMenu(false);
                        if (isAdmin || isAgency) setActiveTab('REPORT');
                      }}
                      className="w-full px-4 py-2 text-left text-xs sm:text-sm font-medium text-slate-900 hover:bg-slate-50 flex items-center gap-3 cursor-pointer transition-colors"
                    >
                      <Calendar className="w-4 h-4 text-blue-600 shrink-0" />
                      <span>Agency Updates Report</span>
                    </button>
                  </div>

                  {/* Analysis Section */}
                  <div className="px-4 py-2 border-y border-slate-100">
                    <span className="text-xs font-bold uppercase tracking-wider text-slate-400">Analysis</span>
                  </div>
                  <div className="py-1">
                    <button
                      type="button"
                      onClick={() => {
                        setShowHeaderThreeDotMenu(false);
                        if (isAdmin || isAgency) {
                          setActiveTab('DASHBOARD');
                          setIsDashboardExpanded(true);
                        }
                      }}
                      className="w-full px-4 py-2 text-left text-xs sm:text-sm font-medium text-slate-900 hover:bg-slate-50 flex items-center gap-3 cursor-pointer transition-colors"
                    >
                      <BarChart2 className="w-4 h-4 text-blue-600 shrink-0" />
                      <span>Analysis Dashboard</span>
                    </button>
                  </div>

                  {/* Admin & Sync Section */}
                  <div className="px-4 py-2 border-y border-slate-100">
                    <span className="text-xs font-bold uppercase tracking-wider text-slate-400">Admin & Operations</span>
                  </div>
                  <div className="py-1">
                    {isAdmin && (
                      <button
                        type="button"
                        onClick={() => {
                          setShowHeaderThreeDotMenu(false);
                          setActiveTab('UPLOAD');
                        }}
                        className="w-full px-4 py-2 text-left text-xs sm:text-sm font-medium text-slate-900 hover:bg-slate-50 flex items-center gap-3 cursor-pointer transition-colors"
                      >
                        <FileSpreadsheet className="w-4 h-4 text-slate-800 shrink-0" />
                        <span>Edit / Upload DC List</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => {
                        setShowHeaderThreeDotMenu(false);
                        try {
                          window.dispatchEvent(new CustomEvent('power-open-settings'));
                        } catch {}
                      }}
                      className="w-full px-4 py-2 text-left text-xs sm:text-sm font-medium text-indigo-700 hover:bg-indigo-50 flex items-center gap-3 cursor-pointer transition-colors"
                    >
                      <Settings className="w-4 h-4 text-indigo-600 shrink-0" />
                      <span>System Settings & Refresh</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setShowHeaderThreeDotMenu(false);
                        loadData(true, true);
                      }}
                      className="w-full px-4 py-2 text-left text-xs sm:text-sm font-medium text-emerald-700 hover:bg-emerald-50 flex items-center gap-3 cursor-pointer transition-colors"
                    >
                      <RefreshCw className="w-4 h-4 text-emerald-600 shrink-0" />
                      <span>Sync Fresh Data (Live Google Sheet)</span>
                    </button>
                  </div>

                  {/* General / Preferences Section */}
                  <div className="py-1 border-t border-slate-100">
                    <button
                      type="button"
                      onClick={() => {
                        setShowHeaderThreeDotMenu(false);
                        try {
                          const isDark = document.documentElement.classList.toggle('dark');
                          localStorage.setItem('power_theme_mode', isDark ? 'night' : 'day');
                        } catch {}
                      }}
                      className="w-full px-4 py-2 text-left text-xs sm:text-sm font-medium text-slate-900 hover:bg-slate-50 flex items-center gap-3 cursor-pointer transition-colors"
                    >
                      <Palette className="w-4 h-4 text-indigo-500 shrink-0" />
                      <span>Day / Night Theme</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setShowHeaderThreeDotMenu(false);
                        try {
                          window.dispatchEvent(new CustomEvent('power-open-corner-option', { detail: 'change_password' }));
                        } catch {}
                      }}
                      className="w-full px-4 py-2 text-left text-xs sm:text-sm font-medium text-slate-900 hover:bg-slate-50 flex items-center gap-3 cursor-pointer transition-colors"
                    >
                      <KeyRound className="w-4 h-4 text-slate-800 shrink-0" />
                      <span>Change Password</span>
                    </button>
                  </div>

                  {/* Logout Section */}
                  <div className="py-1 border-t border-slate-100">
                    <button
                      type="button"
                      onClick={() => {
                        setShowHeaderThreeDotMenu(false);
                        if (onBack) onBack();
                      }}
                      className="w-full px-4 py-2.5 text-left text-xs sm:text-sm font-medium text-red-600 hover:bg-red-50 flex items-center gap-3 cursor-pointer transition-colors"
                    >
                      <LogOut className="w-4 h-4 text-red-600 shrink-0" />
                      <span>Logout</span>
                    </button>
                  </div>
                </div>
              </>
            )}
          </div>

          <button
            id="global-refresh-btn"
            onClick={() => loadData(true)}
            disabled={isRefreshing}
            className="p-1.5 bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white rounded-xl transition-all cursor-pointer active:scale-95 shadow-xs shrink-0"
            title="Synchronize live backend records"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin text-amber-400' : ''}`} />
          </button>
        </div>
      </div>

      {/* Compact Option Cards (Admin Only - Workers view the consumer list directly) */}
      {isAdmin && (
      <div
        className="grid grid-cols-2 sm:grid-cols-4 gap-2"
        id="disconnection-compact-options"
      >
        {/* 1. PERFORMANCE DASHBOARD */}
        <button
          id="tab-dashboard"
          onClick={() => {
            if (activeTab === 'VIEW_LIST') {
              setIsDashboardExpanded(prev => !prev);
            } else {
              setActiveTab('VIEW_LIST');
              setIsDashboardExpanded(true);
            }
          }}
          className={`flex items-center justify-between p-2.5 rounded-xl border transition-all text-left cursor-pointer ${
            (activeTab === 'DASHBOARD' || (activeTab === 'VIEW_LIST' && isDashboardExpanded))
              ? 'bg-amber-600 text-white border-amber-600 shadow-md ring-2 ring-amber-200'
              : 'bg-white text-slate-700 border-slate-200 hover:bg-amber-50/60 hover:border-amber-300'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            <div className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
              (activeTab === 'DASHBOARD' || (activeTab === 'VIEW_LIST' && isDashboardExpanded))
                ? 'bg-white/20 text-white'
                : 'bg-amber-100 text-amber-700'
            }`}>
              <LayoutDashboard className="w-3.5 h-3.5" />
            </div>
            <div className="min-w-0">
              <div className="text-[10px] sm:text-[11px] font-black tracking-tight leading-tight">
                {lang === 'bn' ? '১. পারফরম্যান্স ড্যাশবোর্ড' : '1. PERFORMANCE DASHBOARD'}
              </div>
              <div className={`text-[9px] font-bold leading-tight mt-0.5 ${
                (activeTab === 'DASHBOARD' || (activeTab === 'VIEW_LIST' && isDashboardExpanded)) ? 'text-amber-100' : 'text-slate-400'
              }`}>
                {counts.paid} Paid • {counts.disconnect} Discon
              </div>
            </div>
          </div>
          <ChevronDown className={`w-3.5 h-3.5 shrink-0 transition-transform duration-200 ${
            (activeTab === 'DASHBOARD' || (activeTab === 'VIEW_LIST' && isDashboardExpanded)) ? 'rotate-180 text-white' : 'text-slate-400'
          }`} />
        </button>

        {/* 2. UPLOAD LIST (Admin Only) */}
        {isAdmin && (
          <button
            id="tab-upload"
            onClick={() => setActiveTab('UPLOAD')}
            className={`flex items-center justify-between p-2.5 rounded-xl border transition-all text-left cursor-pointer ${
              activeTab === 'UPLOAD'
                ? 'bg-indigo-600 text-white border-indigo-600 shadow-md ring-2 ring-indigo-200'
                : 'bg-white text-slate-700 border-slate-200 hover:bg-indigo-50/60 hover:border-indigo-300'
            }`}
          >
            <div className="flex items-center gap-2 min-w-0">
              <div className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
                activeTab === 'UPLOAD' ? 'bg-white/20 text-white' : 'bg-indigo-100 text-indigo-700'
              }`}>
                <UploadCloud className="w-3.5 h-3.5" />
              </div>
              <div className="min-w-0">
                <div className="text-[10px] sm:text-[11px] font-black tracking-tight leading-tight">
                  {lang === 'bn' ? '২. তালিকা আপলোড' : '2. UPLOAD LIST'}
                </div>
                <div className={`text-[9px] font-bold leading-tight mt-0.5 ${
                  activeTab === 'UPLOAD' ? 'text-indigo-100' : 'text-slate-400'
                }`}>
                  Excel / CSV / Sheet Sync
                </div>
              </div>
            </div>
          </button>
        )}

        {/* 3. WORKER-WISE REPORT */}
        <button
          id="tab-report"
          onClick={() => setActiveTab('REPORT')}
          className={`flex items-center justify-between p-2.5 rounded-xl border transition-all text-left cursor-pointer ${
            activeTab === 'REPORT'
              ? 'bg-emerald-600 text-white border-emerald-600 shadow-md ring-2 ring-emerald-200'
              : 'bg-white text-slate-700 border-slate-200 hover:bg-emerald-50/60 hover:border-emerald-300'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            <div className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
              activeTab === 'REPORT' ? 'bg-white/20 text-white' : 'bg-emerald-100 text-emerald-700'
            }`}>
              <FileSpreadsheet className="w-3.5 h-3.5" />
            </div>
            <div className="min-w-0">
              <div className="text-[10px] sm:text-[11px] font-black tracking-tight leading-tight">
                {lang === 'bn' ? '৩. কর্মীভিত্তিক রিপোর্ট' : '3. WORKER-WISE REPORT'}
              </div>
              <div className={`text-[9px] font-bold leading-tight mt-0.5 ${
                activeTab === 'REPORT' ? 'text-emerald-100' : 'text-slate-400'
              }`}>
                Field Progress Summary
              </div>
            </div>
          </div>
        </button>

        {/* 4. VIEW LIST */}
        <button
          id="tab-view-list"
          onClick={() => setActiveTab('VIEW_LIST')}
          className={`flex items-center justify-between p-2.5 rounded-xl border transition-all text-left cursor-pointer ${
            activeTab === 'VIEW_LIST'
              ? 'bg-slate-900 text-white border-slate-900 shadow-md ring-2 ring-slate-300'
              : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50 hover:border-slate-300'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            <div className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
              activeTab === 'VIEW_LIST' ? 'bg-amber-500 text-slate-950' : 'bg-slate-100 text-slate-700'
            }`}>
              <Users className="w-3.5 h-3.5" />
            </div>
            <div className="min-w-0">
              <div className="text-[10px] sm:text-[11px] font-black tracking-tight leading-tight">
                {lang === 'bn' ? '৪. উপভোক্তা তালিকা' : '4. VIEW LIST'}
              </div>
              <div className={`text-[9px] font-bold leading-tight mt-0.5 ${
                activeTab === 'VIEW_LIST' ? 'text-slate-300' : 'text-slate-400'
              }`}>
                All Consumers
              </div>
            </div>
          </div>
          <span
            className={`ml-1 px-2 py-0.5 rounded-md text-[10px] font-black shrink-0 ${
              activeTab === 'VIEW_LIST' ? 'bg-amber-500 text-slate-950' : 'bg-slate-100 text-slate-700'
            }`}
          >
            {tasks.length}
          </span>
        </button>
      </div>
      )}

      {/* Compact Option Cards for Agency (Performance Dashboard & Disconnection List) */}
      {isAgency && (
        <div
          className="grid grid-cols-2 gap-2"
          id="disconnection-agency-options"
        >
          {/* 1. PERFORMANCE DASHBOARD */}
          <button
            id="tab-agency-dashboard"
            onClick={() => {
              setActiveTab(activeTab === 'DASHBOARD' ? 'VIEW_LIST' : 'DASHBOARD');
            }}
            className={`flex items-center justify-between p-2.5 sm:p-3 rounded-xl sm:rounded-2xl border transition-all text-left cursor-pointer ${
              activeTab === 'DASHBOARD'
                ? 'bg-amber-600 text-white border-amber-600 shadow-md ring-2 ring-amber-200'
                : 'bg-white text-slate-800 border-slate-200 hover:bg-amber-50 hover:border-amber-300 shadow-xs'
            }`}
          >
            <div className="flex items-center gap-2 sm:gap-2.5 min-w-0">
              <div className={`w-8 h-8 rounded-lg sm:rounded-xl flex items-center justify-center shrink-0 ${
                activeTab === 'DASHBOARD'
                  ? 'bg-white/20 text-white'
                  : 'bg-amber-100 text-amber-700'
              }`}>
                <LayoutDashboard className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <div className="text-[11px] sm:text-xs font-black tracking-tight leading-tight">
                  {lang === 'bn' ? '১. পারফরম্যান্স ড্যাশবোর্ড' : '1. PERFORMANCE DASHBOARD'}
                </div>
                <div className={`text-[9px] sm:text-[10px] font-bold leading-tight mt-0.5 ${
                  activeTab === 'DASHBOARD' ? 'text-amber-100' : 'text-slate-500'
                }`}>
                  {counts.paid} Paid • {counts.disconnect} Discon
                </div>
              </div>
            </div>
            <span className={`text-[10px] font-extrabold px-2 py-0.5 rounded-full ${
              activeTab === 'DASHBOARD' ? 'bg-white/20 text-white' : 'bg-emerald-100 text-emerald-800'
            }`}>
              LIVE
            </span>
          </button>

          {/* 2. DISCONNECTION LIST */}
          <button
            id="tab-agency-view-list"
            onClick={() => setActiveTab('VIEW_LIST')}
            className={`flex items-center justify-between p-2.5 sm:p-3 rounded-xl sm:rounded-2xl border transition-all text-left cursor-pointer ${
              activeTab === 'VIEW_LIST'
                ? 'bg-slate-900 text-white border-slate-900 shadow-md ring-2 ring-slate-300'
                : 'bg-white text-slate-800 border-slate-200 hover:bg-slate-50 hover:border-slate-300 shadow-xs'
            }`}
          >
            <div className="flex items-center gap-2 sm:gap-2.5 min-w-0">
              <div className={`w-8 h-8 rounded-lg sm:rounded-xl flex items-center justify-center shrink-0 ${
                activeTab === 'VIEW_LIST' ? 'bg-amber-500 text-slate-950' : 'bg-slate-100 text-slate-700'
              }`}>
                <Users className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <div className="text-[11px] sm:text-xs font-black tracking-tight leading-tight">
                  {lang === 'bn' ? '২. ডিসকানেকশন তালিকা' : '2. DISCONNECTION LIST'}
                </div>
                <div className={`text-[9px] sm:text-[10px] font-bold leading-tight mt-0.5 ${
                  activeTab === 'VIEW_LIST' ? 'text-slate-300' : 'text-slate-500'
                }`}>
                  {lang === 'bn' ? 'উপভোক্তা তালিকা' : 'All Consumers'}
                </div>
              </div>
            </div>
            <span
              className={`px-2 py-0.5 rounded-md text-[10px] font-black shrink-0 ${
                activeTab === 'VIEW_LIST' ? 'bg-amber-500 text-slate-950' : 'bg-slate-100 text-slate-700'
              }`}
            >
              {userScopedTasks.length}
            </span>
          </button>
        </div>
      )}

      {/* ADMIN SMS-STYLE RE-ISSUE REQUEST NOTIFICATION BANNER */}
      {isAdmin && pendingReissueTasks.length > 0 && (
        <div className="bg-gradient-to-r from-purple-950 via-slate-900 to-purple-950 border-2 border-purple-400/70 rounded-2xl p-4 shadow-lg text-white space-y-3 animate-in fade-in slide-in-from-top-2 duration-200">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-xl bg-purple-500 text-white flex items-center justify-center shadow-sm shrink-0 animate-bounce">
                <MessageSquareWarning className="w-4 h-4" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-xs sm:text-sm font-black tracking-wide uppercase text-purple-200">
                    {lang === 'bn'
                      ? `নতুন Re-issue SMS রিকোয়েস্ট (${pendingReissueTasks.length})`
                      : `Incoming Worker Re-issue SMS (${pendingReissueTasks.length})`}
                  </span>
                  <span className="px-2 py-0.5 rounded-full bg-purple-500/30 border border-purple-400/40 text-[10px] font-black text-purple-200">
                    SMS ALERT
                  </span>
                </div>
                <p className="text-[11px] text-slate-300">
                  {lang === 'bn'
                    ? 'কর্মী পুনরায় স্ট্যাটাস আপডেট করার জন্য Re-issue অনুমোদন চাইছেন'
                    : 'Field worker requested Re-issue permission to update consumer status again'}
                </p>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {pendingReissueTasks.map((reqTask, idx) => {
              const lockInfo = getReissueLockState(reqTask);
              return (
                <div
                  key={`${reqTask.taskId || reqTask.consumerId || idx}-${idx}`}
                  className="bg-slate-900/90 border border-purple-500/40 rounded-xl p-3 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-xs font-black text-amber-400">
                        {lockInfo.requestedBy}
                      </span>
                      <span className="text-[10px] text-slate-400">• {lockInfo.requestedAt}</span>
                    </div>
                    <div className="text-xs font-bold text-white truncate">
                      {reqTask.consumerName} (#{reqTask.consumerId})
                    </div>
                    <div className="text-[11px] text-purple-200 italic">
                      {lang === 'bn'
                        ? `"স্যার, এই উপভোক্তার স্ট্যাটাস (${reqTask.taskStatus}) পুনরায় আপডেট করার জন্য Re-issue করুন।"`
                        : `"Please Re-issue Consumer #${reqTask.consumerId} (Current: ${reqTask.taskStatus}) so I can update status."`}
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleApproveReissue(reqTask)}
                      className="px-3 py-2 bg-emerald-600 hover:bg-emerald-500 text-white font-black rounded-xl text-xs shrink-0 cursor-pointer flex items-center gap-1.5 shadow-sm active:scale-95 transition-all"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>{lang === 'bn' ? 'Approve' : 'Approve'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRejectReissue(reqTask)}
                      className="px-3 py-2 bg-rose-600 hover:bg-rose-500 text-white font-black rounded-xl text-xs shrink-0 cursor-pointer flex items-center gap-1.5 shadow-sm active:scale-95 transition-all"
                    >
                      <XCircle className="w-3.5 h-3.5" />
                      <span>{lang === 'bn' ? 'Reject' : 'Reject'}</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Error Alert if any */}
      {error && (
        <div className="bg-rose-50 border border-rose-200 text-rose-800 rounded-2xl p-3 text-xs font-bold flex items-center justify-between shadow-xs">
          <div className="flex items-center gap-2">
            <Zap className="w-4 h-4 text-rose-600 shrink-0" />
            <span>{error}</span>
          </div>
          <button
            onClick={() => loadData(true)}
            className="px-3 py-1 bg-rose-200 hover:bg-rose-300 text-rose-900 rounded-lg text-xs cursor-pointer"
          >
            Retry
          </button>
        </div>
      )}

      {/* SECTION 1: PERFORMANCE DASHBOARD */}
          {activeTab === 'DASHBOARD' && (
            <div className="space-y-4 animate-in fade-in slide-in-from-top-4 duration-300">
              <div className="flex items-center justify-between bg-slate-900 border border-slate-800 rounded-2xl p-3.5 sm:p-4 shadow-sm">
                <div className="flex items-center gap-2.5 text-white">
                  <div className="w-8 h-8 rounded-lg bg-amber-500/20 text-amber-400 flex items-center justify-center">
                    <LayoutDashboard className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="text-xs sm:text-sm font-bold leading-tight">
                      {lang === 'bn' ? 'পারফরম্যান্স ড্যাশবোর্ড' : 'Performance Dashboard'}
                    </h3>
                    <p className="text-[10px] text-slate-400">
                      {lang === 'bn' ? 'লাইভ ডিসকানেকশন ও কর্মী পারফরম্যান্স মেট্রিক্স' : 'Live disconnection & worker performance metrics'}
                    </p>
                  </div>
                </div>
                <button
                  onClick={() => setActiveTab('VIEW_LIST')}
                  className="px-3.5 py-1.5 bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold rounded-xl text-xs flex items-center gap-1.5 transition-all shadow-xs cursor-pointer active:scale-95"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>{lang === 'bn' ? 'উপভোক্তা তালিকায় যান' : 'Go to Consumer List'}</span>
                </button>
              </div>

              {isAgency ? (
                <DisconnectionPerformanceDashboard
                  tasks={userScopedTasks}
                  lang={lang}
                  isAdmin={false}
                  currentUser={currentUser}
                  onRefresh={() => loadData(true)}
                  isRefreshing={isRefreshing}
                  onSelectFilter={(status) => {
                    setStatusFilter(status);
                    setActiveTab('VIEW_LIST');
                  }}
                  onBack={() => setActiveTab('VIEW_LIST')}
                />
              ) : (
                <DisconnectionDashboard
                  tasks={tasks}
                  stats={stats}
                  onRefresh={() => loadData(true)}
                  isRefreshing={isRefreshing}
                  onSelectStatusFilter={handleSelectStatusFilterFromDashboard}
                  onSelectWorkerFilter={handleSelectWorkerFilterFromDashboard}
                  onSelectPhaseFilter={ph => setPhaseFilter(ph)}
                  onSelectClassFilter={cls => setClassFilter(cls)}
                  onUpdateStatus={handleOpenUpdateModal}
                  onRequestReissue={handleRequestReissue}
                  onApproveReissue={isAdmin ? handleApproveReissue : undefined}
                  onDeleteTask={isAdmin ? handleDeleteTask : undefined}
                  isAdmin={isAdmin}
                  lang={lang}
                />
              )}
            </div>
          )}

          {/* SECTION 2: UPLOAD LIST */}
          {activeTab === 'UPLOAD' && isAdmin && (
            <DisconnectionUpload
              existingTasks={tasks}
              onUploadSuccess={handleUploadSuccess}
              onNavigateToViewList={() => setActiveTab('VIEW_LIST')}
              adminUser={{
                idNo: currentUser?.idNo,
                username: currentUser?.username,
                name: currentUser?.name
              }}
              lang={lang}
            />
          )}

          {/* SECTION 3: REPORT */}
          {activeTab === 'REPORT' && (isAdmin || isAgency) && (
            <div className="space-y-4 animate-in fade-in duration-150">
              <div className="flex items-center justify-between bg-slate-900 border border-slate-800 rounded-2xl p-3.5 sm:p-4 shadow-sm">
                <div className="flex items-center gap-2.5 text-white">
                  <div className="w-8 h-8 rounded-lg bg-blue-500/20 text-blue-400 flex items-center justify-center">
                    <FileSpreadsheet className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="text-xs sm:text-sm font-bold leading-tight">
                      {lang === 'bn' ? 'ডিসকানেকশন হিস্ট্রি ও আপডেট রিপোর্ট' : 'History & Agency Updates Report'}
                    </h3>
                    <p className="text-[10px] text-slate-400">
                      {lang === 'bn' ? 'লাইভ আপডেট ইতিহাস ও পেমেন্ট রসিদ' : 'Live field updates history & payment receipts'}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveTab('VIEW_LIST')}
                  className="px-3.5 py-1.5 bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold rounded-xl text-xs flex items-center gap-1.5 transition-all shadow-xs cursor-pointer active:scale-95"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>{lang === 'bn' ? 'উপভোক্তা তালিকায় যান' : 'Go to Consumer List'}</span>
                </button>
              </div>

              <DisconnectionReport
                tasks={isAgency ? userScopedTasks : tasks}
                onRefresh={() => loadData(true)}
                isRefreshing={isRefreshing}
                isAdmin={isAdmin}
                lang={lang}
              />
            </div>
          )}

          {/* SECTION 4: VIEW LIST */}
          {(activeTab === 'VIEW_LIST' || (!isAdmin && !isAgency)) && (
            <div className="space-y-4" id="disconnection-view-list-container">
              {/* INTERACTIVE COLLAPSIBLE PERFORMANCE DASHBOARD OPTION (ADMIN & AGENCY) */}
              {(isAdmin || isAgency) && (
              <div className="space-y-3">
                <div
                  onClick={() => setIsDashboardExpanded(!isDashboardExpanded)}
                  className="bg-linear-to-r from-amber-500/15 via-slate-900 to-slate-900 border border-amber-500/30 hover:border-amber-400/60 rounded-2xl p-4 text-white cursor-pointer transition-all duration-300 shadow-sm hover:shadow-md group select-none relative overflow-hidden"
                  role="button"
                  tabIndex={0}
                  aria-expanded={isDashboardExpanded}
                  onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') setIsDashboardExpanded(!isDashboardExpanded); }}
                >
                  {/* Subtle amber glow */}
                  <div className="absolute top-0 right-0 -mt-6 -mr-6 w-36 h-36 bg-amber-500/10 rounded-full blur-2xl pointer-events-none group-hover:bg-amber-500/20 transition-all"></div>

                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3.5 relative z-10">
                    <div className="flex items-center gap-3">
                      <div className={`w-11 h-11 rounded-xl flex items-center justify-center transition-all duration-300 shrink-0 ${
                        isDashboardExpanded
                          ? 'bg-amber-500 text-slate-950 scale-105 shadow-md'
                          : 'bg-amber-500/20 text-amber-400 border border-amber-500/30 group-hover:scale-105 group-hover:bg-amber-500 group-hover:text-slate-950'
                      }`}>
                        <LayoutDashboard className="w-5 h-5" />
                      </div>
                      <div>
                        <div className="flex items-center gap-2">
                          <h3 className="text-sm font-black tracking-wide text-white uppercase flex items-center gap-2">
                            <span>{lang === 'bn' ? '১. পারফরম্যান্স ড্যাশবোর্ড' : '1. PERFORMANCE DASHBOARD'}</span>
                          </h3>
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                            LIVE
                          </span>
                        </div>
                        <p className="text-xs text-slate-300 mt-0.5 line-clamp-1">
                          {isDashboardExpanded
                            ? (lang === 'bn' 
                                ? 'ক্লিক করে ড্যাশবোর্ড সংক্ষেপ বা বন্ধ করুন' 
                                : 'Click to collapse performance dashboard')
                            : (lang === 'bn' 
                                ? 'ক্লিক করুন — অ্যানিমেশনের সাহায্যে পারফরম্যান্স ড্যাশবোর্ড ওপেন হবে' 
                                : 'Click to open live performance dashboard with animation')}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-2.5 self-end sm:self-auto shrink-0">
                      {/* Micro stats counter */}
                      <div className="hidden sm:flex items-center gap-1.5 text-[11px] font-bold">
                        <span className="px-2.5 py-1.5 rounded-lg bg-slate-800 text-slate-300 border border-slate-700">
                          {lang === 'bn' ? 'মোট:' : 'Total:'} <strong className="text-white font-extrabold">{isAgency ? userScopedTasks.length : tasks.length}</strong>
                        </span>
                        <span className="px-2.5 py-1.5 rounded-lg bg-emerald-950/80 text-emerald-300 border border-emerald-800/80">
                          {lang === 'bn' ? 'সম্পন্ন:' : 'Done:'} <strong className="text-emerald-400 font-extrabold">{isAgency ? userScopedTasks.filter(t => t.taskStatus === 'COMPLETED' || t.taskStatus === 'DISCONNECT' || matchesDisconnectionStatusFilter(t, 'PAID')).length : (stats.completedTasks || tasks.filter(t => t.taskStatus === 'COMPLETED' || t.taskStatus === 'DISCONNECT').length)}</strong>
                        </span>
                        <span className="px-2.5 py-1.5 rounded-lg bg-amber-950/80 text-amber-300 border border-amber-800/80">
                          {lang === 'bn' ? 'পেন্ডিং:' : 'Pending:'} <strong className="text-amber-400 font-extrabold">{isAgency ? userScopedTasks.filter(t => matchesDisconnectionStatusFilter(t, 'PENDING')).length : (stats.pendingTasks || tasks.filter(t => t.taskStatus === 'PENDING' || t.taskStatus === 'IN PROGRESS').length)}</strong>
                        </span>
                      </div>

                      {/* CTA Toggle Button with Animated Rotating Chevron */}
                      <div className={`px-4 py-2 font-bold rounded-xl text-xs flex items-center gap-2 shadow-sm transition-all duration-300 ${
                        isDashboardExpanded
                          ? 'bg-amber-500 text-slate-950 ring-2 ring-amber-300 shadow-md font-black'
                          : 'bg-slate-800 group-hover:bg-slate-700 text-amber-400 border border-amber-500/40'
                      }`}>
                        <span>
                          {isDashboardExpanded
                            ? (lang === 'bn' ? 'ড্যাশবোর্ড বন্ধ করুন' : 'Close Dashboard')
                            : (lang === 'bn' ? 'ড্যাশবোর্ড খুলুন' : 'Open Dashboard')}
                        </span>
                        <ChevronDown className={`w-4 h-4 transition-transform duration-300 ease-out ${
                          isDashboardExpanded ? 'rotate-180 text-slate-950' : 'text-amber-400'
                        }`} />
                      </div>
                    </div>
                  </div>
                </div>

                {/* Animated Accordion Body for Disconnection Dashboard */}
                {isDashboardExpanded && (
                  <div className="overflow-hidden transition-all duration-500 ease-in-out animate-in fade-in slide-in-from-top-4 duration-300">
                    <div className="bg-slate-900/95 border border-amber-500/30 rounded-3xl p-4 sm:p-6 shadow-2xl relative">
                      <div className="flex items-center justify-between border-b border-slate-800 pb-3 mb-4">
                        <div className="flex items-center gap-2 text-slate-200">
                          <LayoutDashboard className="w-4 h-4 text-amber-400" />
                          <span className="text-xs font-bold uppercase tracking-wider">
                            {lang === 'bn' ? 'লাইভ ডিসকানেকশন কার্যক্ষমতা মেট্রিক্স' : 'Live Disconnection Performance Metrics'}
                          </span>
                        </div>
                        <button
                          onClick={() => setIsDashboardExpanded(false)}
                          className="px-2.5 py-1 bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white rounded-lg text-xs font-bold transition-all cursor-pointer flex items-center gap-1"
                        >
                          <span>{lang === 'bn' ? 'ড্যাশবোর্ড সংক্ষেপ করুন' : 'Collapse'}</span>
                          <ChevronDown className="w-3.5 h-3.5 rotate-180" />
                        </button>
                      </div>

                      {isAgency ? (
                        <DisconnectionPerformanceDashboard
                          tasks={userScopedTasks}
                          lang={lang}
                          isAdmin={false}
                          currentUser={currentUser}
                          onRefresh={() => loadData(true)}
                          isRefreshing={isRefreshing}
                          onSelectFilter={(status) => {
                            setStatusFilter(status);
                            setIsDashboardExpanded(false);
                          }}
                          onBack={() => setIsDashboardExpanded(false)}
                        />
                      ) : (
                        <DisconnectionDashboard
                          tasks={tasks}
                          stats={stats}
                          onRefresh={() => loadData(true)}
                          isRefreshing={isRefreshing}
                          onSelectStatusFilter={status => {
                            setStatusFilter(status);
                            setIsDashboardExpanded(false);
                          }}
                          onSelectWorkerFilter={worker => {
                            setAgencyFilter(worker);
                            setIsDashboardExpanded(false);
                          }}
                          onSelectPhaseFilter={ph => setPhaseFilter(ph)}
                          onSelectClassFilter={cls => setClassFilter(cls)}
                          onUpdateStatus={handleOpenUpdateModal}
                          onRequestReissue={handleRequestReissue}
                          onApproveReissue={isAdmin ? handleApproveReissue : undefined}
                          onDeleteTask={isAdmin ? handleDeleteTask : undefined}
                          isAdmin={isAdmin}
                          lang={lang}
                        />
                      )}
                    </div>
                  </div>
                )}
              </div>
              )}

              {/* Search & Three-Dot Menu Bar */}
              <div className="bg-white border border-slate-200 rounded-2xl p-3 sm:p-3.5 shadow-xs w-full max-w-full box-border">
                <div className="flex items-center gap-2 w-full">
                  <div className="relative flex-1 min-w-0">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={e => setSearchQuery(e.target.value)}
                      placeholder={
                        lang === 'bn'
                          ? 'ক্রমিক নং (SL 001...), উপভোক্তার নাম, ঠিকানা বা ফোন দিয়ে খুঁজুন...'
                          : 'Search by Serial No (SL 001...), Consumer Name, Address or Phone...'
                      }
                      className="w-full pl-10 pr-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-900"
                    />
                  </div>

                  {/* Standalone Live OSD & Bill Check Quick Button */}
                  <button
                    type="button"
                    id="disc-quick-live-osd-btn"
                    onClick={() => {
                      setLiveCheckModalId(searchQuery.trim());
                      setIsStandaloneLiveCheckOpen(true);
                    }}
                    className="px-3 py-2.5 bg-linear-to-r from-amber-500 to-amber-600 hover:from-amber-400 hover:to-amber-500 text-slate-950 font-black text-xs rounded-xl flex items-center gap-1.5 shadow-xs cursor-pointer active:scale-95 transition-all shrink-0 border border-amber-300"
                    title="লাইভ OSD ও বকেয়া চেক (WBSEDCL Live Outstanding & Bill Check)"
                  >
                    <Zap className="w-4 h-4 fill-slate-950 text-slate-950" />
                    <span className="hidden sm:inline">{lang === 'bn' ? 'লাইভ OSD' : 'Live OSD'}</span>
                    <span className="sm:hidden">OSD</span>
                  </button>

                  {/* Three-Dot Menu Button containing Status Pills, Agency, Sort, Phase & Class */}
                  <div className="relative shrink-0">
                    <button
                      type="button"
                      id="disconnection-three-dot-filter-btn"
                      onClick={() => setShowThreeDotMenu(prev => !prev)}
                      className={`p-2.5 rounded-xl border transition-all cursor-pointer flex items-center justify-center relative ${
                        showThreeDotMenu ||
                        statusFilter !== 'ALL' ||
                        agencyFilter !== 'ALL' ||
                        sortBy !== 'DUE_DESC' ||
                        phaseFilter !== 'ALL' ||
                        classFilter !== 'ALL'
                          ? 'bg-slate-900 text-white border-slate-900 shadow-xs'
                          : 'bg-slate-50 hover:bg-slate-100 text-slate-700 border-slate-200'
                      }`}
                      title="Filters & Sort Options"
                    >
                      <MoreVertical className="w-4 h-4" />
                      {(statusFilter !== 'ALL' ||
                        agencyFilter !== 'ALL' ||
                        sortBy !== 'DUE_DESC' ||
                        phaseFilter !== 'ALL' ||
                        classFilter !== 'ALL') && (
                        <span className="w-2 h-2 rounded-full bg-amber-400 absolute -top-0.5 -right-0.5" />
                      )}
                    </button>

                    {showThreeDotMenu && (
                      <>
                        <div
                          className="fixed inset-0 z-40 bg-slate-900/20"
                          onClick={() => setShowThreeDotMenu(false)}
                        />
                        <div className="fixed right-3 sm:right-6 top-28 sm:top-32 w-[min(92vw,340px)] max-h-[78vh] overflow-y-auto bg-white border border-slate-200 rounded-2xl shadow-2xl p-4 z-50 space-y-3.5 animate-in fade-in zoom-in-95 duration-150">
                          <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                            <span className="text-xs font-black text-slate-900 uppercase tracking-wider">
                              {lang === 'bn' ? 'ফিল্টার ও সর্ট অপশন' : 'Filter & Sort Options'}
                            </span>
                            {(statusFilter !== 'ALL' ||
                              agencyFilter !== 'ALL' ||
                              sortBy !== 'DUE_DESC' ||
                              phaseFilter !== 'ALL' ||
                              classFilter !== 'ALL') && (
                              <button
                                type="button"
                                onClick={() => {
                                  setStatusFilter('ALL');
                                  setAgencyFilter('ALL');
                                  setSortBy('DUE_DESC');
                                  setPhaseFilter('ALL');
                                  setClassFilter('ALL');
                                  setShowThreeDotMenu(false);
                                }}
                                className="text-[11px] font-bold text-rose-600 hover:underline cursor-pointer"
                              >
                                Reset All
                              </button>
                            )}
                          </div>

                          {/* 1. STATUS FILTER PILLS */}
                          <div>
                            <span className="text-[10px] font-black text-slate-400 uppercase tracking-wider block mb-2">
                              {lang === 'bn' ? 'স্ট্যাটাস ফিল্টার (Status)' : 'Status Filter'}
                            </span>
                            <div className="grid grid-cols-2 gap-1.5 text-xs font-bold">
                              <button
                                type="button"
                                onClick={() => {
                                  setStatusFilter('ALL');
                                  setShowThreeDotMenu(false);
                                }}
                                className={`px-3 py-2 rounded-xl cursor-pointer transition-all text-left flex items-center justify-between ${
                                  statusFilter === 'ALL'
                                    ? 'bg-slate-900 text-white shadow-2xs font-black'
                                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                                }`}
                              >
                                <span>All</span>
                                <span>({counts.total})</span>
                              </button>

                              <button
                                type="button"
                                onClick={() => {
                                  setStatusFilter('URGENT');
                                  setShowThreeDotMenu(false);
                                }}
                                className={`px-3 py-2 rounded-xl cursor-pointer transition-all text-left flex items-center justify-between ${
                                  statusFilter === 'URGENT'
                                    ? 'bg-red-600 text-white shadow-2xs font-black'
                                    : 'bg-red-50 text-red-700 border border-red-200 hover:bg-red-100'
                                }`}
                              >
                                <span className="flex items-center gap-1">
                                  <Flame className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                                  <span>Urgent</span>
                                </span>
                                <span>({counts.urgent})</span>
                              </button>

                              <button
                                type="button"
                                onClick={() => {
                                  setStatusFilter('DISCONNECT');
                                  setShowThreeDotMenu(false);
                                }}
                                className={`px-3 py-2 rounded-xl cursor-pointer transition-all text-left flex items-center justify-between ${
                                  statusFilter === 'DISCONNECT'
                                    ? 'bg-rose-600 text-white shadow-2xs font-black'
                                    : 'bg-rose-50 text-rose-800 border border-rose-200 hover:bg-rose-100'
                                }`}
                              >
                                <span>Disconnect</span>
                                <span>({counts.disconnect})</span>
                              </button>

                              <button
                                type="button"
                                onClick={() => {
                                  setStatusFilter('PAID');
                                  setShowThreeDotMenu(false);
                                }}
                                className={`px-3 py-2 rounded-xl cursor-pointer transition-all text-left flex items-center justify-between ${
                                  statusFilter === 'PAID'
                                    ? 'bg-teal-600 text-white shadow-2xs font-black'
                                    : 'bg-teal-50 text-teal-800 border border-teal-200 hover:bg-teal-100'
                                }`}
                              >
                                <span>Paid</span>
                                <span>({counts.paid})</span>
                              </button>

                              <button
                                type="button"
                                onClick={() => {
                                  setStatusFilter('PENDING');
                                  setShowThreeDotMenu(false);
                                }}
                                className={`px-3 py-2 rounded-xl cursor-pointer transition-all text-left flex items-center justify-between ${
                                  statusFilter === 'PENDING'
                                    ? 'bg-amber-500 text-slate-950 shadow-2xs font-black'
                                    : 'bg-amber-50 text-amber-900 border border-amber-200 hover:bg-amber-100'
                                }`}
                              >
                                <span>Pending</span>
                                <span>({counts.pending})</span>
                              </button>

                              <button
                                type="button"
                                onClick={() => {
                                  setStatusFilter('DISPUTE');
                                  setShowThreeDotMenu(false);
                                }}
                                className={`px-3 py-2 rounded-xl cursor-pointer transition-all text-left flex items-center justify-between ${
                                  statusFilter === 'DISPUTE'
                                    ? 'bg-orange-500 text-white shadow-2xs font-black'
                                    : 'bg-orange-50 text-orange-900 border border-orange-200 hover:bg-orange-100'
                                }`}
                              >
                                <span>Dispute</span>
                                <span>({counts.dispute})</span>
                              </button>

                              <button
                                type="button"
                                onClick={() => {
                                  setStatusFilter('OFFICE TEAM');
                                  setShowThreeDotMenu(false);
                                }}
                                className={`px-3 py-2 rounded-xl cursor-pointer transition-all text-left flex items-center justify-between ${
                                  statusFilter === 'OFFICE TEAM'
                                    ? 'bg-indigo-600 text-white shadow-2xs font-black'
                                    : 'bg-indigo-50 text-indigo-900 border border-indigo-200 hover:bg-indigo-100'
                                }`}
                              >
                                <span>Office Team</span>
                                <span>({counts.officeTeam})</span>
                              </button>

                              <button
                                type="button"
                                onClick={() => {
                                  setStatusFilter('NOT FOUND');
                                  setShowThreeDotMenu(false);
                                }}
                                className={`px-3 py-2 rounded-xl cursor-pointer transition-all text-left flex items-center justify-between ${
                                  statusFilter === 'NOT FOUND'
                                    ? 'bg-slate-700 text-white shadow-2xs font-black'
                                    : 'bg-slate-100 text-slate-700 border border-slate-300 hover:bg-slate-200'
                                }`}
                              >
                                <span>Not Found</span>
                                <span>({counts.notFound})</span>
                              </button>

                              <button
                                type="button"
                                onClick={() => {
                                  setStatusFilter('REISSUE');
                                  setShowThreeDotMenu(false);
                                }}
                                className={`col-span-2 px-3 py-2 rounded-xl cursor-pointer transition-all text-left flex items-center justify-between ${
                                  statusFilter === 'REISSUE'
                                    ? 'bg-purple-600 text-white shadow-2xs font-black'
                                    : 'bg-purple-50 text-purple-900 border border-purple-200 hover:bg-purple-100'
                                }`}
                              >
                                <span>Reissue</span>
                                <span>({counts.reissue})</span>
                              </button>
                            </div>
                          </div>

                          {/* 2. AGENCY / WORKER DROPDOWN */}
                          <div>
                            <span className="text-[10px] font-black text-slate-400 uppercase tracking-wider block mb-1.5">
                              {lang === 'bn' ? 'এজেন্সি / কর্মী (Agency)' : 'All Agency / Worker'}
                            </span>
                            <select
                              value={agencyFilter}
                              onChange={e => {
                                setAgencyFilter(e.target.value);
                                setShowThreeDotMenu(false);
                              }}
                              className="w-full py-2 px-3 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 focus:outline-none focus:ring-2 focus:ring-slate-900"
                            >
                              <option value="ALL">{lang === 'bn' ? 'সকল এজেন্সি / কর্মী' : 'All Agencies / Workers'}</option>
                              {uniqueAgencies.map((ag, idx) => (
                                <option key={idx} value={ag}>
                                  {ag}
                                </option>
                              ))}
                            </select>
                          </div>

                          {/* 3. SORT BY DROPDOWN (Always defaults to High to Low) */}
                          <div>
                            <span className="text-[10px] font-black text-slate-400 uppercase tracking-wider block mb-1.5">
                              {lang === 'bn' ? 'সর্ট অপশন (Sort By: High to Low)' : 'Sort By (High to Low)'}
                            </span>
                            <select
                              value={sortBy}
                              onChange={e => {
                                setSortBy(e.target.value as any);
                                setShowThreeDotMenu(false);
                              }}
                              className="w-full py-2 px-3 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 focus:outline-none focus:ring-2 focus:ring-slate-900"
                            >
                              <option value="DUE_DESC">{lang === 'bn' ? 'বকেয়া: বেশি থেকে কম (High to Low)' : 'Dues: High to Low'}</option>
                              <option value="DUE_ASC">{lang === 'bn' ? 'বকেয়া: কম থেকে বেশি (Low to High)' : 'Dues: Low to High'}</option>
                              <option value="SERIAL_ASC">{lang === 'bn' ? 'ক্রমিক নং (SL 001...)' : 'Serial No (SL 001...)'}</option>
                              <option value="URGENT_FIRST">{lang === 'bn' ? 'জরুরি অগ্রাধিকার' : 'Urgent First'}</option>
                              <option value="NAME_ASC">{lang === 'bn' ? 'নাম: A থেকে Z' : 'Name: A to Z'}</option>
                              <option value="NEWEST">{lang === 'bn' ? 'সর্বশেষ আপডেট' : 'Newest'}</option>
                            </select>
                          </div>

                          {/* 4. PHASE OPTION */}
                          <div>
                            <span className="text-[10px] font-black text-slate-400 uppercase tracking-wider block mb-1.5">
                              {lang === 'bn' ? 'ফেজ ফিল্টার (Phase)' : 'Phase Filter'}
                            </span>
                            <div className="grid grid-cols-3 gap-1.5">
                              <button
                                type="button"
                                onClick={() => {
                                  setPhaseFilter('ALL');
                                  setShowThreeDotMenu(false);
                                }}
                                className={`py-1.5 px-2 rounded-lg text-[11px] font-bold cursor-pointer ${
                                  phaseFilter === 'ALL'
                                    ? 'bg-slate-900 text-white'
                                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                                }`}
                              >
                                All
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setPhaseFilter('1PH');
                                  setShowThreeDotMenu(false);
                                }}
                                className={`py-1.5 px-2 rounded-lg text-[11px] font-bold cursor-pointer ${
                                  phaseFilter === '1PH'
                                    ? 'bg-sky-600 text-white'
                                    : 'bg-sky-50 text-sky-800 hover:bg-sky-100'
                                }`}
                              >
                                1 PH ({counts.phase1})
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setPhaseFilter('3PH');
                                  setShowThreeDotMenu(false);
                                }}
                                className={`py-1.5 px-2 rounded-lg text-[11px] font-bold cursor-pointer ${
                                  phaseFilter === '3PH'
                                    ? 'bg-purple-600 text-white'
                                    : 'bg-purple-50 text-purple-800 hover:bg-purple-100'
                                }`}
                              >
                                3 PH ({counts.phase3})
                              </button>
                            </div>
                          </div>

                          {/* 5. CLASS OPTION */}
                          <div>
                            <span className="text-[10px] font-black text-slate-400 uppercase tracking-wider block mb-1.5">
                              {lang === 'bn' ? 'ক্লাস ফিল্টার (Class)' : 'Class Filter'}
                            </span>
                            <div className="flex items-center justify-between gap-1 p-1 rounded-xl bg-slate-100 border border-slate-200">
                              <button
                                type="button"
                                onClick={() => {
                                  setClassFilter('ALL');
                                  setShowThreeDotMenu(false);
                                }}
                                className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold cursor-pointer transition-all shrink-0 ${
                                  classFilter === 'ALL'
                                    ? 'bg-slate-900 text-white shadow-2xs'
                                    : 'text-slate-700 hover:bg-slate-200'
                                }`}
                              >
                                All Class
                              </button>
                              <div className="flex items-center gap-1">
                                {(['DOMESTIC', 'COMMERCIAL', 'INDUSTRIAL', 'STW'] as ConnectionClassFilterType[]).map(cls => (
                                  <button
                                    key={cls}
                                    type="button"
                                    title={
                                      cls === 'DOMESTIC'
                                        ? 'D - Domestic'
                                        : cls === 'COMMERCIAL'
                                        ? 'C - Commercial'
                                        : cls === 'INDUSTRIAL'
                                        ? 'I - Industrial'
                                        : 'S - Agriculture'
                                    }
                                    onClick={() => {
                                      setClassFilter(cls);
                                      setShowThreeDotMenu(false);
                                    }}
                                    className={`w-7 h-7 rounded-lg text-[11px] font-black flex items-center justify-center cursor-pointer transition-all ${
                                      classFilter === cls
                                        ? 'bg-slate-900 text-white shadow-2xs'
                                        : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-200'
                                    }`}
                                  >
                                    {cls === 'DOMESTIC'
                                      ? 'D'
                                      : cls === 'COMMERCIAL'
                                      ? 'C'
                                      : cls === 'INDUSTRIAL'
                                      ? 'I'
                                      : 'S'}
                                  </button>
                                ))}
                              </div>
                            </div>
                          </div>
                        </div>
                      </>
                    )}
                  </div>
                </div>
              </div>

              {/* Consumer Card Grid */}
              {filteredTasks.length === 0 ? (
                <div className="bg-white border border-slate-200 rounded-3xl p-12 text-center shadow-xs">
                  <div className="w-12 h-12 rounded-2xl bg-slate-100 text-slate-400 flex items-center justify-center mx-auto mb-3">
                    <Users className="w-6 h-6" />
                  </div>
                  <h3 className="text-base font-bold text-slate-800">
                    {lang === 'bn' ? 'কোনো উপভোক্তা পাওয়া যায়নি' : 'No consumers match your search / filter'}
                  </h3>
                  <p className="text-xs text-slate-400 mt-1">
                    {lang === 'bn'
                      ? 'ফিল্টার রিসেট করুন অথবা অ্যাডমিনকে নতুন তালিকা আপলোড করতে বলুন।'
                      : 'Try resetting filters, or upload a new disconnection list from the Upload tab.'}
                  </p>
                  {(searchQuery || statusFilter !== 'ALL' || phaseFilter !== 'ALL' || classFilter !== 'ALL' || agencyFilter !== 'ALL') && (
                    <button
                      onClick={() => {
                        setSearchQuery('');
                        setStatusFilter('ALL');
                        setPhaseFilter('ALL');
                        setClassFilter('ALL');
                        setAgencyFilter('ALL');
                      }}
                      className="mt-4 px-4 py-2 bg-slate-900 text-white rounded-xl text-xs font-bold hover:bg-slate-800 cursor-pointer"
                    >
                      Clear All Filters
                    </button>
                  )}
                </div>
              ) : (
                <div className="space-y-4">
                  {/* Top Pagination Bar (20 Consumers Per Page) */}
                  <div className="bg-white border border-slate-200 rounded-2xl px-3.5 py-2.5 shadow-2xs flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs font-bold text-slate-600">
                      {lang === 'bn' ? (
                        <span>
                          পৃষ্ঠা <strong className="text-slate-900">{safeCurrentPage}</strong> / {totalPages} • মোট <strong className="text-slate-900">{filteredTasks.length}</strong> উপভোক্তার মধ্যে <strong className="text-slate-900">{(safeCurrentPage - 1) * ITEMS_PER_PAGE + 1}–{Math.min(safeCurrentPage * ITEMS_PER_PAGE, filteredTasks.length)}</strong> দেখানো হচ্ছে
                        </span>
                      ) : (
                        <span>
                          Page <strong className="text-slate-900">{safeCurrentPage}</strong> of {totalPages} • Showing <strong className="text-slate-900">{(safeCurrentPage - 1) * ITEMS_PER_PAGE + 1}–{Math.min(safeCurrentPage * ITEMS_PER_PAGE, filteredTasks.length)}</strong> of <strong className="text-slate-900">{filteredTasks.length}</strong> (20/page)
                        </span>
                      )}
                    </div>

                    {totalPages > 1 && (
                      <div className="flex items-center gap-1 flex-wrap">
                        <button
                          type="button"
                          onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
                          disabled={safeCurrentPage <= 1}
                          className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 text-xs font-bold disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
                        >
                          Prev
                        </button>
                        {visiblePageNumbers.map(pageNum => (
                          <button
                            key={pageNum}
                            type="button"
                            onClick={() => setCurrentPage(pageNum)}
                            className={`min-w-[32px] h-8 px-2 rounded-lg text-xs font-black transition-all cursor-pointer ${
                              pageNum === safeCurrentPage
                                ? 'bg-slate-900 text-amber-400 shadow-xs'
                                : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-100'
                            }`}
                          >
                            {pageNum}
                          </button>
                        ))}
                        <button
                          type="button"
                          onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))}
                          disabled={safeCurrentPage >= totalPages}
                          className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 text-xs font-bold disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
                        >
                          Next
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Paginated Consumer Card Grid (20 per page) */}
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                    {paginatedTasks.map((task, idx) => (
                      <DisconnectionConsumerCard
                        key={`${task.taskId || task.consumerId || idx}-${idx}`}
                        task={task}
                        onUpdateStatus={handleOpenUpdateModal}
                        onRequestReissue={handleRequestReissue}
                        onApproveReissue={isAdmin ? handleApproveReissue : undefined}
                        onRejectReissue={isAdmin ? handleRejectReissue : undefined}
                        isAdmin={isAdmin}
                        onDeleteTask={isAdmin ? handleDeleteTask : undefined}
                        lang={lang}
                      />
                    ))}
                  </div>

                  {/* Bottom Pagination Bar (Page 1, Page 2, Page 3...) */}
                  {totalPages > 1 && (
                    <div className="bg-white border border-slate-200 rounded-2xl p-3 shadow-2xs flex flex-col sm:flex-row items-center justify-between gap-3">
                      <div className="text-xs font-bold text-slate-500">
                        {lang === 'bn'
                          ? `পৃষ্ঠা ${safeCurrentPage} / ${totalPages} (প্রতি পৃষ্ঠায় ২০ টি)`
                          : `Page ${safeCurrentPage} of ${totalPages} (20 consumers per page)`}
                      </div>
                      <div className="flex items-center gap-1.5 flex-wrap justify-center">
                        <button
                          type="button"
                          onClick={() => {
                            setCurrentPage(1);
                            window.scrollTo({ top: 0, behavior: 'smooth' });
                          }}
                          disabled={safeCurrentPage <= 1}
                          className="px-2.5 py-1.5 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 text-xs font-bold disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
                        >
                          First
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setCurrentPage(p => Math.max(1, p - 1));
                            window.scrollTo({ top: 0, behavior: 'smooth' });
                          }}
                          disabled={safeCurrentPage <= 1}
                          className="px-3 py-1.5 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 text-xs font-bold disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
                        >
                          Prev
                        </button>
                        {visiblePageNumbers.map(pageNum => (
                          <button
                            key={`bottom-page-${pageNum}`}
                            type="button"
                            onClick={() => {
                              setCurrentPage(pageNum);
                              window.scrollTo({ top: 0, behavior: 'smooth' });
                            }}
                            className={`min-w-[36px] h-9 px-2.5 rounded-xl text-xs font-black transition-all cursor-pointer ${
                              pageNum === safeCurrentPage
                                ? 'bg-slate-900 text-amber-400 shadow-sm ring-2 ring-amber-400/40'
                                : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-100'
                            }`}
                          >
                            {pageNum}
                          </button>
                        ))}
                        <button
                          type="button"
                          onClick={() => {
                            setCurrentPage(p => Math.min(totalPages, p + 1));
                            window.scrollTo({ top: 0, behavior: 'smooth' });
                          }}
                          disabled={safeCurrentPage >= totalPages}
                          className="px-3 py-1.5 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 text-xs font-bold disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
                        >
                          Next
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setCurrentPage(totalPages);
                            window.scrollTo({ top: 0, behavior: 'smooth' });
                          }}
                          disabled={safeCurrentPage >= totalPages}
                          className="px-2.5 py-1.5 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 text-xs font-bold disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
                        >
                          Last
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

      {/* UPDATE STATUS MODAL */}
      {selectedTaskForUpdate && (
        <DisconnectionUpdateModal
          task={selectedTaskForUpdate}
          isOpen={isUpdateModalOpen}
          onClose={() => {
            setIsUpdateModalOpen(false);
            setSelectedTaskForUpdate(null);
          }}
          onUpdateSuccess={handleTaskUpdated}
          currentUser={{
            idNo: currentUser?.idNo,
            username: currentUser?.username,
            name: currentUser?.name,
            role: isAdmin ? 'admin' : isAgency ? 'agency' : currentUser?.role,
            agencyName: (currentUser as any)?.agencyName,
            designation: currentUser?.designation
          }}
          availableWorkers={availableWorkers}
          lang={lang}
        />
      )}

      {/* DAILY DISCONNECTION REPORT SHEET MODAL (WITH DATE RANGE & PDF DOWNLOAD) */}
      <DisconnectionDailyReportModal
        isOpen={isDailyReportModalOpen}
        onClose={() => setIsDailyReportModalOpen(false)}
        tasks={userScopedTasks}
        agencyTitle={dailyReportAgencyTitle}
        activeClassFilter={classFilter}
        onClassFilterChange={setClassFilter}
        activeStatusFilter={statusFilter}
        fromDate={dailyReportFromDate || undefined}
        toDate={dailyReportToDate || undefined}
        onFromDateChange={setDailyReportFromDate}
        onToDateChange={setDailyReportToDate}
      />

      {/* AGENCY LAST UPDATES SUMMARY MODAL (VISIBLE TO ADMIN, AGENCY & WORKER) */}
      <AgencyLastUpdatesModal
        isOpen={isAgencyLastUpdatesOpen}
        onClose={() => setIsAgencyLastUpdatesOpen(false)}
        tasks={Array.isArray(allExternalTasks) ? allExternalTasks : (allUnscopedTasks.length > 0 ? allUnscopedTasks : tasks)}
        availableUsers={availableWorkers}
        currentUser={currentUser}
        onRefresh={() => loadData(true, true)}
        onOpenModal={() => {
          if (hasExternalTasksRef.current) {
            try {
              window.dispatchEvent(new CustomEvent('power-disconnection-incremental-sync', { detail: { refreshSheet: true } }));
            } catch {}
          } else {
            loadData(false, true);
          }
        }}
        isRefreshing={isRefreshing}
        lang={lang}
      />

      {/* STANDALONE WBSEDCL LIVE OSD & BILL CHECK MODAL */}
      {isStandaloneLiveCheckOpen && (
        <LiveOutstandingModal
          isOpen={isStandaloneLiveCheckOpen}
          initialId={liveCheckModalId}
          onClose={() => {
            setIsStandaloneLiveCheckOpen(false);
            setLiveCheckModalId('');
          }}
          lang={lang === 'bn' ? 'bn' : 'en'}
        />
      )}
    </div>
  );
};

export default DisconnectionTaskManagement;
