const assert = require('node:assert/strict');

const { resolveRecipientsForAction } = require('../services/automation/customerOpsRecipients');

async function runPilotFollowupRecipientTest() {
  const result = await resolveRecipientsForAction(
    { slug: 'alpha', type: 'pilot_followup' },
    {
      waitlist: [
        { email: 'pilot@example.com', pilotInterest: true },
        { email: 'cold@example.com', pilotInterest: false }
      ],
      supportEmails: [],
      appBuckets: {
        preAuthSignupNudge: [],
        signedUpNotActivated: [],
        activatedNotRepeated: [],
        dormant: [],
        paidAtRisk: []
      },
      proxyUsersBySlug: { alpha: [] }
    }
  );

  assert.deepEqual(result.recipients, ['pilot@example.com']);
  assert.equal(result.source, 'waitlist');
  assert.equal(result.resolution, 'resolved');
}

async function runSupportFollowupRecipientTest() {
  const result = await resolveRecipientsForAction(
    { slug: 'beta', type: 'support_followup' },
    {
      waitlist: [],
      supportEmails: ['help@example.com', 'HELP@example.com', ''],
      appBuckets: {
        preAuthSignupNudge: [],
        signedUpNotActivated: [],
        activatedNotRepeated: [],
        dormant: [],
        paidAtRisk: []
      },
      proxyUsersBySlug: { beta: [] }
    }
  );

  assert.deepEqual(result.recipients, ['help@example.com']);
  assert.equal(result.source, 'support');
  assert.equal(result.recipientCount, 1);
}

async function runChurnRescueRecipientTest() {
  const result = await resolveRecipientsForAction(
    { slug: 'gamma', type: 'churn_rescue' },
    {
      waitlist: [],
      supportEmails: [],
      appBuckets: {
        preAuthSignupNudge: [],
        signedUpNotActivated: [],
        activatedNotRepeated: [],
        dormant: [],
        paidAtRisk: ['risk@example.com', 'shared@example.com']
      },
      proxyUsersBySlug: {
        gamma: [
          { email: 'pastdue@example.com', status: 'past_due' },
          { email: 'shared@example.com', status: 'canceled' },
          { email: 'active@example.com', status: 'active' }
        ]
      }
    }
  );

  assert.deepEqual(result.recipients, ['pastdue@example.com', 'shared@example.com', 'risk@example.com']);
  assert.equal(result.source, 'billing_and_app_users');
  assert.equal(result.recipientCount, 3);
}

module.exports = {
  runPilotFollowupRecipientTest,
  runSupportFollowupRecipientTest,
  runChurnRescueRecipientTest
};
