const assert = require('assert');

const {
  evaluateUxStateCoverage,
  evaluateAuthBillingCoverage
} = require('../scripts/test-helpers');

function runSpecContractCoverageTest() {
  const html = `
    <html>
      <body>
        <form>
          <input aria-label="Source input" />
          <button type="submit">Generate</button>
        </form>
        <div id="loading">Loading…</div>
        <div class="empty-state">No saved reviews yet</div>
        <div class="error" role="alert">Try again</div>
        <section id="results">Summary ready</section>
        <button>Sign Up</button>
        <div id="billing-status-pill">Free Plan</div>
        <button>Upgrade</button>
      </body>
    </html>
  `;

  const jsSource = `
    function showLoading() {}
    function showError() {}
    function showSuccess() {}
    window._afAuth = {
      showModal() {},
      handleUpgradeIntent() {}
    };
    const status = 402;
    const message = 'Free calls exhausted. Please add a payment method.';
  `;

  const uxFindings = evaluateUxStateCoverage(html, jsSource, [
    'default/ready state shows the upload form',
    'loading state appears while the summary is being generated',
    'empty state explains there are no saved reviews yet',
    'error state shows a retry message when upload fails',
    'success/result state shows the generated summary'
  ]);
  assert.ok(uxFindings.every(finding => finding.covered), `Expected UX findings to all be covered: ${JSON.stringify(uxFindings)}`);

  const authFindings = evaluateAuthBillingCoverage(html, jsSource, [
    'guest experience allows browsing but protected review saving requires login',
    'signed-in experience shows saved reviews and usage status',
    'protected actions trigger auth prompt when unauthenticated',
    'payment limit shows upgrade message instead of raw error'
  ]);
  assert.ok(authFindings.every(finding => finding.covered), `Expected auth findings to all be covered: ${JSON.stringify(authFindings)}`);
}

module.exports = {
  runSpecContractCoverageTest
};
