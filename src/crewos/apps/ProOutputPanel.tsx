/** Sortie pro — écran livraison (vague infinité, lot B).
 * Branche distributor.ts + pro-extensions.ts : profils génériques,
 * contrôle de livraison, verdicts plateformes, rétroplanning, fiche
 * pitch et paquet métadonnées. Aucun code fabriqué, aucun prix promis,
 * instrumental zxx, aucune parole. */
import { useMemo, useState } from 'react';
import {
  DELIVERY_PROFILES, deliveryCheck, deliveryProfile, metadataPack, releaseTimeline,
} from '../../release/distributor';
import {
  pitchSheet, platformSummaryLines, releaseDateAdvice,
} from '../../release/pro-extensions';
import { downloadFile } from './shared';
import { resolveArtistName } from '../../state/settings';
import './relay-panel.css';
import { Btn } from '../../ui/Chip';

export default function ProOutputPanel() {
  const [title, setTitle] = useState('');
  const [artist, setArtist] = useState(() => resolveArtistName());
  const [genre, setGenre] = useState('');
  const [profileId, setProfileId] = useState(DELIVERY_PROFILES[0]!.id);
  const [releaseDate, setReleaseDate] = useState('');
  const [upc, setUpc] = useState('');
  const [isrc, setIsrc] = useState('');
  const [label, setLabel] = useState('');
  const [lufs, setLufs] = useState('');
  const [truePeak, setTruePeak] = useState('');
  const [msg, setMsg] = useState('');

  const profile = deliveryProfile(profileId);
  const meta = useMemo(() => ({
    title: title.trim() || 'Sans titre', artist: artist.trim() || resolveArtistName(),
    genre: genre.trim() || undefined, releaseDate: releaseDate || undefined,
    upc: upc.trim() || undefined, isrc: isrc.trim() || undefined,
    label: label.trim() || undefined,
  }), [title, artist, genre, releaseDate, upc, isrc, label]);

  const measuredLufs = lufs.trim() === '' ? undefined : Number(lufs);
  const measuredPeak = truePeak.trim() === '' ? undefined : Number(truePeak);
  const hasMeasure = measuredLufs !== undefined && Number.isFinite(measuredLufs)
    && measuredPeak !== undefined && Number.isFinite(measuredPeak);

  const check = deliveryCheck(meta, {
    format: 'wav', sampleRate: 44100, bitDepth: 24, coverSize: 3000,
    durationSec: 180,
    ...(hasMeasure ? { measuredLufs, truePeakDb: measuredPeak } : {}),
  }, profile);
  const timeline = releaseDate ? releaseTimeline(releaseDate, profile) : null;
  const advice = releaseDate ? releaseDateAdvice(releaseDate, profileId) : null;
  const pitch = pitchSheet({ ...meta, genre: meta.genre });

  const exportPack = () => {
    downloadFile(
      `${meta.title.replace(/[^\w-]+/g, '_')}-metadonnees.json`,
      JSON.stringify(metadataPack(meta), null, 2),
    );
    setMsg('Paquet métadonnées exporté : à recopier chez le distributeur (ce n’est pas un fichier DDEX officiel). ISRC/UPC absents restent absents : le distributeur les attribue.');
  };

  return (
    <section className="panel" id="panneau-sortie-pro" tabIndex={-1} aria-label="Sortie pro : livraison distributeur">
      <h2>🚀 Sortie pro — livraison, plateformes, rétroplanning</h2>
      <p className="muted">
        Profils génériques du marché, pas les conditions contractuelles d’un distributeur nommé :
        à confirmer chez celui que tu choisiras. Instrumental, langue zxx, aucune parole, mention
        IA déclarée.
      </p>
      <div className="relay-grid">
        <div>
          <div className="form-row">
            <label>Titre
              <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Titre du morceau" />
            </label>
            <label>Artiste
              <input value={artist} onChange={(e) => setArtist(e.target.value)} />
            </label>
            <label>Genre
              <input value={genre} onChange={(e) => setGenre(e.target.value)} placeholder="rap, afro, flamenco…" />
            </label>
            <label>Profil de livraison
              <select value={profileId} onChange={(e) => setProfileId(e.target.value)}>
                {DELIVERY_PROFILES.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
              </select>
            </label>
            <label>Date de sortie visée
              <input type="date" value={releaseDate} onChange={(e) => setReleaseDate(e.target.value)} />
            </label>
            <label>Label (optionnel)
              <input value={label} onChange={(e) => setLabel(e.target.value)} />
            </label>
            <label>UPC/EAN (si attribué)
              <input value={upc} inputMode="numeric" onChange={(e) => setUpc(e.target.value)} placeholder="jamais inventé ici" />
            </label>
            <label>ISRC (si attribué)
              <input value={isrc} onChange={(e) => setIsrc(e.target.value)} placeholder="FR-XXX-26-00001" />
            </label>
            <label>LUFS mesuré (relu après export)
              <input value={lufs} inputMode="decimal" onChange={(e) => setLufs(e.target.value)} placeholder="-14.0" />
            </label>
            <label>True-peak mesuré (dBTP)
              <input value={truePeak} inputMode="decimal" onChange={(e) => setTruePeak(e.target.value)} placeholder="-1.0" />
            </label>
          </div>
          <p className="muted">{profile.note}</p>
          <div className="relay-actions">
            <Btn cls="primary" onClick={exportPack}>
              Exporter le paquet métadonnées
            </Btn>
          </div>
        </div>
        <div>
          <h3>Contrôle de livraison</h3>
          <p role="status"><strong>{check.message}</strong></p>
          <ul className="relay-checks">
            {check.checks.map((c) => (
              <li key={c.label}>
                <span className="pill" data-status={c.status}>
                  {c.status === 'ok' ? 'OK' : c.status === 'warning' ? 'À savoir' : 'Bloqueur'}
                </span>
                <span><strong>{c.label}</strong> — {c.detail}</span>
              </li>
            ))}
          </ul>
          {hasMeasure && (
            <>
              <h3>Ce que les plateformes feront du master</h3>
              <ul className="relay-lines">
                {platformSummaryLines(measuredLufs, measuredPeak).map((line) => <li key={line}>{line}</li>)}
              </ul>
            </>
          )}
          {!hasMeasure && (
            <p className="muted">Renseigne LUFS + true-peak mesurés (relus après export) pour les verdicts par plateforme — rien n’est estimé sans mesure.</p>
          )}
        </div>
        {(timeline || advice) && (
          <div className="relay-wide">
            <h3>Rétroplanning</h3>
            {advice && <p role="status">{advice.verdict}</p>}
            {timeline && (
              <ul className="relay-lines">
                {timeline.milestones.map((m) => (
                  <li key={m.label}>
                    <strong>{m.date}</strong> — {m.label}
                    {m.status === 'passe' ? ' (échéance passée, dite franchement)' : m.status === 'aujourdhui' ? ' (aujourd’hui)' : ''}
                    {' · '}{m.detail}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
        <div className="relay-wide">
          <h3>Fiche pitch (sans paroles)</h3>
          <ul className="relay-lines">
            {pitch.lines.map((line) => <li key={line}>{line}</li>)}
          </ul>
        </div>
      </div>
      {msg && <p role="status" className="sent-note">{msg}</p>}
    </section>
  );
}
