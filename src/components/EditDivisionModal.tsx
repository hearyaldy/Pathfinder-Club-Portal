import React, { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { useClub } from '../context/ClubContext';
import { Division } from '../types/club';

interface EditDivisionModalProps {
  division: Division;
  onClose: () => void;
  onSaved: () => void;
}

type DivisionDetails = Pick<Division, 'name' | 'divisionNumber' | 'ageRange' | 'leaderName' | 'leaderPhone' | 'description'>;

export const EditDivisionModal: React.FC<EditDivisionModalProps> = ({ division, onClose, onSaved }) => {
  const { updateDivision } = useClub();
  const dialog = useRef<HTMLDialogElement>(null);
  const [details, setDetails] = useState<DivisionDetails>({
    name: division.name, divisionNumber: division.divisionNumber ?? '', ageRange: division.ageRange ?? '',
    leaderName: division.leaderName ?? '', leaderPhone: division.leaderPhone ?? '', description: division.description ?? '',
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (saving) return;
    if (!details.name.trim()) { setError('Division name is required.'); return; }
    setSaving(true);
    setError('');
    try {
      updateDivision(division.id, details);
      onSaved();
    } catch (err) {
      const code = (err as { code?: string })?.code;
      setError(code === 'permission-denied'
        ? 'Access was denied. Check that you are signed in with permission to edit this division.'
        : 'The division could not be saved. Check your connection and try again.');
    } finally { setSaving(false); }
  };
  const inputClass = 'mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-hidden focus:ring-2 focus:ring-blue-900';
  const fields = [
    ['name', 'Division name', 'text'], ['divisionNumber', 'Division number', 'text'],
    ['ageRange', 'Age range', 'text'], ['leaderName', 'Division leader name', 'text'], ['leaderPhone', 'Division leader phone', 'tel'],
  ] as const;

  return (
    <dialog ref={dialog} aria-labelledby="edit-division-title"
      onCancel={event => { event.preventDefault(); if (!saving) onClose(); }}
      className="m-auto w-[calc(100%_-_2rem)] max-w-lg max-h-[90vh] overflow-hidden rounded-2xl bg-white p-0 shadow-2xl backdrop:bg-slate-950/70 open:flex open:flex-col">
      <div className="flex shrink-0 items-center justify-between bg-blue-950 px-6 py-4 text-white">
        <div><h2 id="edit-division-title" className="text-base font-bold">Edit Division</h2></div>
        <button type="button" aria-label="Close division editor" disabled={saving} onClick={onClose} className="rounded p-1 hover:bg-blue-900 disabled:opacity-50"><X className="h-5 w-5" /></button>
      </div>
      <form onSubmit={save} className="overflow-y-auto p-6 space-y-4" aria-busy={saving}>
        {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p>}
        <fieldset disabled={saving} className="space-y-4 disabled:opacity-70">
          {fields.map(([key, label, type]) => (
            <label key={key} className="block text-xs font-semibold text-slate-700">{label}{key === 'name' ? ' *' : ''}
              <input className={inputClass} type={type} required={key === 'name'} value={details[key] ?? ''} onChange={e => setDetails(previous => ({ ...previous, [key]: e.target.value }))} />
            </label>
          ))}
          <label className="block text-xs font-semibold text-slate-700">Description
            <textarea className={inputClass} rows={3} value={details.description ?? ''} onChange={e => setDetails(previous => ({ ...previous, description: e.target.value }))} />
          </label>
          <div className="flex justify-end gap-2 border-t border-slate-200 pt-4">
            <button type="button" onClick={onClose} className="rounded-lg px-4 py-2 text-sm font-semibold text-slate-600">Cancel</button>
            <button type="submit" className="rounded-lg bg-blue-900 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800">{saving ? 'Saving…' : 'Save Division'}</button>
          </div>
        </fieldset>
      </form>
    </dialog>
  );
};
