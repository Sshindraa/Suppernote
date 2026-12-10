module.exports = {
  apps: [
    {
      name: 'suppernote-api',
      cwd: '/opt/suppernote/apps/api',
      script: 'dist/main.js',
      node_args: '--env-file=.env --enable-source-maps',
      env: {
        // Même valeur que max_memory_restart ci-dessous : sert au calcul du seuil d'appels simultanés.
        PROCESS_MEMORY_LIMIT_MB: '500',
        NODE_ENV: 'production',
        SENTRY_ENVIRONMENT: 'production',
        PORT: '4000',
        HOST: '127.0.0.1',
        // Les workers tournent dans le process `suppernote-workers` (R1-1) : l'API
        // ne doit pas consommer les files ni inscrire les schedulers.
        RUN_WORKERS_IN_PROCESS: 'false',
      },
      watch: false,
      max_memory_restart: '500M',
      error_file: '/var/log/suppernote/api-error.log',
      out_file: '/var/log/suppernote/api-out.log',
      merge_logs: true,
      log_date_format: 'YYYY-MM-DD HH:mm:ss',
      // Health check readiness (P0 DEP-005) : PM2 attend le signal 'ready' de l'API.
      wait_ready: true,
      listen_timeout: 30000,
      kill_timeout: 160000, // > VOICE_SHUTDOWN_GRACE_MS (150 s) : laisse finir les appels en cours
      // Restart strategy : backoff exponentiel pour éviter les crash loops.
      exp_backoff_restart_delay: 4000,
      max_restarts: 10,
      min_uptime: '10s',
    },
    {
      // Process dédié aux workers BullMQ et aux jobs récurrents (R1-1).
      // Aucun HTTP : il consomme les files et porte les schedulers.
      name: 'suppernote-workers',
      cwd: '/opt/suppernote/apps/api',
      script: 'dist/worker.js',
      node_args: '--env-file=.env --enable-source-maps',
      env: {
        NODE_ENV: 'production',
        SENTRY_ENVIRONMENT: 'production',
        // Les workers n'écoutent pas ; la variable est là pour rendre explicite
        // que ce process porte bien les workers.
        RUN_WORKERS_IN_PROCESS: 'false',
        // Endpoint de métriques du worker (R1-6), scrapé par Prometheus.
        METRICS_PORT: '4001',
      },
      watch: false,
      max_memory_restart: '700M',
      error_file: '/var/log/suppernote/workers-error.log',
      out_file: '/var/log/suppernote/workers-out.log',
      merge_logs: true,
      log_date_format: 'YYYY-MM-DD HH:mm:ss',
      // `worker.ts` envoie 'ready' une fois les schedulers inscrits.
      wait_ready: true,
      listen_timeout: 30000,
      kill_timeout: 15000,
      exp_backoff_restart_delay: 4000,
      max_restarts: 10,
      min_uptime: '10s',
    },
    {
      name: 'suppernote-dashboard',
      cwd: '/opt/suppernote/apps/dashboard',
      // Wrapper bin/run-dashboard.sh (pas `next start`) :
      //   - copie les static assets via apps/<app>/scripts/copy-static.sh
      //     (cf. pitfall #29 de la skill sokar-deployment — Next 14
      //     standalone ne copie PAS auto .next/static + public/)
      //   - lance le binaire standalone (node .next/standalone/.../server.js)
      // Aligné sur apps/connect/bin/run-connect.sh.
      script: 'bin/run-dashboard.sh',
      env: {
        NODE_ENV: 'production',
        SENTRY_ENVIRONMENT: 'production',
        // :: = dual-stack IPv4+IPv6. Next.js middleware proxy se connecte
        // via ::1 (IPv6 localhost) ; Nginx via 127.0.0.1 (IPv4). Les deux
        // fonctionnent car :: écoute sur toutes les interfaces.
        // 127.0.0.1 seul provoque un deadlock : le proxy interne tente ::1
        // qui est refusé (bug Next.js #524, IPv4/IPv6 mismatch).
        HOSTNAME: '::',
      },
      watch: false,
      max_memory_restart: '500M',
      error_file: '/var/log/suppernote/dashboard-error.log',
      out_file: '/var/log/suppernote/dashboard-out.log',
      merge_logs: true,
      log_date_format: 'YYYY-MM-DD HH:mm:ss',
      listen_timeout: 30000,
      kill_timeout: 8000,
      exp_backoff_restart_delay: 4000,
      max_restarts: 10,
      min_uptime: '10s',
    },
    {
      name: 'suppernote-connect',
      cwd: '/opt/suppernote/apps/connect',
      script: 'bin/run-connect.sh',
      env: {
        NODE_ENV: 'production',
        SENTRY_ENVIRONMENT: 'production',
        PORT: '4002',
        HOSTNAME: '127.0.0.1',
      },
      watch: false,
      max_memory_restart: '400M',
      error_file: '/var/log/suppernote/connect-error.log',
      out_file: '/var/log/suppernote/connect-out.log',
      merge_logs: true,
      log_date_format: 'YYYY-MM-DD HH:mm:ss',
      listen_timeout: 30000,
      kill_timeout: 8000,
      exp_backoff_restart_delay: 4000,
      max_restarts: 10,
      min_uptime: '10s',
    },
  ],
};
