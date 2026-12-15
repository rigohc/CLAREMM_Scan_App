'use strict';

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const { observeResponse } = require('../lib/http-diagnostics.js');

function isPublicKey(key) {
  if (/^sb_publishable_[A-Za-z0-9_-]+$/.test(key)) return true;
  if (!/^[\w-]+\.[\w-]+\.[\w-]+$/.test(key)) return false;
  try { return JSON.parse(Buffer.from(key.split('.')[1], 'base64url')).role === 'anon'; }
  catch { return false; }
}

function stagingCapabilities(url) {
  if (process.env.RASTRO_ENVIRONMENT !== 'staging') return undefined;
  let project;
  try { project = new URL(url); } catch { return undefined; }
  if (project.protocol !== 'https:' || project.host !== process.env.RASTRO_STAGING_SUPABASE_HOST || project.pathname !== '/' ||
      project.username || project.password || project.search || project.hash) return undefined;
  const organizations = (process.env.RASTRO_STAGING_ORGANIZATIONS || '').split(',').map(value=>value.trim().toLowerCase()).filter(Boolean);
  if (!organizations.length || organizations.length>30 || organizations.some(id=>!UUID.test(id))) return undefined;
  const capabilities = (process.env.RASTRO_STAGING_CAPABILITIES || '').split(',').map(value=>value.trim());
  return { organizations:[...new Set(organizations)], capabilities:['catalog','scan','labels','operations'].filter(value=>capabilities.includes(value)) };
}

function pilotCapabilities(url) {
  let project;
  try { project = new URL(url); } catch { return null; }
  const organization = (process.env.RASTRO_PILOT_ORGANIZATION_ID || '').trim().toLowerCase();
  if (project.protocol !== 'https:' || project.host !== process.env.RASTRO_PILOT_SUPABASE_HOST ||
      project.pathname !== '/' || project.username || project.password || project.search || project.hash || !UUID.test(organization)) return null;
  const ready = process.env.RASTRO_PILOT_SCHEMA_READY === '1';
  const managed = ready && process.env.RASTRO_PILOT_ADOPTED === '1';
  const requested = (process.env.RASTRO_PILOT_CAPABILITIES || '').split(',').map(value => value.trim());
  const capabilities = ready ? ['catalog','normalized','scan','labels','operations'].filter(value => requested.includes(value)) : [];
  if (ready && !managed) capabilities.push('reports');
  const drafts = process.env.RASTRO_PILOT_SCAN_DRAFTS;
  if (drafts === '1' || (drafts !== '0' && process.env.VERCEL_ENV === 'production')) capabilities.push('scan-drafts');
  return { organization, capabilities, managed, workerReady: managed && process.env.RASTRO_PILOT_WORKER_READY === '1' };
}

module.exports = observeResponse('supabase-config', async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'method_not_allowed' });
  }
  const url = process.env.SUPABASE_URL || '';
  const publishableKey = process.env.SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_ANON_KEY || '';
  if (!url || !isPublicKey(publishableKey)) {
    return res.status(503).json({ error: 'supabase_not_configured' });
  }
  const legacy = process.env.RASTRO_LEGACY_ORGANIZATION_ID || '';
  const staging = stagingCapabilities(url);
  const pilot = process.env.RASTRO_ENVIRONMENT === 'pilot' ? pilotCapabilities(url) : undefined;
  if (pilot === null) return res.status(503).json({ error: 'pilot_not_configured' });
  return res.status(200).json({ url, publishableKey,
    ...(UUID.test(legacy) ? {rastroLegacyOrganization:legacy.toLowerCase()} : {}), ...(staging ? {staging} : {}), ...(pilot ? {pilot} : {}) });
});
module.exports.pilotCapabilities = pilotCapabilities;
