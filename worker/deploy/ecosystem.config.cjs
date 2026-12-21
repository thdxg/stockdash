// pm2 alternative to systemd:
//   pm2 start worker/deploy/ecosystem.config.cjs && pm2 save && pm2 startup
// The environment comes from the shell that runs pm2 (e.g. `set -a; . /etc/stockdash/worker.env; set +a`),
// so the keys are not written into this file.
module.exports = {
  apps: [
    {
      name: "stockdash-worker",
      cwd: __dirname + "/../..",
      script: "npm",
      args: "run -s worker",
      autorestart: true,
      restart_delay: 30000,
      kill_timeout: 60000,
      max_memory_restart: "512M",
      time: true,
    },
  ],
};
