import React, { useEffect, useState } from 'react';
import { CheckCircle2, RefreshCw, AlertCircle, Database } from 'lucide-react';
import { apiFetch } from '../lib/api';
import type { LanguagePreference, ModelOption, RetrievalMode, RuntimeConfig, UserSettings } from '../../shared/types';

interface SettingsViewProps {
  config: RuntimeConfig | null;
  settings: UserSettings;
  onSettingsUpdated: (settings: UserSettings) => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({ config, settings, onSettingsUpdated }) => {
  const [models, setModels] = useState<ModelOption[]>([]);
  const [modelNote, setModelNote] = useState('');
  const [selectedModel, setSelectedModel] = useState(settings.selectedModel);
  const [retrievalMode, setRetrievalMode] = useState<RetrievalMode>(settings.retrievalMode);
  const [language, setLanguage] = useState<LanguagePreference>(settings.responseLanguage);
  const [jurisdiction, setJurisdiction] = useState(settings.defaultJurisdiction);
  const [discovering, setDiscovering] = useState(false);
  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string; latencyMs?: number } | null>(null);
  const [saveNotice, setSaveNotice] = useState('');

  useEffect(() => {
    setSelectedModel(settings.selectedModel);
    setRetrievalMode(settings.retrievalMode);
    setLanguage(settings.responseLanguage);
    setJurisdiction(settings.defaultJurisdiction);
  }, [settings]);

  const handleDiscover = async () => {
    setDiscovering(true);
    setModelNote('');
    try {
      const res = await apiFetch<{ configured: boolean; models: ModelOption[]; note: string }>('/api/gemini/models');
      setModels(res.models);
      setModelNote(res.note);
    } catch (err) {
      setModelNote(err instanceof Error ? err.message : 'Model discovery failed.');
    } finally {
      setDiscovering(false);
    }
  };

  useEffect(() => {
    void handleDiscover();
  }, []);

