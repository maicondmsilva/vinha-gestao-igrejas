'use client';
import {useEffect, useRef, useState, type FormEvent} from 'react';
import {kidsRelationships} from '../../shared/kids-reception';
import type {KidsAdmission} from '../lib/kids-operations';

type Props = {unitId: string; name: string; close: () => void; done: (child: KidsAdmission, guardian: string) => void};

/** Kids › Hoje › Criança nova: criança e responsável em um passo; em seguida abre a entrada já preenchida. */
export default function KidsQuickChild({unitId, name, close, done}: Props) {
  const dialog = useRef<HTMLDialogElement>(null),
    request = useRef(crypto.randomUUID());
  const [form, setForm] = useState({childName: name, birthDate: '', guardianName: '', phone: '', relationship: 'Mãe', care: ''}),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  const set = (key: keyof typeof form, value: string) => {
    request.current = crypto.randomUUID();
    setForm((f) => ({...f, [key]: value}));
  };
  async function save(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const p = new URLSearchParams({unit: unitId}),
        tenant = new URLSearchParams(location.search).get('tenant');
      if (tenant) p.set('tenant', tenant);
      const r = await fetch('/api/kids/quick?' + p, {
          method: 'POST',
          headers: {'Content-Type': 'application/json'},
          body: JSON.stringify({requestId: request.current, data: form}),
          signal: AbortSignal.timeout(20000),
        }),
        d = (await r.json()) as {error?: string; profileId?: string; guardianId?: string};
      if (!r.ok || !d.profileId || !d.guardianId) throw Error(d.error || 'Não foi possível cadastrar agora.');
      done(
        {id: d.profileId, name: form.childName.trim(), birthDate: form.birthDate, guardians: [{id: d.guardianId, name: form.guardianName.trim()}]},
        d.guardianId,
      );
    } catch (e) {
      setError(e instanceof Error && e.name !== 'TimeoutError' ? e.message : 'A conexão demorou. Tente de novo.');
      setBusy(false);
    }
  }
  const field = (label: string, key: keyof typeof form, extra: Record<string, unknown> = {}) => (
    <label>
      {label}
      <input value={form[key]} onChange={(e) => set(key, e.target.value)} maxLength={160} {...extra} />
    </label>
  );
  return (
    <dialog
      ref={dialog}
      className="ko-dialog"
      aria-label="Criança nova"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close();
      }}
    >
      <form onSubmit={save}>
        <div className="ko-dialog-head">
          <h2>Criança nova</h2>
          <button type="button" aria-label="Fechar formulário" disabled={busy} onClick={close}>
            ×
          </button>
        </div>
        <div className="ko-dialog-body">
          {error && (
            <div className="ko-error" role="alert">
              {error}
            </div>
          )}
          <fieldset disabled={busy}>
            <div className="ko-form-grid">
              {field('Nome da criança', 'childName', {required: true, minLength: 2})}
              {field('Nascimento', 'birthDate', {type: 'date', required: true})}
              {field('Responsável que trouxe', 'guardianName', {required: true, minLength: 2})}
              {field('Telefone com DDD', 'phone', {type: 'tel', required: true, maxLength: 20})}
              <label>
                Parentesco
                <select value={form.relationship} onChange={(e) => set('relationship', e.target.value)}>
                  {kidsRelationships.map((r) => (
                    <option key={r}>{r}</option>
                  ))}
                </select>
              </label>
              {field('Alergias ou cuidados (opcional)', 'care', {maxLength: 1000})}
            </div>
          </fieldset>
        </div>
        <div className="ko-dialog-footer">
          <button type="button" onClick={close} disabled={busy}>
            Cancelar
          </button>
          <button className="ko-primary" type="submit" disabled={busy}>
            {busy ? 'Salvando…' : 'Salvar e registrar entrada'}
          </button>
        </div>
      </form>
    </dialog>
  );
}
