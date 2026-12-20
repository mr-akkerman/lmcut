import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { CardGroup } from '../components/CardGroup';
import type { AppSettings, AppSettingsPatch } from '../../shared/app-settings';
import { MIB } from '../../shared/performance-settings';
import type { PerformanceResourceInfo } from '../../shared/performance-budgets';
import { setAppSettings, useAppSettingsStore } from './appSettingsStore';
import { cacheBudget } from '../render/cacheBudget';
import { ResourceControls } from './ResourceControls';
import { HardwareSection } from './HardwareSection';
import type { PreviewDecodeDevice } from '../render/decoder/session';

type Save = (patch: AppSettingsPatch) => Promise<AppSettings | null>;
const noDecodeDevices = (): PreviewDecodeDevice[] => [];
export type CacheUsage = { total: number; limit: number };
const localCacheUsage = (): CacheUsage => cacheBudget.snapshot();

/** `readCacheUsage` is the editor's cache when this runs in the Settings
 *  window, which holds none of its own. */
export function PerformanceSection({ onError, readDecodeDevices = noDecodeDevices, readCacheUsage = localCacheUsage }: {
  onError: (message: string) => void; readDecodeDevices?: (() => PreviewDecodeDevice[]) | undefined;
  readCacheUsage?: (() => CacheUsage) | undefined;
}) {
  const { t } = useTranslation();
  const appSettings = useAppSettingsStore(s => s.settings);
  const loaded = useAppSettingsStore(s => s.loaded);
  const [resources, setResources] = useState<PerformanceResourceInfo | null>(null);
  const [decodeDevices, setDecodeDevices] = useState(readDecodeDevices);
  const [cacheUsage, setCacheUsage] = useState(readCacheUsage);
  const [resourceFailed, setResourceFailed] = useState(false);
  const [pending, setPending] = useState(0);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  useEffect(() => {
    let alive = true;
    const refresh = async () => {
      if (alive) setCacheUsage(readCacheUsage());
      if (alive) setDecodeDevices(readDecodeDevices());
      try {
        const info = await window.api.performanceResources.info();
        if (alive) { setResources(info); setResourceFailed(false); }
      } catch { if (alive) setResourceFailed(true); }
    };
    void refresh();
    const timer = setInterval(() => { void refresh(); }, 1000);
    return () => { alive = false; clearInterval(timer); };
  }, [readDecodeDevices, readCacheUsage]);
  // Queue writes without disabling or blurring an input while typing. Main
  // merges each partial intent against disk, including other windows' edits.
  const commit: Save = patch => {
    setPending(n => n + 1); onError('');
    const task = queue.current.then(() => setAppSettings(patch));
    queue.current = task.catch(() => {});
    return task.then(after => { onError(''); return after; }, error => { onError(String(error)); return null; })
      .finally(() => setPending(n => n - 1));
  };
  const gpu = resources?.gpu_buffers;
  const refreshHardware = async () => {
    try {
      const info = await window.api.performanceResources.info(true);
      setResources(info); setResourceFailed(false);
    } catch (error) { setResourceFailed(true); throw error; }
  };
  return <>
    <HardwareSection resources={resources} decodeDevices={decodeDevices} stale={resourceFailed} refresh={refreshHardware} />
    <CardGroup title={t('performance.budgets_heading')} className="settings-section">
      <ResourceControls settings={appSettings} disabled={!loaded} save={commit} />
      <div className="settings-card-actions">
        <Button variant="secondary" size="sm" disabled={!loaded || pending > 0}
          onClick={() => void commit({ resource_policy: null, performance_action: 'restore_defaults' })}>{t('performance.restore_defaults')}</Button>
      </div>
    </CardGroup>
    <CardGroup title={t('performance.details_heading')} className="settings-section">
      <div className="settings-card-body">
        <p className="settings-toggle-hint" data-testid="performance-cache-usage">{t('performance.cache_usage', {
          used: (cacheUsage.total / MIB).toFixed(1), limit: (cacheUsage.limit / MIB).toFixed(1),
        })}</p>
        {resourceFailed ? <p className="settings-toggle-hint" role="status">{t('performance.resources_unavailable')}</p>
          : null}
        {!resourceFailed && gpu && resources?.gpu_buffer_transport !== 'copy-back' && <p className="settings-toggle-hint" data-testid="performance-gpu-usage">{t('performance.budget_gpu_usage', {
          used: (gpu.used_bytes / MIB).toFixed(1), limit: (gpu.limit_bytes / MIB).toFixed(0),
        })}</p>}
        <p className="settings-toggle-hint">{t('performance.activation')}</p>
      </div>
    </CardGroup>
  </>;
}
