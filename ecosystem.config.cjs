// Запуск на сервере через pm2: pm2 start ecosystem.config.cjs && pm2 save
module.exports = {
  apps: [
    {
      name: 'linktovid',
      script: 'src/bot.js',
      cwd: __dirname,
      instances: 1, // Telegram пускает только одну копию бота с одним токеном
      autorestart: true,
      max_restarts: 20,
      restart_delay: 5000,
      max_memory_restart: '400M',
      time: true,
    },
  ],
};
