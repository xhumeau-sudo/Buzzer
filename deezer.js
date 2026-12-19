'use strict';
/*
 * Blind test via l'API publique de Deezer : on retrouve chaque morceau de la playlist,
 * puis on sert un extrait de 30 s toujours frais (les liens d'extrait expirent).
 */
const fs = require('fs');
const path = require('path');

const API = 'https://api.deezer.com';
const TIMEOUT_MS = 8000;

class Deezer {
  constructor({ dataDir, fetchImpl = globalThis.fetch, log = console } = {}) {
    this.cacheFile = path.join(dataDir, 'deezer-cache.json');
    this.fetch = fetchImpl;
    this.log = log;
    this.cache = {};
    try { this.cache = JSON.parse(fs.readFileSync(this.cacheFile, 'utf8')); } catch { /* premier lancement */ }
    this.online = null; // null = pas encore testé
  }

  key(t) { return `${t.artist}|${t.title}`.toLowerCase(); }

  save() {
    try { fs.writeFileSync(this.cacheFile, JSON.stringify(this.cache, null, 1)); } catch (e) { this.log.warn('[deezer] cache non enregistré :', e.message); }
  }

  async get(url) {
    const res = await this.fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS), headers: { 'Accept-Language': 'fr' } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = await res.json();
    if (json && json.error) throw new Error(json.error.message || 'erreur Deezer');
    return json;
  }

  // Retrouve les morceaux de la playlist ; appelle onTrack pour chacun dès qu'il est prêt.
  async resolveAll(playlist, onTrack) {
    let changed = false;
    for (const t of playlist) {
      const k = this.key(t);
      let hit = this.cache[k];
      if (!hit || (hit.miss && Date.now() - hit.miss > 7 * 864e5)) {
        try {
          const q = encodeURIComponent(`artist:"${t.artist}" track:"${t.title}"`);
          let json = await this.get(`${API}/search?q=${q}&limit=5`);
          if (!json.data || !json.data.length) json = await this.get(`${API}/search?q=${encodeURIComponent(`${t.artist} ${t.title}`)}&limit=5`);
          const found = (json.data || []).find((d) => d.preview) || null;
          hit = found ? { id: found.id } : { miss: Date.now() };
          this.online = true;
        } catch (e) {
          if (this.online !== false) this.log.warn(`[deezer] injoignable (${e.message}) : le blind test utilisera seulement les MP3 locaux.`);
          this.online = false;
          break;
        }
        this.cache[k] = hit;
        changed = true;
        await new Promise((r) => setTimeout(r, 150)); // reste sous la limite de 50 requêtes / 5 s
      }
      if (hit && hit.id) onTrack({ ...t, deezerId: hit.id });
    }
    if (changed) this.save();
  }

  // URL d'extrait toujours valide pour un morceau.
  async previewUrl(id) {
    const json = await this.get(`${API}/track/${encodeURIComponent(id)}`);
    if (!json.preview) throw new Error('pas d’extrait disponible');
    this.online = true;
    return json.preview;
  }
}

module.exports = { Deezer };
