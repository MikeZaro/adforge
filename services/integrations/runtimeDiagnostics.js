const fs = require('fs');
const path = require('path');
const { BASE_DIR, CONFIG_DIR } = require('../../shared/config');

function canResolveFrom(baseDir, pkgName) {
  try {
    require.resolve(pkgName, { paths: [baseDir] });
    return true;
  } catch (e) {
    return false;
  }
}

function loadJsonIfExists(filePath) {
  if (!fs.existsSync(filePath)) return null;
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (e) {
    return null;
  }
}

function getRuntimeDiagnostics() {
  const dashboardDir = path.join(BASE_DIR, 'dashboard');
  const emailConfig = loadJsonIfExists(path.join(CONFIG_DIR, 'email-config.json'));
  const googleCredsExists = fs.existsSync(path.join(CONFIG_DIR, 'google-credentials.json'));

  const deps = {
    nodemailer: canResolveFrom(dashboardDir, 'nodemailer'),
    googleapis: canResolveFrom(dashboardDir, 'googleapis'),
    stripe: canResolveFrom(dashboardDir, 'stripe'),
    twitterApi: canResolveFrom(dashboardDir, 'twitter-api-v2'),
    imap: canResolveFrom(BASE_DIR, 'imap')
  };

  const config = {
    emailConfig: !!emailConfig,
    googleCredentials: googleCredsExists,
    smtpReady: !!(emailConfig && emailConfig.defaults && emailConfig.defaults.smtp_user && !emailConfig.defaults.smtp_user.includes('YOUR_')),
    sheetReady: !!(emailConfig && emailConfig.sheet_id && !emailConfig.sheet_id.includes('YOUR_') && googleCredsExists),
    stripeReady: !!(emailConfig && emailConfig.stripe_secret_key && !emailConfig.stripe_secret_key.includes('YOUR_')),
    githubDeployReady: !!(emailConfig && emailConfig.github_token && emailConfig.github_username),
    renderDeployReady: !!(emailConfig && emailConfig.render_api_key && emailConfig.render_owner_id)
  };

  const warnings = [];
  if (!deps.nodemailer) warnings.push('dashboard dependency missing: nodemailer');
  if (!deps.googleapis) warnings.push('dashboard dependency missing: googleapis');
  if (!deps.stripe) warnings.push('dashboard dependency missing: stripe');
  if (!deps.twitterApi) warnings.push('dashboard dependency missing: twitter-api-v2');
  if (!deps.imap) warnings.push('root dependency missing: imap');
  if (!config.emailConfig) warnings.push('config missing: config/email-config.json');
  if (config.emailConfig && !config.smtpReady) warnings.push('email config incomplete: SMTP disabled');
  if (config.emailConfig && !config.sheetReady) warnings.push('sheets config incomplete: Google Sheets disabled');
  if (config.emailConfig && !config.stripeReady) warnings.push('billing config incomplete: Stripe disabled');
  if (config.emailConfig && !config.githubDeployReady) warnings.push('deploy config incomplete: GitHub deploy disabled');
  if (config.emailConfig && !config.renderDeployReady) warnings.push('deploy config incomplete: Render deploy disabled');

  return { deps, config, warnings };
}

function logRuntimeDiagnostics(logger = console) {
  const diagnostics = getRuntimeDiagnostics();
  logger.log('  Runtime diagnostics:');
  logger.log(`    dashboard deps -> nodemailer:${diagnostics.deps.nodemailer ? 'ok' : 'missing'} googleapis:${diagnostics.deps.googleapis ? 'ok' : 'missing'} stripe:${diagnostics.deps.stripe ? 'ok' : 'missing'} twitter-api-v2:${diagnostics.deps.twitterApi ? 'ok' : 'missing'}`);
  logger.log(`    root deps      -> imap:${diagnostics.deps.imap ? 'ok' : 'missing'}`);
  logger.log(`    integrations   -> email:${diagnostics.config.smtpReady ? 'ready' : 'off'} sheets:${diagnostics.config.sheetReady ? 'ready' : 'off'} billing:${diagnostics.config.stripeReady ? 'ready' : 'off'} deploy:${diagnostics.config.githubDeployReady && diagnostics.config.renderDeployReady ? 'ready' : 'partial'}`);

  if (diagnostics.warnings.length > 0) {
    logger.log('  Warnings:');
    diagnostics.warnings.forEach((warning) => logger.log(`    - ${warning}`));
  }

  return diagnostics;
}

module.exports = { getRuntimeDiagnostics, logRuntimeDiagnostics };
