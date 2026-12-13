import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { AppNumberField } from '../components/AppNumberField';
import { AppSwitch } from '../components/AppSwitch';
import { CardGroupRow } from '../components/CardGroup';
import { SegmentedControl } from '../components/SegmentedControl';
import { readResourcePolicy, resolveResourcePolicy, type ResourcePolicyPatch, type ResourceStatus } from '../../shared/resource-policy';
import type { AppSettings, AppSettingsPatch } from '../../shared/app-settings';

export function ResourceControls({ settings, disabled, save }: {
  settings: AppSettings; disabled: boolean; save(patch: AppSettingsPatch): Promise<AppSettings | null>;
}) {
  const { t } = useTranslation();
  const policy = readResourcePolicy(settings.resource_policy);
  const allocation = settings.resource_allocation ?? resolveResourcePolicy(policy);
  const [status, setStatus] = useState<ResourceStatus | null>(null);
  const [failed, setFailed] = useState<ResourcePolicyPatch | null>(null);
  const revision = useRef(0);
  useEffect(() => {
    let alive = true;
    const refresh = () => { void window.api?.resources?.status().then(s => { if (alive) setStatus(s); }).catch(() => {}); };
    refresh(); const timer = setInterval(refresh, 1500);
    return () => { alive = false; clearInterval(timer); };
  }, []);
  const commit = async (patch: ResourcePolicyPatch) => {
    const rev = ++revision.current;
    const after = await save({ resource_policy: patch });
    if (rev === revision.current) setFailed(after ? null : patch);
  };
  return <>
    <ResourceNumber label={t('resources.memory')} hint={t('resources.memory_hint')} value={allocation.memory_mib / 1024}
      min={1} max={256} disabled={disabled} save={value => commit({ memory_mib: Math.round(value * 1024) })} />
    <CardGroupRow
      label={t('resources.processing')}
      hint={t('resources.processing_hint')}
      stacked
      disabled={disabled}
    >
      <SegmentedControl<'low' | 'balanced' | 'high'>
        value={policy.processing}
        ariaLabel={t('resources.processing')}
        disabled={disabled}
        fullWidth
        onValueChange={value => void commit({ processing: value })}
        options={(['low', 'balanced', 'high'] as const).map(value => ({ value, label: t('resources.' + value) }))}
      />
    </CardGroupRow>
    <ResourceNumber label={t('resources.disk')} hint={t('resources.disk_hint')} value={allocation.disk_cache_mib / 1024}
      min={.25} max={1024} disabled={disabled} save={value => commit({ disk_cache_mib: Math.round(value * 1024) })} />
    <CardGroupRow
      as="label"
      label={t('resources.background')}
      hint={t('resources.background_hint')}
      disabled={disabled}
    >
      <AppSwitch
        checked={policy.background_playback}
        disabled={disabled}
        ariaLabel={t('resources.background')}
        onCheckedChange={next => void commit({ background_playback: next })}
      />
    </CardGroupRow>
    {failed && <div className="settings-card-actions"><span className="settings-test-err" role="alert">{t('performance.save_failed')}</span>
      <Button variant="secondary" size="sm" onClick={() => void commit(failed)}>{t('performance.retry_save')}</Button></div>}
    {status && <p className="settings-card-note" role="status">{t(status.pressure === 'constrained' ? 'resources.constrained' : 'resources.normal')}
      {status.memory_mib !== null && <>{' '}{t('resources.usage', { used: (status.memory_mib / 1024).toFixed(1) })}</>}
      {status.waiting > 0 && <>{' '}{t('resources.waiting', { count: status.waiting })}</>}</p>}
  </>;
}
function ResourceNumber({ label, hint, value, min, max, disabled, save }: {
  label: string; hint: string; value: number; min: number; max: number; disabled: boolean; save(value: number): Promise<void>;
}) {
  const [draft, setDraft] = useState(value);
  const focused = useRef(false);
  useEffect(() => { if (!focused.current) setDraft(value); }, [value]);
  return <CardGroupRow
    label={label}
    hint={hint}
    disabled={disabled}
    controlClassName="settings-performance-value"
  >
    <AppNumberField value={draft} min={min} max={max} step={.25}
      ariaLabel={label} disabled={disabled} className="settings-input" format={{ maximumFractionDigits: 2 }}
      onFocus={() => { focused.current = true; }} onBlur={() => { focused.current = false; }}
      onValueChange={setDraft} onCommit={v => { if (v !== value) void save(v); }} />
    <span className="settings-slider-unit">GiB</span>
  </CardGroupRow>;
}
