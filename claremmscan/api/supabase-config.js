'use strict';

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
  return res.status(200).json({ url, publishableKey,
    ...(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(legacy) ? {rastroLegacyOrganization:legacy.toLowerCase()} : {}) });
};
