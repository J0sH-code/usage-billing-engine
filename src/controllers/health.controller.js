const pool = require('../config/database');

async function getHealth(req, res) {
  let database = 'not_configured';

  if (process.env.DATABASE_URL) {
    try {
      await pool.query('SELECT 1');
      database = 'up';
    } catch (error) {
      database = 'down';
    }
  }

  res.status(database === 'down' ? 503 : 200).json({
    status: database === 'down' ? 'degraded' : 'ok',
    service: 'usage-billing-engine',
    database,
    timestamp: new Date().toISOString()
  });
}

module.exports = { getHealth };
