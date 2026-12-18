import { copperModuleProfile } from './cabling';
import { PreventiveHistory } from './PreventiveOptics';
import { OnuPowerComparison, PonPowerOverview } from './OpticalPowerPanel';
import { useEffect, useMemo, useState } from 'react';
import { History, Loader2, Save, Signal, X, Cpu } from 'lucide-react';
import { requestPortDetail, updatePortOptical, type PortDetail, type PortOpticalUpdate, type Inventory } from './inventory';

const fmt = (value: number | null, digits = 2) => value === null
  ? '—'
  : value.toLocaleString('pt-BR', { minimumFractionDigits: digits, maximumFractionDigits: digits });

function valueText(value: unknown): string {
  if (value === null || value === undefined) return '—';
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

function numberValue(value: string): number | null {
  if (value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export function PortDetail({ portId, onClose, onSaved, inventory }: {
  portId: number;
  inventory?: Inventory | null;
  onClose: () => void;
  onSaved: (detail: PortDetail) => void;
}) {
  const [detail, setDetail] = useState<PortDetail | null>(null);
  const [form, setForm] = useState<PortOpticalUpdate | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [refreshingRx, setRefreshingRx] = useState(false);

  useEffect(() => {
    let active = true;
    requestPortDetail(portId).then((data) => {
      if (!active) return;
      setDetail(data);
      setForm({
        technology: data.port.technology,
        media: data.port.media,
        connector: data.port.connector,
        tx_class: data.port.tx_class,
        ...(data.module_profiles && data.module_profiles.length > 0 ? {
          module_profile_code: data.port.module_profile_code ?? null,
          module_form_factor: data.port.module_form_factor ?? null,
          module_part_number: data.port.module_part_number ?? null,
        } : {}),
        tx_power_dbm: data.port.tx_power_dbm,
        rx_power_dbm: data.port.rx_power_dbm,
        min_rx_dbm: data.port.min_rx_dbm,
        max_loss_db: data.port.max_loss_db,
        zabbix_item_key: data.port.zabbix_item_key,
        ...(data.port.zabbix_rx_key !== undefined ? {zabbix_rx_key:data.port.zabbix_rx_key,zabbix_tx_key:data.port.zabbix_tx_key??null} : {}),
        zabbix_metric_role: data.port.zabbix_metric_role,
        zabbix_max_age_seconds: data.port.zabbix_max_age_seconds,
        revision: data.port.revision,
        note: data.port.notes,
      });
    }).catch((failure: unknown) => {
      if (active) setError(failure instanceof Error ? failure.message : 'Não foi possível carregar a porta.');
    });
    return () => { active = false; };
  }, [portId]);

  function update<K extends keyof PortOpticalUpdate>(field: K, value: PortOpticalUpdate[K]) {
    setForm((current) => current ? { ...current, [field]: value } : current);
  }

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (!detail || !form) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const next = await updatePortOptical(detail.port.id, form);
      setDetail(next);
      setForm({ ...form, revision: next.port.revision, note: next.port.notes });
      setNotice(copperModuleProfile(next.port.module_profile_code) ? 'Módulo RJ45 salvo.' : 'Configuração óptica salva.');
      onSaved(next);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Não foi possível salvar a porta.');
    } finally {
      setBusy(false);
    }
  }

  async function refreshRx() {
    if (!detail || refreshingRx) return;
    const { id, revision } = detail.port;
    setRefreshingRx(true);
    setError('');
    try {
      const next = await requestPortDetail(id);
      setDetail(current => current?.port.id === id && current.port.revision === revision ? { ...current,
        onu_rx: current.port.revision === next.port.revision ? next.onu_rx : null,
        zabbix: current.port.revision === next.port.revision ? next.zabbix : null,
      } : current);
    } catch {
      setDetail(current => current?.port.id === id && current.port.revision === revision ? { ...current, onu_rx: null } : current);
      setError('Não foi possível atualizar a leitura RX.');
    } finally {
      setRefreshingRx(false);
    }
  }

  const powerInventory = useMemo(() => inventory && detail ? {
    ...inventory, ports: inventory.ports.map(port => port.id === detail.port.id ? detail.port : port)
  } : null, [inventory, detail]);

  if (!detail || !form) {
    return <aside className="inventory-panel" aria-label="Carregando porta">
      <div className="inventory-head">
        <div className="inventory-heading-icon"><Signal size={20} /></div>
        <div><h2>Porta óptica</h2><p>Carregando dados…</p></div>
        <button type="button" className="plain-button" aria-label="Fechar detalhes" onClick={onClose}><X size={20} /></button>
      </div>
      <div className="inventory-body inv-stack"><Loader2 className="spin" size={18} /> Carregando…</div>
    </aside>;
  }

  const { port, asset, site, service, zabbix, history } = detail;
  const moduleProfiles = detail.module_profiles ?? [];
  const installed = moduleProfiles.find(p => p.code === port.module_profile_code);
  const selectedModule = moduleProfiles.find(p => p.code === form.module_profile_code);
  const installedCopper = copperModuleProfile(installed?.code);
  const selectedCopper = copperModuleProfile(selectedModule?.code);
  const formats = [...new Set(moduleProfiles.map(p => p.form_factor))];
  const filteredProfiles = moduleProfiles.filter(p => !form.module_form_factor || p.form_factor === form.module_form_factor);

  return <aside className="inventory-panel port-detail" aria-label="Informações da porta">
    <div className="inventory-head">
      <div className="inventory-heading-icon"><Signal size={20} /></div>
      <div>
        <h2>Informações da porta</h2>
        <p>{asset?.code ?? 'Equipamento'} · {port.label}{site ? ` · ${site.code}` : ''}</p>
      </div>
      <button type="button" className="plain-button" aria-label="Fechar detalhes" onClick={onClose}><X size={20} /></button>
    </div>
    <div className="inventory-body inv-stack">
      {error && <p className="inv-error" role="alert">{error}</p>}
      {notice && <p className="inv-success" role="status">{notice}</p>}

      <section className="inv-record" aria-label="Resumo óptico">
        <div className="inv-record-title"><strong>{installedCopper ? 'ETHERNET · COBRE RJ45' : port.technology.toUpperCase() + ' · ' + port.media.toUpperCase()}</strong></div>
        {moduleProfiles.length > 0 && <p>{installedCopper ? 'Módulo RJ45' : 'Módulo óptico'} <strong>{installed?.label ?? 'Não informado'}</strong>
          {installed?.nominal_reach_m && <> · até {installed.nominal_reach_m / 1000} km nominal</>}
          {port.module_part_number && <> · {port.module_part_number}</>}</p>}
        {!installedCopper && <><p>Conector <strong>{port.connector ?? '—'}</strong> · classe <strong>{port.tx_class ?? '—'}</strong></p>
        <p>TX <strong>{fmt(port.tx_power_dbm)} dBm</strong> · RX configurado <strong>{fmt(port.rx_power_dbm)} dBm</strong></p>
        <p>Mínimo RX <strong>{fmt(port.min_rx_dbm)} dBm</strong> · perda máxima <strong>{fmt(port.max_loss_db)} dB</strong></p></>}
        {service && <p>Serviço <strong>{service.code}</strong> · {service.customer_code ?? 'sem cliente'}</p>}
        {!asset && <p className="inv-muted">Equipamento não encontrado.</p>}
      </section>

      {powerInventory && port.kind === 'pon' && asset?.kind === 'olt' &&
        <><PonPowerOverview data={powerInventory} portId={port.id} />
          <PreventiveHistory pon={port.id} /></>}
      {powerInventory && asset?.kind === 'ont' && port.kind === 'optical' && port.direction === 'in' &&
        <OnuPowerComparison data={powerInventory} port={port} sample={detail.onu_rx}
          onRefresh={() => void refreshRx()} refreshing={busy || refreshingRx} />}
      <section className="inv-record" aria-label="Leitura do Zabbix">
        <div className="inv-record-title"><strong>Zabbix</strong>
          {zabbix && <span className={`state-dot ${zabbix.quality}`}>{zabbix.quality}</span>}
        </div>
        {!zabbix && <p className="inv-muted">Nenhuma chave do Zabbix configurada para esta porta.</p>}
        {zabbix && !zabbix.available && <p className="inv-muted">{zabbix.reason ?? 'Leitura indisponível.'}</p>}
        {zabbix && zabbix.value !== null && zabbix.value !== undefined && <p>
          {fmt(zabbix.value)} {zabbix.units ?? ''} · {zabbix.host ?? 'host desconhecido'}
          {zabbix.sample_at ? ` · ${new Date(zabbix.sample_at * 1000).toLocaleString('pt-BR')}` : ''}
        </p>}
        {zabbix?.item_key && <p className="inv-muted">Item: <code>{zabbix.item_key}</code> · papel: {zabbix.role ?? '—'}</p>}
      </section>

      <form className="inv-stack" onSubmit={save}>
        {moduleProfiles.length > 0 && <div className="inv-form" aria-label="Módulo óptico">
          <h3 className="inv-section-title"><Cpu size={16} /> Módulo óptico ou RJ45 da porta</h3>
          <div className="inv-grid">
            <label>Formato aprovado para a porta<select value={form.module_form_factor ?? ''} onChange={e => {
              const factor = e.target.value || null;
              setForm(current => current ? {...current, module_form_factor: factor,
                ...((factor && selectedModule && selectedModule.form_factor !== factor) ?
                  {module_profile_code: null, module_part_number: null} : {})} : current);
            }}>
              <option value="">Não informado (conferir equipamento)</option>
              {formats.map(factor => <option key={factor} value={factor}>{factor}</option>)}
            </select></label>
            <label>Perfil do módulo óptico<select value={form.module_profile_code ?? ''} onChange={e => {
              const code = e.target.value || null;
              setForm(current => current ? {...current, module_profile_code: code,
                ...(copperModuleProfile(code) ? {module_form_factor: moduleProfiles.find(profile => profile.code === code)?.form_factor ?? null} : {}),
                ...(current.module_profile_code !== code ? {module_part_number: null} : {})} : current);
            }}>
              <option value="">Não informado / sem módulo documentado</option>
              {filteredProfiles.map(profile => <option key={profile.code} value={profile.code}>{profile.label}{profile.nominal_reach_m ? ` · até ${profile.nominal_reach_m / 1000} km nominal` : ''}</option>)}
            </select></label>
            <label>Fabricante, modelo ou P/N<input disabled={!form.module_profile_code} maxLength={160}
              value={form.module_part_number ?? ''} onChange={e => update('module_part_number', e.target.value || null)}
              placeholder="Ex.: código da etiqueta do transceptor" /></label>
          </div>
          {selectedModule?.commercial && <p role="note" className="pop-warning">Designação comercial: confirme a ficha técnica do fabricante. Não é uma classe ou alcance garantido pelo Maps NOC.</p>}
          {selectedCopper && <p role="note" className="pop-warning">Saída Ethernet RJ45. Confira se a gaiola aceita o módulo, as taxas, a dissipação de calor e o alcance do modelo. Para registrar, use Cabo Ethernet no rack. O módulo não fornece PoE nem ativa monitoramento por si só.</p>}
          {!selectedCopper && <p className="inv-muted">Seleção documental, não configuração do equipamento. Confirme suporte da placa/porta, versão, polaridade, comprimento de onda, conector e limites ópticos. O alcance nominal é apenas referência de catálogo. A escolha não dimensiona o enlace nem preenche potência ou medições.</p>}
        </div>}
        {!selectedCopper && <div className="inv-form">
          <div className="inv-grid">
            <label>Tecnologia<input required maxLength={80} value={form.technology ?? ''} onChange={e => update('technology', e.target.value)} /></label>
            <label>Mídia<input required maxLength={80} value={form.media ?? ''} onChange={e => update('media', e.target.value)} /></label>
            <label>Conector<input maxLength={80} value={form.connector ?? ''} onChange={e => update('connector', e.target.value)} /></label>
            <label>Classe TX<input maxLength={80} value={form.tx_class ?? ''} onChange={e => update('tx_class', e.target.value)} /></label>
          </div>
          <div className="inv-grid">
            <label>TX (dBm)<input type="number" step="0.01" value={form.tx_power_dbm ?? ''} onChange={e => update('tx_power_dbm', numberValue(e.target.value))} /></label>
            <label>RX configurado (dBm)<input type="number" step="0.01" value={form.rx_power_dbm ?? ''} onChange={e => update('rx_power_dbm', numberValue(e.target.value))} /></label>
            <label>Mínimo RX (dBm)<input type="number" step="0.01" value={form.min_rx_dbm ?? ''} onChange={e => update('min_rx_dbm', numberValue(e.target.value))} /></label>
            <label>Perda máxima (dB)<input type="number" step="0.01" value={form.max_loss_db ?? ''} onChange={e => update('max_loss_db', numberValue(e.target.value))} /></label>
          </div>
        </div>}

        <div className="inv-form">
          <h3 className="inv-section-title"><History size={16} /> Zabbix</h3>
          <div className="inv-grid">
            <label>Chave do item<input maxLength={512} value={form.zabbix_item_key ?? ''} onChange={e => update('zabbix_item_key', e.target.value)} placeholder="optical.rx" /></label>
            <label>Papel da métrica<select value={form.zabbix_metric_role ?? ''} onChange={e => update('zabbix_metric_role', e.target.value || null)}>
              <option value="">Selecione</option>
              <option value="tx_power">Potência de transmissão</option>
              <option value="rx_power">Potência recebida</option>
              <option value="pon_state">Estado PON</option>
              <option value="availability">Disponibilidade</option>
              <option value="interface_state">Estado da interface (1 online / 2 offline)</option>
            </select></label>
            {['olt','switch','router','ont','server','equipment'].includes(detail.asset?.kind??'') && <>
              <label>Chave de tráfego RX<input maxLength={512} value={form.zabbix_rx_key??''} onChange={e=>update('zabbix_rx_key',e.target.value||null)} placeholder="Chave exata do item em bps" /></label>
              <label>Chave de tráfego TX<input maxLength={512} value={form.zabbix_tx_key??''} onChange={e=>update('zabbix_tx_key',e.target.value||null)} placeholder="Chave exata do item em bps" /></label>
            </>}
            <label>Validade (s)<input type="number" min={30} max={86400} value={form.zabbix_max_age_seconds ?? 300}
              onChange={e => update('zabbix_max_age_seconds', Number(e.target.value))} /></label>
          </div>
          <p className="inv-muted">Para LEDs, use a chave exata do item de estado operacional da interface (convenção IF-MIB: 1 up, 2 down). Não use ping, potência ou tráfego. As PONs também usam os mapeamentos por template do Zabbix. RX/TX devem ser taxas por segundo (bps ou Bps), não contadores acumulados; a chave exata prevalece sobre mapeamento por template.</p>
        </div>

        <div className="inv-form">
          <label className="inv-section-title">Comentário<textarea rows={3} maxLength={8000} value={form.note ?? ''}
            onChange={e => update('note', e.target.value)} /></label>
        </div>

        {error && <p className="inv-error" role="alert">{error}</p>}
        <div className="inv-actions">
          <button type="button" className="inv-secondary" onClick={onClose}>Cancelar</button>
          <button className="inv-primary" type="submit" disabled={busy}>
            {busy ? <Loader2 size={16} className="spin" /> : <Save size={16} />}
            {busy ? 'Salvando…' : 'Salvar'}
          </button>
        </div>
      </form>

      <section className="inv-stack" aria-label="Histórico da porta">
        <h3 className="inv-section-title"><History size={16} /> Histórico</h3>
        {!history.length && <p className="inv-muted">Nenhuma alteração registrada.</p>}
        {history.map((item) => <article className="inv-record" key={item.id}>
          <div className="inv-record-title">
            <strong>{item.action === 'comment' ? 'Comentário' : 'Alteração'}</strong>
            <small>{new Date(item.changed_at).toLocaleString('pt-BR')}</small>
          </div>
          <p>{item.field ? `Campo ${item.field}: ${valueText(item.old_value)} → ${valueText(item.new_value)}` : 'Registro de alteração.'}</p>
          {item.note && <p className="inv-notes">{item.note}</p>}
        </article>)}
      </section>
    </div>
  </aside>;
}