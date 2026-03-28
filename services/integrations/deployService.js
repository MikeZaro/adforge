const { getEmailConfig } = require('./emailService');

async function deployToRender(name, repoDir, type) {
  const emailConfig = getEmailConfig();
  if (!emailConfig || !emailConfig.render_api_key) {
    console.log('[render] No API key configured — skipping deploy');
    return null;
  }

  const https = require('https');

  function renderApi(method, endpoint, body) {
    return new Promise((resolve, reject) => {
      const data = body ? JSON.stringify(body) : null;
      const options = {
        hostname: 'api.render.com',
        path: `/v1${endpoint}`,
        method,
        headers: {
          'Authorization': `Bearer ${emailConfig.render_api_key}`,
          'Content-Type': 'application/json',
          ...(data ? { 'Content-Length': Buffer.byteLength(data) } : {})
        }
      };

      const req = https.request(options, (res) => {
        let body = '';
        res.on('data', d => body += d);
        res.on('end', () => {
          try { resolve({ status: res.statusCode, data: JSON.parse(body) }); }
          catch (e) { resolve({ status: res.statusCode, data: body }); }
        });
      });
      req.on('error', reject);
      if (data) req.write(data);
      req.end();
    });
  }

  try {
    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').substring(0, 40);

    if (type === 'static') {
      console.log(`[render] Static site deploy for ${name} — manual step needed`);
      return { url: `https://${slug}.onrender.com`, manual: true, slug };
    } else {
      console.log(`[render] Web service deploy for ${name}`);
      return { url: `https://${slug}.onrender.com`, manual: true, slug };
    }
  } catch (e) {
    console.error('[render] Deploy failed:', e.message);
    return null;
  }
}

/**
 * Suspend a Render service (stops billing, can be resumed).
 */
async function suspendRenderService(serviceId) {
  const emailConfig = getEmailConfig();
  if (!emailConfig || !emailConfig.render_api_key) {
    console.log('[render] No API key — cannot suspend');
    return { ok: false, reason: 'no_api_key' };
  }

  const https = require('https');
  return new Promise((resolve, reject) => {
    const options = {
      hostname: 'api.render.com',
      path: `/v1/services/${serviceId}/suspend`,
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${emailConfig.render_api_key}`,
        'Content-Type': 'application/json'
      }
    };
    const req = https.request(options, (res) => {
      let body = '';
      res.on('data', d => body += d);
      res.on('end', () => {
        console.log(`[render] Suspend ${serviceId}: status ${res.statusCode}`);
        resolve({ ok: res.statusCode >= 200 && res.statusCode < 300, status: res.statusCode });
      });
    });
    req.on('error', (e) => { console.error('[render] Suspend failed:', e.message); resolve({ ok: false, error: e.message }); });
    req.end();
  });
}

/**
 * Delete a Render service permanently.
 */
async function deleteRenderService(serviceId) {
  const emailConfig = getEmailConfig();
  if (!emailConfig || !emailConfig.render_api_key) {
    console.log('[render] No API key — cannot delete');
    return { ok: false, reason: 'no_api_key' };
  }

  const https = require('https');
  return new Promise((resolve, reject) => {
    const options = {
      hostname: 'api.render.com',
      path: `/v1/services/${serviceId}`,
      method: 'DELETE',
      headers: {
        'Authorization': `Bearer ${emailConfig.render_api_key}`
      }
    };
    const req = https.request(options, (res) => {
      let body = '';
      res.on('data', d => body += d);
      res.on('end', () => {
        console.log(`[render] Delete ${serviceId}: status ${res.statusCode}`);
        resolve({ ok: res.statusCode >= 200 && res.statusCode < 300, status: res.statusCode });
      });
    });
    req.on('error', (e) => { console.error('[render] Delete failed:', e.message); resolve({ ok: false, error: e.message }); });
    req.end();
  });
}

module.exports = { deployToRender, suspendRenderService, deleteRenderService };
