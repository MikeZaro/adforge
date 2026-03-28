module.exports = {
  apps: [
    {
      name: 'mamba-dashboard',
      script: 'dashboard/server.js',
      watch: false,
      max_memory_restart: '500M',
      kill_timeout: 10000,
      restart_delay: 3000,
      env: {
        NODE_ENV: 'production',
        MAMBA_AUTOMATION: '0',
        DASHBOARD_ADMIN_SECRET: '745870c15c6c7cf14c0c547934e5679c'
      }
    },
    {
      name: 'mamba-worker',
      script: 'worker/index.js',
      watch: false,
      max_memory_restart: '500M',
      kill_timeout: 10000,
      restart_delay: 3000,
      env: {
        NODE_ENV: 'production',
        MAMBA_AUTOMATION: '1',
        DASHBOARD_ADMIN_SECRET: '745870c15c6c7cf14c0c547934e5679c'
      }
    }
  ]
};
