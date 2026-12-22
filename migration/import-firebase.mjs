/**
 * Import de l'export Firebase Realtime Database vers Supabase.
 * Exécution : SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... node import-firebase.mjs export.json
 * La clé service_role ne doit JAMAIS être utilisée dans le navigateur.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { createClient } from '@supabase/supabase-js';

const input = process.argv[2] || '../blocus-c15ff-default-rtdb-state-export.json';
const url = process.env.SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !serviceKey) throw new Error('Définis SUPABASE_URL et SUPABASE_SERVICE_ROLE_KEY dans les variables d’environnement.');

const supabase = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
const raw = JSON.parse(await fs.readFile(input, 'utf8'));
const state = structuredClone(raw);
const report = { importedFiles: [], missingFiles: [], failedFiles: [] };

for (const synthesis of state.syntheses || []) {
  if (!synthesis.fileData) {
    if (synthesis.fileId && synthesis.filename) report.missingFiles.push({ id: synthesis.id, filename: synthesis.filename, reason: 'Aucun contenu fileData dans l’export JSON.' });
    delete synthesis.fileData;
    continue;
  }
  try {
    const bytes = Buffer.from(synthesis.fileData, 'base64');
    if (!bytes.length) throw new Error('Contenu Base64 vide ou invalide.');
    const safeName = (synthesis.filename || 'document.bin').replace(/[^a-zA-Z0-9._-]/g, '_');
    const storagePath = `syntheses/${synthesis.id}/${safeName}`;
    const { error } = await supabase.storage.from('blocus-files').upload(storagePath, bytes, {
      upsert: true,
      contentType: synthesis.fileType || 'application/octet-stream'
    });
    if (error) throw error;
    synthesis.storagePath = storagePath;
    report.importedFiles.push({ id: synthesis.id, filename: synthesis.filename, bytes: bytes.length, storagePath });
    delete synthesis.fileData;
  } catch (error) {
    report.failedFiles.push({ id: synthesis.id, filename: synthesis.filename, error: error.message });
  }
}

if (report.failedFiles.length) {
  await fs.writeFile('import-report.json', JSON.stringify(report, null, 2));
  throw new Error(`${report.failedFiles.length} fichier(s) n’ont pas été importés. Voir import-report.json. L’état SQL n’a pas encore été importé.`);
}

const { error } = await supabase.from('app_state').upsert({ id: 1, payload: state, updated_at: new Date().toISOString() });
if (error) throw error;
await fs.writeFile('import-report.json', JSON.stringify(report, null, 2));
console.log(`État importé. Fichiers transférés : ${report.importedFiles.length}. Fichiers sans contenu dans l’export : ${report.missingFiles.length}.`);
console.log('Rapport écrit dans import-report.json');
