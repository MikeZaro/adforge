const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

function runFactoryEventsTest() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mamba-events-'));
  const eventsFile = path.join(tmpDir, 'factory-events.json');
  process.env.MAMBA_FACTORY_EVENTS_FILE = eventsFile;

  delete require.cache[require.resolve('../services/observability/factoryEvents')];
  const { recordFactoryEvent, getRecentFactoryEvents } = require('../services/observability/factoryEvents');

  const first = recordFactoryEvent('worker.starting', { pid: 123 });
  const second = recordFactoryEvent('growth.completed', { slug: 'alpha', outputPath: 'x.json' });

  assert.equal(fs.existsSync(eventsFile), true);
  const raw = JSON.parse(fs.readFileSync(eventsFile, 'utf8'));
  assert.equal(raw.events.length, 2);
  assert.equal(raw.events[0].type, 'worker.starting');
  assert.equal(raw.events[1].type, 'growth.completed');

  const recent = getRecentFactoryEvents(2);
  assert.equal(recent.length, 2);
  assert.equal(recent[0].id, second.id);
  assert.equal(recent[1].id, first.id);

  delete process.env.MAMBA_FACTORY_EVENTS_FILE;
}

module.exports = { runFactoryEventsTest };
