'use strict';

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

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

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'method_not_allowed' });
  }
  const url = process.env.SUPABASE_URL || '';
  const publishableKey = process.env.SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_ANON_KEY || '';
  if (!url || !publishableKey) {
    return res.status(503).json({ error: 'supabase_not_configured' });
  }
  const legacy = process.env.RASTRO_LEGACY_ORGANIZATION_ID || '';
  const staging = stagingCapabilities(url);
  return res.status(200).json({ url, publishableKey,
    ...(UUID.test(legacy) ? {rastroLegacyOrganization:legacy.toLowerCase()} : {}), ...(staging ? {staging} : {}) });
};
