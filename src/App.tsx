import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bookmark,
  BookOpen,
  Check,
  Copy,
  Download,
  FileSearch,
  FolderOpen,
  Globe,
  LogOut,
  Menu,
  MessageSquarePlus,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  Pencil,
  Plus,
  RotateCcw,
  Scale,
  Search,
  Send,
  Settings,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import { apiDownloadFile, apiFetch, setInMemoryToken } from './lib/api';
import { AuthScreen } from './components/AuthScreen';
import { MarkdownRenderer } from './components/MarkdownRenderer';
import { SourceViewer } from './components/SourceViewer';
import { KnowledgeBaseView } from './components/KnowledgeBaseView';
import { WebSourcesView } from './components/WebSourcesView';
import { SavedAnswersView, ToolsAndReportsView } from './components/ToolsAndReportsView';
import { SettingsView } from './components/SettingsView';
import type {
  CaseRecord,
  ChatMessage,
  CitationRef,
  CollectionRecord,
  ConversationRecord,
  DocumentRecord,
  IngestionJob,
  LanguagePreference,
  ReportRecord,
  ResearchTemplate,
  RuntimeConfig,
  SavedAnswer,
  UserProfile,
  UserSettings,
  WebsiteSource,
} from '../shared/types';

type NavView = 'chat' | 'knowledge' | 'saved' | 'websites' | 'tools' | 'settings';

const DEFAULT_SETTINGS: UserSettings = {
  selectedModel: 'gemini-helium',
  retrievalMode: 'hybrid',
  defaultJurisdiction: 'India',
  responseLanguage: 'auto',
  lastModelCheckAt: null,
  lastModelStatus: null,
};

