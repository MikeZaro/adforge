function today() {
  return new Date().toISOString().split('T')[0];
}

function currentHour() {
  return new Date().getHours();
}

function elapsed(startTime) {
  const ms = Date.now() - new Date(startTime).getTime();
  return Math.floor(ms / 60000);
}

module.exports = { today, currentHour, elapsed };
