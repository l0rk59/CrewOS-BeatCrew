/** Sauvegarde scellée — écran (vague infinité, lot B).
 * Branche sealed-backup.ts : export chiffré double ouverture (passphrase
 * + code de secours affiché une fois), inventaire sans secret, restauration
 * à blanc avant toute écriture. Aucun secret n'est stocké. */
import { useRef, useState } from 'react';
import { passphraseStrength, restoreDryRun, sealText, unsealText } from '../../sync/sealed-backup';
import { copiesVerdict, rotationPlan, sealedInventory, type SealedInventory } from '../../sync/sealed-extensions';
import { MemoryVersionStore, parseSyncBundle } from '../../sync/engine';
import { db } from '../../state/db';
import { downloadFile } from './shared';
import './relay-panel.css';

const COPIES_KEY = 'crewos-sealed-copies';

function loadCopies(): Array<{ where: string; medium: string; offsite: boolean }> {
  try {
    const raw = JSON.parse(localStorage.getItem(COPIES_KEY) ?? '[]') as unknown;
    return Array.isArray(raw) ? raw as Array<{ where: string; medium: string; offsite: boolean }> : [];
  } catch { return []; }
}

export default function SealedBackupPanel({ onRestored }: { onRestored: () => void | Promise<void> }) {
  const [passphrase, setPassphrase] = useState('');
  const [recoveryCode, setRecoveryCode] = useState('');
  const [secret, setSecret] = useState('');
  const [pendingSealed, setPendingSealed] = useState('');
  const [inventory, setInventory] = useState<SealedInventory | null>(null);
  const [dryRunLines, setDryRunLines] = useState<string[]>([]);
  const [copies, setCopies] = useState(loadCopies);
  const [copyWhere, setCopyWhere] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  const strength = passphrase ? passphraseStrength(passphrase) : null;
  const verdict = copiesVerdict(copies);
  const rotation = inventory?.ok
    ? rotationPlan({
      inventory, passphraseChangedSince: false,
      recoveryCodeKept: Boolean(recoveryCode), lastVerifiedAt: null,
    })
    : null;

  const exportSealed = async () => {
    setBusy(true);
    try {
      const plain = await db.exportSyncBundle();
      const { sealed, recoveryCode: code } = await sealText(plain, passphrase, {
        label: 'synchro complète CrewOS+BeatCrew',
      });
      downloadFile(`crewos-sauvegarde-${new Date().toISOString().slice(0, 10)}.scelle.json`, sealed);
      setRecoveryCode(code ?? '');
      setPassphrase('');
      setMsg('Sauvegarde scellée exportée (historique complet, chiffrée AES-256-GCM). Note le code de secours ci-dessous MAINTENANT : il ne sera plus jamais affiché. Passphrase + code perdus = irrécupérable, personne ne peut rouvrir à ta place.');
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    } finally { setBusy(false); }
  };

  const readSealedFile = async (file: File) => {
    const text = await file.text();
    const inv = sealedInventory(text);
    setInventory(inv);
    setPendingSealed(inv.ok ? text : '');
    setDryRunLines([]);
    setMsg(inv.ok
      ? 'Enveloppe reconnue. Tape la passphrase OU le code de secours, puis « Restauration à blanc » pour voir ce que ça ferait, sans rien écrire.'
      : (inv.error ?? 'Fichier refusé.'));
  };

  const unsealToBundle = async (): Promise<string> => unsealText(pendingSealed, secret);

  const dryRun = async () => {
    setBusy(true);
    try {
      const plain = await unsealToBundle();
      const parsed = parseSyncBundle(plain);
      if (!parsed.ok) { setMsg(`Contenu déchiffré mais illisible : ${parsed.error} Rien n’a été écrit.`); return; }
      const store = new MemoryVersionStore();
      for (const v of await db.listAllVersions()) store.put(v);
      const report = restoreDryRun(store, parsed.versions);
      setDryRunLines([report.message]);
      setMsg('Restauration à blanc terminée : rien n’a été écrit. Si le bilan te convient, « Restaurer pour de vrai » fusionnera sans écraser.');
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    } finally { setBusy(false); }
  };

  const restore = async () => {
    setBusy(true);
    try {
      const plain = await unsealToBundle();
      const result = await db.importSyncBundle(plain);
      setSecret('');
      setMsg(`Sauvegarde restaurée et fusionnée : ${result.report.added} version(s) ajoutée(s), ${result.appliedProjects.length} projet(s) mis à jour, ${result.appliedSamples} sample(s). Conflits éventuels conservés dans l’historique, rien écrasé.`);
      await onRestored();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    } finally { setBusy(false); }
  };

  const addCopy = () => {
    const where = copyWhere.trim();
    if (!where) return;
    const next = [...copies, {
      where, medium: where.toLowerCase(),
      offsite: /cloud|drive|dropbox|famille|bureau|coffre/i.test(where),
    }];
    setCopies(next);
    localStorage.setItem(COPIES_KEY, JSON.stringify(next));
    setCopyWhere('');
  };

  return (
    <section className="panel" id="panneau-scellee" tabIndex={-1} aria-label="Sauvegarde scellée">
      <h2>🛡️ Sauvegarde scellée — double ouverture</h2>
      <p>
        Historique complet scellé sous <strong>passphrase + code de secours</strong> : oublier l’un
        n’est pas tout perdre si l’autre est gardé ailleurs. Les deux perdus = irrécupérable, dit
        franchement. Aucun secret n’est stocké dans l’app.
      </p>
      <div className="relay-grid">
        <div>
          <h3>Exporter</h3>
          <div className="form-row">
            <label>Passphrase de scellage
              <input value={passphrase} type="password" autoComplete="new-password"
                placeholder="phrase de 4-5 mots conseillée"
                onChange={(e) => setPassphrase(e.target.value)} />
            </label>
          </div>
          {strength && (
            <p role="status">
              Force estimée : <strong>{strength.verdict}</strong> (~{strength.bits} bits).
              {strength.advice.length ? ` ${strength.advice.join(' ')}` : ''}
            </p>
          )}
          <div className="relay-actions">
            <button type="button" className="btn primary" disabled={busy || passphrase.length < 10}
              onClick={() => void exportSealed()}>
              Sceller et exporter la sauvegarde
            </button>
          </div>
          {recoveryCode && (
            <p role="alert">
              Code de secours (affiché une seule fois, note-le ailleurs que sur cet appareil) :<br />
              <span className="relay-fingerprint relay-code">{recoveryCode}</span>
            </p>
          )}
        </div>
        <div>
          <h3>Restaurer</h3>
          <div className="relay-actions">
            <button type="button" className="btn" disabled={busy} onClick={() => fileRef.current?.click()}>
              Choisir un fichier .scelle.json
            </button>
            <input ref={fileRef} type="file" accept=".json,application/json" className="sr-only"
              aria-label="Choisir une sauvegarde scellée"
              onChange={(e) => { const f = e.target.files?.[0]; if (f) void readSealedFile(f); e.target.value = ''; }} />
          </div>
          {inventory?.ok && (
            <ul className="relay-lines">
              {inventory.lines.map((line) => <li key={line}>{line}</li>)}
              {rotation?.due && <li>Rotation conseillée : {rotation.reasons.join(' ; ')}. {rotation.gesture}</li>}
            </ul>
          )}
          <div className="form-row">
            <label>Passphrase ou code de secours
              <input value={secret} type="password" autoComplete="off"
                placeholder="CREW-… ou ta passphrase"
                onChange={(e) => setSecret(e.target.value)} />
            </label>
          </div>
          <div className="relay-actions">
            <button type="button" className="btn" disabled={busy || !pendingSealed || !secret}
              onClick={() => void dryRun()}>
              Restauration à blanc (sans écrire)
            </button>
            <button type="button" className="btn primary" disabled={busy || !pendingSealed || !secret}
              onClick={() => void restore()}>
              Restaurer pour de vrai
            </button>
          </div>
          {dryRunLines.map((line) => <p key={line} role="status">{line}</p>)}
        </div>
        <div className="relay-wide">
          <h3>Copies (règle 3-2-1)</h3>
          <ul className="relay-lines">
            {verdict.lines.map((line) => <li key={line}>{line}</li>)}
            {copies.map((c) => <li key={c.where}>Copie : {c.where}{c.offsite ? ' (hors site)' : ''}</li>)}
          </ul>
          <div className="form-row">
            <label>Où as-tu mis une copie ? (ex. clé USB, cloud chiffré, PC)
              <input value={copyWhere} onChange={(e) => setCopyWhere(e.target.value)} />
            </label>
            <button type="button" className="btn" disabled={!copyWhere.trim()} onClick={addCopy}>
              Noter cette copie
            </button>
          </div>
        </div>
      </div>
      {msg && <p role="status" className="sent-note">{msg}</p>}
    </section>
  );
}