  const handleTestConnection = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const res = await apiFetch<{ ok: boolean; model: string; latencyMs: number; message: string }>('/api/gemini/test', {
        method: 'POST',
        body: JSON.stringify({ model: selectedModel }),
      });
      setTestResult(res);
    } catch (err) {
      setTestResult({ ok: false, message: err instanceof Error ? err.message : 'Connection test failed.' });
    } finally {
      setTesting(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSaveNotice('');
    try {
      const res = await apiFetch<{ settings: UserSettings }>('/api/settings', {
        method: 'PATCH',
        body: JSON.stringify({
          selectedModel,
          retrievalMode,
          responseLanguage: language,
          defaultJurisdiction: jurisdiction,
        }),
      });
      onSettingsUpdated(res.settings);
      setSaveNotice('Settings saved.');
    } catch (err) {
      setSaveNotice(err instanceof Error ? err.message : 'Failed to save settings.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="mx-auto max-w-[820px] px-5 py-6 sm:px-8 space-y-6">
      <div>
        <h2 className="font-serif text-[26px] font-semibold text-[#13261C]">Settings &amp; Model Connection</h2>
        <p className="mt-1 text-[14px] text-[#4A5951]">
          API keys stay on the server inside your hosting Environment Variables (`GEMINI_API_KEY`, `SUPABASE_SECRET_KEY`). Never enter keys in the browser.
        </p>
      </div>

      {/* Environment Summary */}
      <section className="rounded-xl border border-[#DFE4DD] bg-white p-5 space-y-3">
        <div className="flex items-center gap-2 text-[14px] font-semibold text-[#13261C]">
          <Database className="h-4 w-4 text-[#1B4332]" />
          <span>Connected Environment</span>
        </div>
        <div className="grid sm:grid-cols-2 gap-4 text-[13px]">
          <div className="border-t border-[#EFF2EE] pt-3">
            <p className="text-[#66756D]">Database &amp; Auth Mode</p>
            <p className="mt-0.5 font-medium text-[#13261C]">
              {config?.supabaseConfigured ? 'Live Supabase (PostgreSQL + pgvector)' : 'Local Preview Mode (simulated in memory)'}
            </p>
          </div>
          <div className="border-t border-[#EFF2EE] pt-3">
            <p className="text-[#66756D]">Gemini Server Key</p>
            <p className="mt-0.5 font-medium text-[#13261C]">
              {config?.geminiConfigured ? 'Configured on server' : 'Not configured — use Local Search or add GEMINI_API_KEY'}
            </p>
          </div>
        </div>
        <div className="pt-3 border-t border-[#EFF2EE]">
          <p className="text-[12.5px] font-medium text-[#13261C] mb-2">Required environment variables (exact order)</p>
          <div className="divide-y divide-[#EFF2EE] rounded-lg border border-[#DFE4DD] text-[12.5px]">
            {(
              [
                { name: 'NEXT_PUBLIC_SUPABASE_URL', scope: 'Public', ok: Boolean(config?.envStatus?.NEXT_PUBLIC_SUPABASE_URL) },
                { name: 'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', scope: 'Public', ok: Boolean(config?.envStatus?.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY) },
                { name: 'SUPABASE_SECRET_KEY', scope: 'Server-only', ok: Boolean(config?.envStatus?.SUPABASE_SECRET_KEY) },
                { name: 'GEMINI_API_KEY', scope: 'Server-only', ok: Boolean(config?.envStatus?.GEMINI_API_KEY ?? config?.geminiConfigured) },
              ] as const
            ).map((row) => (
              <div key={row.name} className="flex items-center justify-between gap-3 px-3 py-2">
                <div className="min-w-0">
                  <span className="font-mono text-[12px] text-[#13261C]">{row.name}</span>
                  <span className="ml-2 text-[11.5px] text-[#66756D]">· {row.scope}</span>
                </div>
                <span className={`text-[12px] font-medium whitespace-nowrap ${row.ok ? 'text-[#1B4332]' : 'text-[#806730]'}`}>
                  {row.ok ? 'Configured' : 'Not set'}
                </span>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Model Discovery & Connection Test */}
      <form onSubmit={handleSave} className="rounded-xl border border-[#DFE4DD] bg-white p-5 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-serif text-[18px] font-semibold text-[#13261C]">Gemini Model Selection</h3>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void handleDiscover()}
              disabled={discovering}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#CBD3C8] px-3 py-1.5 text-[12.5px] font-medium text-[#13261C] hover:bg-[#F2F4F1] cursor-pointer"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${discovering ? 'animate-spin' : ''}`} />
              <span>Discover Models</span>
            </button>
            <button
              type="button"
              onClick={() => void handleTestConnection()}
              disabled={testing}
              className="rounded-lg bg-[#1B4332] px-3.5 py-1.5 text-[12.5px] font-medium text-white hover:bg-[#143527] disabled:opacity-60 cursor-pointer"
            >
              {testing ? 'Testing...' : 'Test Connection'}
            </button>
          </div>
        </div>

        {modelNote && <p className="text-[12.5px] text-[#4A5951]">{modelNote}</p>}

        {testResult && (
          <div
            role="status"
            className={`flex items-start gap-2 rounded-lg border px-3.5 py-2.5 text-[13px] ${
              testResult.ok
                ? 'border-[#CBD8CE] bg-[#F2F6F3] text-[#1B4332]'
                : 'border-[#E5B8B8] bg-[#FDF5F5] text-[#7A2020]'
            }`}
          >
            {testResult.ok ? <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" /> : <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />}
            <div>
              <span>{testResult.message}</span>
              {testResult.ok && testResult.latencyMs !== undefined && (
                <span className="ml-2 font-mono text-[11.5px] tabular-nums">({testResult.latencyMs} ms)</span>
              )}
            </div>
          </div>
        )}

        <div className="space-y-2">
          {models.map((m) => (
            <label
              key={m.id}
              className={`flex items-start gap-3 rounded-lg border p-3 cursor-pointer transition-colors ${
                selectedModel === m.id ? 'border-[#1B4332] bg-[#F2F6F3]' : 'border-[#DFE4DD] hover:bg-[#F8F9F7]'
              }`}
            >
              <input
                type="radio"
                name="gemini-model"
                checked={selectedModel === m.id}
                onChange={() => setSelectedModel(m.id)}
                className="mt-1 accent-[#1B4332]"
              />
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-x-2">
                  <span className="text-[13.5px] font-semibold text-[#13261C]">{m.label}</span>
                  <span className="font-mono text-[11.5px] text-[#66756D]">{m.id}</span>
                  <span className="text-[11.5px] text-[#806730]">{m.tier}</span>
                </div>
                <p className="mt-0.5 text-[12.5px] text-[#4A5951]">{m.description}</p>
              </div>
            </label>
          ))}
        </div>

        <div className="grid sm:grid-cols-3 gap-4 pt-3 border-t border-[#EFF2EE]">
          <div>
            <label htmlFor="set-retrieval" className="block text-[12.5px] font-medium text-[#13261C] mb-1">
              Retrieval Mode
            </label>
            <select
              id="set-retrieval"
              value={retrievalMode}
              onChange={(e) => setRetrievalMode(e.target.value as RetrievalMode)}
              className="w-full rounded-lg border border-[#CBD3C8] bg-white px-3 py-2 text-[13px] focus:border-[#1B4332] focus:outline-none"
            >
              <option value="hybrid">Hybrid (Gemini + Keywords)</option>
              <option value="gemini_only">Gemini Semantic Focus</option>
              <option value="local_search">Local Search Only (No AI)</option>
            </select>
          </div>
          <div>
            <label htmlFor="set-lang" className="block text-[12.5px] font-medium text-[#13261C] mb-1">
              Answer Language
            </label>
            <select
              id="set-lang"
              value={language}
              onChange={(e) => setLanguage(e.target.value as LanguagePreference)}
              className="w-full rounded-lg border border-[#CBD3C8] bg-white px-3 py-2 text-[13px] focus:border-[#1B4332] focus:outline-none"
            >
              <option value="auto">Auto (Match Question)</option>
              <option value="en">English</option>
              <option value="hi">Hindi (हिन्दी)</option>
              <option value="hinglish">Hinglish</option>
            </select>
          </div>
          <div>
            <label htmlFor="set-jur" className="block text-[12.5px] font-medium text-[#13261C] mb-1">
              Default Jurisdiction
            </label>
            <input
              id="set-jur"
              type="text"
              value={jurisdiction}
              onChange={(e) => setJurisdiction(e.target.value)}
              className="w-full rounded-lg border border-[#CBD3C8] px-3 py-2 text-[13px] focus:border-[#1B4332] focus:outline-none"
            />
          </div>
        </div>

        <div className="flex items-center justify-between pt-2">
          <span className="text-[12.5px] text-[#1B4332]">{saveNotice}</span>
          <button
            type="submit"
            disabled={saving}
            className="rounded-lg bg-[#1B4332] px-4 py-2 text-[13px] font-medium text-white hover:bg-[#143527] cursor-pointer disabled:opacity-60"
          >
            {saving ? 'Saving...' : 'Save Preferences'}
          </button>
        </div>
      </form>
    </div>
  );
};