export default function App() {
  const [config, setConfig] = useState<RuntimeConfig | null>(null);
  const [user, setUser] = useState<UserProfile | null>(null);
  const [settings, setSettings] = useState<UserSettings>(DEFAULT_SETTINGS);
  const [booting, setBooting] = useState(true);

  // Navigation & layout
  const [view, setView] = useState<NavView>('chat');
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [viewerOpen, setViewerOpen] = useState(true);

  // Cases & workspace data
  const [cases, setCases] = useState<CaseRecord[]>([]);
  const [activeCaseId, setActiveCaseId] = useState<string>('');
  const [showNewCase, setShowNewCase] = useState(false);
  const [newCaseTitle, setNewCaseTitle] = useState('');
  const [newCaseJurisdiction, setNewCaseJurisdiction] = useState('India');

  const [documents, setDocuments] = useState<DocumentRecord[]>([]);
  const [collections, setCollections] = useState<CollectionRecord[]>([]);
  const [jobs, setJobs] = useState<IngestionJob[]>([]);
  const [websites, setWebsites] = useState<WebsiteSource[]>([]);
  const [savedAnswers, setSavedAnswers] = useState<SavedAnswer[]>([]);
  const [templates, setTemplates] = useState<ResearchTemplate[]>([]);
  const [reports, setReports] = useState<ReportRecord[]>([]);

  // Chat state
  const [conversations, setConversations] = useState<ConversationRecord[]>([]);
  const [historySearch, setHistorySearch] = useState('');
  const [activeConvId, setActiveConvId] = useState<string>('');
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [selectedDocIds, setSelectedDocIds] = useState<string[]>([]);
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [composer, setComposer] = useState('');
  const [researchMode, setResearchMode] = useState('general');
  const [chatLanguage, setChatLanguage] = useState<LanguagePreference>('auto');
  const [sending, setSending] = useState(false);
  const [editingMsgId, setEditingMsgId] = useState<string | null>(null);
  const [editingMsgText, setEditingMsgText] = useState('');
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);
  const [savedNoticeId, setSavedNoticeId] = useState<string | null>(null);
  const [toast, setToast] = useState('');

  // Right-hand source viewer state
  const [viewerDocId, setViewerDocId] = useState<string | null>(null);
  const [activeCitation, setActiveCitation] = useState<CitationRef | null>(null);

  const chatEndRef = useRef<HTMLDivElement | null>(null);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? '' : cur)), 3200);
  };

  // Boot: load runtime config and existing session cookie if present
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const cfg = await apiFetch<RuntimeConfig>('/api/config');
        if (!cancelled) setConfig(cfg);
        try {
          const me = await apiFetch<{ user: UserProfile; settings: UserSettings }>('/api/auth/me');
          if (!cancelled) {
            setUser(me.user);
            setSettings(me.settings);
            setChatLanguage(me.settings.responseLanguage);
          }
        } catch {
          // Not signed in yet
        }
      } finally {
        if (!cancelled) setBooting(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const loadCases = useCallback(async () => {
    const res = await apiFetch<{ cases: CaseRecord[] }>('/api/cases');
    setCases(res.cases);
    if (res.cases.length === 0) {
      const sample = await apiFetch<{ caseRecord: CaseRecord }>('/api/cases/sample', { method: 'POST' });
      setCases([sample.caseRecord]);
      setActiveCaseId(sample.caseRecord.id);
    } else if (!activeCaseId || !res.cases.some((c) => c.id === activeCaseId)) {
      setActiveCaseId(res.cases[0].id);
    }
  }, [activeCaseId]);

  const loadCaseData = useCallback(async (caseId: string, searchQuery = '') => {
    if (!caseId) return;
    const [docsRes, webRes, convRes, savedRes, tplRes, repRes] = await Promise.all([
      apiFetch<{ documents: DocumentRecord[]; collections: CollectionRecord[]; jobs: IngestionJob[] }>(
        `/api/cases/${encodeURIComponent(caseId)}/documents`
      ),
      apiFetch<{ websites: WebsiteSource[] }>(`/api/cases/${encodeURIComponent(caseId)}/websites`),
      apiFetch<{ conversations: ConversationRecord[] }>(
        `/api/cases/${encodeURIComponent(caseId)}/conversations${searchQuery ? `?q=${encodeURIComponent(searchQuery)}` : ''}`
      ),
      apiFetch<{ savedAnswers: SavedAnswer[] }>(`/api/cases/${encodeURIComponent(caseId)}/saved-answers`),
      apiFetch<{ templates: ResearchTemplate[] }>('/api/templates'),
      apiFetch<{ reports: ReportRecord[] }>(`/api/cases/${encodeURIComponent(caseId)}/reports`),
    ]);
    setDocuments(docsRes.documents);
    setCollections(docsRes.collections);
    setJobs(docsRes.jobs);
    setWebsites(webRes.websites);
    setConversations(convRes.conversations);
    setSavedAnswers(savedRes.savedAnswers);
    setTemplates(tplRes.templates);
    setReports(repRes.reports);

    setSelectedDocIds((prev) => {
      const validIds = new Set(docsRes.documents.map((d) => d.id));
      const kept = prev.filter((id) => validIds.has(id));
      return kept.length > 0 ? kept : docsRes.documents.map((d) => d.id);
    });

    if (!activeConvId && convRes.conversations.length > 0) {
      setActiveConvId(convRes.conversations[0].id);
    }
  }, [activeConvId]);

  useEffect(() => {
    if (!user) return;
    void loadCases();
  }, [user, loadCases]);

  useEffect(() => {
    if (!user || !activeCaseId) return;
    void loadCaseData(activeCaseId, historySearch);
  }, [user, activeCaseId, historySearch, loadCaseData]);

  // Poll briefly while background ingestion jobs are running
  useEffect(() => {
    if (!user || !activeCaseId) return;
    const hasActiveJob = jobs.some((j) => j.status === 'queued' || j.status === 'running');
    if (!hasActiveJob) return;
    const timer = setInterval(() => {
      void loadCaseData(activeCaseId, historySearch);
    }, 1500);
    return () => clearInterval(timer);
  }, [user, activeCaseId, jobs, historySearch, loadCaseData]);

  // Load selected conversation messages
  useEffect(() => {
    if (!activeConvId || !user) {
      setMessages([]);
      return;
    }
    apiFetch<{ conversation: ConversationRecord; messages: ChatMessage[] }>(
      `/api/conversations/${encodeURIComponent(activeConvId)}/messages`
    )
      .then((res) => {
        setMessages(res.messages);
        if (res.conversation.selectedDocumentIds.length > 0) {
          setSelectedDocIds(res.conversation.selectedDocumentIds);
        }
      })
      .catch(() => {
        setMessages([]);
      });
  }, [activeConvId, user]);

  // Load context-tailored suggested questions
  useEffect(() => {
    if (!activeCaseId || !user) return;
    const query = selectedDocIds.length > 0 ? `?docs=${encodeURIComponent(selectedDocIds.join(','))}` : '';
    apiFetch<{ suggestions: string[] }>(`/api/cases/${encodeURIComponent(activeCaseId)}/suggestions${query}`)
      .then((res) => setSuggestions(res.suggestions))
      .catch(() => setSuggestions([]));
  }, [activeCaseId, user, selectedDocIds]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, sending]);

  const handleLogout = async () => {
    await apiFetch('/api/auth/logout', { method: 'POST' });
    setInMemoryToken(null);
    setUser(null);
    setCases([]);
    setActiveCaseId('');
    setActiveConvId('');
    setMessages([]);
    setViewerDocId(null);
    setActiveCitation(null);
  };

  const handleCreateCase = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCaseTitle.trim()) return;
    const res = await apiFetch<{ caseRecord: CaseRecord }>('/api/cases', {
      method: 'POST',
      body: JSON.stringify({ title: newCaseTitle.trim(), jurisdiction: newCaseJurisdiction }),
    });
    setCases((prev) => [res.caseRecord, ...prev]);
    setActiveCaseId(res.caseRecord.id);
    setActiveConvId('');
    setNewCaseTitle('');
    setShowNewCase(false);
    setView('knowledge');
    showToast(`Created case "${res.caseRecord.title}".`);
  };

  const handleNewChat = async () => {
    if (!activeCaseId) return;
    const res = await apiFetch<{ conversation: ConversationRecord }>(
      `/api/cases/${encodeURIComponent(activeCaseId)}/conversations`,
      {
        method: 'POST',
        body: JSON.stringify({ title: 'New Research', selectedDocumentIds: selectedDocIds }),
      }
    );
    setConversations((prev) => [res.conversation, ...prev]);
    setActiveConvId(res.conversation.id);
    setMessages([]);
    setView('chat');
    setMobileSidebarOpen(false);
  };

  const handleSendQuestion = async (
    questionOverride?: string,
    opts?: { forceLocalSearch?: boolean; skipAppendUserMessage?: boolean; modeOverride?: string }
  ) => {
    const q = (questionOverride ?? composer).trim();
    if (!q || !activeCaseId || sending) return;
    setSending(true);
    if (!questionOverride) setComposer('');

    try {
      const res = await apiFetch<{
        conversation: ConversationRecord;
        message: ChatMessage;
        suggestedFollowUps?: string[];
      }>('/api/chat', {
        method: 'POST',
        body: JSON.stringify({
          caseId: activeCaseId,
          conversationId: activeConvId || undefined,
          question: q,
          selectedDocumentIds: selectedDocIds,
          researchMode: opts?.modeOverride || researchMode,
          language: chatLanguage,
          forceLocalSearch: opts?.forceLocalSearch,
          skipAppendUserMessage: opts?.skipAppendUserMessage,
        }),
      });

      if (!activeConvId || activeConvId !== res.conversation.id) {
        setActiveConvId(res.conversation.id);
      }
      const msgRes = await apiFetch<{ messages: ChatMessage[] }>(
        `/api/conversations/${encodeURIComponent(res.conversation.id)}/messages`
      );
      setMessages(msgRes.messages);
      if (res.suggestedFollowUps?.length) setSuggestions(res.suggestedFollowUps);
      await loadCaseData(activeCaseId, historySearch);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Request failed.');
    } finally {
      setSending(false);
    }
  };

  const handleRetryFromAssistant = async (assistantIndex: number) => {
    const prevUser = [...messages.slice(0, assistantIndex)].reverse().find((m) => m.role === 'user');
    if (!prevUser) return;
    await handleSendQuestion(prevUser.content, { skipAppendUserMessage: true });
  };

  const handleEditSave = async (msgId: string) => {
    if (!activeConvId || !editingMsgText.trim()) return;
    await apiFetch(`/api/conversations/${encodeURIComponent(activeConvId)}/messages/${encodeURIComponent(msgId)}`, {
      method: 'PATCH',
      body: JSON.stringify({ content: editingMsgText.trim() }),
    });
    const text = editingMsgText.trim();
    setEditingMsgId(null);
    setEditingMsgText('');
    await handleSendQuestion(text, { skipAppendUserMessage: true });
  };

  const handleDeleteMessage = async (msgId: string) => {
    if (!activeConvId) return;
    await apiFetch(`/api/conversations/${encodeURIComponent(activeConvId)}/messages/${encodeURIComponent(msgId)}`, {
      method: 'DELETE',
    });
    setMessages((prev) => prev.filter((m) => m.id !== msgId));
  };

  const handleCopyMessage = async (msg: ChatMessage) => {
    await navigator.clipboard.writeText(msg.content);
    setCopiedMsgId(msg.id);
    setTimeout(() => setCopiedMsgId((cur) => (cur === msg.id ? null : cur)), 1800);
  };

  const handleSaveAnswer = async (msg: ChatMessage, idx: number) => {
    const prevUser = [...messages.slice(0, idx)].reverse().find((m) => m.role === 'user');
    await apiFetch(`/api/cases/${encodeURIComponent(activeCaseId)}/saved-answers`, {
      method: 'POST',
      body: JSON.stringify({
        messageId: msg.id,
        title: (prevUser?.content || 'Verified Research Answer').slice(0, 78),
        question: prevUser?.content || '',
        answerMarkdown: msg.content,
        citations: msg.citations,
      }),
    });
    setSavedNoticeId(msg.id);
    showToast('Saved answer to case library.');
    await loadCaseData(activeCaseId, historySearch);
  };

  const handleExportAnswer = async (msg: ChatMessage, format: 'pdf' | 'docx') => {
    try {
      await apiDownloadFile(
        `/api/cases/${encodeURIComponent(activeCaseId)}/reports/export`,
        {
          format,
          title: `Caseleaf Research Memo`,
          reportType: 'chat_export',
          contentMarkdown: msg.content,
          citations: msg.citations,
        },
        `Caseleaf_Memo.${format}`
      );
      showToast(`Exported ${format.toUpperCase()} report with references.`);
      await loadCaseData(activeCaseId, historySearch);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Export failed.');
    }
  };

  const openCitationInViewer = (citation: CitationRef) => {
    setActiveCitation(citation);
    setViewerDocId(citation.documentId);
    setViewerOpen(true);
  };

  const openDocInViewer = (docId: string) => {
    setActiveCitation(null);
    setViewerDocId(docId);
    setViewerOpen(true);
  };

  const toggleDocSelection = (docId: string) => {
    setSelectedDocIds((prev) =>
      prev.includes(docId) ? prev.filter((id) => id !== docId) : [...prev, docId]
    );
  };

  if (booting) {
    return (
      <div className="flex h-screen items-center justify-center bg-[#F8F9F7] text-[#4A5951] text-[14px]">
        Opening Caseleaf AI workspace...
      </div>
    );
  }

  if (!user) {
    return <AuthScreen config={config} onAuthenticated={(u) => setUser(u)} />;
  }

  const activeCase = cases.find((c) => c.id === activeCaseId);

  const sidebarContent = (
    <div className="flex h-full flex-col bg-[#F2F4F1] border-r border-[#DFE4DD] text-[#13261C]">
      {/* Brand Header */}
      <div className="flex items-center justify-between px-4 py-3.5 border-b border-[#DFE4DD]">
        <div className="flex items-center gap-2 min-w-0">
          <Scale className="h-4.5 w-4.5 text-[#1B4332] shrink-0" />
          <span className="font-serif text-[17px] font-semibold tracking-tight whitespace-nowrap truncate">
            Caseleaf AI
          </span>
        </div>
        <button
          type="button"
          onClick={() => {
            setSidebarOpen(false);
            setMobileSidebarOpen(false);
          }}
          aria-label="Collapse sidebar"
          className="rounded p-1 text-[#4A5951] hover:bg-[#E4E9E2] cursor-pointer"
        >
          <PanelLeftClose className="h-4 w-4 hidden lg:block" />
          <X className="h-4 w-4 lg:hidden" />
        </button>
      </div>

      {/* Case Switcher */}
      <div className="px-3 pt-3 pb-2 border-b border-[#DFE4DD]">
        <div className="flex items-center justify-between mb-1">
          <label htmlFor="case-switcher" className="text-[11.5px] font-medium text-[#4A5951]">
            Active Matter
          </label>
          <button
            type="button"
            onClick={() => setShowNewCase((v) => !v)}
            className="inline-flex items-center gap-0.5 text-[11.5px] font-medium text-[#1B4332] hover:underline cursor-pointer"
          >
            <Plus className="h-3 w-3" /> New
          </button>
        </div>
        <select
          id="case-switcher"
          value={activeCaseId}
          onChange={(e) => {
            setActiveCaseId(e.target.value);
            setActiveConvId('');
            setViewerDocId(null);
            setActiveCitation(null);
          }}
          className="w-full rounded-lg border border-[#CBD3C8] bg-white px-2.5 py-2 text-[12.5px] font-medium text-[#13261C] focus:border-[#1B4332] focus:outline-none truncate"
        >
          {cases.map((c) => (
            <option key={c.id} value={c.id}>
              {c.title}
            </option>
          ))}
        </select>

        {showNewCase && (
          <form onSubmit={handleCreateCase} className="mt-2 space-y-1.5 rounded-lg border border-[#CBD3C8] bg-white p-2.5">
            <input
              type="text"
              required
              placeholder="Matter title"
              value={newCaseTitle}
              onChange={(e) => setNewCaseTitle(e.target.value)}
              className="w-full rounded border border-[#CBD3C8] px-2 py-1 text-[12px] focus:border-[#1B4332] focus:outline-none"
            />
            <input
              type="text"
              placeholder="Jurisdiction"
              value={newCaseJurisdiction}
              onChange={(e) => setNewCaseJurisdiction(e.target.value)}
              className="w-full rounded border border-[#CBD3C8] px-2 py-1 text-[12px] focus:border-[#1B4332] focus:outline-none"
            />
            <div className="flex gap-1.5">
              <button type="submit" className="flex-1 rounded bg-[#1B4332] px-2 py-1 text-[11.5px] font-medium text-white cursor-pointer">
                Create
              </button>
              <button type="button" onClick={() => setShowNewCase(false)} className="px-2 py-1 text-[11.5px] text-[#4A5951] cursor-pointer">
                Cancel
              </button>
            </div>
          </form>
        )}

        <button
          type="button"
          onClick={() => void handleNewChat()}
          className="mt-2.5 w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#1B4332] px-3 py-2 text-[12.5px] font-medium text-white hover:bg-[#143527] transition-colors cursor-pointer"
        >
          <MessageSquarePlus className="h-4 w-4" />
          <span>New Research</span>
        </button>
      </div>

      {/* Primary Workspace Navigation */}
      <nav className="px-2 py-2 space-y-0.5 border-b border-[#DFE4DD]">
        {(
          [
            { id: 'chat', label: 'Research Chat', icon: FileSearch },
            { id: 'knowledge', label: `Knowledge Base (${documents.length})`, icon: FolderOpen },
            { id: 'saved', label: `Saved Answers (${savedAnswers.length})`, icon: Bookmark },
            { id: 'websites', label: 'Website Sources', icon: Globe },
            { id: 'tools', label: 'Tools & Reports', icon: Wrench },
            { id: 'settings', label: 'Settings', icon: Settings },
          ] as Array<{ id: NavView; label: string; icon: React.ComponentType<{ className?: string }> }>
        ).map((item) => {
          const Icon = item.icon;
          const active = view === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setView(item.id);
                setMobileSidebarOpen(false);
              }}
              className={`w-full flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] font-medium whitespace-nowrap transition-colors cursor-pointer ${
                active ? 'bg-[#E3ECE6] text-[#1B4332]' : 'text-[#3B4A42] hover:bg-[#E7ECE6] hover:text-[#13261C]'
              }`}
            >
              <Icon className="h-4 w-4 shrink-0" />
              <span className="truncate">{item.label}</span>
            </button>
          );
        })}
      </nav>

      {/* Searchable Chat History */}
      <div className="flex-1 overflow-y-auto scroll-quiet px-3 py-2.5 space-y-2">
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#66756D]" />
          <input
            type="search"
            placeholder="Search history..."
            value={historySearch}
            onChange={(e) => setHistorySearch(e.target.value)}
            className="w-full rounded-md border border-[#DFE4DD] bg-white pl-8 pr-2 py-1.5 text-[12px] focus:border-[#1B4332] focus:outline-none"
          />
        </div>
        <div className="space-y-0.5">
          {conversations.length === 0 ? (
            <p className="px-2 py-2 text-[12px] text-[#66756D]">No past sessions yet.</p>
          ) : (
            conversations.map((conv) => (
              <div
                key={conv.id}
                className={`group flex items-center justify-between gap-1 rounded-md px-2 py-1.5 text-[12.5px] transition-colors ${
                  conv.id === activeConvId && view === 'chat'
                    ? 'bg-white text-[#13261C] border border-[#DFE4DD]'
                    : 'text-[#3B4A42] hover:bg-[#E7ECE6]'
                }`}
              >
                <button
                  type="button"
                  onClick={() => {
                    setActiveConvId(conv.id);
                    setView('chat');
                    setMobileSidebarOpen(false);
                  }}
                  className="flex-1 text-left truncate cursor-pointer"
                >
                  {conv.title}
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    await apiFetch(`/api/conversations/${encodeURIComponent(conv.id)}`, { method: 'DELETE' });
                    setConversations((prev) => prev.filter((c) => c.id !== conv.id));
                    if (activeConvId === conv.id) setActiveConvId('');
                  }}
                  aria-label="Delete conversation"
                  className="opacity-0 group-hover:opacity-100 rounded p-0.5 text-[#66756D] hover:text-[#8B2020] cursor-pointer"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))
          )}
        </div>
      </div>

      {/* Account Footer */}
      <div className="border-t border-[#DFE4DD] px-3 py-2.5 flex items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate text-[12.5px] font-medium text-[#13261C]">{user.fullName}</p>
          <p className="truncate text-[11px] text-[#66756D]">{user.email}</p>
        </div>
        <button
          type="button"
          onClick={() => void handleLogout()}
          title="Sign out"
          className="rounded-md p-1.5 text-[#4A5951] hover:bg-[#E4E9E2] hover:text-[#13261C] cursor-pointer"
        >
          <LogOut className="h-4 w-4" />
        </button>
      </div>
    </div>
  );

  return (
    <div className="flex h-screen w-full overflow-hidden bg-[#F8F9F7]">
      {/* Desktop Sidebar */}
      {sidebarOpen && <aside className="hidden lg:block w-[264px] shrink-0 h-full">{sidebarContent}</aside>}

      {/* Mobile Sidebar Drawer */}
      {mobileSidebarOpen && (
        <div className="fixed inset-0 z-40 flex lg:hidden">
          <div className="w-[272px] h-full shadow-xl">{sidebarContent}</div>
          <div className="flex-1 bg-black/30" onClick={() => setMobileSidebarOpen(false)} />
        </div>
      )}

      {/* Main Content Column */}
      <div className="flex flex-1 flex-col min-w-0 h-full overflow-hidden">
        {/* Clean Minimal Workspace Header */}
        <header className="flex items-center justify-between gap-4 border-b border-[#DFE4DD] bg-white px-4 py-2.5 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => setMobileSidebarOpen(true)}
              aria-label="Open menu"
              className="rounded-md p-1.5 text-[#4A5951] hover:bg-[#F2F4F1] lg:hidden cursor-pointer"
            >
              <Menu className="h-4 w-4" />
            </button>
            {!sidebarOpen && (
              <button
                type="button"
                onClick={() => setSidebarOpen(true)}
                aria-label="Expand sidebar"
                className="hidden lg:inline-flex rounded-md p-1.5 text-[#4A5951] hover:bg-[#F2F4F1] cursor-pointer"
              >
                <PanelLeftOpen className="h-4 w-4" />
              </button>
            )}
            <div className="min-w-0 flex items-center gap-2 text-[13.5px]">
              <span className="font-serif font-semibold text-[#13261C] truncate max-w-[260px] sm:max-w-[380px]">
                {activeCase?.title || 'Caseleaf AI'}
              </span>
              <span className="text-[#CBD3C8]" aria-hidden="true">/</span>
              <span className="text-[#4A5951] whitespace-nowrap">
                {view === 'chat'
                  ? 'Research'
                  : view === 'knowledge'
                    ? 'Knowledge Base'
                    : view === 'saved'
                      ? 'Saved Answers'
                      : view === 'websites'
                        ? 'Website Sources'
                        : view === 'tools'
                          ? 'Tools & Reports'
                          : 'Settings'}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <span className="hidden sm:inline text-[12px] text-[#66756D] whitespace-nowrap tabular-nums">
              {selectedDocIds.length} of {documents.length} sources active
            </span>
            <button
              type="button"
              onClick={() => setViewerOpen((v) => !v)}
              aria-label="Toggle source viewer"
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#CBD3C8] bg-white px-2.5 py-1.5 text-[12.5px] font-medium text-[#13261C] hover:bg-[#F2F4F1] whitespace-nowrap cursor-pointer"
            >
              {viewerOpen ? <PanelRightClose className="h-3.5 w-3.5" /> : <PanelRightOpen className="h-3.5 w-3.5" />}
              <span className="hidden sm:inline">Source Viewer</span>
            </button>
          </div>
        </header>

        {/* Active View Body */}
        <main className="flex-1 overflow-y-auto scroll-quiet">
          {view === 'knowledge' && activeCaseId && (
            <KnowledgeBaseView
              caseId={activeCaseId}
              documents={documents}
              collections={collections}
              jobs={jobs}
              selectedDocIds={selectedDocIds}
              onToggleSelectDoc={toggleDocSelection}
              onSelectAllDocs={setSelectedDocIds}
              onOpenViewer={openDocInViewer}
              onRefresh={() => loadCaseData(activeCaseId, historySearch)}
            />
          )}

          {view === 'websites' && activeCaseId && (
            <WebSourcesView
              caseId={activeCaseId}
              websites={websites}
              onRefresh={() => loadCaseData(activeCaseId, historySearch)}
            />
          )}

          {view === 'saved' && activeCaseId && (
            <SavedAnswersView
              caseId={activeCaseId}
              savedAnswers={savedAnswers}
              onOpenCitation={openCitationInViewer}
              onRefresh={() => loadCaseData(activeCaseId, historySearch)}
            />
          )}

          {view === 'tools' && activeCaseId && (
            <ToolsAndReportsView
              caseId={activeCaseId}
              templates={templates}
              reports={reports}
              onRunTemplate={(tpl) => {
                setView('chat');
                setResearchMode(tpl.category);
                void handleSendQuestion(tpl.promptTemplate, { modeOverride: tpl.category });
              }}
              onRefresh={() => loadCaseData(activeCaseId, historySearch)}
            />
          )}

          {view === 'settings' && (
            <SettingsView
              config={config}
              settings={settings}
              onSettingsUpdated={(next) => {
                setSettings(next);
                setChatLanguage(next.responseLanguage);
              }}
            />
          )}

          {view === 'chat' && (
            <div className="flex h-full flex-col">
              {/* Selected Sources Strip */}
              <div className="border-b border-[#DFE4DD] bg-[#F8F9F7] px-4 py-2 flex items-center gap-2 overflow-x-auto scroll-quiet shrink-0">
                <span className="text-[11.5px] font-medium text-[#4A5951] whitespace-nowrap shrink-0">
                  Selected sources:
                </span>
                {documents.map((doc) => {
                  const active = selectedDocIds.includes(doc.id);
                  return (
                    <button
                      key={doc.id}
                      type="button"
                      onClick={() => toggleDocSelection(doc.id)}
                      title={doc.title}
                      className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11.5px] whitespace-nowrap shrink-0 max-w-[200px] transition-colors cursor-pointer ${
                        active
                          ? 'border-[#1B4332] bg-[#E8F0EB] text-[#1B4332] font-medium'
                          : 'border-[#DFE4DD] bg-white text-[#66756D] hover:text-[#13261C]'
                      }`}
                    >
                      <span className="truncate">{doc.title}</span>
                      {doc.hasUncertainFields && <AlertTriangle className="h-3 w-3 text-[#9C7F3F] shrink-0" />}
                    </button>
                  );
                })}
                {documents.length === 0 && (
                  <button
                    type="button"
                    onClick={() => setView('knowledge')}
                    className="text-[12px] text-[#1B4332] hover:underline whitespace-nowrap cursor-pointer"
                  >
                    Upload your first document
                  </button>
                )}
              </div>

              {/* Conversation Stream */}
              <div className="flex-1 overflow-y-auto scroll-quiet px-4 py-6 sm:px-8">
                <div className="mx-auto max-w-[780px] space-y-6">
                  {messages.length === 0 && (
                    <div className="py-6 space-y-5">
                      <div>
                        <p className="text-[12px] font-medium text-[#806730]">
                          {activeCase?.jurisdiction || 'India'} · {activeCase?.isSample ? 'Fictional sample dispute' : 'Private matter'}
                        </p>
                        <h1 className="mt-1 font-serif text-[30px] leading-[1.18] font-semibold text-[#13261C]">
                          Ask across your case record
                        </h1>
                        <p className="mt-2 max-w-[62ch] text-[14.5px] leading-relaxed text-[#4A5951]">
                          Every factual statement is checked against the selected sources on the server before display. Unsupported claims are dropped, and conflicting clauses are surfaced automatically.
                        </p>
                      </div>

                      {suggestions.length > 0 && (
                        <div className="space-y-2">
                          <p className="text-[12px] font-medium text-[#4A5951]">Suggested questions for your selected sources</p>
                          <div className="grid sm:grid-cols-2 gap-2.5">
                            {suggestions.map((sq, idx) => (
                              <button
                                key={idx}
                                type="button"
                                onClick={() => void handleSendQuestion(sq)}
                                className="rounded-xl border border-[#DFE4DD] bg-white p-3.5 text-left text-[13px] leading-snug text-[#13261C] hover:border-[#1B4332] hover:bg-[#F2F6F3] transition-colors cursor-pointer"
                              >
                                {sq}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {messages.map((msg, idx) => {
                    if (msg.role === 'user') {
                      const isEditing = editingMsgId === msg.id;
                      return (
                        <div key={msg.id} className="flex flex-col items-end gap-1.5">
                          {isEditing ? (
                            <div className="w-full max-w-[620px] rounded-xl border border-[#1B4332] bg-white p-3 space-y-2">
                              <textarea
                                rows={3}
                                value={editingMsgText}
                                onChange={(e) => setEditingMsgText(e.target.value)}
                                className="w-full resize-none text-[14px] text-[#13261C] focus:outline-none"
                              />
                              <div className="flex justify-end gap-2">
                                <button
                                  type="button"
                                  onClick={() => setEditingMsgId(null)}
                                  className="px-2.5 py-1 text-[12px] text-[#4A5951] cursor-pointer"
                                >
                                  Cancel
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void handleEditSave(msg.id)}
                                  className="rounded-md bg-[#1B4332] px-3 py-1 text-[12px] font-medium text-white cursor-pointer"
                                >
                                  Save &amp; Re-run
                                </button>
                              </div>
                            </div>
                          ) : (
                            <div className="max-w-[85%] rounded-xl bg-[#1B4332] px-4 py-3 text-[14.5px] leading-relaxed text-white">
                              {msg.content}
                            </div>
                          )}
                          <div className="flex items-center gap-2 text-[11px] text-[#66756D]">
                            {msg.editedAt && <span>Edited</span>}
                            <button
                              type="button"
                              onClick={() => {
                                setEditingMsgId(msg.id);
                                setEditingMsgText(msg.content);
                              }}
                              className="hover:text-[#13261C] cursor-pointer"
                              title="Edit question"
                            >
                              <Pencil className="h-3 w-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleCopyMessage(msg)}
                              className="hover:text-[#13261C] cursor-pointer"
                              title="Copy"
                            >
                              {copiedMsgId === msg.id ? <Check className="h-3 w-3 text-[#1B4332]" /> : <Copy className="h-3 w-3" />}
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDeleteMessage(msg.id)}
                              className="hover:text-[#8B2020] cursor-pointer"
                              title="Delete"
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          </div>
                        </div>
                      );
                    }

                    // Assistant message
                    return (
                      <article key={msg.id} className="rounded-xl border border-[#DFE4DD] bg-white p-5 space-y-4">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-[#66756D] pb-2 border-b border-[#EFF2EE]">
                          <div className="flex flex-wrap items-center gap-x-2">
                            <span className="font-semibold text-[#1B4332]">Caseleaf AI</span>
                            <span aria-hidden="true">·</span>
                            <span>
                              {msg.provider === 'local_search'
                                ? 'Local keyword search (no AI)'
                                : msg.provider === 'system'
                                  ? 'Model unavailable'
                                  : `${msg.modelUsed || 'Gemini'}`}
                            </span>
                            {msg.verificationSummary?.verifiedCount !== undefined && msg.provider !== 'system' && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="tabular-nums">
                                  {msg.verificationSummary.verifiedCount} verified reference(s)
                                  {msg.verificationSummary.omittedCount
                                    ? ` · ${msg.verificationSummary.omittedCount} omitted`
                                    : ''}
                                </span>
                              </>
                            )}
                          </div>
                        </div>

                        <MarkdownRenderer
                          content={msg.content}
                          citations={msg.citations}
                          onCitationClick={openCitationInViewer}
                        />

                        {/* Structured claim type legend when present */}
                        {msg.claims.length > 0 && (
                          <div className="space-y-2 pt-2 border-t border-[#EFF2EE]">
                            <p className="text-[12px] font-semibold text-[#13261C]">Verified Claims by Legal Character</p>
                            <div className="space-y-1.5">
                              {msg.claims.map((claim, ci) => (
                                <div key={ci} className="flex flex-wrap items-baseline gap-x-2 text-[13px] leading-snug text-[#1E3328]">
                                  <span className="font-mono text-[11px] font-medium text-[#806730]">
                                    [{claim.category.replace('_', ' ')}]
                                  </span>
                                  <span>{claim.claim}</span>
                                  {claim.citationIds.map((cid) => {
                                    const citIndex = msg.citations.findIndex((c) => c.id === cid);
                                    const cit = msg.citations[citIndex];
                                    if (!cit) return null;
                                    return (
                                      <button
                                        key={cid}
                                        type="button"
                                        onClick={() => openCitationInViewer(cit)}
                                        className="rounded bg-[#F6F0E1] px-1.5 py-0.5 font-mono text-[11px] font-medium text-[#806730] hover:bg-[#1B4332] hover:text-white cursor-pointer tabular-nums"
                                      >
                                        [{citIndex + 1}]
                                      </button>
                                    );
                                  })}
                                  {claim.uncertainty && (
                                    <span className="text-[12px] text-[#806730]">(Uncertain: {claim.uncertainty})</span>
                                  )}
                                </div>
                              ))}
                            </div>
                          </div>
                        )}

                        {/* Contrary Evidence */}
                        {msg.contraryNotes.length > 0 && (
                          <div className="rounded-lg border border-[#E7DEC3] bg-[#FBF8F1] p-3.5 text-[13px]">
                            <p className="font-semibold text-[#806730] mb-1">Contrary or Conflicting Evidence</p>
                            <ul className="list-disc pl-4 space-y-1 text-[#4E4223]">
                              {msg.contraryNotes.map((note, ni) => (
                                <li key={ni}>{note}</li>
                              ))}
                            </ul>
                          </div>
                        )}

                        {/* Gaps & Uncertainties */}
                        {msg.gaps.length > 0 && (
                          <div className="rounded-lg border border-[#DFE4DD] bg-[#F8F9F7] p-3 text-[12.5px] text-[#4A5951]">
                            <p className="font-semibold text-[#13261C] mb-1">Gaps &amp; Uncertainties</p>
                            <ul className="list-disc pl-4 space-y-0.5">
                              {msg.gaps.map((g, gi) => (
                                <li key={gi}>{g}</li>
                              ))}
                            </ul>
                          </div>
                        )}

                        {/* Compact Clickable Citations Row */}
                        {msg.citations.length > 0 && (
                          <div className="pt-2 border-t border-[#EFF2EE] space-y-1.5">
                            <p className="text-[11.5px] font-medium text-[#4A5951]">Click a reference to open the source page:</p>
                            <div className="flex flex-wrap gap-1.5">
                              {msg.citations.map((cit, ci) => (
                                <button
                                  key={cit.id}
                                  type="button"
                                  onClick={() => openCitationInViewer(cit)}
                                  className="inline-flex items-center gap-1.5 rounded-md border border-[#DFE4DD] bg-[#F8F9F7] px-2.5 py-1 text-[12px] text-[#13261C] hover:border-[#9C7F3F] hover:bg-[#FBF8F1] cursor-pointer max-w-[300px]"
                                >
                                  <BookOpen className="h-3 w-3 text-[#806730] shrink-0" />
                                  <span className="font-mono text-[11px] font-semibold text-[#806730] tabular-nums">[{ci + 1}]</span>
                                  <span className="truncate">{cit.documentTitle}</span>
                                  <span className="font-mono text-[11px] text-[#66756D] shrink-0 tabular-nums">p.{cit.pageNumber}</span>
                                </button>
                              ))}
                            </div>
                          </div>
                        )}

                        {/* Fallback Local Search trigger when Gemini is unavailable */}
                        {msg.provider === 'system' && idx > 0 && (
                          <button
                            type="button"
                            onClick={() => {
                              const prevUser = [...messages.slice(0, idx)].reverse().find((m) => m.role === 'user');
                              if (prevUser) void handleSendQuestion(prevUser.content, { forceLocalSearch: true, skipAppendUserMessage: true });
                            }}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-[#1B4332] px-3.5 py-2 text-[12.5px] font-medium text-white hover:bg-[#143527] cursor-pointer"
                          >
                            <Search className="h-3.5 w-3.5" />
                            <span>Run Local Search (no AI required)</span>
                          </button>
                        )}

                        {/* Action Bar */}
                        <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-[#EFF2EE] text-[12px] text-[#4A5951]">
                          <button type="button" onClick={() => void handleCopyMessage(msg)} className="inline-flex items-center gap-1 hover:text-[#13261C] cursor-pointer">
                            {copiedMsgId === msg.id ? <Check className="h-3.5 w-3.5 text-[#1B4332]" /> : <Copy className="h-3.5 w-3.5" />}
                            <span>{copiedMsgId === msg.id ? 'Copied' : 'Copy'}</span>
                          </button>
                          <button type="button" onClick={() => void handleSaveAnswer(msg, idx)} className="inline-flex items-center gap-1 hover:text-[#13261C] cursor-pointer">
                            <Bookmark className="h-3.5 w-3.5" />
                            <span>{savedNoticeId === msg.id ? 'Saved' : 'Save'}</span>
                          </button>
                          <button type="button" onClick={() => void handleExportAnswer(msg, 'pdf')} className="inline-flex items-center gap-1 hover:text-[#13261C] cursor-pointer">
                            <Download className="h-3.5 w-3.5" />
                            <span>PDF</span>
                          </button>
                          <button type="button" onClick={() => void handleExportAnswer(msg, 'docx')} className="inline-flex items-center gap-1 hover:text-[#13261C] cursor-pointer">
                            <Download className="h-3.5 w-3.5" />
                            <span>DOCX</span>
                          </button>
                          <button type="button" onClick={() => void handleRetryFromAssistant(idx)} className="inline-flex items-center gap-1 hover:text-[#13261C] cursor-pointer">
                            <RotateCcw className="h-3.5 w-3.5" />
                            <span>Retry</span>
                          </button>
                          <button type="button" onClick={() => void handleDeleteMessage(msg.id)} className="inline-flex items-center gap-1 hover:text-[#8B2020] cursor-pointer">
                            <Trash2 className="h-3.5 w-3.5" />
                            <span>Delete</span>
                          </button>
                        </div>
                      </article>
                    );
                  })}

                  {sending && (
                    <div className="rounded-xl border border-[#DFE4DD] bg-white px-5 py-4 text-[13.5px] text-[#4A5951]">
                      Retrieving approved sources, checking contradictions, and verifying exact supporting quotes...
                    </div>
                  )}

                  {messages.length > 0 && !sending && suggestions.length > 0 && (
                    <div className="flex flex-wrap gap-2 pt-1">
                      {suggestions.slice(0, 3).map((sq, i) => (
                        <button
                          key={i}
                          type="button"
                          onClick={() => void handleSendQuestion(sq)}
                          className="rounded-lg border border-[#DFE4DD] bg-white px-3 py-1.5 text-[12px] text-[#33463B] hover:border-[#1B4332] hover:bg-[#F2F6F3] cursor-pointer"
                        >
                          {sq}
                        </button>
                      ))}
                    </div>
                  )}

                  <div ref={chatEndRef} />
                </div>
              </div>

              {/* Bottom Composer */}
              <div className="border-t border-[#DFE4DD] bg-white px-4 py-3 shrink-0">
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void handleSendQuestion();
                  }}
                  className="mx-auto max-w-[780px] rounded-xl border border-[#CBD3C8] bg-[#F8F9F7] p-2.5 focus-within:border-[#1B4332] focus-within:bg-white transition-colors"
                >
                  <textarea
                    rows={2}
                    placeholder="Ask in English, Hindi, or Hinglish — e.g., Does the Force Majeure notice qualify, and is Addendum No. 2 signed?"
                    value={composer}
                    onChange={(e) => setComposer(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault();
                        void handleSendQuestion();
                      }
                    }}
                    className="w-full resize-none bg-transparent px-1.5 py-1 text-[14px] text-[#13261C] placeholder:text-[#7D8B82] focus:outline-none"
                  />
                  <div className="mt-2 flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#E6EAE4]">
                    <div className="flex flex-wrap items-center gap-2">
                      <select
                        aria-label="Research mode"
                        value={researchMode}
                        onChange={(e) => setResearchMode(e.target.value)}
                        className="rounded-md border border-[#DFE4DD] bg-white px-2 py-1 text-[12px] text-[#33463B] focus:border-[#1B4332] focus:outline-none"
                      >
                        <option value="general">General Q&amp;A</option>
                        <option value="agreement_review">Agreement Review</option>
                        <option value="opposing_arguments">Opposing Arguments</option>
                        <option value="timeline">Timeline Builder</option>
                        <option value="student_explainer">Student Explainer</option>
                      </select>
                      <select
                        aria-label="Response language"
                        value={chatLanguage}
                        onChange={(e) => setChatLanguage(e.target.value as LanguagePreference)}
                        className="rounded-md border border-[#DFE4DD] bg-white px-2 py-1 text-[12px] text-[#33463B] focus:border-[#1B4332] focus:outline-none"
                      >
                        <option value="auto">Auto Language</option>
                        <option value="en">English</option>
                        <option value="hi">हिन्दी</option>
                        <option value="hinglish">Hinglish</option>
                      </select>
                    </div>
                    <button
                      type="submit"
                      disabled={sending || !composer.trim()}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#1B4332] px-4 py-1.5 text-[13px] font-medium text-white hover:bg-[#143527] disabled:opacity-50 whitespace-nowrap cursor-pointer"
                    >
                      <Send className="h-3.5 w-3.5" />
                      <span>Ask</span>
                    </button>
                  </div>
                </form>
              </div>
            </div>
          )}
        </main>
      </div>

      {/* Right-Hand Dockable Source Viewer */}
      {viewerOpen && (
        <div className="hidden xl:block w-[420px] shrink-0 h-full">
          <SourceViewer
            documentId={viewerDocId}
            activeCitation={activeCitation}
            onClose={() => setViewerOpen(false)}
            onDocumentUpdated={() => {
              if (activeCaseId) void loadCaseData(activeCaseId, historySearch);
            }}
          />
        </div>
      )}

      {/* Slide-over Source Viewer for narrow screens */}
      {viewerOpen && viewerDocId && (
        <div className="fixed inset-0 z-50 flex justify-end xl:hidden">
          <div className="flex-1 bg-black/30" onClick={() => setViewerOpen(false)} />
          <div className="w-full max-w-[440px] h-full shadow-xl">
            <SourceViewer
              documentId={viewerDocId}
              activeCitation={activeCitation}
              onClose={() => setViewerOpen(false)}
              onDocumentUpdated={() => {
                if (activeCaseId) void loadCaseData(activeCaseId, historySearch);
              }}
            />
          </div>
        </div>
      )}

      {toast && (
        <div role="status" className="fixed bottom-4 left-1/2 -translate-x-1/2 z-50 rounded-lg bg-[#13261C] px-4 py-2 text-[13px] text-white shadow-lg">
          {toast}
        </div>
      )}
    </div>
  );
}
