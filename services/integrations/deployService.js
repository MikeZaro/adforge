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

module.exports = { deployToRender };
