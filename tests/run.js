const tests = [
  {
    name: 'factory events append and order correctly',
    fn: require('./factoryEvents.test.js').runFactoryEventsTest
  },
  {
    name: 'growth decision chooses scale for strong healthy traction',
    fn: require('./growthDecisionEngine.test.js').runGrowthDecisionScaleTest
  },
  {
    name: 'growth decision chooses funnel fix for weak activation',
    fn: require('./growthDecisionEngine.test.js').runGrowthDecisionFunnelTest
  },
  {
    name: 'customer ops resolves pilot follow-up recipients from waitlist',
    fn: require('./customerOpsRecipients.test.js').runPilotFollowupRecipientTest
  },
  {
    name: 'customer ops resolves support recipients and dedupes emails',
    fn: require('./customerOpsRecipients.test.js').runSupportFollowupRecipientTest
  },
  {
    name: 'customer ops resolves churn rescue recipients from billing and app buckets',
    fn: require('./customerOpsRecipients.test.js').runChurnRescueRecipientTest
  },
  {
    name: 'customer ops processor completes queued task and writes artifacts',
    fn: require('./queueProcessors.test.js').runCustomerOpsProcessorTest
  },
  {
    name: 'growth queue processor completes queued task in brief-only mode',
    fn: require('./queueProcessors.test.js').runGrowthQueueProcessorTest
  }
];

let failed = 0;

for (const test of tests) {
  try {
    test.fn();
    console.log(`PASS ${test.name}`);
  } catch (error) {
    failed += 1;
    console.error(`FAIL ${test.name}`);
    console.error(error && error.stack ? error.stack : error);
  }
}

if (failed > 0) {
  process.exit(1);
}

console.log(`PASS ${tests.length} tests`);
